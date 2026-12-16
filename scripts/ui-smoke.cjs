'use strict';
// Run with Electron. Uses synthetic profiles and never reads a user config.
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

app.setPath('userData', path.resolve('.stage/ui-smoke-user-data'));

app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 1200, height: 840, show: false,
    webPreferences: { preload: path.resolve('src/desktop/preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const profile = { id: 'demo', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', keyHint: '...demo', apiMode: 'chat', enabled: true,
    timeoutMs: 180000, models: [{ id: 'demo-model', slot: 400, model: 'your-model-id', label: 'My OpenAI model', contextWindow: 128000, maxOutputTokens: 8192, enabled: true }] };
  const initial = { profiles: [], secureStorage: true, installDir: 'C:\\Programs\\Antigravity', version: '0.1.0', supportedVersion: '2.39.0 and 2.41.1' };
  ipcMain.handle('bridge:initial', () => ({ ok: true, value: initial }));
  ipcMain.handle('bridge:save', (_event, input) => {
    assert.equal(input.name, 'Example provider');
    assert.equal(input.models[0].model, 'example-model');
    assert.equal(input.spoofOpenCode, true);
    assert.equal(input.models[0].reasoningEffort, 'max');
    return { ok: true, value: [profile] };
  });
  ipcMain.handle('bridge:inspect', () => ({ ok: true, value: { version: '2.39.0', supported: true, installed: false, running: true } }));
  let contextEnabled = false;
  ipcMain.handle('bridge:enable-context', () => { contextEnabled = true; return { ok: true, value: { enabled: true } }; });
  try {
    await window.loadFile(path.resolve('src/desktop/index.html'));
    await window.webContents.executeJavaScript(`new Promise(resolve => {
      if (document.querySelector('#empty').hidden === false) return resolve();
      const observer = new MutationObserver(() => { observer.disconnect(); resolve(); });
      observer.observe(document.querySelector('#profiles'), { childList: true });
    })`);
    await window.webContents.executeJavaScript(`document.querySelector('#add-profile').click();
      document.querySelector('#provider-name').value='Example provider';
      document.querySelector('.model-id').value='example-model';
      document.querySelector('#spoof-opencode').checked=true;
      document.querySelector('.reasoning-effort').value='max';
      document.querySelector('#profile-form').requestSubmit();`);
    await window.webContents.executeJavaScript(`new Promise(resolve => {
      const dialog = document.querySelector('#profile-dialog');
      if (!dialog.open) return resolve();
      dialog.addEventListener('close', resolve, {once:true});
    })`);
    assert.equal(await window.webContents.executeJavaScript(`document.querySelectorAll('.profile-card').length`), 1);
    fs.mkdirSync('.stage', { recursive: true });
    await window.webContents.executeJavaScript(`document.querySelector('#notice').hidden=true`);
    await window.webContents.executeJavaScript(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    fs.writeFileSync('.stage/providers.png', (await window.webContents.capturePage()).toPNG());
    await window.webContents.executeJavaScript(`document.querySelector('[data-page="integration"]').click()`);
    await window.webContents.executeJavaScript(`new Promise(resolve => {
      if (document.querySelector('#install-status').textContent.includes('running')) return resolve();
      const observer = new MutationObserver(() => { observer.disconnect(); resolve(); });
      observer.observe(document.querySelector('#install-status'), { childList: true });
    })`);
    assert.equal(await window.webContents.executeJavaScript(`document.querySelector('#apply').disabled`), true);
    await window.webContents.executeJavaScript(`document.querySelector('#enable-context').click()`);
    await window.webContents.executeJavaScript(`new Promise(resolve => setTimeout(resolve, 20))`);
    assert.equal(contextEnabled, true);
    await window.webContents.executeJavaScript(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    fs.writeFileSync('.stage/integration.png', (await window.webContents.capturePage()).toPNG());
    console.log('Desktop smoke passed: OpenCode identity, max reasoning, context meter action, and installation blocked while Antigravity runs.');
    app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
});
