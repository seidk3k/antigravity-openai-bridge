'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { parseArchive, readEntry } = require('../src/core/asar.cjs');
const { prepare, apply, restore, inspect, sha256 } = require('../src/core/patcher.cjs');

async function fixture(t) {
  const asar = await import('@electron/asar');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-archive-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  const install = path.join(root, 'install');
  fs.mkdirSync(path.join(source, 'dist'), { recursive: true });
  fs.mkdirSync(path.join(source, 'native'), { recursive: true });
  fs.mkdirSync(path.join(install, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: 'antigravity', version: '2.39.0' }));
  fs.writeFileSync(path.join(source, 'dist/languageServer.js'), 'async function startLanguageServer(port, csrf, options = {}) {\nconst env = { ...process.env, ...loginShellEnv };\n}\n');
  fs.writeFileSync(path.join(source, 'dist/lsDefaults.js'), "exports.LS_CLOUD_CODE_ENDPOINT = 'https://daily-cloudcode-pa.googleapis.com';\nexports.LS_API_SERVER_URL = 'https://generativelanguage.googleapis.com';\n");
  fs.writeFileSync(path.join(source, 'native/binary.node'), 'unpacked fixture');
  const archive = path.join(install, 'resources/app.asar');
  await asar.createPackageWithOptions(source, archive, { unpack: '**/*.node' });
  return { asar, root, install, archive };
}

test('ASAR rewrite is readable by Electron tooling and preserves unpacked files', async t => {
  const f = await fixture(t);
  const original = sha256(f.archive);
  const plan = prepare(f.install, { stageRoot: path.join(f.root, 'stage') });
  const stage = path.join(plan.directory, 'app.asar');
  const patched = parseArchive(stage);
  assert.match(readEntry(patched, 'dist/languageServer.js').toString(), /beforeStart\(\)/);
  assert.equal(f.asar.extractFile(stage, path.join('dist', 'openai-bridge', 'bootstrap.cjs')).toString().includes('startRouter'), true);
  assert.equal(f.asar.statFile(stage, path.join('native', 'binary.node')).unpacked, true);
  assert.equal(sha256(f.archive), original);
  assert.throws(() => apply(plan.directory, { runningCheck: () => true }), /Antigravity is running/);
  assert.equal(sha256(f.archive), original);
  const receipt = apply(plan.directory, { runningCheck: () => false });
  assert.equal(inspect(f.install).installed, true);
  assert.equal(sha256(path.join(receipt.backupDir, 'app.asar')), original);
  assert.equal(fs.readFileSync(`${f.archive}.unpacked/native/binary.node`, 'utf8'), 'unpacked fixture');
  restore(f.install, { runningCheck: () => false });
  assert.equal(sha256(f.archive), original);
});

test('changed source, changed stage, and unsupported versions cannot be overwritten', async t => {
  const f = await fixture(t);
  const plan = prepare(f.install, { stageRoot: path.join(f.root, 'stage') });
  fs.appendFileSync(path.join(plan.directory, 'app.asar'), 'changed');
  assert.throws(() => apply(plan.directory, { runningCheck: () => false }), /changed/);
  assert.equal(inspect(f.install).installed, false);
  fs.writeFileSync(f.archive, 'not an archive');
  assert.throws(() => inspect(f.install), /Invalid ASAR/);
});

test('restore refuses to overwrite external application modifications', async t => {
  const f = await fixture(t);
  const plan = prepare(f.install, { stageRoot: path.join(f.root, 'stage') });
  apply(plan.directory, { runningCheck: () => false });
  fs.appendFileSync(f.archive, 'external change');
  const changed = sha256(f.archive);
  assert.throws(() => restore(f.install, { runningCheck: () => false }), /No matching backup/);
  assert.equal(sha256(f.archive), changed);
});
