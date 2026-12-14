'use strict';

const crypto = require('node:crypto');

// Coding gateways use a stable session identifier for sticky account routing
// and upstream prompt caching. Derive one from the oldest stable part of the
// conversation so it survives new turns, tool results and Antigravity's own
// context-summary rewrites.
const isCall = item => item.type === 'function_call' || item.type === 'custom_tool_call';
const isSummary = text => /^\s*<CONTEXT_SUMMARY>/i.test(text);

function contentText(value) {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value.map(part => {
    if (!part || typeof part !== 'object') return '';
    if (part.type === 'input_text' || part.type === 'output_text' || part.type === 'text') return part.text || '';
    return '';
  }).join('\n');
}

function responsesSessionKey({ model, input } = {}) {
  if (!Array.isArray(input) || !input.length) return '';
  const users = input.filter(item => item?.role === 'user');
  const plainUsers = users.filter(item => !isSummary(contentText(item.content)));
  const firstCall = input.find(isCall);
  let anchor = '';
  if (plainUsers.length) {
    // The oldest ordinary request stays put while later turns are appended.
    anchor = `user:${contentText(plainUsers[0].content).slice(0, 4000)}`;
  } else if (firstCall?.call_id) {
    // A long tool run may have summarized every older user turn. The first
    // tool call is still shared by every request in the same conversation.
    anchor = `call:${firstCall.call_id}`;
  } else if (users.length) {
    // A summary-only history has no native request left. Its opening text is
    // more stable than the summary's trailing details.
    anchor = `summary:${contentText(users[0].content).slice(0, 2000)}`;
  }
  if (!anchor) return '';
  return `ag_${crypto.createHash('sha256').update(`${model || ''}\n${anchor}`).digest('hex').slice(0, 40)}`;
}

module.exports = { responsesSessionKey };
