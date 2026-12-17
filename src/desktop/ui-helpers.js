'use strict';

// Pure, dependency-free projections shared by the renderer and local Node tests.
(function expose(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BridgeUI = Object.freeze(api);
})(typeof globalThis === 'object' ? globalThis : this, () => {
  const MODEL_FIELDS = Object.freeze(['model', 'label', 'contextWindow', 'maxOutputTokens', 'reasoningEffort',
    'tokenParameter', 'supportsImages', 'enabled', 'parameterMode', 'temperature', 'topP', 'presetId']);
  const GENERIC_MODEL = Object.freeze({ model: '', label: '', contextWindow: 32768, maxOutputTokens: 4096,
    reasoningEffort: '', tokenParameter: 'auto', supportsImages: false, enabled: true, parameterMode: 'auto' });
  const RELAY_DEFAULTS = Object.freeze({ enabled: false, proxyMode: 'direct', proxyUrl: '',
    forceStream: false, filterPlaceholders: false, timeoutMs: 180000 });
  const NETWORK_DEFAULTS = Object.freeze({ localProxyEnabled: false, upstreamProxy: '', upstreamDns: '', connectTarget: {} });

  function project(source, fields) {
    const result = {};
    for (const key of fields) if (source?.[key] !== undefined) result[key] = source[key];
    return result;
  }
  function modelInput(source, preserveId = true) {
    return project(source, preserveId ? ['id', ...MODEL_FIELDS] : MODEL_FIELDS);
  }
  function relayInput(source) {
    return { ...RELAY_DEFAULTS, ...project(source, Object.keys(RELAY_DEFAULTS)) };
  }
  function redactProxyUrl(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    return text.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]+@/i, '$1');
  }
  function connectTargetValue(source) {
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      const result = {};
      for (const [key, value] of Object.entries(source)) if (typeof value === 'string') result[key] = value;
      return result;
    }
    return {};
  }
  function networkInput(source, redact = false) {
    const upstreamProxy = String(source?.upstreamProxy || '').trim();
    return {
      localProxyEnabled: source?.localProxyEnabled === true,
      upstreamProxy: redact ? redactProxyUrl(upstreamProxy) : upstreamProxy,
      upstreamDns: Array.isArray(source?.upstreamDns) ? source.upstreamDns.join(',') : String(source?.upstreamDns || '').trim(),
      connectTarget: connectTargetValue(source?.connectTarget),
    };
  }
  function profileInput(source, changes = {}) {
    return { ...project(source, ['id', 'revision', 'name', 'baseUrl', 'apiMode', 'enabled', 'timeoutMs']),
      spoofOpenCode: source?.spoofOpenCode === true,
      normalizeCompatState: source?.normalizeCompatState === true,
      ...networkInput(source),
      models: (source.models || []).map(model => modelInput(model)), relay: relayInput(source.relay), ...changes };
  }
  function presetProfile(source) {
    return { ...project(source, ['name', 'baseUrl', 'apiMode', 'enabled', 'timeoutMs']),
      spoofOpenCode: source?.spoofOpenCode === true,
      normalizeCompatState: source?.normalizeCompatState === true,
      ...networkInput(source, true),
      models: (source.models || []).map(model => modelInput(model, false)), relay: relayInput(source.relay) };
  }
  function modelValues(source = {}) {
    return { ...GENERIC_MODEL, ...modelInput(source) };
  }
  function normalizeDiscovered(input) {
    if (!Array.isArray(input)) return [];
    const seen = new Set();
    const result = [];
    for (const item of input) {
      const id = typeof item === 'string' ? item : item?.id;
      if (typeof id !== 'string' || !id.trim() || id.length > 500 || /[\x00-\x1f\x7f]/.test(id) || seen.has(id)) continue;
      seen.add(id);
      const model = { id };
      for (const key of ['contextWindow', 'maxOutputTokens']) {
        if (Number.isSafeInteger(item?.[key]) && item[key] > 0) model[key] = item[key];
      }
      result.push(model);
      if (result.length >= 10000) break;
    }
    return result.sort((a, b) => a.id.localeCompare(b.id));
  }
  function visibleModels(profile, query = '', filter = 'all') {
    const needle = String(query).trim().toLocaleLowerCase();
    const profileMatch = [profile.name, profile.baseUrl, profile.apiMode].some(value => String(value || '').toLocaleLowerCase().includes(needle));
    return (profile.models || []).filter(model => {
      const enabled = profile.enabled !== false && model.enabled !== false;
      return (filter === 'all' || enabled === (filter === 'enabled')) &&
        (profileMatch || [model.label, model.model].some(value => String(value || '').toLocaleLowerCase().includes(needle)));
    });
  }
  function optionalNumber(value, min, max) {
    if (String(value ?? '').trim() === '') return undefined;
    const number = Number(value);
    if (!Number.isFinite(number) || number < min || number > max) throw new RangeError('optionalNumber');
    return number;
  }
  function validateDraft(input) {
    const errors = [];
    if (!String(input.name || '').trim() || input.name.length > 100 || /[\x00-\x1f\x7f]/.test(input.name)) errors.push('nameRequired');
    try {
      const url = new URL(input.baseUrl);
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (url.username || url.password || url.search || url.hash ||
          (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))) throw new Error();
    } catch { errors.push('urlInvalid'); }
    if (!Number.isSafeInteger(input.timeoutMs) || input.timeoutMs < 5000 || input.timeoutMs > 600000) errors.push('timeoutInvalid');
    if (!input.models?.length) errors.push('modelsRequired');
    for (const model of input.models || []) {
      if (!String(model.model || '').trim() || model.model.length > 300 || /[\x00-\x1f\x7f]/.test(model.model)) errors.push('modelRequired');
      if (!Number.isSafeInteger(model.contextWindow) || model.contextWindow < 4096 || model.contextWindow > 4000000 ||
          !Number.isSafeInteger(model.maxOutputTokens) || model.maxOutputTokens < 256 || model.maxOutputTokens > Math.floor(model.contextWindow / 2)) errors.push('tokensInvalid');
      for (const [key, max] of [['temperature', 2], ['topP', 1]]) {
        if (model[key] !== undefined && (typeof model[key] !== 'number' || !Number.isFinite(model[key]) || model[key] < 0 || model[key] > max)) errors.push('samplingInvalid');
      }
    }
    const relay = relayInput(input.relay);
    if (!['direct', 'system', 'custom'].includes(relay.proxyMode)) errors.push('proxyInvalid');
    if (!Number.isSafeInteger(relay.timeoutMs) || relay.timeoutMs < 5000 || relay.timeoutMs > 600000) errors.push('relayTimeoutInvalid');
    if (relay.proxyMode === 'custom' || relay.proxyUrl) {
      try {
        const url = new URL(relay.proxyUrl);
        if (!['http:', 'https:'].includes(url.protocol) || !(['localhost', '[::1]'].includes(url.hostname) || /^127(?:\.\d{1,3}){3}$/.test(url.hostname)) ||
            url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error();
      } catch { errors.push('proxyInvalid'); }
    }
    if (typeof input.upstreamProxy === 'string' && input.upstreamProxy.trim()) {
      try {
        const text = input.upstreamProxy.trim();
        if (/[\x00-\x20\x7f]/.test(text)) throw new Error();
        const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
        if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.search || url.hash || (url.pathname && url.pathname !== '/')) throw new Error();
        if (url.port && (!/^\d+$/.test(url.port) || Number(url.port) < 1 || Number(url.port) > 65535)) throw new Error();
      } catch { errors.push('upstreamProxyInvalid'); }
    }
    if (typeof input.upstreamDns === 'string' && input.upstreamDns.trim()) {
      const servers = input.upstreamDns.split(/[\s,;]+/).filter(Boolean);
      const valid = servers.length > 0 && servers.every(server => {
        let value = server;
        if (`${value}`.startsWith('[')) {
          const close = value.indexOf(']');
          if (close < 0) return false;
          const rest = value.slice(close + 1);
          value = value.slice(1, close);
          if (rest && !/^:\d{1,5}$/.test(rest)) return false;
          return /^[0-9a-f:.]+$/i.test(value) && value.includes(':');
        }
        const colon = value.lastIndexOf(':');
        if (colon > 0 && value.indexOf(':') === colon) {
          if (!/^\d{1,5}$/.test(value.slice(colon + 1))) return false;
          value = value.slice(0, colon);
        }
        return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(value) && value.split('.').every(part => Number(part) <= 255) || /^[0-9a-f:]+$/i.test(value) && value.includes(':');
      });
      if (!valid) errors.push('dnsInvalid');
    }
    if (input.connectTarget !== undefined && input.connectTarget !== null) {
      const target = input.connectTarget;
      if (typeof target !== 'object' || Array.isArray(target) ||
          Object.entries(target).some(([key, value]) => typeof key !== 'string' || !key.trim() || /[\x00-\x1f\x7f\s/\\@?#]/.test(key.trim()) ||
            typeof value !== 'string' || !value.trim() || /[\x00-\x1f\x7f\s/\\@?#]/.test(value.trim()))) errors.push('connectTargetInvalid');
    }
    return [...new Set(errors)];
  }
  function reportView(report) {
    if (!report || !Array.isArray(report.checks)) return { legacy: true, ok: false, summary: '', checks: [] };
    return { legacy: false, canceled: report.canceled === true, ok: report.ok === true, summary: String(report.summary || '').slice(0, 2000),
      checks: report.checks.slice(0, 30).map(check => ({
        name: String(check.name || '').slice(0, 200), ok: check.ok === true,
        status: Number.isInteger(check.status) ? check.status : undefined,
        durationMs: Number.isFinite(check.durationMs) ? Math.max(0, Math.round(check.durationMs)) : undefined,
        category: String(check.category || '').slice(0, 100), message: String(check.message || '').slice(0, 2000),
      })) };
  }
  return { MODEL_FIELDS, GENERIC_MODEL, RELAY_DEFAULTS, NETWORK_DEFAULTS, modelInput, modelValues, relayInput,
    redactProxyUrl, networkInput, profileInput, presetProfile, normalizeDiscovered, visibleModels, optionalNumber, validateDraft, reportView };
});
