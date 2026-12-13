'use strict';

const { execFileSync } = require('node:child_process');

// Antigravity and the bridge run in the same process, but Node does not read
// the Windows system proxy. Antigravity's own HTTP client does. Keep Google
// metadata on the same route as the rest of the desktop app so account
// sign-in and the model catalog do not bypass a working system proxy.
function normalizeProxy(value) {
  let text = String(value || '').trim();
  if (!text) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (!url.hostname) return '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function parseProxyServer(value) {
  let http = '';
  let https = '';
  for (const raw of String(value || '').split(';')) {
    const entry = raw.trim();
    if (!entry) continue;
    const lower = entry.toLowerCase();
    if (lower.startsWith('http=')) http = entry.slice(5).trim();
    else if (lower.startsWith('https=')) https = entry.slice(6).trim();
    else if (!entry.includes('=') && !https) https = entry;
  }
  return normalizeProxy(https || http);
}

function windowsProxy() {
  if (process.platform !== 'win32') return '';
  try {
    const output = execFileSync('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'], {
      encoding: 'utf8', windowsHide: true, timeout: 2000,
    });
    if (!/ProxyEnable\s+REG_DWORD\s+0x1/im.test(output)) return '';
    const server = /ProxyServer\s+REG_SZ\s+(.+)/im.exec(output)?.[1]?.trim();
    return parseProxyServer(server);
  } catch {
    return '';
  }
}

function systemProxy(environment = process.env) {
  const configured = normalizeProxy(environment.AG_BRIDGE_GOOGLE_PROXY);
  if (configured) return configured;
  const environmentProxy = normalizeProxy(environment.HTTPS_PROXY || environment.HTTP_PROXY);
  if (environmentProxy) return environmentProxy;
  const windows = windowsProxy();
  if (windows) return windows;
  // Antigravity uses this variable when its IDE integration manages routing.
  return normalizeProxy(environment.AG_LS_PROXY);
}

module.exports = { normalizeProxy, parseProxyServer, systemProxy };
