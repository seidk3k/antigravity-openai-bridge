'use strict';

const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const CONFIG_FILE = 'upstream-proxy.json';

function parseProxyAuthorization(header) {
  if (typeof header !== 'string') return null;
  const match = /^\s*Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(header);
  if (!match) return null;
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  const index = decoded.indexOf(':');
  if (index < 0) return { scheme: 'Basic', username: decoded, password: '' };
  return { scheme: 'Basic', username: decoded.slice(0, index), password: decoded.slice(index + 1) };
}

function proxyAuthorizationHeader(username, password) {
  const user = username === undefined || username === null ? '' : String(username);
  const pass = password === undefined || password === null ? '' : String(password);
  return `Basic ${Buffer.from(`${user}:${pass}`, 'utf8').toString('base64')}`;
}

function decodeUserInfo(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function formatHostPort(hostname, port, protocol = 'http:') {
  const host = hostname.includes(':') && !hostname.startsWith('[') ? `[${hostname}]` : hostname;
  const defaultPort = protocol === 'https:' ? 443 : 80;
  return Number(port) === defaultPort ? host : `${host}:${port}`;
}

function formatUpstreamProxy(parsed, options = {}) {
  if (!parsed) return '';
  const protocol = parsed.protocol || 'http:';
  const host = formatHostPort(parsed.hostname || parsed.host, parsed.port, protocol);
  let auth = '';
  if (parsed.username || parsed.password) {
    if (options.redact) auth = '***@';
    else auth = `${encodeURIComponent(parsed.username || '')}:${encodeURIComponent(parsed.password || '')}@`;
  }
  return `${protocol}//${auth}${host}`;
}

function parseUpstreamProxy(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'object' && value.hostname && value.port) return value;
  if (typeof value !== 'string') throw new Error('Upstream proxy must be a string.');
  const original = value.trim();
  if (!original) return null;
  if (/[\x00-\x20\x7f]/.test(original)) throw new Error('Upstream proxy contains invalid characters.');
  const raw = /^[a-z][a-z0-9+.-]*:\/\//i.test(original) ? original : `http://${original}`;
  let url;
  try { url = new URL(raw); } catch { throw new Error('Invalid upstream proxy URL.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Upstream proxy must use HTTP or HTTPS.');
  if (!url.hostname) throw new Error('Upstream proxy host is required.');
  if (url.search || url.hash || (url.pathname && url.pathname !== '/')) {
    throw new Error('Upstream proxy URL must not contain a path, query, or fragment.');
  }
  const port = url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Upstream proxy port is invalid.');
  let hostname = url.hostname;
  if (hostname.startsWith('[') && hostname.endsWith(']')) hostname = hostname.slice(1, -1);
  if (!hostname || /[\s/\\@?#]/.test(hostname)) throw new Error('Upstream proxy host is invalid.');
  const username = decodeUserInfo(url.username || '');
  const password = decodeUserInfo(url.password || '');
  const authorization = url.username || url.password ? proxyAuthorizationHeader(username, password) : null;
  const parsed = {
    protocol: url.protocol,
    hostname,
    host: hostname.includes(':') ? `[${hostname}]` : hostname,
    port,
    username,
    password,
    auth: authorization,
    authorization,
    headers: authorization ? { 'Proxy-Authorization': authorization } : {},
  };
  parsed.url = formatUpstreamProxy(parsed);
  parsed.redacted = formatUpstreamProxy(parsed, { redact: true });
  return parsed;
}

function normalizeUpstreamProxy(value) {
  const parsed = parseUpstreamProxy(value);
  return parsed ? formatUpstreamProxy(parsed) : '';
}

function redactUpstreamProxy(value) {
  let parsed;
  try { parsed = parseUpstreamProxy(value); } catch { return ''; }
  return parsed ? formatUpstreamProxy(parsed, { redact: true }) : '';
}

function sanitizeUpstreamProxyForDisplay(value) {
  return redactUpstreamProxy(value);
}

function configFile(target) {
  const base = target || path.join(os.homedir(), '.antigravity-openai-bridge');
  return /\.json$/i.test(base) ? base : path.join(base, CONFIG_FILE);
}

function saveUpstreamProxy(target, value) {
  const parsed = parseUpstreamProxy(value);
  const normalized = parsed ? formatUpstreamProxy(parsed) : '';
  const file = configFile(target);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify({ schemaVersion: 1, upstreamProxy: normalized }, null, 2) + '\n',
      { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
  return normalized;
}

function readUpstreamProxy(target) {
  const file = configFile(target);
  if (!fs.existsSync(file)) return '';
  try {
    const document = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    const value = typeof document === 'string' ? document : document?.upstreamProxy;
    return normalizeUpstreamProxy(value);
  } catch {
    return '';
  }
}

function probeUpstreamProxy(value, options = {}) {
  return new Promise(resolve => {
    let parsed;
    try { parsed = parseUpstreamProxy(value); }
    catch (error) { resolve({ ok: false, reachable: false, error: error.message }); return; }
    if (!parsed) { resolve({ ok: false, reachable: false, error: 'Upstream proxy URL is required.' }); return; }
    const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 5000;
    const targetHost = typeof options.targetHost === 'string' && options.targetHost.trim() ? options.targetHost.trim() : 'example.com';
    const targetPort = Number.isInteger(options.targetPort) && options.targetPort > 0 && options.targetPort <= 65535 ? options.targetPort : 443;
    const trace = options.trace !== false;
    const startedAt = Date.now();
    let settled = false;
    let connected = false;
    let connectLatencyMs;
    let buffer = '';
    const socket = net.createConnection({ host: parsed.hostname, port: parsed.port });
    socket.setNoDelay(true);

    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve({
        ok: result.ok === true,
        reachable: result.reachable === true,
        latencyMs: connectLatencyMs !== undefined ? Date.now() - startedAt : result.latencyMs,
        connectLatencyMs,
        statusCode: result.statusCode,
        authenticated: Boolean(parsed.authorization),
        error: result.error,
      });
    };
    const timer = setTimeout(() => finish({
      ok: false, reachable: connected, latencyMs: Date.now() - startedAt,
      error: 'Upstream proxy probe timed out.',
    }), timeoutMs);
    timer.unref?.();

    socket.on('connect', () => {
      connected = true;
      connectLatencyMs = Date.now() - startedAt;
      if (!trace) { finish({ ok: true, reachable: true, statusCode: null }); return; }
      const authority = targetHost.includes(':') && !targetHost.startsWith('[') ? `[${targetHost}]:${targetPort}` : `${targetHost}:${targetPort}`;
      const lines = [
        `CONNECT ${authority} HTTP/1.1`,
        `Host: ${authority}`,
        'Proxy-Connection: Keep-Alive',
      ];
      if (parsed.authorization) lines.push(`Proxy-Authorization: ${parsed.authorization}`);
      socket.write(lines.join('\r\n') + '\r\n\r\n');
    });
    socket.on('data', chunk => {
      buffer += chunk.toString('latin1');
      if (buffer.length > 8192) buffer = buffer.slice(0, 8192);
      const lineEnd = buffer.indexOf('\r\n');
      if (lineEnd < 0) return;
      const statusLine = buffer.slice(0, lineEnd);
      const match = /^HTTP\/\d(?:\.\d)?\s+(\d{3})(?:\s+(.*))?$/i.exec(statusLine);
      if (!match) return;
      const statusCode = Number(match[1]);
      if (statusCode >= 200 && statusCode < 300) {
        finish({ ok: true, reachable: true, statusCode });
      } else if (statusCode === 407) {
        finish({ ok: false, reachable: true, statusCode, error: 'Upstream proxy authentication required.' });
      } else {
        finish({ ok: false, reachable: true, statusCode, error: `Upstream proxy returned HTTP ${statusCode}.` });
      }
    });
    socket.on('error', error => finish({
      ok: false, reachable: connected, latencyMs: Date.now() - startedAt,
      error: error.code || error.message,
    }));
    socket.on('close', () => {
      if (!settled) finish({ ok: false, reachable: connected, latencyMs: Date.now() - startedAt, error: 'Upstream proxy closed the connection.' });
    });
  });
}

function traceUpstreamProxy(value, options = {}) {
  return probeUpstreamProxy(value, options);
}

function probeSavedUpstreamProxy(target, options = {}) {
  return probeUpstreamProxy(readUpstreamProxy(target), options);
}

module.exports = {
  CONFIG_FILE,
  parseUpstreamProxy,
  normalizeUpstreamProxy,
  formatUpstreamProxy,
  redactUpstreamProxy,
  sanitizeUpstreamProxyForDisplay,
  proxyAuthorizationHeader,
  parseProxyAuthorization,
  saveUpstreamProxy,
  readUpstreamProxy,
  probeUpstreamProxy,
  traceUpstreamProxy,
  probeSavedUpstreamProxy,
};
