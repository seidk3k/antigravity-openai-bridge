'use strict';

// Detection and normalization of HTTP 400/403 location-restriction responses.
// No provider text is ever forwarded: only fixed, localized messages leave.
const LOCATION_MESSAGES = Object.freeze({
  location_restricted: Object.freeze({
    message: 'The provider rejected the request because of a location restriction. No automatic retry, route change, or access bypass was attempted.',
    messageRu: 'Провайдер отклонил запрос из-за регионального ограничения. Автоматический повтор, смена маршрута или обход ограничения не выполнялись.',
  }),
  provider_http: Object.freeze({
    message: 'The provider returned an unsuccessful HTTP status. No automatic retry or route change was attempted.',
    messageRu: 'Провайдер вернул ошибочный статус HTTP. Автоматический повтор и смена маршрута не выполнялись.',
  }),
});

const LOCATION_RULES = Object.freeze([
  Object.freeze({ status: 400, reason: 'user_location_not_supported', pattern: /user location is not supported/i }),
  Object.freeze({ status: 403, reason: 'unsupported_location', pattern: /"reason"\s*:\s*"unsupported_location"/i }),
  Object.freeze({ status: 403, reason: 'location_not_eligible', pattern: /your location is not eligible for this service/i }),
]);

function bodyText(body) {
  if (typeof body === 'string') return body;
  if (Buffer.isBuffer(body)) return body.toString('utf8');
  if (body && typeof body === 'object') {
    try { return JSON.stringify(body); } catch { return ''; }
  }
  return '';
}

function normalizeCompatFlags(source) {
  return {
    spoofOpenCode: source?.spoofOpenCode === true,
    normalizeCompatState: source?.normalizeCompatState === true,
  };
}

function detectLocationRestriction(status, body) {
  const code = Number(status);
  if (code !== 400 && code !== 403) return null;
  const text = bodyText(body);
  if (!text) return null;
  for (const rule of LOCATION_RULES) {
    if (rule.status === code && rule.pattern.test(text)) {
      const copy = LOCATION_MESSAGES.location_restricted;
      return { status: code, code: 'location_restricted', reason: rule.reason, category: 'location', retryable: false,
        message: copy.message, messageRu: copy.messageRu };
    }
  }
  return null;
}

function normalizeProviderError(status, body, options = {}) {
  const flags = normalizeCompatFlags(options);
  const safeStatus = Number.isInteger(status) && status >= 100 && status <= 599 ? status : 502;
  const restriction = detectLocationRestriction(safeStatus, body);
  if (restriction) {
    return { ...restriction, normalized: true, compatProfileActive: flags.spoofOpenCode, compatNormalization: flags.normalizeCompatState };
  }
  const copy = LOCATION_MESSAGES.provider_http;
  return { status: safeStatus, code: 'provider_http', category: 'http', retryable: false, message: copy.message, messageRu: copy.messageRu,
    normalized: flags.normalizeCompatState, compatProfileActive: flags.spoofOpenCode, compatNormalization: flags.normalizeCompatState };
}

module.exports = { LOCATION_RULES, LOCATION_MESSAGES, normalizeCompatFlags, detectLocationRestriction, normalizeProviderError };
