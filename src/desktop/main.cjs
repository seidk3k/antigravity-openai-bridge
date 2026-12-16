'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('node:path');
const { ConfigStore } = require('../core/config.cjs');
const { createCredentialStorage } = require('../core/credentials.cjs');
const patcher = require('../core/patcher.cjs');
const { request, readLimited } = require('../core/transport.cjs');
const { endpoint } = require('../core/config.cjs');
const { providerHeaders, providerRequest } = require('../core/router.cjs');
const { ensureResponsesAdapter } = require('../core/responses-adapter.cjs');
const { setContextUsageIndicator } = require('../core/native-settings.cjs');

let window;
let store;
let currentPlan;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Invalid application window.');
    try { return { ok: true, value: await fn(...args) }; }
    catch (error) { return { ok: false, error: error.message }; }
  });
}

function getProfile(id) {
  const profile = store.read().profiles.find(p => p.id === id);
  if (!profile) throw new Error('Save the profile first.');
  return { ...profile, ...store.unseal(profile) };
}

app.whenReady().then(async () => {
  if (!app.hasSingleInstanceLock()) return;
  try { await ensureResponsesAdapter(); }
  catch { console.warn('The optional Responses adapter is unavailable. Open the provider settings to check its configuration.'); }
  store = new ConfigStore(createCredentialStorage());
  window = new BrowserWindow({ width: 1160, height: 820, minWidth: 900, minHeight: 650,
    backgroundColor: '#0b1019', title: 'Antigravity OpenAI Bridge', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  handle('bridge:initial', () => ({ profiles: store.list(), secureStorage: store.secureAvailable(),
    installDir: patcher.discoverInstall(), version: app.getVersion(), supportedVersion: patcher.SUPPORTED_VERSIONS.join(' and ') }));
  handle('bridge:save', input => store.save(input));
  handle('bridge:delete', id => store.remove(id));
  handle('bridge:enable-context', () => setContextUsageIndicator(true));
  handle('bridge:choose-install', async () => {
    const result = await dialog.showOpenDialog(window, { title: 'Select the Antigravity installation folder', properties: ['openDirectory'] });
    return result.canceled ? null : result.filePaths[0];
  });
  handle('bridge:inspect', directory => ({ ...patcher.inspect(directory), running: patcher.isAntigravityRunning() }));
  handle('bridge:prepare', directory => { currentPlan = patcher.prepare(directory); return currentPlan; });
  handle('bridge:apply', async () => {
    if (!currentPlan) throw new Error('Prepare the integration first.');
    if (patcher.isAntigravityRunning()) throw new Error('Antigravity is running. Close it yourself after its work finishes.');
    const result = await dialog.showMessageBox(window, { type: 'question', buttons: ['Cancel', 'Install integration'], defaultId: 0, cancelId: 0,
      title: 'Install integration', message: 'Install the prepared integration?', detail: `Antigravity ${currentPlan.version}\n${currentPlan.installDir}\n\nThe installer saves a verified original archive for restoration. It does not launch or close Antigravity.` });
    if (result.response !== 1) return { canceled: true };
    return patcher.apply(currentPlan.directory);
  });
  handle('bridge:restore', async directory => {
    if (patcher.isAntigravityRunning()) throw new Error('Close Antigravity yourself after its work finishes.');
    const result = await dialog.showMessageBox(window, { type: 'question', buttons: ['Cancel', 'Restore original'], defaultId: 0, cancelId: 0,
      message: 'Restore the original Antigravity application archive?', detail: 'Provider profiles are kept. The matching backup must pass checksum verification.' });
    return result.response === 1 ? patcher.restore(directory) : { canceled: true };
  });
  handle('bridge:list-models', async id => {
    const profile = getProfile(id);
    const response = await request(endpoint(profile.baseUrl, 'models'), { method: 'GET', headers: providerHeaders(profile, Buffer.alloc(0)),
      signal: AbortSignal.timeout(20000), timeoutMs: 20000 });
    if (response.statusCode !== 200) { response.destroy(); throw new Error(`Model listing returned HTTP ${response.statusCode}. You can enter a model ID manually.`); }
    const data = JSON.parse((await readLimited(response, 4 * 1024 * 1024)).toString('utf8'));
    if (!Array.isArray(data.data)) throw new Error('Provider did not return an OpenAI-compatible models list. Enter the model ID manually.');
    return data.data.map(m => m.id).filter(id => typeof id === 'string').sort();
  });
  handle('bridge:test-model', async (profileId, modelId) => {
    const profile = getProfile(profileId);
    const model = profile.models.find(m => m.id === modelId);
    if (!model) throw new Error('Save the model first.');
    const resolved = { ...profile, ...model, maxOutputTokens: Math.min(model.maxOutputTokens, 256) };
    const { response } = await providerRequest(resolved, { contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }] }, false, AbortSignal.timeout(30000));
    if (response.statusCode < 200 || response.statusCode >= 300) { response.destroy(); throw new Error(`Provider returned HTTP ${response.statusCode}. Check the API URL, key, model, and quota.`); }
    const data = JSON.parse((await readLimited(response, 4 * 1024 * 1024)).toString('utf8'));
    if (profile.apiMode === 'responses' ? !Array.isArray(data.output) || data.status === 'failed' : !data.choices?.[0]?.message) throw new Error('The provider returned an unexpected response format. Check the API mode.');
    return { success: true };
  });
  handle('bridge:open-docs', () => shell.openExternal('https://github.com/xroneyaa/antigravity-openai-bridge#readme'));
  window.loadFile(path.join(__dirname, 'index.html'));
});

app.on('window-all-closed', () => app.quit());
