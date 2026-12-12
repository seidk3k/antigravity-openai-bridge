'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { setContextUsageIndicator } = require('../src/core/native-settings.cjs');

test('native context meter uses an authenticated live setting update and preserves other preferences', async t => {
  const settings = { contextUsageIndicatorEnabled: false, fontSize: 14, permissionPreset: 2 };
  const requests = [];
  const server = http.createServer(async (req, res) => {
    assert.equal(req.headers['x-codeium-csrf-token'], 'synthetic-csrf');
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    const subscription = req.url.endsWith('/JetboxSubscribeToState');
    const body = JSON.parse(subscription ? bytes.subarray(5) : bytes);
    requests.push({ url: req.url, body });
    if (req.url.endsWith('/JetboxWriteState')) Object.assign(settings, body.userConfig.userSettings);
    res.writeHead(200, { 'content-type': subscription ? 'application/connect+json' : 'application/json' });
    if (subscription) {
      const payload = Buffer.from(JSON.stringify({ userConfig: { userSettings: settings } }));
      const framed = Buffer.alloc(5 + payload.length);
      framed.writeUInt32BE(payload.length, 1); payload.copy(framed, 5);
      // Exercise split frame headers and payloads from the real streaming RPC.
      res.write(framed.subarray(0, 3)); res.end(framed.subarray(3));
    } else res.end('{}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const hub = { httpPort: server.address().port, csrfToken: 'synthetic-csrf' };
  assert.deepEqual(await setContextUsageIndicator(true, { hub }), { enabled: true });
  assert.deepEqual(requests[0].body, { userConfig: { userSettings: { contextUsageIndicatorEnabled: true } } });
  assert.equal(settings.fontSize, 14);
  assert.equal(settings.permissionPreset, 2);
});
