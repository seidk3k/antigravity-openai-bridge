'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { once } = require('node:events');
const { RelayManager } = require('../src/core/relay-manager.cjs');

async function fixture(t) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({ path: req.url, authorization: req.headers.authorization });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"data":[{"id":"fixture"}]}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, calls };
}

function raw(url, key) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { agent: false, headers: key ? { authorization: `Bearer ${key}` } : {} }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
  });
}

function manager(t, options) {
  const instance = new RelayManager(options);
  t.after(() => instance.close());
  return instance;
}

test('manager returns the original route unchanged when disabled and never unseals credentials on local startup', async t => {
  const profile = { id: 'fixture', enabled: true, baseUrl: 'https://fixture.invalid/v1/', relay: { enabled: false } };
  let reads = 0;
  const instance = manager(t, { loadProfiles: () => [profile], loadCredentials: () => { reads++; throw new Error('private-key'); } });
  assert.deepEqual(await instance.ensure(profile), { baseUrl: profile.baseUrl });
  assert.equal(reads, 0);
  assert.equal(instance.relays.size, 0);
  assert.deepEqual(instance.status().map(status => ({ id: status.profileId, state: status.state })), [{ id: 'fixture', state: 'disabled' }]);
  profile.relay.enabled = true;
  const statuses = await instance.start();
  assert.equal(statuses[0].running, true);
  assert.equal(reads, 0); // Local lifecycle test must not probe provider or credentials.
  assert.equal(profile.baseUrl, 'https://fixture.invalid/v1/');
});

test('concurrent ensures reuse one process-owned relay for profile and resolved-model callers without mutating upstream configuration', async t => {
  const upstream = await fixture(t);
  const profile = { id: 'fixture', baseUrl: upstream.url, relay: { enabled: true }, models: [{ id: 'model' }] };
  const snapshot = JSON.stringify(profile);
  let reads = 0;
  const instance = manager(t, { directory: 'unused-directory', loadProfiles: () => [profile], loadCredentials: id => { reads++; assert.equal(id, 'fixture'); return { apiKey: 'fixture-key' }; } });
  const resolved = { profileId: 'fixture', id: 'different-model-id', baseUrl: profile.baseUrl, relay: profile.relay };
  const routes = await Promise.all(Array.from({ length: 12 }, (_, index) => instance.ensure(index % 2 ? profile : resolved)));
  assert.equal(new Set(routes.map(route => route.baseUrl)).size, 1);
  assert.notEqual(routes[0].baseUrl, profile.baseUrl);
  assert.equal(instance.relays.size, 1);
  assert.equal(reads, 0);
  assert.equal(upstream.calls.length, 0);
  assert.equal(JSON.stringify(profile), snapshot);
  assert.equal((await raw(routes[0].baseUrl + '/models', 'fixture-key')).status, 200);
  assert.equal(reads, 1);
  assert.equal(upstream.calls.length, 1);
});

test('manager rotates credentials lazily, and stale clients cannot access the upstream with an old key', async t => {
  const upstream = await fixture(t);
  const profile = { id: 'fixture', baseUrl: upstream.url, relay: { enabled: true } };
  let key = 'first-fixture-key';
  const instance = manager(t, { loadProfiles: () => [profile], loadCredentials: () => ({ apiKey: key }) });
  const route = await instance.ensure(profile);
  assert.equal((await raw(route.baseUrl + '/models', key)).status, 200);
  key = 'second-fixture-key';
  assert.equal((await raw(route.baseUrl + '/models', 'first-fixture-key')).status, 401);
  assert.equal((await raw(route.baseUrl + '/models', key)).status, 200);
  assert.equal((await instance.ensure(profile)).baseUrl, route.baseUrl);
  assert.deepEqual(upstream.calls.map(call => call.authorization), ['Bearer first-fixture-key', 'Bearer second-fixture-key']);
  assert.doesNotMatch(JSON.stringify(instance.status()), /first-fixture-key|second-fixture-key|[a-f0-9]{64}/);
});

test('upstream and settings edits invalidate old routes before loading or migrating credentials', async t => {
  const original = await fixture(t);
  const next = await fixture(t);
  let profile = { id: 'fixture', baseUrl: original.url, relay: { enabled: true } };
  let reads = 0;
  const instance = manager(t, { loadProfiles: () => [profile], loadCredentials: () => { reads++; return { apiKey: 'fixture-key' }; } });
  const route = await instance.ensure(profile);
  profile = { ...profile, baseUrl: next.url };
  const stale = await raw(route.baseUrl + '/models', 'fixture-key');
  assert.equal(stale.status, 503);
  assert.equal(JSON.parse(stale.text).error.code, 'profile_unavailable');
  assert.equal(reads, 0);
  assert.equal(original.calls.length, 0);
  assert.equal(next.calls.length, 0);
  const renewed = await instance.ensure(profile);
  assert.notEqual(renewed.baseUrl, route.baseUrl);
  await assert.rejects(raw(route.baseUrl + '/models', 'fixture-key'));
  assert.equal((await raw(renewed.baseUrl + '/models', 'fixture-key')).status, 200);
  assert.equal(original.calls.length, 0);
  assert.equal(next.calls.length, 1);
  profile.relay.forceStream = true;
  assert.equal((await raw(renewed.baseUrl + '/models', 'fixture-key')).status, 503);
  const rewritten = await instance.ensure(profile);
  assert.notEqual(rewritten.baseUrl, renewed.baseUrl);
  assert.equal(instance.status()[0].forceStream, true);
});

test('removing or disabling profiles blocks already issued routes and ensure closes only owned listeners', async t => {
  const upstream = await fixture(t);
  let profile = { id: 'fixture', baseUrl: upstream.url, relay: { enabled: true } };
  let profiles = [profile];
  let reads = 0;
  const instance = manager(t, { loadProfiles: () => profiles, loadCredentials: () => { reads++; return {}; } });
  const first = await instance.ensure(profile);
  profiles = [];
  assert.equal((await raw(first.baseUrl + '/models')).status, 503);
  await assert.rejects(instance.ensure(profile), { category: 'profile_unavailable' });
  await assert.rejects(raw(first.baseUrl + '/models'));
  profiles = [profile];
  const second = await instance.ensure(profile);
  profile = { ...profile, relay: { enabled: false } };
  profiles = [profile];
  assert.equal((await raw(second.baseUrl + '/models')).status, 503);
  assert.deepEqual(await instance.ensure(profile), { baseUrl: upstream.url });
  await assert.rejects(raw(second.baseUrl + '/models'));
  assert.equal(reads, 0);
  assert.equal(upstream.calls.length, 0);
});

test('two managers with the same directory never adopt or stop each other or write startup/state files', async t => {
  const upstream = await fixture(t);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-relay-manager-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const legacy = path.join(directory, 'responses-adapter.json');
  const python = path.join(directory, 'omniai-relay.py');
  fs.writeFileSync(legacy, 'legacy-token-do-not-read-or-adopt');
  fs.writeFileSync(python, '# untouched fixture');
  const profile = { id: 'fixture', baseUrl: upstream.url, relay: { enabled: true } };
  const options = { directory, loadProfiles: () => [profile], loadCredentials: () => ({}) };
  const first = manager(t, options);
  const second = manager(t, options);
  const firstRoute = await first.ensure(profile);
  const secondRoute = await second.ensure(profile);
  assert.notEqual(firstRoute.baseUrl, secondRoute.baseUrl);
  assert.equal(await first.stop('fixture'), true);
  assert.equal(await first.stop('fixture'), false);
  await assert.rejects(raw(firstRoute.baseUrl + '/models'));
  assert.equal((await raw(secondRoute.baseUrl + '/models')).status, 200);
  assert.equal(fs.readFileSync(legacy, 'utf8'), 'legacy-token-do-not-read-or-adopt');
  assert.equal(fs.readFileSync(python, 'utf8'), '# untouched fixture');
  assert.deepEqual(fs.readdirSync(directory).sort(), ['omniai-relay.py', 'responses-adapter.json']);
});

test('manager reports categorized failures with no tokens, provider URLs, credentials, loader text, or request contents', async t => {
  const profile = { id: 'fixture', baseUrl: 'https://private-provider.invalid/v1/private-path', relay: { enabled: true, proxyMode: 'custom', proxyUrl: 'http://remote.invalid/private-key' } };
  const instance = manager(t, { loadProfiles: () => [profile], loadCredentials: () => { throw new Error('private-key private-prompt private-file'); } });
  await assert.rejects(instance.ensure(profile), error => {
    assert.equal(error.category, 'configuration');
    assert.doesNotMatch(error.message, /private|remote/);
    return true;
  });
  const report = instance.status()[0];
  assert.equal(report.state, 'error');
  assert.equal(report.error.category, 'configuration');
  assert.doesNotMatch(JSON.stringify(report), /private-provider|private-path|private-key|private-prompt|private-file|remote\.invalid/);
  const upstream = await fixture(t);
  profile.baseUrl = upstream.url;
  profile.relay = { enabled: true };
  const route = await instance.ensure(profile);
  const response = await raw(route.baseUrl + '/models');
  assert.equal(response.status, 503);
  assert.equal(JSON.parse(response.text).error.code, 'credentials');
  assert.equal(instance.status()[0].lastFailure.category, 'credentials');
  assert.doesNotMatch(JSON.stringify(instance.status()) + response.text, /private-key|private-prompt|private-file|[a-f0-9]{64}/);
  assert.equal(upstream.calls.length, 0);
});

test('close serializes pending startup, prevents reopening, and is idempotent', async t => {
  const upstream = await fixture(t);
  const profile = { id: 'fixture', baseUrl: upstream.url, relay: { enabled: true } };
  let unblock;
  const blocked = new Promise(resolve => { unblock = resolve; });
  const instance = manager(t, { loadProfiles: async () => { await blocked; return [profile]; }, loadCredentials: () => ({}) });
  const pending = instance.ensure(profile);
  const outcome = pending.catch(error => error);
  const closing = instance.close();
  unblock();
  assert.equal((await outcome).category, 'closed');
  await closing;
  await instance.close();
  assert.equal(instance.relays.size, 0);
  await assert.rejects(instance.ensure(profile), { category: 'closed' });
  await assert.rejects(instance.start(), { category: 'closed' });
  assert.equal(await instance.stop('fixture'), false);
});

test('manager supports lazy-only callers without a profile loader and eager startup isolates invalid profiles', async t => {
  const upstream = await fixture(t);
  const profile = { id: 'fixture', baseUrl: upstream.url, relay: { enabled: true } };
  const lazy = manager(t, { loadCredentials: id => { assert.equal(id, 'fixture'); return {}; } });
  assert.equal((await raw((await lazy.ensure(profile)).baseUrl + '/models')).status, 200);
  const invalid = { id: 'bad', baseUrl: 'http://remote.invalid', relay: { enabled: true } };
  const eager = manager(t, { loadProfiles: () => [profile, invalid, { id: 'disabled', baseUrl: upstream.url }], loadCredentials: () => ({}) });
  const statuses = await eager.start();
  assert.equal(statuses.find(status => status.profileId === 'fixture').state, 'running');
  assert.equal(statuses.find(status => status.profileId === 'bad').state, 'error');
  assert.equal(statuses.find(status => status.profileId === 'disabled').state, 'disabled');
});


test('async credential loading revalidates destination after a concurrent edit before opening an upstream request', async t => {
  const original = await fixture(t);
  const changed = await fixture(t);
  let profile = { id: 'fixture', baseUrl: original.url, relay: { enabled: true } };
  let loaded;
  const loading = new Promise(resolve => { loaded = resolve; });
  let resume;
  const blocked = new Promise(resolve => { resume = resolve; });
  const instance = manager(t, { loadProfiles: () => [profile], loadCredentials: async () => {
    loaded();
    await blocked;
    return { apiKey: 'new-destination-key' };
  } });
  const route = await instance.ensure(profile);
  const pending = raw(route.baseUrl + '/models', 'new-destination-key');
  await loading;
  profile = { ...profile, baseUrl: changed.url };
  resume();
  const response = await pending;
  assert.equal(response.status, 503);
  assert.equal(JSON.parse(response.text).error.code, 'profile_unavailable');
  assert.equal(original.calls.length, 0);
  assert.equal(changed.calls.length, 0);
  assert.doesNotMatch(response.text, /new-destination-key/);
});
