'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const {
  parseUpstreamProxy, normalizeUpstreamProxy, formatUpstreamProxy, redactUpstreamProxy,
  proxyAuthorizationHeader, parseProxyAuthorization, saveUpstreamProxy, readUpstreamProxy,
  probeUpstreamProxy,
} = require('../src/core/upstream-proxy.cjs');

test('upstream proxy parser normalizes URLs and builds Proxy-Authorization from credentials', () => {
  const parsed = parseUpstreamProxy('http://user:p%40ss@127.0.0.1:8080');
  assert.equal(parsed.hostname, '127.0.0.1');
  assert.equal(parsed.port, 8080);
  assert.equal(parsed.protocol, 'http:');
  assert.equal(parsed.username, 'user');
  assert.equal(parsed.password, 'p@ss');
  assert.equal(parsed.authorization, `Basic ${Buffer.from('user:p@ss').toString('base64')}`);
  assert.equal(parsed.headers['Proxy-Authorization'], parsed.authorization);
  assert.equal(parseProxyAuthorization(parsed.authorization).password, 'p@ss');

  assert.equal(parseUpstreamProxy('proxy.local:3128').protocol, 'http:');
  assert.equal(parseUpstreamProxy('proxy.local:3128').port, 3128);
  assert.equal(parseUpstreamProxy('https://proxy.local').port, 443);
  assert.equal(parseUpstreamProxy('[::1]:9000').hostname, '::1');
  assert.equal(parseUpstreamProxy('[::1]:9000').port, 9000);
  assert.equal(parseUpstreamProxy(''), null);
  assert.equal(normalizeUpstreamProxy('  '), '');
  assert.equal(normalizeUpstreamProxy('user:pass@localhost:8080'), 'http://user:pass@localhost:8080');
  assert.equal(proxyAuthorizationHeader('a', 'b'), `Basic ${Buffer.from('a:b').toString('base64')}`);
});

test('upstream proxy parser rejects unsupported schemes, paths, and control characters', () => {
  assert.throws(() => parseUpstreamProxy('socks5://127.0.0.1:1080'), /HTTP or HTTPS/);
  assert.throws(() => parseUpstreamProxy('http://127.0.0.1:8080/path'), /path/);
  assert.throws(() => parseUpstreamProxy('http://127.0.0.1:8080?x=1'), /path|query|fragment/);
  assert.throws(() => parseUpstreamProxy('http://127.0.0.1:8080\r\nX: 1'), /invalid/);
  assert.throws(() => parseUpstreamProxy('http://127.0.0.1:99999'), /port|Invalid/i);
});

test('upstream proxy redaction never leaks credentials', () => {
  const redacted = redactUpstreamProxy('http://secret-user:secret-pass@127.0.0.1:8080');
  assert.equal(redacted, 'http://***@127.0.0.1:8080');
  assert.doesNotMatch(redacted, /secret/);
  assert.equal(formatUpstreamProxy(parseUpstreamProxy('http://127.0.0.1:8080')), 'http://127.0.0.1:8080');
});

test('upstream proxy configuration is saved and read atomically from the config directory', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-upstream-config-'));
  assert.equal(readUpstreamProxy(directory), '');
  const saved = saveUpstreamProxy(directory, 'http://user:pass@127.0.0.1:7890');
  assert.equal(saved, 'http://user:pass@127.0.0.1:7890');
  assert.equal(readUpstreamProxy(directory), saved);
  assert.equal(readUpstreamProxy(path.join(directory, 'upstream-proxy.json')), saved);
  const document = JSON.parse(fs.readFileSync(path.join(directory, 'upstream-proxy.json'), 'utf8'));
  assert.equal(document.schemaVersion, 1);
  assert.equal(document.upstreamProxy, saved);
  assert.equal(saveUpstreamProxy(directory, ''), '');
  assert.equal(readUpstreamProxy(directory), '');
});

function fakeProxy(responseFor, seen) {
  return new Promise(resolve => {
    const server = net.createServer(socket => {
      let buffer = '';
      socket.on('data', chunk => {
        buffer += chunk.toString('latin1');
        const end = buffer.indexOf('\r\n\r\n');
        if (end < 0) return;
        if (seen) seen.push(buffer.slice(0, end));
        const line = responseFor(buffer.slice(0, end));
        if (line) socket.write(line);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('probeUpstreamProxy performs CONNECT trace, sends auth, and reports status codes', async () => {
  const seen = [];
  const server = await fakeProxy(header => {
    assert.match(header, /^CONNECT example\.test:443 HTTP\/1\.1/);
    assert.match(header, /Proxy-Authorization: Basic /);
    return 'HTTP/1.1 200 Connection Established\r\n\r\n';
  }, seen);
  try {
    const port = server.address().port;
    const result = await probeUpstreamProxy(`http://user:pass@127.0.0.1:${port}`, { targetHost: 'example.test', timeoutMs: 1000 });
    assert.equal(result.ok, true);
    assert.equal(result.reachable, true);
    assert.equal(result.statusCode, 200);
    assert.equal(result.authenticated, true);
    assert.ok(result.latencyMs >= 0);
    assert.equal(seen.length, 1);
    const expected = `Basic ${Buffer.from('user:pass').toString('base64')}`;
    assert.match(seen[0], new RegExp(expected.replace(/[+/=]/g, '\\$&')));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('probeUpstreamProxy surfaces authentication failures, timeouts, and unreachable ports', async () => {
  const rejecting = await fakeProxy(() => 'HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
  try {
    const result = await probeUpstreamProxy(`http://127.0.0.1:${rejecting.address().port}`, { timeoutMs: 1000 });
    assert.equal(result.ok, false);
    assert.equal(result.reachable, true);
    assert.equal(result.statusCode, 407);
    assert.match(result.error, /authentication/i);
  } finally {
    await new Promise(resolve => rejecting.close(resolve));
  }

  const silentSockets = new Set();
  const silent = net.createServer(socket => {
    /* Never responds. */
    silentSockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => silentSockets.delete(socket));
  });
  await new Promise(resolve => silent.listen(0, '127.0.0.1', resolve));
  try {
    const result = await probeUpstreamProxy(`http://127.0.0.1:${silent.address().port}`, { timeoutMs: 80 });
    assert.equal(result.ok, false);
    assert.match(result.error, /timed out/);
  } finally {
    for (const socket of silentSockets) socket.destroy();
    await new Promise(resolve => silent.close(resolve));
  }

  const temporary = net.createServer();
  await new Promise(resolve => temporary.listen(0, '127.0.0.1', resolve));
  const closedPort = temporary.address().port;
  await new Promise(resolve => temporary.close(resolve));
  const unreachable = await probeUpstreamProxy(`http://127.0.0.1:${closedPort}`, { timeoutMs: 200 });
  assert.equal(unreachable.ok, false);
  assert.equal(unreachable.reachable, false);
});
