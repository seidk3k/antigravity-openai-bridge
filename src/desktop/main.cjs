'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { ConfigStore, CONFIG_DIR, atomicWrite, endpoint } = require('../core/config.cjs');
const { createCredentialStorage } = require('../core/credentials.cjs');
const patcher = require('../core/patcher.cjs');
const { IntegrationWatchdog } = require('../core/integration-watchdog.cjs');
const { request, readLimited } = require('../core/transport.cjs');
const { providerHeaders, providerRequest } = require('../core/router.cjs');
const { RelayManager } = require('../core/relay-manager.cjs');
const { providerPresets, modelDefaults, applyModelPreset, PresetStore } = require('../core/presets.cjs');
const { runDiagnostics } = require('../core/diagnostics.cjs');
const { smartSetup } = require('../core/smart-setup.cjs');
const { auditCompatibility } = require('../core/compatibility.cjs');
const { diagnoseSignIn } = require('../core/login-doctor.cjs');
const { validateValidationUrl } = require('../core/oauth-url.cjs');
const { setContextUsageIndicator } = require('../core/native-settings.cjs');
const { LocalProxyBridge } = require('../core/local-proxy.cjs');
const { probeUpstreamProxy, readUpstreamProxy, saveUpstreamProxy, redactUpstreamProxy } = require('../core/upstream-proxy.cjs');
const { DnsRouter } = require('../core/dns-router.cjs');

let window;
let store;
let relayManager;
let presets;
let localProxyBridge;
let dnsRouter;
let currentPlan;
let watchdog;
let language = 'ru';
let integrationAutoUpdate = false;
const locale = (ru, en) => language === 'ru' ? ru : en;
const preferencesPath = path.join(CONFIG_DIR, 'manager-preferences.json');
const antigravityRunning = () => { try { return patcher.isAntigravityRunning(); } catch { return false; } };
const savePreferences = () => atomicWrite(preferencesPath, JSON.stringify({ language, integrationAutoUpdate }, null, 2));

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

function getResolved(id, modelId) {
  const profile = getProfile(id);
  const model = profile.models.find(m => m.id === modelId);
  if (!model) throw new Error('Save the model first.');
  return { ...profile, ...model, profileId: profile.id, profileName: profile.name };
}

async function confirm(message, detail, accept) {
  const result = await dialog.showMessageBox(window, { type: 'question', buttons: [locale('Отмена', 'Cancel'), accept],
    defaultId: 0, cancelId: 0, message, detail });
  return result.response === 1;
}

function loadLanguage() {
  try {
    const value = JSON.parse(fs.readFileSync(preferencesPath, 'utf8'));
    if (['ru', 'en'].includes(value.language)) language = value.language;
    integrationAutoUpdate = value.integrationAutoUpdate === true;
  } catch { /* Default Russian; preferences are not provider configuration. */ }
}

app.whenReady().then(async () => {
  if (!app.hasSingleInstanceLock()) return;
  loadLanguage();
  store = new ConfigStore(createCredentialStorage());
  presets = new PresetStore(CONFIG_DIR);
  relayManager = new RelayManager({ directory: CONFIG_DIR, loadProfiles: () => store.list(), loadCredentials: id => {
    const profile = store.read().profiles.find(p => p.id === id);
    if (!profile) throw new Error('Provider profile was removed.');
    return store.unseal(profile);
  } });
  localProxyBridge = new LocalProxyBridge({ directory: CONFIG_DIR, upstreamProxy: readUpstreamProxy(CONFIG_DIR) });
  dnsRouter = new DnsRouter();
  window = new BrowserWindow({ width: 1260, height: 900, minWidth: 960, minHeight: 700,
    backgroundColor: '#0b1019', title: 'Antigravity OpenAI Bridge · Local 0.2.0', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  watchdog = new IntegrationWatchdog({
    installDir: patcher.discoverInstall(),
    autoUpdate: integrationAutoUpdate,
    onEvent: event => {
      if (window && !window.isDestroyed()) window.webContents.send('bridge:integration-event', event);
    },
  });
  handle('bridge:initial', () => ({ profiles: store.list(), secureStorage: store.secureAvailable(),
    installDir: patcher.discoverInstall(), version: app.getVersion(), supportedVersion: patcher.SUPPORTED_VERSIONS.join(' / '),
    providerPresets: providerPresets(), customPresets: presets.list(), language, runtimeVersion: patcher.RUNTIME_VERSION,
    integrationAutoUpdate, watchdog: watchdog.status() }));
  handle('bridge:set-language', value => {
    if (!['ru', 'en'].includes(value)) throw new Error('Unsupported language.');
    language = value;
    savePreferences();
    return language;
  });
  handle('bridge:save', async input => {
    const result = store.save(input);
    if (input.id) await relayManager.stop(input.id); // Only this manager's own diagnostic listener.
    return result;
  });
  handle('bridge:delete', async id => { await relayManager.stop(id); return store.remove(id); });
  handle('bridge:duplicate', (id, revision) => store.duplicate(id, revision));
  handle('bridge:set-models-enabled', (id, models, enabled, revision) => store.setModelsEnabled(id, models, enabled, revision));
  handle('bridge:model-defaults', (id, mode) => modelDefaults(id, mode));
  handle('bridge:apply-model-preset', (id, model, mode) => applyModelPreset(id, model, mode));
  handle('bridge:save-preset', input => presets.save(input));
  handle('bridge:remove-preset', id => presets.remove(id));
  handle('bridge:export-profiles', async () => {
    const data = store.exportSafe(); // Strictly projected; never exports credentials or headers.
    const result = await dialog.showSaveDialog(window, { title: locale('Экспорт профилей без ключей', 'Export profiles without keys'),
      defaultPath: 'bridge-profiles.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (result.canceled || !result.filePath) return { canceled: true };
    atomicWrite(result.filePath, JSON.stringify(data, null, 2) + '\n');
    return { canceled: false, path: result.filePath };
  });
  handle('bridge:import-profiles', async () => {
    const result = await dialog.showOpenDialog(window, { title: locale('Импорт профилей без ключей', 'Import profiles without keys'),
      properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    const file = result.filePaths[0];
    if (fs.statSync(file).size > 1024 * 1024) throw new Error('Import exceeds the 1 MB limit.');
    const input = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (!await confirm(locale('Добавить импортированные профили?', 'Add imported profiles?'),
      locale('Существующие профили не заменяются. Ключи и заголовки не импортируются. Проверьте URL перед вводом ключа.',
        'Existing profiles are not replaced. Keys and headers are not imported. Review provider URLs before entering a key.'), locale('Добавить', 'Add'))) return { canceled: true };
    return { canceled: false, profiles: store.importSafe(input) };
  });
  handle('bridge:smart-setup', input => smartSetup(input));
  handle('bridge:login-doctor', () => diagnoseSignIn());
  handle('bridge:open-validation-url', async url => {
    const valid = validateValidationUrl(url);
    if (!valid) throw new Error('The verification URL is not a valid Google HTTPS URL.');
    await shell.openExternal(valid);
    return true;
  });
  handle('bridge:open-support', () => shell.openExternal('https://antigravity.google/support'));
  handle('bridge:compatibility', () => auditCompatibility({ profiles: store.list() }));
  handle('bridge:enable-context', () => setContextUsageIndicator(true));
  handle('bridge:choose-install', async () => {
    const result = await dialog.showOpenDialog(window, { title: locale('Папка установки Antigravity', 'Select the Antigravity installation folder'), properties: ['openDirectory'] });
    return result.canceled ? null : result.filePaths[0];
  });
  handle('bridge:inspect', directory => {
    if (typeof directory === 'string' && directory.trim()) {
      try { watchdog?.configure({ installDir: directory.trim() }); } catch { /* Optional watcher only. */ }
    }
    return { ...patcher.inspect(directory, { tolerant: true }), running: antigravityRunning() };
  });
  handle('bridge:prepare', directory => {
    currentPlan = patcher.prepare(directory);
    try { watchdog?.configure({ installDir: currentPlan.installDir }); } catch { /* Optional watcher only. */ }
    return currentPlan;
  });
  handle('bridge:apply', async () => {
    if (!currentPlan) throw new Error('Prepare the integration first.');
    if (antigravityRunning()) throw new Error(locale('Antigravity работает. Полностью закройте его, включая трей.', 'Antigravity is running. Exit it completely, including the tray.'));
    if (!await confirm(locale('Установить подготовленное обновление?', 'Install the prepared integration?'),
      `Antigravity ${currentPlan.version}\n${currentPlan.installDir}\n\n` + locale('Проверяются оригинальная резервная копия и контрольные суммы. Программа не закрывает и не запускает Antigravity.',
        'The original backup and checksums are verified. This program does not close or launch Antigravity.'), locale('Установить', 'Install'))) return { canceled: true };
    const result = patcher.apply(currentPlan.directory);
    watchdog?.resetDetection();
    return result;
  });
  handle('bridge:restore', async (directory, backupId) => {
    if (antigravityRunning()) throw new Error(locale('Полностью закройте Antigravity перед восстановлением.', 'Close Antigravity completely before restoring.'));
    if (!await confirm(locale('Вернуть оригинальное приложение?', 'Restore the original application?'),
      locale('Интеграция моста будет удалена. Профили и беседы сохраняются. Проверяется SHA256 резервной копии.',
        'The bridge integration will be removed. Profiles and conversations are kept. The backup SHA256 is verified.'), locale('Восстановить', 'Restore'))) return { canceled: true };
    const result = patcher.restore(directory, typeof backupId === 'string' && backupId ? { backupId } : undefined);
    watchdog?.resetDetection();
    return result;
  });
  handle('bridge:prune-backups', (directory, keep) => {
    const parsed = Number(keep);
    return patcher.pruneBackups(directory, keep === undefined ? undefined : { keep: Number.isSafeInteger(parsed) ? parsed : 2 });
  });
  handle('bridge:integration-settings', () => ({ autoUpdate: integrationAutoUpdate, watchdog: watchdog?.status() || null }));
  handle('bridge:set-integration-auto-update', value => {
    if (typeof value !== 'boolean') throw new Error('Automatic integration update must be a boolean.');
    integrationAutoUpdate = value;
    savePreferences();
    if (watchdog) {
      watchdog.configure({ autoUpdate: value, installDir: patcher.discoverInstall() || watchdog.installDir });
      if (value) {
        watchdog.start();
        setImmediate(() => { try { watchdog.pollNow(); } catch { /* Poll errors are reported to the UI. */ } });
      } else watchdog.stop();
    }
    return { autoUpdate: integrationAutoUpdate, watchdog: watchdog?.status() || null };
  });
  handle('bridge:list-models', async id => {
    const profile = getProfile(id);
    const route = profile.relay?.enabled ? await relayManager.ensure(profile) : {};
    const response = await request(endpoint(route.baseUrl || profile.baseUrl, 'models'), { method: 'GET', headers: providerHeaders(profile, Buffer.alloc(0)),
      signal: AbortSignal.timeout(20000), timeoutMs: 20000 });
    if (response.statusCode !== 200) { response.destroy(); throw new Error(`Model listing returned HTTP ${response.statusCode}. Check access or enter a model ID manually. No retry or fallback was attempted.`); }
    const data = JSON.parse((await readLimited(response, 4 * 1024 * 1024)).toString('utf8'));
    if (!Array.isArray(data.data)) throw new Error('Provider did not return an OpenAI-compatible models list. Enter the model ID manually.');
    return data.data.filter(m => typeof m.id === 'string').map(m => ({ id: m.id,
      ...(Number.isSafeInteger(m.context_window) && m.context_window >= 4096 && m.context_window <= 4000000 ? { contextWindow: m.context_window } : {}),
      ...(Number.isSafeInteger(m.max_output_tokens) && m.max_output_tokens >= 256 && m.max_output_tokens <= 2000000 ? { maxOutputTokens: m.max_output_tokens } : {}),
    })).sort((a, b) => a.id.localeCompare(b.id));
  });
  handle('bridge:test-model', async (profileId, modelId, kind = 'text') => {
    if (!['text', 'tools', 'sequence'].includes(kind)) throw new Error('Invalid diagnostic kind.');
    if (!await confirm(locale('Запустить диагностику модели?', 'Run model diagnostics?'),
      locale('Будет отправлено до трёх оплачиваемых API-запросов. Тестовый инструмент только возвращает число, не читает файлы и не выполняет команды.',
        'Up to three billable API requests will be sent. The dummy tool only returns a number; it never reads files or executes commands.'), locale('Проверить', 'Run test'))) return { canceled: true, checks: [] };
    const model = getResolved(profileId, modelId);
    return runDiagnostics(model, { kind, requestModel: (m, body, stream, signal) => providerRequest(m, body, stream, signal, relayManager) });
  });
  handle('bridge:relay-status', () => relayManager.status());
  handle('bridge:test-relay', async id => {
    const profile = store.list().find(p => p.id === id);
    if (!profile) throw new Error('Save the profile first.');
    if (!profile.relay?.enabled) throw new Error('Enable and save the local relay first.');
    await relayManager.ensure(profile);
    return relayManager.status(); // Starts only a loopback listener: no external probe.
  });
  handle('bridge:stop-relay', id => relayManager.stop(id));
  handle('bridge:local-proxy-status', () => localProxyBridge.status());
  handle('bridge:local-proxy-start', async input => {
    const options = input && typeof input === 'object' && !Array.isArray(input) ? { ...input } : {};
    if (options.profileId) {
      const profile = store.list().find(p => p.id === options.profileId);
      if (!profile) throw new Error('Save the profile first.');
      options.connectTarget = profile.connectTarget || {};
      options.upstreamProxy = profile.upstreamProxy || readUpstreamProxy(CONFIG_DIR);
      delete options.profileId;
    }
    return localProxyBridge.start(options);
  });
  handle('bridge:local-proxy-stop', () => localProxyBridge.stop());
  handle('bridge:upstream-proxy-probe', (value, options) => probeUpstreamProxy(value, options && typeof options === 'object' ? options : {}));
  handle('bridge:upstream-proxy-get', () => redactUpstreamProxy(readUpstreamProxy(CONFIG_DIR)));
  handle('bridge:upstream-proxy-save', value => {
    const saved = saveUpstreamProxy(CONFIG_DIR, value);
    if (localProxyBridge) localProxyBridge.configure({ upstreamProxy: saved || null });
    return redactUpstreamProxy(saved);
  });
  handle('bridge:dns-probe', async (host, options) => {
    if (typeof host !== 'string' || !host.trim()) throw new Error('A hostname or IP address is required.');
    const safeOptions = options && typeof options === 'object' ? options : {};
    if (safeOptions.upstreamDns !== undefined) dnsRouter.setUpstreamDns(safeOptions.upstreamDns);
    return dnsRouter.probeHost(host.trim(), {
      port: safeOptions.port, timeoutMs: safeOptions.timeoutMs, force: safeOptions.force === true,
    });
  });
  handle('bridge:dns-feedback', (host, ip, answered) => dnsRouter.feedback(host, ip, answered));
  handle('bridge:open-folder', key => {
    const folder = key === 'config' ? CONFIG_DIR : key === 'release' ? path.dirname(app.getPath('exe')) : null;
    if (!folder) throw new Error('Unknown application folder.');
    return shell.openPath(folder);
  });
  handle('bridge:open-docs', () => shell.openExternal('https://github.com/seidk3k/antigravity-openai-bridge/tree/feature/bridge-020-presets-relay#readme'));
  await window.loadFile(path.join(__dirname, 'index.html'));
  if (integrationAutoUpdate && watchdog) {
    watchdog.start();
    setImmediate(() => { try { watchdog.pollNow(); } catch { /* Poll errors are reported to the UI. */ } });
  }
}).catch(() => {
  dialog.showErrorBox('OpenAI Bridge', 'The manager could not start. Your saved profiles and Antigravity installation were not changed.');
  app.quit();
});

app.on('before-quit', () => {
  if (watchdog) watchdog.stop();
  if (relayManager) void relayManager.close();
  if (localProxyBridge) void localProxyBridge.stop();
});
app.on('window-all-closed', () => app.quit());
