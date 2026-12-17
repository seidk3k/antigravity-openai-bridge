'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const {
  DEFAULT_PORT, FALLBACK_PORTS, SLOT_FILE, LocalProxyBridge,
  parseConnectTarget, parseHostPort, resolveConnectTarget, readProxyPort,
} = require('../src/core/local-proxy.cjs');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function readHead(socket) {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const onData = chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      const index = buffer.indexOf('\r\n\r\n');
      if (index < 0) return;
      socket.removeListener('data', onData);
      socket.removeListener('error', reject);
      const head = buffer.slice(0, index).toString('latin1');
      const status = Number((/^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(head) || [])[1]);
      resolve({ status, head, rest: buffer.slice(index + 4) });
    };
    socket.on('data', onData);
    socket.once('error', reject);
  });
}

function connectRaw(port, request) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port }, () => {
      if (request !== undefined) socket.write(request);
      resolve(socket);
    });
    socket.once('error', reject);
  });
}

function echoServer() {
  return new Promise(resolve => {
    const server = net.createServer(socket => {
      socket.on('data', chunk => socket.write(chunk));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('CONNECT parser supports hostnames, IPv4, and bracketed IPv6 and rejects malformed requests', () => {
  assert.deepEqual(parseConnectTarget('CONNECT example.com:443 HTTP/1.1'), {
    host: 'example.com', port: 443, authority: 'example.com:443', hostHeader: 'example.com:443',
  });
  assert.deepEqual(parseConnectTarget('CONNECT [2001:db8::1]:8443 HTTP/1.1'), {
    host: '2001:db8::1', port: 8443, authority: '[2001:db8::1]:8443', hostHeader: '[2001:db8::1]:8443',
  });
  assert.deepEqual(parseConnectTarget('127.0.0.1:8080'), {
    host: '127.0.0.1', port: 8080, authority: '127.0.0.1:8080', hostHeader: '127.0.0.1:8080',
  });
  for (const bad of ['', 'CONNECT', 'CONNECT example.com HTTP/1.1', 'CONNECT example.com:0 HTTP/1.1',
    'CONNECT example.com:65536 HTTP/1.1', 'GET example.com:443 HTTP/1.1', 'CONNECT [::1 HTTP/1.1', 'CONNECT a:b:c HTTP/1.1']) {
    assert.equal(parseConnectTarget(bad), null, bad);
  }
  assert.equal(parseHostPort('localhost:abc'), null);
  assert.equal(parseHostPort('[::1]:443').host, '::1');
});

test('connectTarget mapping rewrites hosts and optional destination ports with wildcard fallback', () => {
  const mapping = { 'api.example.com:443': '127.0.0.1:9443', 'plain.example.com': 'localhost', '*': 'fallback.invalid:1' };
  assert.deepEqual(resolveConnectTarget('api.example.com', 443, mapping),
    { host: '127.0.0.1', port: 9443, mapped: true, originalHost: 'api.example.com', originalPort: 443 });
  assert.deepEqual(resolveConnectTarget('plain.example.com', 443, mapping),
    { host: 'localhost', port: 443, mapped: true, originalHost: 'plain.example.com', originalPort: 443 });
  assert.deepEqual(resolveConnectTarget('other.example.com', 8443, '{"other.example.com":"127.0.0.1:7000"}'),
    { host: '127.0.0.1', port: 7000, mapped: true, originalHost: 'other.example.com', originalPort: 8443 });
  assert.equal(resolveConnectTarget('unmapped.example', 443, {}).mapped, false);
});

test('local proxy writes proxy_port atomically, falls back on busy ports, and cleans the slot on stop', async () => {
  assert.equal(DEFAULT_PORT, 53129);
  assert.deepEqual(FALLBACK_PORTS, [43129, 44129, 45129, 46129, 47129, 48129]);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-local-proxy-slot-'));
  const blocker = net.createServer();
  await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve));
  const busyPort = blocker.address().port;
  const fallbackPort = await freePort();
  const proxy = new LocalProxyBridge({ directory, port: busyPort, fallbackPorts: [fallbackPort] });
  try {
    const status = await proxy.start();
    assert.equal(status.running, true);
    assert.equal(status.host, '127.0.0.1');
    assert.equal(status.port, fallbackPort);
    assert.equal(fs.readFileSync(path.join(directory, SLOT_FILE), 'utf8').trim(), String(fallbackPort));
    assert.equal(readProxyPort(directory), fallbackPort);
  } finally {
    await proxy.stop();
    await new Promise(resolve => blocker.close(resolve));
  }
  assert.equal(fs.existsSync(path.join(directory, SLOT_FILE)), false);
  assert.equal(proxy.status().running, false);
});

test('local proxy tunnels CONNECT, applies connectTarget, and handles malformed requests and empty sockets', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-local-proxy-tunnel-'));
  const target = await echoServer();
  const targetPort = target.address().port;
  const proxyPort = await freePort();
  const proxy = new LocalProxyBridge({
    directory, port: proxyPort, fallbackPorts: [],
    connectTarget: { 'mapped.example': `127.0.0.1:${targetPort}` },
  });
  await proxy.start();
  try {
    const socket = await connectRaw(proxyPort, 'CONNECT mapped.example:443 HTTP/1.1\r\nHost: mapped.example:443\r\n\r\n');
    const response = await readHead(socket);
    assert.equal(response.status, 200);
    socket.write('ping-through-proxy');
    const echoed = await new Promise(resolve => socket.once('data', chunk => resolve(chunk.toString())));
    assert.equal(echoed, 'ping-through-proxy');
    socket.destroy();

    const malformed = await connectRaw(proxyPort, 'CONNECT broken HTTP/1.1\r\nHost: broken\r\n\r\n');
    const malformedResponse = await readHead(malformed);
    assert.equal(malformedResponse.status, 405);
    malformed.destroy();

    const regular = await connectRaw(proxyPort, 'GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
    const regularResponse = await readHead(regular);
    assert.equal(regularResponse.status, 405);
    regular.destroy();

    const empty = net.createConnection({ host: '127.0.0.1', port: proxyPort });
    await new Promise(resolve => empty.once('connect', resolve));
    const closed = new Promise(resolve => empty.once('close', resolve));
    empty.end();
    await closed;
  } finally {
    await proxy.stop();
    await new Promise(resolve => target.close(resolve));
  }
});

test('local proxy returns 502 for unreachable targets and routes through an authenticated upstream proxy', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-local-proxy-upstream-'));
  const closedPort = await freePort();
  const proxyPort = await freePort();
  const proxy = new LocalProxyBridge({ directory, port: proxyPort, fallbackPorts: [] });
  await proxy.start();
  try {
    const unreachable = await connectRaw(proxyPort, `CONNECT 127.0.0.1:${closedPort} HTTP/1.1\r\nHost: 127.0.0.1:${closedPort}\r\n\r\n`);
    const response = await readHead(unreachable);
    assert.equal(response.status, 502);
    unreachable.destroy();
  } finally {
    await proxy.stop();
  }

  const target = await echoServer();
  const targetPort = target.address().port;
  let seenAuth = '';
  const upstream = http.createServer();
  upstream.on('connect', (req, clientSocket, head) => {
    seenAuth = req.headers['proxy-authorization'] || '';
    const [host, port] = req.url.split(':');
    const outbound = net.createConnection({ host, port: Number(port) }, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) outbound.write(head);
      outbound.pipe(clientSocket);
      clientSocket.pipe(outbound);
    });
    outbound.on('error', () => clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'));
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = upstream.address().port;
  const routedPort = await freePort();
  const routed = new LocalProxyBridge({
    directory, port: routedPort, fallbackPorts: [],
    upstreamProxy: `http://bridge:secret@127.0.0.1:${upstreamPort}`,
  });
  await routed.start();
  try {
    const socket = await connectRaw(routedPort, `CONNECT 127.0.0.1:${targetPort} HTTP/1.1\r\nHost: 127.0.0.1:${targetPort}\r\n\r\n`);
    const response = await readHead(socket);
    assert.equal(response.status, 200);
    socket.write('via-upstream');
    const echoed = await new Promise(resolve => socket.once('data', chunk => resolve(chunk.toString())));
    assert.equal(echoed, 'via-upstream');
    assert.equal(seenAuth, `Basic ${Buffer.from('bridge:secret').toString('base64')}`);
    socket.destroy();
  } finally {
    await routed.stop();
    await new Promise(resolve => upstream.close(resolve));
    await new Promise(resolve => target.close(resolve));
  }
});
