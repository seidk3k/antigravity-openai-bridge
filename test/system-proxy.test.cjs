'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { normalizeProxy, parseProxyServer, systemProxy } = require('../src/core/system-proxy.cjs');
const { request } = require('../src/core/transport.cjs');

test('system proxy values are normalized without accepting other protocols', () => {
  assert.equal(normalizeProxy('127.0.0.1:7890'), 'http://127.0.0.1:7890');
  assert.equal(normalizeProxy('http://proxy.example:8080/'), 'http://proxy.example:8080');
  assert.equal(normalizeProxy('https://proxy.example:8443'), 'https://proxy.example:8443');
  assert.equal(normalizeProxy('ftp://proxy.example:21'), '');
  assert.equal(normalizeProxy(''), '');
  assert.equal(parseProxyServer('127.0.0.1:7890'), 'http://127.0.0.1:7890');
  assert.equal(parseProxyServer('http=proxy.example:8080;https=secure.example:8443'), 'http://secure.example:8443');
  assert.equal(parseProxyServer('https=secure.example:8443;http=proxy.example:8080'), 'http://secure.example:8443');
  assert.equal(systemProxy({ HTTPS_PROXY: 'http://127.0.0.1:7890' }), 'http://127.0.0.1:7890');
  assert.equal(systemProxy({ AG_BRIDGE_GOOGLE_PROXY: 'http://127.0.0.1:9000', HTTPS_PROXY: 'http://127.0.0.1:7890' }),
    'http://127.0.0.1:9000');
});

test('a request can use a proxy without changing the global transport', async t => {
  let proxied = 0;
  const proxy = http.createServer((req, res) => {
    proxied++;
    assert.equal(req.url, 'http://example.invalid/test');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"via":"proxy"}');
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  t.after(() => new Promise(resolve => { proxy.close(resolve); proxy.closeAllConnections(); }));

  const response = await request('http://example.invalid/test', {
    method: 'POST', body: '{}', proxy: `http://127.0.0.1:${proxy.address().port}`,
  });
  const chunks = [];
  for await (const chunk of response) chunks.push(chunk);
  assert.equal(response.statusCode, 200);
  assert.equal(Buffer.concat(chunks).toString(), '{"via":"proxy"}');
  assert.equal(proxied, 1);
});
