'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const CONFIG_DIR = path.join(os.homedir(), '.antigravity-openai-bridge');
const EFFORTS = ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const OPENCODE_USER_AGENT = 'opencode/2.5.1';
const RESERVED_HEADERS = /^(host|content-length|connection|transfer-encoding|cookie|set-cookie|proxy-.*)$/i;

function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temp, data, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function normalizeBaseUrl(value) {
  const url = new URL(String(value).trim());
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('Base URL must not contain credentials, a query, or a fragment.');
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('Use HTTPS, or HTTP on localhost for a local provider.');
  }
  url.pathname = url.pathname.replace(/\/(chat\/completions|responses|models)\/?$/, '').replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}

function endpoint(baseUrl, operation) {
  return `${normalizeBaseUrl(baseUrl)}/${operation}`;
}

function validateHeaders(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Custom headers must be a JSON object.');
  }
  const result = {};
  for (const [key, val] of Object.entries(value)) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || RESERVED_HEADERS.test(key) || typeof val !== 'string' || /[\r\n]/.test(val)) {
      throw new Error('Invalid custom header. Host, cookies, proxy, and transport headers are reserved.');
    }
    result[key] = val;
  }
  return result;
}

function text(value, label, max = 200) {
  const result = String(value ?? '').trim();
  if (!result || result.length > max || /[\x00-\x1f\x7f]/.test(result)) throw new Error(`${label} is required (maximum ${max} characters).`);
  return result;
}

function integer(value, min, max, label) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`${label} must be an integer from ${min} to ${max}.`);
  return n;
}

function validateModel(input, previous, slot) {
  const contextWindow = integer(input.contextWindow ?? 128000, 4096, 4000000, 'Context window');
  const maxOutputTokens = integer(input.maxOutputTokens ?? 8192, 256, Math.floor(contextWindow / 2), 'Output tokens');
  const reasoningEffort = input.reasoningEffort || '';
  const tokenParameter = input.tokenParameter || 'auto';
  if (!EFFORTS.includes(reasoningEffort)) throw new Error('Unsupported reasoning effort.');
  if (!['auto', 'max_tokens', 'max_completion_tokens', 'none'].includes(tokenParameter)) throw new Error('Invalid token limit parameter.');
  return {
    id: previous?.id || crypto.randomBytes(8).toString('hex'),
    slot: previous?.slot ?? slot,
    model: text(input.model, 'Model ID', 300),
    label: text(input.label || input.model, 'Model label', 120),
    contextWindow, maxOutputTokens, reasoningEffort, tokenParameter,
    supportsImages: input.supportsImages === true,
    enabled: input.enabled !== false,
  };
}

const profileRevision = profile => crypto.createHash('sha256').update(JSON.stringify(profile)).digest('hex');

class ConfigStore {
  constructor(safeStorage, directory = CONFIG_DIR) {
    this.safeStorage = safeStorage;
    this.directory = directory;
    this.file = path.join(directory, 'config.json');
  }

  read() {
    if (!fs.existsSync(this.file)) return { schemaVersion: 1, profiles: [] };
    const value = JSON.parse(fs.readFileSync(this.file, 'utf8').replace(/^\uFEFF/, ''));
    if (value.schemaVersion !== 1 || !Array.isArray(value.profiles)) throw new Error('Unsupported bridge configuration format.');
    return value;
  }

  secureAvailable() {
    return this.safeStorage.isEncryptionAvailable() && this.safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
  }

  seal(value) {
    if (!this.secureAvailable()) throw new Error('OS credential encryption is unavailable. No secrets were saved.');
    return this.safeStorage.encryptString(JSON.stringify(value)).toString('base64');
  }

  unseal(profile) {
    if (!profile.credentials) return { apiKey: '', headers: {} };
    if (this.safeStorage.format && profile.credentialFormat !== this.safeStorage.format) throw new Error('This profile uses a different key storage format. Delete the profile and re-enter its key.');
    if (!this.secureAvailable()) throw new Error('OS credential encryption is unavailable.');
    return JSON.parse(this.safeStorage.decryptString(Buffer.from(profile.credentials, 'base64')));
  }

  list() {
    return this.read().profiles.map(profile => {
      const { credentials, ...p } = profile;
      return { ...p, keyHint: p.keyHint || '', hasCredentials: Boolean(credentials), revision: profileRevision(profile) };
    });
  }

  save(input) {
    const config = this.read();
    const previous = config.profiles.find(p => p.id === input.id);
    if (input.id && !previous) throw new Error('Profile no longer exists. Refresh the window.');
    if (previous && input.revision !== profileRevision(previous)) throw new Error('This provider changed in another window. Close this editor and reopen it to load the latest settings.');
    const used = new Set(config.profiles.filter(p => p.id !== input.id).flatMap(p => p.models.map(m => m.slot)));
    for (const m of previous?.models || []) used.add(m.slot);
    if (!Array.isArray(input.models) || input.models.length === 0) throw new Error('Add at least one model.');
    const seenIds = new Set();
    const models = input.models.map(m => {
      const old = previous?.models.find(item => item.id === m.id);
      if (m.id && !old) throw new Error('Unknown model ID.');
      if (old && seenIds.has(old.id)) throw new Error('Duplicate model entry.');
      if (old) seenIds.add(old.id);
      let slot = 400;
      while (used.has(slot) && slot < 600) slot++;
      if (!old && slot >= 600) throw new Error('The bridge supports up to 200 models.');
      const result = validateModel(m, old, slot);
      used.add(result.slot);
      return result;
    });
    const oldSecrets = previous ? this.unseal(previous) : { apiKey: '', headers: {} };
    const apiKey = input.clearKey ? '' : (input.apiKey?.trim() || oldSecrets.apiKey);
    if (/[\r\n]/.test(apiKey)) throw new Error('API key contains a line break.');
    const headers = { ...(input.headers === undefined ? oldSecrets.headers : validateHeaders(input.headers)) };
    const spoofOpenCode = input.spoofOpenCode === undefined ? previous?.spoofOpenCode === true : input.spoofOpenCode === true;
    if (spoofOpenCode) {
      for (const name of Object.keys(headers)) if (name.toLowerCase() === 'user-agent') delete headers[name];
      // Materialize the header as well, so an already installed bridge and
      // detached adapter can use this setting without a runtime update.
      headers['User-Agent'] = OPENCODE_USER_AGENT;
    } else if (previous?.spoofOpenCode) {
      for (const [name, value] of Object.entries(headers)) {
        if (name.toLowerCase() === 'user-agent' && value === OPENCODE_USER_AGENT) delete headers[name];
      }
    }
    const profile = {
      id: previous?.id || crypto.randomBytes(8).toString('hex'),
      name: text(input.name, 'Profile name', 100),
      baseUrl: normalizeBaseUrl(input.baseUrl),
      apiMode: input.apiMode === 'responses' ? 'responses' : 'chat',
      spoofOpenCode,
      enabled: input.enabled !== false,
      timeoutMs: integer(input.timeoutMs ?? 180000, 5000, 600000, 'Timeout'),
      credentials: this.seal({ apiKey, headers }),
      credentialFormat: this.safeStorage.format || 'test-storage',
      keyHint: apiKey ? `...${apiKey.slice(-4)}` : '',
      models,
    };
    config.profiles = config.profiles.filter(p => p.id !== profile.id).concat(profile);
    atomicWrite(this.file, JSON.stringify(config, null, 2) + '\n');
    return this.list();
  }

  remove(id) {
    const config = this.read();
    config.profiles = config.profiles.filter(p => p.id !== id);
    atomicWrite(this.file, JSON.stringify(config, null, 2) + '\n');
    return this.list();
  }

  resolvedModels() {
    const source = fs.existsSync(this.file) ? fs.readFileSync(this.file, 'utf8') : '';
    if (this.resolvedCache?.source === source) return this.resolvedCache.models;
    const models = this.read().profiles.filter(p => p.enabled).flatMap(p => {
      const secrets = this.unseal(p);
      return p.models.filter(m => m.enabled).map(m => ({ ...m, profileId: p.id, profileName: p.name,
        baseUrl: normalizeBaseUrl(p.baseUrl), apiMode: p.apiMode, timeoutMs: p.timeoutMs, spoofOpenCode: p.spoofOpenCode === true,
        apiKey: secrets.apiKey, headers: validateHeaders(secrets.headers) }));
    });
    this.resolvedCache = { source, models };
    return models;
  }
}

module.exports = { ConfigStore, CONFIG_DIR, OPENCODE_USER_AGENT, atomicWrite, normalizeBaseUrl, endpoint, validateHeaders, validateModel };
