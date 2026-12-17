'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ConfigStore } = require('../src/core/config.cjs');
const { PresetStore } = require('../src/core/presets.cjs');
const H = require('../src/desktop/ui-helpers.js');
const I = require('../src/desktop/i18n.js');
const { load, parse } = require('./helpers/desktop-dom.cjs');

const desktop = path.resolve(__dirname, '../src/desktop');
const html = fs.readFileSync(path.join(desktop, 'index.html'), 'utf8');
const renderer = fs.readFileSync(path.join(desktop, 'renderer.js'), 'utf8');

function storage() {
  return {
    format: 'test-storage',
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'test',
    encryptString: value => Buffer.from(value, 'utf8'),
    decryptString: buffer => Buffer.from(buffer).toString('utf8'),
  };
}

const input = {
  name: 'Network provider', baseUrl: 'https://example.invalid/v1', apiMode: 'chat', enabled: true, timeoutMs: 60000,
  models: [{ model: 'demo/model', label: 'Demo', contextWindow: 32768, maxOutputTokens: 4096 }],
};

test('ConfigStore persists local proxy, upstream proxy, DNS, and connectTarget settings', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-network-config-'));
  const store = new ConfigStore(storage(), directory);
  let saved = store.save({
    ...input, localProxyEnabled: true, upstreamProxy: 'http://user:pass@127.0.0.1:7890',
    upstreamDns: '1.1.1.1, 8.8.8.8', connectTarget: { 'api.example.com': '127.0.0.1:8443' },
  })[0];
  assert.equal(saved.localProxyEnabled, true);
  assert.equal(saved.upstreamProxy, 'http://user:pass@127.0.0.1:7890');
  assert.equal(saved.upstreamDns, '1.1.1.1,8.8.8.8');
  assert.deepEqual(saved.connectTarget, { 'api.example.com': '127.0.0.1:8443' });
  let resolved = store.resolvedModels()[0];
  assert.equal(resolved.localProxyEnabled, true);
  assert.equal(resolved.upstreamDns, '1.1.1.1,8.8.8.8');
  assert.deepEqual(resolved.connectTarget, { 'api.example.com': '127.0.0.1:8443' });

  saved = store.save({ ...saved, localProxyEnabled: false, upstreamProxy: '', connectTarget: {} })[0];
  assert.equal(saved.localProxyEnabled, false);
  assert.equal(saved.upstreamProxy, '');
  assert.deepEqual(saved.connectTarget, {});
  resolved = store.resolvedModels()[0];
  assert.equal(resolved.localProxyEnabled, false);

  assert.throws(() => store.save({ ...saved, upstreamProxy: 'socks5://127.0.0.1:1080' }), /HTTP or HTTPS/);
  assert.throws(() => store.save({ ...saved, upstreamDns: 'not-an-ip' }), /DNS/);
  assert.throws(() => store.save({ ...saved, connectTarget: ['bad'] }), /Connect target/);
  assert.equal(store.saveUpstreamProxy('http://u:p@127.0.0.1:9000'), 'http://u:p@127.0.0.1:9000');
  assert.equal(store.readUpstreamProxy(), 'http://u:p@127.0.0.1:9000');
});

test('presets preserve network settings but redact upstream proxy credentials', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-network-presets-'));
  const presets = new PresetStore(directory);
  const profile = H.presetProfile({
    ...input, spoofOpenCode: true, normalizeCompatState: true,
    localProxyEnabled: true, upstreamProxy: 'http://user:secret@127.0.0.1:7890',
    upstreamDns: '9.9.9.9', connectTarget: { 'api.example.com': '127.0.0.1:8443' },
    apiKey: 'PRIVATE-KEY',
  });
  const saved = presets.save({ name: 'Network preset', profile });
  const text = JSON.stringify(saved);
  assert.doesNotMatch(text, /PRIVATE-KEY|secret|@127\.0\.0\.1:7890/);
  assert.equal(saved[0].profile.localProxyEnabled, true);
  assert.equal(saved[0].profile.upstreamDns, '9.9.9.9');
  assert.deepEqual(saved[0].profile.connectTarget, { 'api.example.com': '127.0.0.1:8443' });
  assert.equal(saved[0].profile.upstreamProxy, 'http://127.0.0.1:7890');
});

test('UI helpers project and validate network fields, and static UI keeps CSP and controls', () => {
  const profile = {
    ...input, id: 'p1', revision: 'r1', localProxyEnabled: true,
    upstreamProxy: 'http://user:pass@127.0.0.1:7890', upstreamDns: '1.1.1.1, 8.8.8.8',
    connectTarget: { 'api.example.com': '127.0.0.1:8443' },
  };
  const safe = H.profileInput(profile);
  assert.equal(safe.localProxyEnabled, true);
  assert.equal(safe.upstreamProxy, 'http://user:pass@127.0.0.1:7890');
  assert.deepEqual(safe.connectTarget, { 'api.example.com': '127.0.0.1:8443' });
  assert.deepEqual(H.validateDraft(safe), []);
  const preset = H.presetProfile(profile);
  assert.equal(preset.upstreamProxy, 'http://127.0.0.1:7890');
  const invalid = H.profileInput(profile);
  invalid.upstreamProxy = 'socks5://127.0.0.1:1080';
  invalid.upstreamDns = 'bad';
  invalid.connectTarget = [];
  assert.deepEqual(H.validateDraft(invalid), ['upstreamProxyInvalid', 'dnsInvalid', 'connectTargetInvalid']);

  const document = parse(html);
  for (const id of ['local-proxy', 'upstream-proxy', 'upstream-dns', 'connect-target']) {
    const node = document.querySelector(`#${id}`);
    assert.ok(node, id);
    assert.ok(node.closest('label'));
  }
  assert.match(html, /script-src 'self'/);
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(html, /unsafe-inline|unsafe-eval/);
  for (const key of ['localProxy', 'localProxyHelp', 'localProxyBadge', 'upstreamProxy', 'upstreamProxyHelp',
    'upstreamDns', 'upstreamDnsHelp', 'connectTarget', 'connectTargetHelp', 'connectTargetInvalid',
    'upstreamProxyInvalid', 'dnsInvalid']) {
    assert.ok(I.copy[key], key);
    assert.equal(I.copy[key].length, 2);
    assert.ok(I.copy[key].every(value => typeof value === 'string' && value.length));
  }
});

test('renderer populates and saves new network fields through the existing profile form', async () => {
  const calls = [];
  const fixture = {
    id: 'p1', revision: 'r1', name: 'Example', baseUrl: 'https://example.invalid/v1', apiMode: 'chat',
    enabled: true, hasCredentials: false, keyHint: '', spoofOpenCode: false, normalizeCompatState: false,
    localProxyEnabled: true, upstreamProxy: 'http://user:pass@127.0.0.1:7890', upstreamDns: '1.1.1.1, 8.8.8.8',
    connectTarget: { 'api.example.com': '127.0.0.1:8443' }, timeoutMs: 60000,
    models: [{ id: 'm1', slot: 400, model: 'demo/model', label: 'Demo', enabled: true, contextWindow: 32768,
      maxOutputTokens: 4096, parameterMode: 'auto' }],
    relay: { enabled: false, proxyMode: 'direct', proxyUrl: '', forceStream: false, filterPlaceholders: false, timeoutMs: 180000 },
  };
  let profiles = [fixture];
  const track = (method, handler) => async (...args) => {
    calls.push([method, ...args]);
    return handler ? handler(...args) : undefined;
  };
  const bridge = {
    initial: track('initial', () => ({ profiles, providerPresets: [], customPresets: [], language: 'ru', secureStorage: true,
      version: '0.2.2', supportedVersion: '2.41.1', installDir: 'C:\\Fixture' })),
    setLanguage: track('setLanguage'),
    save: track('save', value => { profiles = [{ ...fixture, ...value, revision: 'r2' }]; return profiles; }),
    remove: track('remove', () => []), duplicate: track('duplicate', () => profiles),
    setModelsEnabled: track('setModelsEnabled', () => profiles),
    listModels: track('listModels', () => []), modelDefaults: track('modelDefaults', () => ({ values: {} })),
    applyModelPreset: track('applyModelPreset', (id, model) => ({ ...model })),
    savePreset: track('savePreset', ({ name, profile }) => [{ id: 'custom1', name, profile }]),
    removePreset: track('removePreset', () => []), importProfiles: track('importProfiles', () => ({ canceled: true })),
    exportProfiles: track('exportProfiles', () => ({ canceled: true })), testModel: track('testModel', () => ({ ok: true, checks: [] })),
    smartSetup: track('smartSetup', profile => ({ profile, suggestions: [], warnings: [], requiresConfirmation: true })),
    compatibility: track('compatibility', () => ({ ok: true, checks: [], notes: [] })),
    loginDoctor: track('loginDoctor', () => ({ ok: true, checks: [], actions: [], notes: [] })),
    inspect: track('inspect', () => ({})), prepare: track('prepare', () => ({})), apply: track('apply', () => ({ canceled: true })),
    restore: track('restore', () => ({ canceled: true })), relayStatus: track('relayStatus', () => []),
    testRelay: track('testRelay'), stopRelay: track('stopRelay'), openFolder: track('openFolder'), openDocs: track('openDocs'),
    openSupport: track('openSupport'), enableContextMeter: track('enableContextMeter'), chooseInstall: track('chooseInstall', () => null),
  };
  const ui = await load(bridge);
  await ui.click(ui.find('.card-actions').children[1]);
  assert.equal(ui.find('#local-proxy').checked, true);
  assert.equal(ui.find('#upstream-proxy').value, 'http://user:pass@127.0.0.1:7890');
  assert.equal(ui.find('#upstream-dns').value, '1.1.1.1, 8.8.8.8');
  assert.equal(JSON.parse(ui.find('#connect-target').value)['api.example.com'], '127.0.0.1:8443');

  await ui.input('#upstream-proxy', 'http://new:cred@127.0.0.1:8888');
  await ui.input('#upstream-dns', '9.9.9.9');
  await ui.input('#connect-target', '{"other.example":"127.0.0.1:9443"}');
  await ui.submit();
  const saved = calls.find(call => call[0] === 'save')[1];
  assert.equal(saved.localProxyEnabled, true);
  assert.equal(saved.upstreamProxy, 'http://new:cred@127.0.0.1:8888');
  assert.equal(saved.upstreamDns, '9.9.9.9');
  assert.deepEqual(saved.connectTarget, { 'other.example': '127.0.0.1:9443' });
  assert.equal(ui.find('#profile-dialog').open, false);

  await ui.click(ui.find('.card-actions').children[1]);
  await ui.input('#connect-target', '[bad');
  await ui.submit();
  assert.equal(calls.filter(call => call[0] === 'save').length, 1);
  assert.match(ui.find('#form-error').textContent, /Маппинг целей CONNECT/);
});
