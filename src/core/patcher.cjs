'use strict';

const fs = require('node:fs');
const archiveFs = require('./archive-fs.cjs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { parseArchive, readEntry, rewriteArchive } = require('./asar.cjs');
const { CONFIG_DIR, atomicWrite } = require('./config.cjs');

const SUPPORTED_VERSIONS = ['2.39.0', '2.41.1'];
const RUNTIME_VERSION = '0.2.0';
const MARKER = `/* antigravity-openai-bridge:${RUNTIME_VERSION} */`;
const runtimeVersion = source => /\/\* antigravity-openai-bridge:(\d+\.\d+\.\d+) \*\//.exec(source)?.[1] ?? null;
const START_ANCHOR = 'async function startLanguageServer(port, csrf, options = {}) {';
const ENV_ANCHOR = 'const env = { ...process.env, ...loginShellEnv };';
const sha256 = file => crypto.createHash('sha256').update(archiveFs.readFileSync(file)).digest('hex');
const samePath = (left, right) => {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
};

function discoverInstall() {
  const root = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = [path.join(root, 'Programs', 'Antigravity'), path.join(root, 'Programs', 'antigravity')];
  return candidates.find(p => archiveFs.existsSync(path.join(p, 'resources', 'app.asar'))) || '';
}

function inspect(installDir) {
  const root = path.resolve(installDir);
  const archivePath = path.join(root, 'resources', 'app.asar');
  const archive = parseArchive(archivePath);
  const manifest = JSON.parse(readEntry(archive, 'package.json').toString('utf8'));
  const ls = readEntry(archive, 'dist/languageServer.js').toString('utf8');
  const defaults = readEntry(archive, 'dist/lsDefaults.js').toString('utf8');
  const bridgeVersion = runtimeVersion(ls);
  const installed = Boolean(bridgeVersion);
  const canUpgrade = ['0.1.0', '0.1.3', '0.1.4', '0.1.5', '0.1.6', '0.1.7', '0.1.8'].includes(bridgeVersion);
  const supported = manifest.name === 'antigravity' && SUPPORTED_VERSIONS.includes(manifest.version) &&
    ls.split(START_ANCHOR).length === 2 && ls.split(ENV_ANCHOR).length === 2 &&
    defaults.includes("exports.LS_CLOUD_CODE_ENDPOINT = 'https://daily-cloudcode-pa.googleapis.com'") &&
    defaults.includes("exports.LS_API_SERVER_URL = 'https://generativelanguage.googleapis.com'");
  return { root, archivePath, version: manifest.version, installed, bridgeVersion, canUpgrade, supported, sha256: sha256(archivePath) };
}

function matchingBackup(info) {
  if (!info.canUpgrade) return null;
  const resources = path.join(info.root, 'resources');
  for (const name of archiveFs.readdirSync(resources).filter(item => /^openai-bridge-backup-[a-f0-9]{16}$/.test(item))) {
    const backupDir = path.join(resources, name);
    const backup = path.join(backupDir, 'app.asar');
    try {
      const receipt = JSON.parse(archiveFs.readFileSync(path.join(backupDir, 'receipt.json'), 'utf8'));
      const sourceSha256 = sha256(backup);
      if (!samePath(receipt.installDir, info.root) || receipt.version !== info.version ||
          ![receipt.installedSha256, receipt.previousInstalledSha256].includes(info.sha256) || receipt.sourceSha256 !== sourceSha256 ||
          name !== `openai-bridge-backup-${sourceSha256.slice(0, 16)}`) continue;
      const original = parseArchive(backup);
      const manifest = JSON.parse(readEntry(original, 'package.json').toString('utf8'));
      const ls = readEntry(original, 'dist/languageServer.js').toString('utf8');
      const defaults = readEntry(original, 'dist/lsDefaults.js').toString('utf8');
      const supported = manifest.name === 'antigravity' && SUPPORTED_VERSIONS.includes(manifest.version) &&
        !runtimeVersion(ls) && ls.split(START_ANCHOR).length === 2 &&
        ls.split(ENV_ANCHOR).length === 2 &&
        defaults.includes("exports.LS_CLOUD_CODE_ENDPOINT = 'https://daily-cloudcode-pa.googleapis.com'") &&
        defaults.includes("exports.LS_API_SERVER_URL = 'https://generativelanguage.googleapis.com'");
      if (supported) return { backup, sourceSha256 };
    } catch { /* Ignore incomplete or stale recovery records. */ }
  }
  return null;
}

function isAntigravityRunning() {
  if (process.platform !== 'win32') throw new Error('Installation changes are supported on Windows only.');
  const output = execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq Antigravity.exe', '/FO', 'CSV', '/NH'], {
    encoding: 'utf8', windowsHide: true, timeout: 10000,
  });
  return /^"Antigravity\.exe"/im.test(output);
}

function prepare(installDir, { stageRoot = path.join(CONFIG_DIR, 'staging') } = {}) {
  const info = inspect(installDir);
  let sourcePath = info.archivePath;
  let upgradeFrom;
  if (info.installed) {
    if (info.bridgeVersion === RUNTIME_VERSION) throw new Error('The current bridge runtime is already installed.');
    const original = matchingBackup(info);
    if (!original) throw new Error('No verified original archive matches this installed bridge. Restore it manually before preparing an update.');
    sourcePath = original.backup;
    upgradeFrom = info.bridgeVersion;
  }
  if (!info.supported) throw new Error(`This release supports Antigravity App ${SUPPORTED_VERSIONS.join(' and ')} with its original module layout. Detected ${info.version}.`);
  const directory = path.join(stageRoot, `${info.version}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const archive = parseArchive(sourcePath);
  let ls = readEntry(archive, 'dist/languageServer.js').toString('utf8');
  ls = ls.replace(START_ANCHOR, `${START_ANCHOR}\n    ${MARKER}\n    await require('./openai-bridge/bootstrap.cjs').beforeStart();`);
  ls = ls.replace(ENV_ANCHOR, `${ENV_ANCHOR}\n        Object.assign(env, require('./openai-bridge/bootstrap.cjs').childEnv());`);
  const replacements = { 'dist/languageServer.js': ls };
  const core = __dirname;
  for (const name of ['config.cjs', 'presets.cjs', 'transfer.cjs', 'credentials.cjs', 'protocol.cjs', 'transport.cjs', 'system-proxy.cjs', 'turn-guard.cjs', 'session-key.cjs', 'router.cjs', 'relay.cjs', 'relay-manager.cjs']) {
    replacements[`dist/openai-bridge/core/${name}`] = fs.readFileSync(path.join(core, name));
  }
  replacements['dist/openai-bridge/bootstrap.cjs'] = fs.readFileSync(path.join(core, '..', 'runtime', 'bootstrap.cjs'));
  const stagedArchive = path.join(directory, 'app.asar');
  const summary = rewriteArchive(sourcePath, stagedArchive, replacements);
  const staged = parseArchive(stagedArchive);
  for (const [name, contents] of Object.entries(replacements)) {
    if (!readEntry(staged, name).equals(Buffer.from(contents))) throw new Error('Staged archive verification failed.');
  }
  const plan = { schemaVersion: 1, bridgeVersion: RUNTIME_VERSION, ...(upgradeFrom && { upgradeFrom }), version: info.version, installDir: info.root,
    sourceSha256: sha256(sourcePath), ...(upgradeFrom && { installedSourceSha256: info.sha256 }), stagedSha256: sha256(stagedArchive), files: summary.files,
    preparedAt: new Date().toISOString() };
  atomicWrite(path.join(directory, 'plan.json'), JSON.stringify(plan, null, 2));
  return { ...plan, directory };
}

function apply(directory, { runningCheck = isAntigravityRunning } = {}) {
  if (runningCheck()) throw new Error('Antigravity is running. Close it yourself when its active work is complete, then apply the prepared integration.');
  const plan = JSON.parse(fs.readFileSync(path.join(directory, 'plan.json'), 'utf8'));
  if (plan.schemaVersion !== 1 || plan.bridgeVersion !== RUNTIME_VERSION) throw new Error('Unsupported installation plan. Prepare again.');
  const info = inspect(plan.installDir);
  const staged = path.join(directory, 'app.asar');
  const upgrading = info.installed && info.bridgeVersion === plan.upgradeFrom && info.sha256 === plan.installedSourceSha256;
  if (!info.supported || (info.installed && !upgrading) || (!upgrading && info.sha256 !== plan.sourceSha256) || sha256(staged) !== plan.stagedSha256) throw new Error('Antigravity or the prepared archive changed. Prepare again.');
  const original = upgrading ? matchingBackup(info) : null;
  if (upgrading && (!original || original.sourceSha256 !== plan.sourceSha256)) throw new Error('The original application backup could not be verified. No files were replaced.');
  const backupDir = path.join(plan.installDir, 'resources', `openai-bridge-backup-${plan.sourceSha256.slice(0, 16)}`);
  archiveFs.mkdirSync(backupDir, { recursive: true });
  const backup = path.join(backupDir, 'app.asar');
  if (!archiveFs.existsSync(backup)) archiveFs.copyFileSync(info.archivePath, backup, archiveFs.constants.COPYFILE_EXCL);
  if (sha256(backup) !== plan.sourceSha256) throw new Error('The backup did not pass checksum verification.');
  if (upgrading) {
    const previous = path.join(backupDir, `previous-${info.sha256.slice(0, 16)}.asar`);
    if (!archiveFs.existsSync(previous)) archiveFs.copyFileSync(info.archivePath, previous, archiveFs.constants.COPYFILE_EXCL);
    if (sha256(previous) !== info.sha256) throw new Error('The previous runtime backup did not pass checksum verification.');
  }
  const receipt = { ...plan, backupDir, installedSha256: plan.stagedSha256, previousInstalledSha256: info.sha256 };
  // The durable receipt accepts the current and next verified archive hashes,
  // so a failure before or after atomic replacement remains recoverable.
  atomicWrite(path.join(backupDir, 'receipt.json'), JSON.stringify(receipt, null, 2));
  const temp = `${info.archivePath}.openai-bridge-${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    archiveFs.copyFileSync(staged, temp, archiveFs.constants.COPYFILE_EXCL);
    if (runningCheck()) throw new Error('Antigravity started during installation. No files were replaced.');
    if (sha256(info.archivePath) !== info.sha256) throw new Error('Antigravity changed during installation. Prepare again.');
    archiveFs.renameSync(temp, info.archivePath);
  } finally { if (archiveFs.existsSync(temp)) archiveFs.unlinkSync(temp); }
  return receipt;
}

function restore(installDir, { runningCheck = isAntigravityRunning } = {}) {
  if (runningCheck()) throw new Error('Close Antigravity yourself before restoring the integration.');
  const info = inspect(installDir);
  if (!info.installed) throw new Error('This installation does not contain the bridge.');
  const resources = path.join(installDir, 'resources');
  for (const dir of archiveFs.readdirSync(resources).filter(n => /^openai-bridge-backup-[a-f0-9]{16}$/.test(n))) {
    const receiptPath = path.join(resources, dir, 'receipt.json');
    if (!archiveFs.existsSync(receiptPath)) continue;
    const receipt = JSON.parse(archiveFs.readFileSync(receiptPath, 'utf8'));
    if (![receipt.installedSha256, receipt.previousInstalledSha256].includes(info.sha256)) continue;
    const backup = path.join(resources, dir, 'app.asar');
    if (sha256(backup) !== receipt.sourceSha256) throw new Error('Original backup checksum does not match.');
    const temp = `${info.archivePath}.restore-${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      archiveFs.copyFileSync(backup, temp, archiveFs.constants.COPYFILE_EXCL);
      if (runningCheck() || sha256(info.archivePath) !== info.sha256) throw new Error('Antigravity started or changed during restore.');
      archiveFs.renameSync(temp, info.archivePath);
    } finally { if (archiveFs.existsSync(temp)) archiveFs.unlinkSync(temp); }
    return { restored: true, version: receipt.version };
  }
  throw new Error('No matching backup was found. No files were changed.');
}

module.exports = { SUPPORTED_VERSIONS, RUNTIME_VERSION, MARKER, discoverInstall, inspect, prepare, apply, restore, isAntigravityRunning, sha256 };
