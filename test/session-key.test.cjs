'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { responsesSessionKey } = require('../src/core/session-key.cjs');

const tool = [
  { role: 'assistant', content: 'Working' },
  { type: 'function_call', call_id: 'call_first', name: 'read', arguments: '{}' },
  { type: 'function_call_output', call_id: 'call_first', output: 'result' },
];

test('session keys stay stable while a conversation grows', () => {
  const first = responsesSessionKey({ model: 'gpt-test', input: [{ role: 'user', content: 'Fix the bug' }, ...tool] });
  const next = responsesSessionKey({ model: 'gpt-test', input: [
    { role: 'user', content: 'Fix the bug' }, ...tool,
    { role: 'assistant', content: 'Step 2' }, { type: 'function_call', call_id: 'call_second', name: 'read', arguments: '{}' },
    { type: 'function_call_output', call_id: 'call_second', output: 'result' },
  ] });
  assert.match(first, /^ag_[a-f0-9]{40}$/);
  assert.equal(next, first);
});

test('an ordinary first request anchors the key even after tools start', () => {
  const first = responsesSessionKey({ model: 'gpt-test', input: [{ role: 'user', content: 'Fix the bug' }] });
  const next = responsesSessionKey({ model: 'gpt-test', input: [{ role: 'user', content: 'Fix the bug' }, ...tool] });
  assert.equal(next, first);
});

test('a summarized history without a user turn falls back to its first tool call', () => {
  const summarized = [
    { role: 'user', content: '<CONTEXT_SUMMARY> The following is a summary of older work. </CONTEXT_SUMMARY>' },
    ...tool,
  ];
  const first = responsesSessionKey({ model: 'gpt-test', input: summarized });
  const next = responsesSessionKey({ model: 'gpt-test', input: [
    ...summarized, { role: 'assistant', content: 'More work' },
    { type: 'function_call', call_id: 'call_later', name: 'read', arguments: '{}' },
    { type: 'function_call_output', call_id: 'call_later', output: 'result' },
  ] });
  assert.equal(next, first);
});

test('different models and different oldest requests get different keys', () => {
  const a = responsesSessionKey({ model: 'gpt-test', input: [{ role: 'user', content: 'First task' }] });
  const b = responsesSessionKey({ model: 'gpt-other', input: [{ role: 'user', content: 'First task' }] });
  const c = responsesSessionKey({ model: 'gpt-test', input: [{ role: 'user', content: 'Second task' }] });
  assert.notEqual(a, b);
  assert.notEqual(a, c);
});

test('summary-only histories use the stable summary opening', () => {
  const input = [{ role: 'user', content: '<CONTEXT_SUMMARY> Stable opening. Trailing details. </CONTEXT_SUMMARY>' }];
  const first = responsesSessionKey({ model: 'gpt-test', input });
  const next = responsesSessionKey({ model: 'gpt-test', input: [...input, { role: 'assistant', content: 'Answer' }] });
  assert.equal(next, first);
});

test('requests without a usable conversation anchor do not get a key', () => {
  assert.equal(responsesSessionKey({ model: 'gpt-test', input: [] }), '');
  assert.equal(responsesSessionKey({ model: 'gpt-test', input: 'plain text' }), '');
  assert.equal(responsesSessionKey({ model: 'gpt-test', input: [{ role: 'assistant', content: 'Only output' }] }), '');
});
