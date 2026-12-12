'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { ConfigStore, normalizeBaseUrl, endpoint, validateHeaders } = require('../src/core/config.cjs');

function mockStorage() {
  const key = crypto.randomBytes(32);
  return { isEncryptionAvailable: () => true,
    encryptString: value => { const iv = crypto.randomBytes(12); const cipher = crypto.createCipheriv('aes-256-gcm', key, iv); const bytes = Buffer.concat([cipher.update(value), cipher.final()]); return Buffer.concat([iv, cipher.getAuthTag(), bytes]); },
    decryptString: bytes => { const cipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12)); cipher.setAuthTag(bytes.subarray(12, 28)); return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString(); },
  };
}

test('URLs preserve provider prefixes and reject credential-bearing or insecure remote URLs', () => {
  assert.equal(normalizeBaseUrl('https://example.com/openai/v1/chat/completions/'), 'https://example.com/openai/v1');
  assert.equal(endpoint('http://localhost:11434/v1/', 'models'), 'http://localhost:11434/v1/models');
  for (const url of ['http://remote.example/v1', 'https://key@example.com/v1', 'https://example.com/v1?key=secret', 'file:///etc/keys']) assert.throws(() => normalizeBaseUrl(url));
  assert.throws(() => validateHeaders({ Host: 'external' }));
  assert.throws(() => validateHeaders({ 'x-key': 'value\r\ninjected: secret' }));
});

test('credentials and custom header secrets remain encrypted; editing and deletion preserve other profiles', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-config-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = new ConfigStore(mockStorage(), directory);
  const input = { name: 'Account one', baseUrl: 'https://example.com/v1', apiKey: 'sk-test-123456', headers: { 'x-api-secret': 'private-header-value' }, models: [{ model: 'test-model' }] };
  const list = store.save(input);
  const id = list[0].id;
  const onDisk = fs.readFileSync(store.file, 'utf8');
  assert.ok(!onDisk.includes(input.apiKey));
  assert.ok(!onDisk.includes('private-header-value'));
  assert.ok(!JSON.stringify(list).includes('credentials'));
  store.save({ ...list[0], apiKey: '', name: 'Edited' });
  assert.equal(store.resolvedModels()[0].apiKey, input.apiKey);
  assert.equal(store.resolvedModels()[0].headers['x-api-secret'], 'private-header-value');
  assert.equal(store.list()[0].models[0].slot, 400);
  store.save({ ...input, name: 'Account two', baseUrl: 'http://127.0.0.1:1234/v1' });
  assert.equal(store.list()[1].models[0].slot, 401);
  store.remove(id);
  assert.equal(store.list().length, 1);
  assert.equal(store.list()[0].name, 'Account two');
});

test('unavailable or plaintext OS storage refuses to write keys', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-storage-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const storage of [{ isEncryptionAvailable: () => false }, { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'basic_text' }]) {
    const store = new ConfigStore(storage, directory);
    assert.throws(() => store.save({ name: 'test', baseUrl: 'https://example.com', apiKey: 'secret', models: [{ model: 'm' }] }));
    assert.equal(fs.existsSync(store.file), false);
  }
});

test('a stale manager cannot restore an old endpoint, API mode, or model after an external repair', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-stale-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const storage = mockStorage();
  const manager = new ConfigStore(storage, directory);
  const repair = new ConfigStore(storage, directory);
  const stale = manager.save({ name: 'Gateway', baseUrl: 'https://example.com/v1', apiMode: 'chat', models: [{ model: 'provider/model' }] })[0];
  repair.save({ ...repair.list()[0], apiMode: 'responses', baseUrl: 'http://127.0.0.1:12345/v1', models: [{ ...stale.models[0], model: 'model' }] });
  const before = fs.readFileSync(manager.file);
  assert.throws(() => manager.save({ ...stale, name: 'Old editor' }), /changed in another window/);
  assert.deepEqual(fs.readFileSync(manager.file), before);
  const current = manager.list()[0];
  assert.equal(current.apiMode, 'responses');
  assert.equal(current.models[0].model, 'model');
  manager.save({ ...current, name: 'Refreshed editor' });
  assert.equal(manager.list()[0].name, 'Refreshed editor');
});

test('invalid token budgets and duplicate models cannot corrupt saved configuration', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-budget-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = new ConfigStore(mockStorage(), directory);
  const input = { name: 'test', baseUrl: 'https://example.com', models: [{ model: 'm', contextWindow: 4096, maxOutputTokens: 8192 }] };
  assert.throws(() => store.save(input));
  store.save({ ...input, models: [{ model: 'm' }] });
  const before = fs.readFileSync(store.file);
  const profile = store.list()[0];
  assert.throws(() => store.save({ ...profile, models: [profile.models[0], profile.models[0]] }));
  assert.deepEqual(fs.readFileSync(store.file), before);
});

test('OpenCode identity applies per provider, survives edits, and can be disabled without losing other headers', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-opencode-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = new ConfigStore(mockStorage(), directory);
  let profile = store.save({ name: 'Custom gateway', baseUrl: 'https://example.com/v1', spoofOpenCode: true,
    headers: { 'uSeR-aGeNt': 'previous-client', 'x-custom-secret': 'preserved' }, models: [{ model: 'test-model', reasoningEffort: 'max' }] })[0];
  let resolved = store.resolvedModels()[0];
  assert.equal(profile.spoofOpenCode, true);
  assert.equal(resolved.headers['User-Agent'], 'opencode/2.5.1');
  assert.equal(Object.keys(resolved.headers).filter(k => k.toLowerCase() === 'user-agent').length, 1);
  assert.equal(resolved.reasoningEffort, 'max');
  profile = store.save({ ...profile, name: 'Edited' })[0];
  assert.equal(store.resolvedModels()[0].headers['User-Agent'], 'opencode/2.5.1');
  store.save({ ...profile, spoofOpenCode: false });
  resolved = store.resolvedModels()[0];
  assert.equal(resolved.headers['User-Agent'], undefined);
  assert.equal(resolved.headers['x-custom-secret'], 'preserved');
});
