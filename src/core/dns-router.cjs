'use strict';

const dns = require('node:dns');
const net = require('node:net');

const MINUTE = 60 * 1000;
const FRESH_FOR = 25 * MINUTE;
const CHECK_EVERY = 10 * MINUTE;
const FAIL_BACKOFF_START = 20 * MINUTE;
const FAIL_BACKOFF_MIN = FAIL_BACKOFF_START;
const FAIL_BACKOFF_MAX = 2 * 60 * MINUTE;
const DEFAULT_PORT = 443;
const DEFAULT_TIMEOUT_MS = 3000;
const PROBE_STATES = Object.freeze(['reachable', 'refused', 'failed']);

function normalizeDnsServers(value) {
  if (value === undefined || value === null || value === '') return [];
  let items;
  if (Array.isArray(value)) items = value;
  else if (typeof value === 'string') items = value.split(/[\s,;]+/);
  else throw new Error('DNS servers must be a list or comma-separated string.');
  const result = [];
  for (const item of items) {
    const text = String(item ?? '').trim();
    if (!text) continue;
    let address = text;
    let port;
    if (text.startsWith('[')) {
      const close = text.indexOf(']');
      if (close < 0) throw new Error(`Invalid DNS server: ${text}`);
      address = text.slice(1, close);
      const rest = text.slice(close + 1);
      if (rest) {
        if (!/^:\d{1,5}$/.test(rest)) throw new Error(`Invalid DNS server: ${text}`);
        port = Number(rest.slice(1));
      }
    } else if (net.isIPv4(text)) {
      address = text;
    } else {
      const colon = text.lastIndexOf(':');
      if (colon > 0 && text.indexOf(':') === colon) {
        address = text.slice(0, colon);
        const portText = text.slice(colon + 1);
        if (!/^\d{1,5}$/.test(portText)) throw new Error(`Invalid DNS server: ${text}`);
        port = Number(portText);
      }
    }
    if (net.isIP(address) === 0) throw new Error(`Invalid DNS server: ${text}`);
    if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error(`Invalid DNS server: ${text}`);
    const normalized = port === undefined ? address : (net.isIPv6(address) ? `[${address}]:${port}` : `${address}:${port}`);
    if (!result.includes(normalized)) result.push(normalized);
  }
  return result;
}

function createDnsResolver(servers) {
  const normalized = normalizeDnsServers(servers);
  if (!normalized.length) return null;
  const resolver = new dns.promises.Resolver({ timeout: DEFAULT_TIMEOUT_MS, tries: 1 });
  resolver.setServers(normalized);
  return resolver;
}

function failBackoff(failures) {
  const count = Math.max(1, Number.isFinite(failures) ? Math.floor(failures) : 1);
  return Math.min(FAIL_BACKOFF_START * (2 ** (count - 1)), FAIL_BACKOFF_MAX);
}

function probeTcp(ip, port = DEFAULT_PORT, timeoutMs = DEFAULT_TIMEOUT_MS, options = {}) {
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const startedAt = now();
  return new Promise(resolve => {
    let settled = false;
    const socket = net.createConnection({ host: ip, port });
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ state: 'failed', status: 'failed', error: 'ETIMEDOUT' }),
      Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS);
    timer.unref?.();
    socket.setNoDelay(true);
    socket.once('connect', () => finish({
      state: 'reachable', status: 'reachable', answered: true,
      latencyMs: Math.max(0, now() - startedAt),
    }));
    socket.once('error', error => {
      const refused = error.code === 'ECONNREFUSED';
      finish({
        state: refused ? 'refused' : 'failed',
        status: refused ? 'refused' : 'failed',
        error: error.code || error.message,
      });
    });
  });
}

function probeAddress(ip, port = DEFAULT_PORT, timeoutMs = DEFAULT_TIMEOUT_MS, options = {}) {
  return probeTcp(ip, port, timeoutMs, options);
}

function probeEndpoint(hostOrIp, port = DEFAULT_PORT, timeoutMs = DEFAULT_TIMEOUT_MS, options = {}) {
  return probeTcp(hostOrIp, port, timeoutMs, options);
}

function latencyOf(record) {
  return record && record.state === 'reachable' && Number.isFinite(record.latencyMs)
    ? record.latencyMs : Number.POSITIVE_INFINITY;
}

function compareRecords(a, b) {
  const provenA = a?.proven === true ? 0 : 1;
  const provenB = b?.proven === true ? 0 : 1;
  if (provenA !== provenB) return provenA - provenB;
  const latencyDiff = latencyOf(a) - latencyOf(b);
  if (latencyDiff !== 0 && !Number.isNaN(latencyDiff)) return latencyDiff;
  const ipA = String(a?.ip || '');
  const ipB = String(b?.ip || '');
  return ipA.localeCompare(ipB);
}

class DnsRouter {
  constructor(options = {}) {
    this.now = typeof options.now === 'function' ? options.now : Date.now;
    this.timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
    this.port = Number.isInteger(options.port) && options.port > 0 && options.port <= 65535 ? options.port : DEFAULT_PORT;
    this.probeFn = typeof options.probe === 'function' ? options.probe : probeTcp;
    this.lookupFn = typeof options.lookup === 'function' ? options.lookup : null;
    this.table = new Map();
    this._resolver = null;
    this._resolverServers = [];
    this.setUpstreamDns(options.upstreamDns ?? options.dnsServers ?? options.dns ?? []);
  }

  setUpstreamDns(servers) {
    const normalized = normalizeDnsServers(servers);
    this._resolverServers = normalized;
    this._resolver = normalized.length ? createDnsResolver(normalized) : null;
    return this;
  }

  get upstreamDns() {
    return [...this._resolverServers];
  }

  _hostKey(host) {
    return String(host || '').trim().toLowerCase();
  }

  _recordsFor(host) {
    const key = this._hostKey(host);
    if (!this.table.has(key)) this.table.set(key, new Map());
    return this.table.get(key);
  }

  getState(host, ip) {
    const record = this._recordsFor(host).get(ip);
    return record ? { ...record } : null;
  }

  states(host) {
    if (host !== undefined) {
      return [...this._recordsFor(host).values()].map(record => ({ ...record }));
    }
    const result = [];
    for (const [hostKey, records] of this.table) {
      for (const record of records.values()) result.push({ ...record, host: hostKey });
    }
    return result;
  }

  isFresh(record, now = this.now()) {
    return Boolean(record && Number.isFinite(record.checkedAt) && now - record.checkedAt < FRESH_FOR &&
      record.state === 'reachable');
  }

  needsCheck(record, now = this.now()) {
    if (!record || !Number.isFinite(record.checkedAt)) return true;
    if (record.state === 'reachable') return now - record.checkedAt >= CHECK_EVERY;
    const nextCheckAt = Number.isFinite(record.nextCheckAt)
      ? record.nextCheckAt
      : record.checkedAt + failBackoff(record.failures || 1);
    return now >= nextCheckAt;
  }

  _storeProbe(host, ip, result, now) {
    const records = this._recordsFor(host);
    const previous = records.get(ip) || {
      host: this._hostKey(host), ip, state: 'failed', status: 'failed', latencyMs: undefined,
      checkedAt: 0, failures: 0, proven: false, backoffMs: 0, nextCheckAt: 0,
    };
    const record = { ...previous, host: this._hostKey(host), ip, checkedAt: now };
    if (result.state === 'reachable') {
      record.state = 'reachable';
      record.status = 'reachable';
      record.latencyMs = Number.isFinite(result.latencyMs) ? result.latencyMs : 0;
      record.failures = 0;
      record.backoffMs = 0;
      record.proven = true;
      record.lastSuccessAt = now;
      record.lastError = undefined;
      record.nextCheckAt = now + CHECK_EVERY;
      record.expiresAt = now + FRESH_FOR;
    } else {
      const state = result.state === 'refused' ? 'refused' : 'failed';
      record.state = state;
      record.status = state;
      record.latencyMs = undefined;
      record.failures = (previous.failures || 0) + 1;
      record.backoffMs = failBackoff(record.failures);
      record.proven = false;
      record.lastFailureAt = now;
      record.lastError = result.error;
      record.nextCheckAt = now + record.backoffMs;
      record.expiresAt = record.nextCheckAt;
    }
    records.set(ip, record);
    return record;
  }

  async probe(host, ip, options = {}) {
    const port = Number.isInteger(options.port) ? options.port : this.port;
    const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : this.timeoutMs;
    const result = await this.probeFn(ip, port, timeoutMs, { now: this.now });
    return this._storeProbe(host, ip, result, this.now());
  }

  async probeHost(host, options = {}) {
    const key = this._hostKey(host);
    if (!key) throw new Error('A hostname or IP address is required.');
    let addresses;
    if (Array.isArray(options.addresses)) addresses = options.addresses.map(item => typeof item === 'string' ? item : item?.address).filter(Boolean);
    else addresses = await this.resolve(key, options);
    const now = this.now();
    const records = this._recordsFor(key);
    const pending = [];
    for (const ip of addresses) {
      const record = records.get(ip);
      if (options.force === true || this.needsCheck(record, now)) pending.push(this.probe(key, ip, options).catch(() => null));
    }
    if (pending.length) await Promise.all(pending);
    return this.rankAddresses(key, addresses);
  }

  rankAddresses(host, addresses = []) {
    const key = this._hostKey(host);
    const records = this._recordsFor(key);
    const seen = new Set();
    const result = [];
    for (const item of addresses) {
      const ip = typeof item === 'string' ? item : item?.ip || item?.address;
      if (!ip || seen.has(ip)) continue;
      seen.add(ip);
      const existing = item && typeof item === 'object' ? item : {};
      const record = records.get(ip);
      result.push({
        ip,
        address: ip,
        host: key,
        state: record?.state || existing.state || 'unknown',
        status: record?.status || existing.status || 'unknown',
        proven: record ? record.proven === true : existing.proven === true,
        latencyMs: record && Number.isFinite(record.latencyMs) ? record.latencyMs : existing.latencyMs,
        failures: record?.failures || 0,
        checkedAt: record?.checkedAt,
        nextCheckAt: record?.nextCheckAt,
      });
    }
    return result.sort(compareRecords);
  }

  sortAddresses(host, addresses = []) {
    return this.rankAddresses(host, addresses).map(item => item.ip);
  }

  feedback(host, ip, answered) {
    const key = this._hostKey(host);
    if (!key) throw new Error('A hostname is required.');
    if (typeof ip !== 'string' || !ip.trim()) throw new Error('An IP address is required.');
    if (typeof answered !== 'boolean') throw new Error('Feedback answered must be a boolean.');
    const now = this.now();
    const records = this._recordsFor(key);
    const previous = records.get(ip) || {
      host: key, ip, state: answered ? 'reachable' : 'failed', status: answered ? 'reachable' : 'failed',
      latencyMs: undefined, checkedAt: now, failures: 0, proven: false, backoffMs: 0, nextCheckAt: now,
    };
    const record = { ...previous, host: key, ip, lastFeedbackAt: now, answered };
    if (answered) {
      record.proven = true;
      record.state = 'reachable';
      record.status = 'reachable';
      record.failures = 0;
      record.backoffMs = 0;
      record.lastSuccessAt = now;
      record.checkedAt = now;
      record.nextCheckAt = now + CHECK_EVERY;
      record.expiresAt = now + FRESH_FOR;
      record.rejections = 0;
      record.lastError = undefined;
    } else {
      record.proven = false;
      record.rejected = true;
      record.rejections = (previous.rejections || 0) + 1;
      record.lastFailureAt = now;
      record.checkedAt = now;
      // A refused answer makes the address unproven but does not fabricate latency.
    }
    records.set(ip, record);
    return { ...record };
  }

  async resolve(host, options = {}) {
    const key = this._hostKey(host);
    if (net.isIP(key)) return [key];
    if (this.lookupFn) {
      const found = await this.lookupFn(key, options);
      return (Array.isArray(found) ? found : [found]).map(item => typeof item === 'string' ? item : item?.address).filter(Boolean);
    }
    if (this._resolver) {
      const addresses = [];
      const family = options.family;
      const queries = [];
      if (family !== 6) queries.push(this._resolver.resolve4(key).catch(() => []));
      if (family !== 4) queries.push(this._resolver.resolve6(key).catch(() => []));
      const results = await Promise.all(queries);
      for (const list of results) for (const address of list) if (!addresses.includes(address)) addresses.push(address);
      return addresses;
    }
    const found = await dns.promises.lookup(key, { all: true, verbatim: true, family: options.family });
    const addresses = [];
    for (const item of found) if (item?.address && !addresses.includes(item.address)) addresses.push(item.address);
    return addresses;
  }

  clear(host) {
    if (host === undefined) this.table.clear();
    else this.table.delete(this._hostKey(host));
  }
}

function sortAddresses(host, addresses, records) {
  if (records instanceof DnsRouter) return records.sortAddresses(host, addresses);
  const router = new DnsRouter();
  if (records && typeof records === 'object') {
    for (const [ip, record] of Object.entries(records)) {
      router._recordsFor(host).set(ip, { host: router._hostKey(host), ip, proven: false, ...record });
    }
  }
  return router.sortAddresses(host, addresses);
}

function rankAddresses(host, addresses, records) {
  if (records instanceof DnsRouter) return records.rankAddresses(host, addresses);
  const router = new DnsRouter();
  if (records && typeof records === 'object') {
    for (const [ip, record] of Object.entries(records)) {
      router._recordsFor(host).set(ip, { host: router._hostKey(host), ip, proven: false, ...record });
    }
  }
  return router.rankAddresses(host, addresses);
}

function createDnsRouter(options) {
  return new DnsRouter(options);
}

module.exports = {
  FRESH_FOR,
  CHECK_EVERY,
  FAIL_BACKOFF_START,
  FAIL_BACKOFF_MIN,
  FAIL_BACKOFF_MAX,
  DEFAULT_PORT,
  DEFAULT_TIMEOUT_MS,
  PROBE_STATES,
  DnsRouter,
  createDnsRouter,
  normalizeDnsServers,
  createDnsResolver,
  failBackoff,
  probeTcp,
  probeAddress,
  probeEndpoint,
  sortAddresses,
  rankAddresses,
  compareRecords,
};
