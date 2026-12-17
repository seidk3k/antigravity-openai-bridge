'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const {
  DnsRouter, FRESH_FOR, CHECK_EVERY, FAIL_BACKOFF_START, FAIL_BACKOFF_MAX,
  normalizeDnsServers, createDnsResolver, failBackoff, probeTcp, sortAddresses, rankAddresses,
} = require('../src/core/dns-router.cjs');

const MINUTE = 60 * 1000;

test('dns timing constants and fail backoff follow the specification', () => {
  assert.equal(FRESH_FOR, 25 * MINUTE);
  assert.equal(CHECK_EVERY, 10 * MINUTE);
  assert.equal(FAIL_BACKOFF_START, 20 * MINUTE);
  assert.equal(FAIL_BACKOFF_MAX, 2 * 60 * MINUTE);
  assert.deepEqual([1, 2, 3, 4, 10].map(failBackoff),
    [20 * MINUTE, 40 * MINUTE, 80 * MINUTE, 120 * MINUTE, 120 * MINUTE]);
  assert.deepEqual(normalizeDnsServers('1.1.1.1, 8.8.8.8'), ['1.1.1.1', '8.8.8.8']);
  assert.deepEqual(normalizeDnsServers(['1.1.1.1', '[2606:4700:4700::1111]:53']), ['1.1.1.1', '[2606:4700:4700::1111]:53']);
  assert.throws(() => normalizeDnsServers('not-an-ip'));
  const resolver = createDnsResolver(['1.1.1.1', '8.8.8.8']);
  assert.equal(resolver.getServers().length, 2);
});

test('probe states distinguish reachable latency, refused, and failed endpoints', async () => {
  const server = net.createServer(socket => socket.end());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const reachable = await probeTcp('127.0.0.1', server.address().port, 500);
    assert.equal(reachable.state, 'reachable');
    assert.ok(reachable.latencyMs >= 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  const temporary = net.createServer();
  await new Promise(resolve => temporary.listen(0, '127.0.0.1', resolve));
  const closedPort = temporary.address().port;
  await new Promise(resolve => temporary.close(resolve));
  const refused = await probeTcp('127.0.0.1', closedPort, 300);
  assert.equal(refused.state, 'refused');
  const failed = await probeTcp('203.0.113.1', 9, 30);
  assert.ok(['failed', 'refused'].includes(failed.state));
});

test('DnsRouter resolves through a custom lookup, probes stale entries, and sorts by (!proven, latency)', async () => {
  let now = 1_000_000;
  const latencies = { '10.0.0.1': 80, '10.0.0.2': 12, '10.0.0.3': 40 };
  const router = new DnsRouter({
    now: () => now,
    lookup: async () => ['10.0.0.1', '10.0.0.2', '10.0.0.3'],
    probe: async ip => ({ state: 'reachable', latencyMs: latencies[ip] }),
  });
  const ranked = await router.probeHost('api.example.test');
  assert.deepEqual(ranked.map(item => item.ip), ['10.0.0.2', '10.0.0.3', '10.0.0.1']);
  assert.ok(ranked.every(item => item.state === 'reachable' && item.proven === true));
  assert.equal(router.getState('api.example.test', '10.0.0.2').latencyMs, 12);
  assert.equal(router.isFresh(router.getState('api.example.test', '10.0.0.2'), now), true);
  assert.equal(router.needsCheck(router.getState('api.example.test', '10.0.0.2'), now), false);
  now += CHECK_EVERY;
  assert.equal(router.needsCheck(router.getState('api.example.test', '10.0.0.2'), now), true);
  now += FRESH_FOR;
  assert.equal(router.isFresh(router.getState('api.example.test', '10.0.0.2'), now), false);
});

test('feedback marks answered addresses as proven and rejected addresses as unproven', async () => {
  const router = new DnsRouter({
    lookup: async () => ['192.0.2.1', '192.0.2.2'],
    probe: async ip => ({ state: 'reachable', latencyMs: ip.endsWith('1') ? 5 : 20 }),
  });
  await router.probeHost('feedback.example');
  assert.deepEqual(router.sortAddresses('feedback.example', ['192.0.2.1', '192.0.2.2']), ['192.0.2.1', '192.0.2.2']);
  router.feedback('feedback.example', '192.0.2.1', false);
  assert.equal(router.getState('feedback.example', '192.0.2.1').proven, false);
  assert.deepEqual(router.sortAddresses('feedback.example', ['192.0.2.1', '192.0.2.2']), ['192.0.2.2', '192.0.2.1']);
  router.feedback('feedback.example', '192.0.2.1', true);
  assert.equal(router.getState('feedback.example', '192.0.2.1').proven, true);
  assert.equal(router.getState('feedback.example', '192.0.2.1').state, 'reachable');
  assert.throws(() => router.feedback('feedback.example', '192.0.2.1', 'yes'), /boolean/);
});

test('refused and failed probes enter exponential backoff capped at two hours', async () => {
  let now = 5_000_000;
  let result = { state: 'failed', error: 'ETIMEDOUT' };
  const router = new DnsRouter({
    now: () => now,
    lookup: async () => ['198.51.100.10'],
    probe: async () => result,
  });
  await router.probeHost('backoff.example');
  let state = router.getState('backoff.example', '198.51.100.10');
  assert.equal(state.state, 'failed');
  assert.equal(state.failures, 1);
  assert.equal(state.backoffMs, 20 * MINUTE);
  assert.equal(router.needsCheck(state, now + 19 * MINUTE), false);
  assert.equal(router.needsCheck(state, now + 20 * MINUTE), true);

  result = { state: 'refused', error: 'ECONNREFUSED' };
  for (let i = 0; i < 4; i++) await router.probeHost('backoff.example', { force: true });
  state = router.getState('backoff.example', '198.51.100.10');
  assert.equal(state.state, 'refused');
  assert.equal(state.failures, 5);
  assert.equal(state.backoffMs, FAIL_BACKOFF_MAX);
  assert.equal(state.nextCheckAt, now + FAIL_BACKOFF_MAX);
});

test('custom upstream DNS is stored and standalone sorting uses provided records', () => {
  const router = new DnsRouter({ upstreamDns: '9.9.9.9, 1.1.1.1' });
  assert.deepEqual(router.upstreamDns, ['9.9.9.9', '1.1.1.1']);
  router.setUpstreamDns(['8.8.4.4']);
  assert.deepEqual(router.upstreamDns, ['8.8.4.4']);
  const records = {
    '192.0.2.9': { proven: false, state: 'reachable', latencyMs: 1 },
    '192.0.2.8': { proven: true, state: 'reachable', latencyMs: 60 },
    '192.0.2.7': { proven: true, state: 'reachable', latencyMs: 10 },
  };
  assert.deepEqual(sortAddresses('sort.example', ['192.0.2.9', '192.0.2.8', '192.0.2.7'], records),
    ['192.0.2.7', '192.0.2.8', '192.0.2.9']);
  assert.equal(rankAddresses('sort.example', ['192.0.2.9', '192.0.2.7'], records)[0].ip, '192.0.2.7');
});
