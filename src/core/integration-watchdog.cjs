'use strict';

const patcher = require('./patcher.cjs');

const DEFAULT_INTERVAL_MS = 15000;
const DEFAULT_RETRY_DELAY_MS = 60000;
const REAPPLY_STATES = new Set([patcher.STATES.REPLACED, patcher.STATES.UPGRADABLE]);

function fingerprintOf(info) {
  if (!info || info.state === patcher.STATES.UNREADABLE) return `unreadable:${info?.error || ''}`;
  return `${info.version || ''}:${info.sha256 || ''}`;
}

class IntegrationWatchdog {
  constructor({
    installDir = '',
    intervalMs = DEFAULT_INTERVAL_MS,
    autoUpdate = false,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
    discover = () => patcher.discoverInstall(),
    inspect = directory => patcher.inspect(directory, { tolerant: true }),
    reapply = (directory, options) => patcher.reapply(directory, options),
    runningCheck = () => {
      try { return patcher.isAntigravityRunning(); }
      catch { return false; }
    },
    onEvent = () => {},
    setInterval: setIntervalFn = (fn, ms) => setInterval(fn, ms),
    clearInterval: clearIntervalFn = timer => clearInterval(timer),
    now = () => Date.now(),
    configDir,
  } = {}) {
    this.installDir = typeof installDir === 'string' ? installDir : '';
    const parsedInterval = Number(intervalMs);
    this.intervalMs = Number.isFinite(parsedInterval) && parsedInterval >= 1000 ? Math.floor(parsedInterval) : DEFAULT_INTERVAL_MS;
    this.autoUpdate = autoUpdate === true;
    this.retryDelayMs = Number.isFinite(retryDelayMs) && retryDelayMs >= 0 ? retryDelayMs : DEFAULT_RETRY_DELAY_MS;
    this.discover = discover;
    this.inspect = inspect;
    this.reapply = reapply;
    this.runningCheck = runningCheck;
    this.onEvent = typeof onEvent === 'function' ? onEvent : () => {};
    this.setInterval = setIntervalFn;
    this.clearInterval = clearIntervalFn;
    this.now = now;
    this.configDir = configDir;
    this.timer = null;
    this.polling = false;
    this.lastFingerprint = null;
    this.lastState = null;
    this.lastKey = null;
    this.lastEvent = null;
    this.lastAttempt = null;
    this.lastPollAt = null;
    this.pollCount = 0;
    this._boundPoll = () => {
      try { this.pollNow(); }
      catch (error) { this._emit({ type: 'error', state: this.lastState || 'unknown', message: error?.message || 'Watchdog poll failed.' }); }
    };
  }

  get started() {
    return this.timer !== null;
  }

  configure({ installDir, autoUpdate, intervalMs } = {}) {
    if (installDir !== undefined) this.installDir = typeof installDir === 'string' ? installDir : '';
    if (autoUpdate !== undefined) this.autoUpdate = autoUpdate === true;
    if (intervalMs !== undefined) {
      const parsed = Number(intervalMs);
      if (Number.isFinite(parsed) && parsed >= 1000) {
        this.intervalMs = Math.floor(parsed);
        if (this.started) { this.stop(); this.start(); }
      }
    }
    return this.status();
  }

  start() {
    if (this.started) return this.status();
    this.timer = this.setInterval(this._boundPoll, this.intervalMs);
    if (this.timer && typeof this.timer.unref === 'function') this.timer.unref();
    return this.status();
  }

  stop() {
    if (this.timer !== null) this.clearInterval(this.timer);
    this.timer = null;
    return this.status();
  }

  status() {
    return {
      enabled: this.autoUpdate,
      running: this.started,
      autoUpdate: this.autoUpdate,
      intervalMs: this.intervalMs,
      installDir: this.installDir || '',
      state: this.lastState,
      polling: this.polling,
      pollCount: this.pollCount,
      lastPollAt: this.lastPollAt,
      lastEvent: this.lastEvent,
    };
  }

  resetDetection() {
    this.lastFingerprint = null;
    this.lastState = null;
    this.lastKey = null;
    this.lastAttempt = null;
  }

  _emit(event) {
    const payload = { ...event, at: new Date(this.now()).toISOString() };
    delete payload.inspection;
    delete payload.receipt;
    delete payload.plan;
    this.lastEvent = payload;
    try { this.onEvent(payload); }
    catch { /* Listener failures must never stop the watchdog. */ }
    return payload;
  }

  pollNow() {
    if (this.polling) return { skipped: true, state: this.lastState };
    this.polling = true;
    this.pollCount++;
    try {
      const directory = this.installDir || this.discover();
      if (!directory) {
        this.lastPollAt = this.now();
        return { state: null, changed: false, action: 'no-install', event: null };
      }
      let info;
      try { info = this.inspect(directory); }
      catch (error) {
        info = { state: patcher.STATES.UNREADABLE, error: error?.message || String(error), root: directory };
      }
      const fingerprint = fingerprintOf(info);
      const previousFingerprint = this.lastFingerprint;
      const previousState = this.lastState;
      const changed = previousFingerprint !== null && previousFingerprint !== fingerprint;
      const first = previousFingerprint === null;
      this.lastFingerprint = fingerprint;
      this.lastState = info.state;
      this.lastPollAt = this.now();
      const key = `${fingerprint}|${info.state}`;
      const base = { state: info.state, changed, first, action: 'none', event: null, inspection: info };
      const emitOnce = (event, action) => {
        if (this.lastKey === key) return { ...base, action: 'suppressed' };
        this.lastKey = key;
        const payload = this._emit({ ...event, state: event.state || info.state, version: info.version || null, changed });
        return { ...base, action: action || 'notified', event: payload };
      };

      if (info.state === patcher.STATES.CURRENT) {
        this.lastAttempt = null;
        if (changed && previousState && previousState !== patcher.STATES.CURRENT) {
          const payload = this._emit({ type: 'current', state: info.state, version: info.version || null, bridgeVersion: info.bridgeVersion || null, changed });
          this.lastKey = key;
          return { ...base, action: 'observed', event: payload };
        }
        this.lastKey = key;
        return base;
      }

      if (info.state === patcher.STATES.UNSUPPORTED || info.state === patcher.STATES.UNREADABLE) {
        const result = emitOnce({ type: 'warning', state: info.state, message: info.error || 'Application layout is not supported.' }, 'notified');
        return result;
      }

      const needsReapply = REAPPLY_STATES.has(info.state);

      if (!needsReapply) {
        if (changed && previousState && previousState !== info.state) {
          return emitOnce({ type: 'state-changed', state: info.state, previousState }, 'observed');
        }
        return base;
      }

      if (!this.autoUpdate) {
        return emitOnce({ type: 'update-detected', state: info.state, requiresAction: true, running: null }, 'notified');
      }

      let running = false;
      try { running = Boolean(this.runningCheck()); }
      catch (error) {
        const payload = this._emit({ type: 'error', state: info.state, version: info.version || null, message: error?.message || 'Could not check whether Antigravity is running.' });
        this.lastKey = key;
        return { ...base, action: 'error', event: payload };
      }
      if (running) {
        this.lastAttempt = null;
        return emitOnce({ type: 'update-detected', state: info.state, requiresAction: true, running: true }, 'deferred');
      }

      const now = this.now();
      if (this.lastAttempt && this.lastAttempt.key === key && this.retryDelayMs > 0 && now - this.lastAttempt.at < this.retryDelayMs) {
        return { ...base, action: 'retry-wait' };
      }
      try {
        const result = this.reapply(directory, { runningCheck: this.runningCheck });
        const after = result?.inspection || this.inspect(directory);
        this.lastFingerprint = fingerprintOf(after);
        this.lastState = after.state || patcher.STATES.CURRENT;
        this.lastAttempt = null;
        this.lastKey = `${this.lastFingerprint}|${this.lastState}`;
        const payload = this._emit({
          type: 'reapplied',
          state: after.state || patcher.STATES.CURRENT,
          previousState: info.state,
          version: info.version || after.version || null,
          bridgeVersion: after.bridgeVersion || null,
          changed,
        });
        return { ...base, state: this.lastState, action: 'reapplied', event: payload, inspection: after, result };
      } catch (error) {
        this.lastAttempt = { key, at: now };
        const payload = this._emit({
          type: 'error',
          state: info.state,
          version: info.version || null,
          message: error?.message || 'Automatic integration reapply failed.',
          code: error?.code || null,
          lockFailure: error?.lockFailure === true,
          requiresAction: true,
        });
        this.lastKey = key;
        return { ...base, action: 'error', event: payload, error };
      }
    } finally {
      this.polling = false;
    }
  }
}

module.exports = { IntegrationWatchdog, fingerprintOf, DEFAULT_INTERVAL_MS, DEFAULT_RETRY_DELAY_MS, REAPPLY_STATES };
