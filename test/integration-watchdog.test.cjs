'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { IntegrationWatchdog, fingerprintOf, DEFAULT_INTERVAL_MS } = require('../src/core/integration-watchdog.cjs');
const patcher = require('../src/core/patcher.cjs');

function makeInspection(state, overrides = {}) {
  return {
    state,
    status: state,
    version: '2.41.1',
    bridgeVersion: state === patcher.STATES.CURRENT ? patcher.RUNTIME_VERSION : null,
    installed: state === patcher.STATES.CURRENT || state === patcher.STATES.UPGRADABLE || state === patcher.STATES.REPLACED,
    supported: state !== patcher.STATES.UNSUPPORTED && state !== patcher.STATES.UNREADABLE,
    sha256: state === patcher.STATES.CURRENT ? 'runtime-sha' : 'original-sha',
    backupChain: [],
    ...overrides,
  };
}

function fakeTimer() {
  const intervals = [];
  const cleared = [];
  return {
    intervals, cleared,
    setInterval: (fn, ms) => { const handle = { fn, ms, unref() { this.unrefed = true; } }; intervals.push(handle); return handle; },
    clearInterval: handle => cleared.push(handle),
  };
}

test('watchdog start, stop and configure manage one timer and report status', () => {
  const timer = fakeTimer();
  const events = [];
  const watchdog = new IntegrationWatchdog({
    installDir: 'C:\\Antigravity',
    autoUpdate: true,
    intervalMs: 5000,
    setInterval: timer.setInterval,
    clearInterval: timer.clearInterval,
    onEvent: event => events.push(event),
    inspect: () => makeInspection(patcher.STATES.CURRENT),
  });
  assert.equal(watchdog.started, false);
  const started = watchdog.start();
  assert.equal(started.running, true);
  assert.equal(timer.intervals.length, 1);
  assert.equal(timer.intervals[0].ms, 5000);
  assert.equal(timer.intervals[0].unrefed, true);
  watchdog.start();
  assert.equal(timer.intervals.length, 1);
  watchdog.configure({ autoUpdate: false });
  assert.equal(watchdog.autoUpdate, false);
  const configured = watchdog.configure({ intervalMs: 30000 });
  assert.equal(configured.intervalMs, 30000);
  assert.equal(timer.cleared.length, 1);
  assert.equal(timer.intervals.length, 2);
  assert.equal(timer.intervals[1].ms, 30000);
  timer.intervals[1].fn();
  assert.equal(watchdog.pollCount, 1);
  assert.equal(events.length, 0);
  watchdog.stop();
  assert.equal(watchdog.started, false);
  assert.equal(timer.cleared.length, 2);
  assert.equal(DEFAULT_INTERVAL_MS, 15000);
  assert.equal(fingerprintOf(makeInspection(patcher.STATES.CURRENT)), '2.41.1:runtime-sha');
  assert.match(fingerprintOf(makeInspection(patcher.STATES.UNREADABLE, { error: 'Invalid ASAR' })), /^unreadable:Invalid ASAR/);
});

test('watchdog automatically reapplies after host update when application is closed', () => {
  const events = [];
  let inspection = makeInspection(patcher.STATES.REPLACED);
  let reapplyCalls = 0;
  const watchdog = new IntegrationWatchdog({
    installDir: 'C:\\Antigravity',
    autoUpdate: true,
    inspect: () => inspection,
    runningCheck: () => false,
    reapply: (directory, options) => {
      reapplyCalls++;
      assert.equal(directory, 'C:\\Antigravity');
      assert.equal(typeof options.runningCheck, 'function');
      inspection = makeInspection(patcher.STATES.CURRENT);
      return {
        reapplied: true,
        inspection,
        receipt: { backupDir: 'C:\\Antigravity\\resources\\openai-bridge-backup-1', installedSha256: 'runtime-sha' },
        plan: { directory: 'C:\\stage' },
      };
    },
    onEvent: event => events.push(event),
  });
  const first = watchdog.pollNow();
  assert.equal(first.action, 'reapplied');
  assert.equal(first.state, patcher.STATES.CURRENT);
  assert.equal(reapplyCalls, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'reapplied');
  assert.equal(events[0].previousState, patcher.STATES.REPLACED);
  assert.equal(events[0].version, '2.41.1');
  assert.equal(events[0].bridgeVersion, patcher.RUNTIME_VERSION);
  assert.equal('inspection' in events[0], false);
  assert.equal('receipt' in events[0], false);
  assert.equal('plan' in events[0], false);
  const second = watchdog.pollNow();
  assert.equal(second.action, 'none');
  assert.equal(reapplyCalls, 1);
  assert.equal(events.length, 1);
});

test('watchdog defers while Antigravity runs, then reapplies once it closes', () => {
  const events = [];
  let running = true;
  let inspection = makeInspection(patcher.STATES.REPLACED);
  let reapplyCalls = 0;
  const watchdog = new IntegrationWatchdog({
    installDir: 'C:\\Antigravity',
    autoUpdate: true,
    inspect: () => inspection,
    runningCheck: () => running,
    reapply: () => {
      reapplyCalls++;
      inspection = makeInspection(patcher.STATES.CURRENT);
      return { reapplied: true, inspection };
    },
    onEvent: event => events.push(event),
  });
  const deferred = watchdog.pollNow();
  assert.equal(deferred.action, 'deferred');
  assert.equal(reapplyCalls, 0);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'update-detected');
  assert.equal(events[0].running, true);
  assert.equal(events[0].requiresAction, true);
  const suppressed = watchdog.pollNow();
  assert.equal(suppressed.action, 'suppressed');
  assert.equal(events.length, 1);
  running = false;
  const applied = watchdog.pollNow();
  assert.equal(applied.action, 'reapplied');
  assert.equal(reapplyCalls, 1);
  assert.equal(events.length, 2);
  assert.equal(events[1].type, 'reapplied');
});

test('watchdog notifies without automatic changes when auto-update is disabled', () => {
  const events = [];
  let reapplyCalls = 0;
  const watchdog = new IntegrationWatchdog({
    installDir: 'C:\\Antigravity',
    autoUpdate: false,
    inspect: () => makeInspection(patcher.STATES.UPGRADABLE, { bridgeVersion: '0.1.8' }),
    runningCheck: () => false,
    reapply: () => { reapplyCalls++; return { reapplied: true, inspection: makeInspection(patcher.STATES.CURRENT) }; },
    onEvent: event => events.push(event),
  });
  const result = watchdog.pollNow();
  assert.equal(result.action, 'notified');
  assert.equal(result.event.type, 'update-detected');
  assert.equal(result.event.requiresAction, true);
  assert.equal(reapplyCalls, 0);
  watchdog.pollNow();
  assert.equal(events.length, 1);
});

test('watchdog reports lock failures once and retries after backoff', () => {
  const events = [];
  let now = 0;
  let inspection = makeInspection(patcher.STATES.REPLACED);
  let reapplyCalls = 0;
  const watchdog = new IntegrationWatchdog({
    installDir: 'C:\\Antigravity',
    autoUpdate: true,
    retryDelayMs: 60000,
    now: () => now,
    inspect: () => inspection,
    runningCheck: () => false,
    reapply: () => {
      reapplyCalls++;
      if (reapplyCalls === 1) {
        const error = new Error('Replacing Antigravity app.asar is locked or access was denied (EBUSY). Close Antigravity completely, including the tray icon, and retry.');
        error.code = 'EBUSY';
        error.lockFailure = true;
        throw error;
      }
      inspection = makeInspection(patcher.STATES.CURRENT);
      return { reapplied: true, inspection };
    },
    onEvent: event => events.push(event),
  });
  const failed = watchdog.pollNow();
  assert.equal(failed.action, 'error');
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'error');
  assert.equal(events[0].code, 'EBUSY');
  assert.equal(events[0].lockFailure, true);
  assert.match(events[0].message, /Close Antigravity/);

  now = 30000;
  const waiting = watchdog.pollNow();
  assert.equal(waiting.action, 'retry-wait');
  assert.equal(reapplyCalls, 1);
  assert.equal(events.length, 1);

  now = 61000;
  const retried = watchdog.pollNow();
  assert.equal(retried.action, 'reapplied');
  assert.equal(reapplyCalls, 2);
  assert.equal(events.length, 2);
  assert.equal(events[1].type, 'reapplied');
});

test('watchdog emits one warning for unreadable or unsupported archives and observes recovery', () => {
  const events = [];
  let inspection = makeInspection(patcher.STATES.UNREADABLE, { error: 'Invalid ASAR archive.', sha256: null });
  let reapplyCalls = 0;
  const watchdog = new IntegrationWatchdog({
    installDir: 'C:\\Antigravity',
    autoUpdate: true,
    inspect: () => inspection,
    runningCheck: () => false,
    reapply: () => { reapplyCalls++; return { reapplied: true, inspection: makeInspection(patcher.STATES.CURRENT) }; },
    onEvent: event => events.push(event),
  });
  const first = watchdog.pollNow();
  assert.equal(first.action, 'notified');
  assert.equal(first.event.type, 'warning');
  assert.equal(first.event.state, patcher.STATES.UNREADABLE);
  assert.match(first.event.message, /Invalid ASAR/);
  const second = watchdog.pollNow();
  assert.equal(second.action, 'suppressed');
  assert.equal(events.length, 1);
  assert.equal(reapplyCalls, 0);

  inspection = makeInspection(patcher.STATES.CURRENT);
  const recovered = watchdog.pollNow();
  assert.equal(recovered.action, 'observed');
  assert.equal(recovered.event.type, 'current');
  assert.equal(recovered.event.state, patcher.STATES.CURRENT);
  assert.equal(events.length, 2);
  assert.equal(reapplyCalls, 0);
});

test('watchdog handles a missing installation without spamming and ignores listener errors', () => {
  let discoverCalls = 0;
  const watchdog = new IntegrationWatchdog({
    discover: () => { discoverCalls++; return ''; },
    autoUpdate: true,
    inspect: () => { throw new Error('should not inspect'); },
    reapply: () => { throw new Error('should not reapply'); },
    onEvent: () => { throw new Error('listener failed'); },
  });
  const result = watchdog.pollNow();
  assert.equal(result.state, null);
  assert.equal(result.action, 'no-install');
  assert.equal(discoverCalls, 1);
  assert.equal(watchdog.pollNow().action, 'no-install');
  assert.equal(discoverCalls, 2);
});
