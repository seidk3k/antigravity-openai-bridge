'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { request, readLimited } = require('./transport.cjs');

function discoverHub(directory = path.join(os.homedir(), '.gemini', 'antigravity', 'daemon')) {
  if (!fs.existsSync(directory)) throw new Error('Open Antigravity before changing its context meter.');
  const files = fs.readdirSync(directory).filter(name => /^hub_\d+\.json$/.test(name))
    .map(name => ({ name, modified: fs.statSync(path.join(directory, name)).mtimeMs }))
    .sort((a, b) => b.modified - a.modified);
  for (const file of files) {
    try {
      const hub = JSON.parse(fs.readFileSync(path.join(directory, file.name), 'utf8'));
      if (!Number.isInteger(hub.pid) || !Number.isInteger(hub.httpPort) || hub.httpPort < 1 || hub.httpPort > 65535 ||
          typeof hub.csrfToken !== 'string' || !hub.csrfToken || /[\r\n]/.test(hub.csrfToken)) continue;
      process.kill(hub.pid, 0);
      return hub;
    } catch { /* Ignore stale discovery records; never modify them. */ }
  }
  throw new Error('A running Antigravity language server was not found.');
}

async function nativeRpc(hub, method, value) {
  const body = Buffer.from(JSON.stringify(value));
  const response = await request(`http://127.0.0.1:${hub.httpPort}/exa.language_server_pb.LanguageServerService/${method}`, {
    body, headers: { 'content-type': 'application/json', 'content-length': String(body.length),
      'connect-protocol-version': '1', 'x-codeium-csrf-token': hub.csrfToken },
    signal: AbortSignal.timeout(5000), timeoutMs: 5000,
  });
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error(`Antigravity settings returned HTTP ${response.statusCode}.`);
  }
  return JSON.parse((await readLimited(response, 2 * 1024 * 1024)).toString('utf8'));
}

async function readContextUsageIndicator(hub) {
  const payload = Buffer.from('{}');
  const body = Buffer.alloc(5 + payload.length);
  body.writeUInt32BE(payload.length, 1);
  payload.copy(body, 5);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  let response;
  try {
    response = await request(`http://127.0.0.1:${hub.httpPort}/exa.language_server_pb.LanguageServerService/JetboxSubscribeToState`, {
      body, headers: { 'content-type': 'application/connect+json', 'content-length': String(body.length),
        'connect-protocol-version': '1', 'x-codeium-csrf-token': hub.csrfToken }, signal: controller.signal, timeoutMs: 5000,
    });
    if (response.statusCode !== 200) throw new Error('Antigravity could not confirm its live settings.');
    let pending = Buffer.alloc(0);
    for await (const chunk of response) {
      pending = Buffer.concat([pending, chunk]);
      if (pending.length > 2 * 1024 * 1024) throw new Error('Antigravity settings exceed the supported size.');
      while (pending.length >= 5) {
        const length = pending.readUInt32BE(1);
        if (length > 2 * 1024 * 1024) throw new Error('Antigravity settings exceed the supported size.');
        if (pending.length < 5 + length) break;
        const flags = pending[0];
        const value = JSON.parse(pending.subarray(5, 5 + length).toString('utf8'));
        pending = pending.subarray(5 + length);
        if (flags !== 0) throw new Error('Antigravity ended the settings subscription before confirmation.');
        if (value.userConfig) return value.userConfig.userSettings?.contextUsageIndicatorEnabled === true;
      }
    }
    throw new Error('Antigravity did not send its current settings.');
  } finally { clearTimeout(timer); response?.destroy(); controller.abort(); }
}

async function setContextUsageIndicator(enabled = true, { hub = discoverHub() } = {}) {
  // JetboxWriteState merges explicitly present settings. This is the same small
  // update used by the native Settings > Appearance toggle, without a reload.
  await nativeRpc(hub, 'JetboxWriteState', { userConfig: { userSettings: { contextUsageIndicatorEnabled: enabled === true } } });
  // ReadUserConfig only triggers a reload and returns an empty response. The
  // native subscription confirms the update and also refreshes open windows.
  if (await readContextUsageIndicator(hub) !== (enabled === true)) {
    throw new Error('Antigravity did not confirm the context meter setting. Use Settings > Appearance > Context and quota indicator.');
  }
  return { enabled: enabled === true };
}

module.exports = { discoverHub, setContextUsageIndicator };
