'use strict';

const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { parseUpstreamProxy, redactUpstreamProxy } = require('./upstream-proxy.cjs');

const HOST = '127.0.0.1';
const DEFAULT_PORT = 53129;
const FALLBACK_PORTS = Object.freeze([43129, 44129, 45129, 46129, 47129, 48129]);
const SLOT_FILE = 'proxy_port';
const DEFAULT_CONFIG_DIR = path.join(os.homedir(), '.antigravity-openai-bridge');

function formatHostPort(host, port) {
  const formatted = String(host).includes(':') && !String(host).startsWith('[') ? `[${host}]` : String(host);
  return `${formatted}:${port}`;
}

function parseHostPort(authority, defaultPort) {
  if (typeof authority !== 'string') return null;
  const value = authority.trim();
  if (!value || /[\s\x00-\x1f\x7f]/.test(value)) return null;
  let host;
  let portText;
  if (value.startsWith('[')) {
    const close = value.indexOf(']');
    if (close < 0) return null;
    host = value.slice(1, close);
    if (!net.isIPv6(host)) return null;
    const rest = value.slice(close + 1);
    if (!rest) {
      if (defaultPort === undefined) return null;
      portText = String(defaultPort);
    } else {
      if (!rest.startsWith(':')) return null;
      portText = rest.slice(1);
    }
  } else {
    const colon = value.lastIndexOf(':');
    if (colon < 0) {
      if (defaultPort === undefined) return null;
      host = value;
      portText = String(defaultPort);
    } else {
      if (value.indexOf(':') !== colon) return null;
      host = value.slice(0, colon);
      portText = value.slice(colon + 1);
    }
    if (!host || /[\[\]/\\@?#]/.test(host)) return null;
  }
  if (!host || /[\s/\\@?#]/.test(host)) return null;
  if (!/^\d{1,5}$/.test(portText)) return null;
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port, authority: formatHostPort(host, port) };
}

function parseConnectTarget(value) {
  if (Buffer.isBuffer(value)) value = value.toString('latin1');
  if (typeof value !== 'string') return null;
  const firstLine = value.split(/\r?\n/, 1)[0].trim();
  if (!firstLine) return null;
  const parts = firstLine.split(/\s+/);
  let authority;
  if (parts.length === 1) authority = parts[0];
  else if (parts.length === 2 || parts.length === 3) {
    if (parts[0].toUpperCase() !== 'CONNECT') return null;
    if (parts.length === 3 && !/^HTTP\/\d(?:\.\d)?$/i.test(parts[2])) return null;
    authority = parts[1];
  } else return null;
  const parsed = parseHostPort(authority);
  if (!parsed) return null;
  return { host: parsed.host, port: parsed.port, authority: parsed.authority, hostHeader: parsed.authority };
}

const parseConnectLine = parseConnectTarget;
const parseConnectRequest = parseConnectTarget;

function targetFromSpec(spec, fallbackPort) {
  if (spec === undefined || spec === null || spec === '') return null;
  if (typeof spec === 'object' && !Array.isArray(spec)) {
    const host = typeof spec.host === 'string' ? spec.host : (typeof spec.hostname === 'string' ? spec.hostname : (typeof spec.ip === 'string' ? spec.ip : null));
    if (!host) return null;
    const port = spec.port === undefined ? fallbackPort : Number(spec.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return parseHostPort(formatHostPort(host, port));
  }
  if (typeof spec !== 'string') return null;
  return parseHostPort(spec.trim(), fallbackPort);
}

function parseTargetMapping(connectTarget) {
  if (!connectTarget) return null;
  if (typeof connectTarget === 'function') return connectTarget;
  if (typeof connectTarget === 'string') {
    const text = connectTarget.trim();
    if (!text) return null;
    try { return parseTargetMapping(JSON.parse(text)); } catch { /* Fall through to host=target pairs. */ }
    const map = {};
    for (const pair of text.split(/[,\n;]+/)) {
      if (!pair.trim()) continue;
      const index = pair.indexOf('=');
      if (index < 1) return null;
      map[pair.slice(0, index).trim()] = pair.slice(index + 1).trim();
    }
    return Object.keys(map).length ? map : null;
  }
  return typeof connectTarget === 'object' && !Array.isArray(connectTarget) ? connectTarget : null;
}

function resolveConnectTarget(host, port, connectTarget) {
  const base = { host, port, mapped: false, originalHost: host, originalPort: port };
  const mapping = parseTargetMapping(connectTarget);
  if (!mapping) return base;
  if (typeof mapping === 'function') {
    const spec = mapping(host, port);
    const target = targetFromSpec(spec, port);
    return target ? { ...base, host: target.host, port: target.port, mapped: true } : base;
  }
  const normalized = new Map();
  for (const [key, value] of Object.entries(mapping)) normalized.set(String(key).trim().toLowerCase(), value);
  const lowerHost = host.toLowerCase();
  const authority = formatHostPort(lowerHost, port);
  const candidates = [
    formatHostPort(host, port).toLowerCase(),
    authority,
    `${lowerHost}:${port}`,
    lowerHost,
    '*',
  ];
  for (const key of candidates) {
    if (!normalized.has(key)) continue;
    const target = targetFromSpec(normalized.get(key), port);
    if (target) return { ...base, host: target.host, port: target.port, mapped: true };
  }
  return base;
}

function slotFilePath(directory, slotFile = SLOT_FILE) {
  return path.join(directory || DEFAULT_CONFIG_DIR, slotFile);
}

function atomicWriteSlot(file, port) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temp, `${port}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function readProxyPort(directory, slotFile = SLOT_FILE) {
  try {
    const value = fs.readFileSync(slotFilePath(directory, slotFile), 'utf8').trim();
    const port = Number(value);
    return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
  } catch {
    return null;
  }
}

function clearSlot(file, expectedPort) {
  try {
    if (expectedPort !== undefined) {
      const current = fs.readFileSync(file, 'utf8').trim();
      if (current !== String(expectedPort)) return;
    }
    fs.unlinkSync(file);
  } catch { /* Already removed. */ }
}

function writeHttpError(socket, status, reason) {
  if (!socket || socket.destroyed) return;
  try {
    if (socket.writable) {
      socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    } else socket.destroy();
  } catch { socket.destroy(); }
}

class LocalProxyBridge {
  constructor(options = {}) {
    this.directory = options.directory || DEFAULT_CONFIG_DIR;
    this.host = HOST;
    this.defaultPort = Number.isInteger(options.port) ? options.port : DEFAULT_PORT;
    this.fallbackPorts = Array.isArray(options.fallbackPorts) ? options.fallbackPorts.filter(Number.isInteger) : [...FALLBACK_PORTS];
    this.connectTarget = options.connectTarget || null;
    this.upstreamProxy = options.upstreamProxy || null;
    this.portFile = options.portFile || options.slotFile || slotFilePath(this.directory);
    this.connectTimeoutMs = Number.isFinite(options.connectTimeoutMs) && options.connectTimeoutMs > 0 ? options.connectTimeoutMs : 15000;
    this.server = null;
    this.port = null;
    this.sockets = new Set();
    this._starting = null;
  }

  configure(options = {}) {
    if (options.connectTarget !== undefined) this.connectTarget = options.connectTarget;
    if (options.upstreamProxy !== undefined) this.upstreamProxy = options.upstreamProxy;
    if (options.directory !== undefined) {
      this.directory = options.directory;
      if (!options.portFile && !options.slotFile) this.portFile = slotFilePath(this.directory);
    }
    if (options.portFile !== undefined) this.portFile = options.portFile;
    if (Array.isArray(options.fallbackPorts)) this.fallbackPorts = options.fallbackPorts.filter(Number.isInteger);
    if (Number.isInteger(options.port)) this.defaultPort = options.port;
    return this;
  }

  status() {
    const running = Boolean(this.server?.listening);
    let upstreamProxy = null;
    try { upstreamProxy = this.upstreamProxy ? redactUpstreamProxy(this.upstreamProxy) : null; } catch { upstreamProxy = null; }
    return {
      running,
      host: this.host,
      port: running ? this.port : null,
      url: running ? `http://${this.host}:${this.port}` : null,
      portFile: this.portFile,
      connectTarget: this.connectTarget && typeof this.connectTarget === 'object' && !Array.isArray(this.connectTarget) ? { ...this.connectTarget } : {},
      upstreamProxy,
    };
  }

  _createServer() {
    const server = http.createServer((req, res) => {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Method Not Allowed');
    });
    server.on('connect', (req, clientSocket, head) => this._handleConnect(req, clientSocket, head));
    server.on('connection', socket => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
      socket.on('error', () => { /* Handled by CONNECT tunnel/socket close. */ });
    });
    server.on('clientError', (error, socket) => {
      if (!socket || !socket.writable || error.code === 'ECONNRESET' || !error.rawPacket || error.rawPacket.length === 0) {
        socket?.destroy();
        return;
      }
      writeHttpError(socket, 405, 'Method Not Allowed');
    });
    return server;
  }

  _listen(server, port) {
    return new Promise((resolve, reject) => {
      const onError = error => {
        server.removeListener('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen({ host: this.host, port, exclusive: true });
    });
  }

  async start(options = {}) {
    this.configure(options);
    if (this.server?.listening) return this.status();
    if (this._starting) return this._starting;
    this._starting = (async () => {
      const ports = [...new Set([this.defaultPort, ...this.fallbackPorts].filter(port =>
        Number.isInteger(port) && port >= 1 && port <= 65535))];
      let lastError;
      for (const port of ports) {
        const server = this._createServer();
        try {
          await this._listen(server, port);
          this.server = server;
          this.port = server.address().port;
          atomicWriteSlot(this.portFile, this.port);
          return this.status();
        } catch (error) {
          lastError = error;
          try { server.close(); } catch { /* Not listening. */ }
          if (error.code !== 'EADDRINUSE' && error.code !== 'EACCES') break;
        }
      }
      throw lastError || new Error('Could not bind the local proxy bridge.');
    })();
    try {
      return await this._starting;
    } finally {
      this._starting = null;
    }
  }

  _handleConnect(req, clientSocket, head) {
    this.sockets.add(clientSocket);
    clientSocket.on('close', () => this.sockets.delete(clientSocket));
    clientSocket.on('error', () => { /* Destroyed below. */ });
    const parsed = parseConnectTarget(req.url || '');
    if (!parsed) { writeHttpError(clientSocket, 405, 'Method Not Allowed'); return; }
    const target = resolveConnectTarget(parsed.host, parsed.port, this.connectTarget);
    let upstream;
    try { upstream = this.upstreamProxy ? parseUpstreamProxy(this.upstreamProxy) : null; }
    catch {
      writeHttpError(clientSocket, 502, 'Bad Gateway');
      return;
    }
    if (upstream) this._connectViaUpstream(clientSocket, head, target, upstream);
    else this._connectDirect(clientSocket, head, target);
  }

  _connectDirect(clientSocket, head, target) {
    let settled = false;
    const socket = net.createConnection({ host: target.host, port: target.port });
    socket.setNoDelay(true);
    const cleanup = () => {
      clearTimeout(timer);
      socket.destroy();
      clientSocket.destroy();
    };
    const fail = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      writeHttpError(clientSocket, 502, 'Bad Gateway');
    };
    const timer = setTimeout(fail, this.connectTimeoutMs);
    timer.unref?.();
    socket.once('error', fail);
    clientSocket.once('error', cleanup);
    clientSocket.once('close', cleanup);
    socket.once('connect', () => {
      if (settled || clientSocket.destroyed) { cleanup(); return; }
      settled = true;
      clearTimeout(timer);
      clientSocket.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: Antigravity-OpenAI-Bridge\r\n\r\n');
      if (head?.length) socket.write(head);
      socket.pipe(clientSocket);
      clientSocket.pipe(socket);
      socket.once('error', cleanup);
      socket.once('close', () => clientSocket.destroy());
      clientSocket.once('close', () => socket.destroy());
    });
  }

  _connectViaUpstream(clientSocket, head, target, upstream) {
    let settled = false;
    let connected = false;
    let buffer = Buffer.alloc(0);
    const socket = net.createConnection({ host: upstream.hostname, port: upstream.port });
    socket.setNoDelay(true);
    const fail = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      writeHttpError(clientSocket, 502, 'Bad Gateway');
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.destroy();
      clientSocket.destroy();
    };
    const timer = setTimeout(fail, this.connectTimeoutMs);
    timer.unref?.();
    socket.once('error', fail);
    clientSocket.once('error', cleanup);
    clientSocket.once('close', cleanup);
    socket.once('connect', () => {
      connected = true;
      const authority = formatHostPort(target.host, target.port);
      const lines = [
        `CONNECT ${authority} HTTP/1.1`,
        `Host: ${authority}`,
        'Proxy-Connection: Keep-Alive',
      ];
      if (upstream.authorization) lines.push(`Proxy-Authorization: ${upstream.authorization}`);
      socket.write(lines.join('\r\n') + '\r\n\r\n');
      socket.on('data', onData);
    });
    const onData = chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd < 0) {
        if (buffer.length > 32768) fail();
        return;
      }
      const header = buffer.slice(0, headerEnd).toString('latin1');
      const statusLine = header.split('\r\n', 1)[0];
      const match = /^HTTP\/\d(?:\.\d)?\s+(\d{3})\b/i.exec(statusLine);
      if (!match || Number(match[1]) < 200 || Number(match[1]) >= 300) { fail(); return; }
      if (settled || clientSocket.destroyed) { cleanup(); return; }
      settled = true;
      clearTimeout(timer);
      socket.removeListener('data', onData);
      clientSocket.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: Antigravity-OpenAI-Bridge\r\n\r\n');
      const extra = buffer.slice(headerEnd + 4);
      if (extra.length) clientSocket.write(extra);
      if (head?.length) socket.write(head);
      socket.pipe(clientSocket);
      clientSocket.pipe(socket);
      socket.once('error', cleanup);
      socket.once('close', () => clientSocket.destroy());
      clientSocket.once('close', () => socket.destroy());
    };
    // Keep `connected` observable for diagnostics without exposing credentials.
    socket.once('close', () => { if (!settled && connected) fail(); });
  }

  async stop() {
    const server = this.server;
    const port = this.port;
    this.server = null;
    this.port = null;
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    if (server) {
      await new Promise(resolve => {
        try { server.close(() => resolve()); } catch { resolve(); }
      });
    }
    clearSlot(this.portFile, port ?? undefined);
    return this.status();
  }

  close() {
    return this.stop();
  }
}

function createLocalProxy(options) {
  return new LocalProxyBridge(options);
}

async function startLocalProxy(options) {
  const proxy = new LocalProxyBridge(options);
  await proxy.start();
  return proxy;
}

module.exports = {
  HOST,
  DEFAULT_PORT,
  FALLBACK_PORTS,
  SLOT_FILE,
  LocalProxyBridge,
  createLocalProxy,
  startLocalProxy,
  parseConnectTarget,
  parseConnectLine,
  parseConnectRequest,
  parseHostPort,
  formatHostPort,
  resolveConnectTarget,
  slotFilePath,
  readProxyPort,
  atomicWriteSlot,
};
