'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compressResponsesInput, COMPRESS_AT, KEEP_RECENT } = require('../src/core/turn-guard.cjs');
const { toChatRequest, toResponsesRequest } = require('../src/core/protocol.cjs');

const upstream = 'https://xingchiapi.com/v1';
const turns = count => Array.from({ length: count }, (_, i) => [
  { role: 'user', content: `Question ${i}` }, { role: 'assistant', content: `Answer ${i}` },
]).flat();
const digests = items => items.filter(i => i.role === 'user' && i.content?.[0]?.text?.startsWith('Compressed historical context'));
const records = items => digests(items).flatMap(i => {
  const text = i.content[0].text;
  const start = text.indexOf('[[');
  return start < 0 ? [] : JSON.parse(text.slice(start));
});
const isCall = item => item.type === 'function_call' || item.type === 'custom_tool_call';
const isResult = item => item.type === 'function_call_output' || item.type === 'custom_tool_call_output';

test('only Xingchi Responses histories with 100 model turns are compressed', () => {
  const short = turns(COMPRESS_AT - 1);
  const long = turns(COMPRESS_AT);
  assert.equal(compressResponsesInput(short, upstream), short);
  assert.equal(compressResponsesInput(long, 'https://xingchiapi.com.example.com/v1'), long);
  assert.equal(compressResponsesInput(long, 'http://127.0.0.1:8000/xingchiapi.com/v1'), long);
  assert.equal(compressResponsesInput('hello', upstream), 'hello');

  const original = structuredClone(long);
  const out = compressResponsesInput(long, 'https://api.xingchiapi.com/v1');
  const firstKept = (COMPRESS_AT - KEEP_RECENT) * 2 + 1;
  assert.equal(out.filter(i => i.role === 'assistant').length, KEEP_RECENT);
  assert.equal(out.filter(i => i.role === 'user').length, KEEP_RECENT);
  assert.deepEqual(records(out).slice(0, 4), [['user', 'Question 0'], ['assistant', 'Answer 0'],
    ['user', 'Question 1'], ['assistant', 'Answer 1']]);
  assert.deepEqual(out.slice(1), long.slice(firstKept));
  assert.deepEqual(long, original);
  assert.equal(compressResponsesInput(out, upstream), out);
});

test('the compressed prefix stays stable while the recent tail grows', () => {
  const base = compressResponsesInput(turns(COMPRESS_AT), upstream);
  const stableDigest = digests(base)[0].content[0].text;
  const firstNative = (COMPRESS_AT - KEEP_RECENT) * 2 + 1;
  for (let extra = 1; extra < KEEP_RECENT; extra++) {
    const input = turns(COMPRESS_AT + extra);
    const out = compressResponsesInput(input, upstream);
    assert.equal(digests(out)[0].content[0].text, stableDigest);
    assert.deepEqual(out.slice(1), input.slice(firstNative));
  }
  const next = compressResponsesInput(turns(COMPRESS_AT + KEEP_RECENT), upstream);
  assert.notEqual(digests(next)[0].content[0].text, stableDigest);
  assert.equal(next.filter(i => i.role === 'assistant').length, KEEP_RECENT);
});

test('parallel tool calls count as one turn and recent calls stay native', () => {
  const contents = [{ role: 'user', parts: [{ text: 'Inspect the workspace.' }] }];
  for (let i = 0; i < COMPRESS_AT; i++) {
    const calls = ['A', 'B'].map(k => ({ name: 'read', id: `${i}${k}`, args: { path: `${i}${k}` } }));
    contents.push({ role: 'model', parts: [{ text: `Step ${i}` }, ...calls.map(functionCall => ({ functionCall }))] });
    contents.push({ role: 'user', parts: calls.reverse().map(({ name, id }) => ({ functionResponse: {
      name, id, response: id === '0A' ? 'Ω'.repeat(12000) : `Data ${id}`,
    } })) });
  }
  const { payload } = toChatRequest({ contents }, { model: 'test', maxOutputTokens: 8192 }, true);
  const { input } = toResponsesRequest(payload);
  const out = compressResponsesInput(input, upstream);
  const digest = digests(out);
  assert.equal(digest.length, 1);
  assert.equal(out[1], input[0]);
  assert.equal(records(out).length, (COMPRESS_AT - KEEP_RECENT) * 5);
  assert.deepEqual(records(out).slice(0, 5), [['assistant', 'Step 0'],
    ['call', 'read', '0A', '{"path":"0A"}'], ['call', 'read', '0B', '{"path":"0B"}'],
    ['result', '0B', 'Data 0B'], ['result', '0A', 'Ω'.repeat(1000) + '… [11000 chars omitted]']]);
  assert.equal(out.filter(isCall).length, KEEP_RECENT * 2);
  assert.deepEqual(out.slice(-KEEP_RECENT * 5), input.slice(-KEEP_RECENT * 5));
  assert.ok(JSON.stringify(out).length < 100000);
});

test('compressed history drops old images and reasoning but keeps recent attachments native', () => {
  const oldImage = { type: 'input_image', image_url: 'data:image/png;base64,OLD' };
  const recentImage = { type: 'input_image', image_url: 'data:image/png;base64,RECENT' };
  const developer = { role: 'developer', content: 'Stay in the project.' };
  const input = [developer, { type: 'reasoning', encrypted_content: 'private-state' },
    { role: 'user', content: [{ type: 'input_text', text: 'Old question' }, oldImage] },
    { role: 'assistant', content: [{ type: 'output_text', text: 'Old answer' }] },
    ...turns(COMPRESS_AT - 1), { role: 'user', content: [{ type: 'input_text', text: 'Recent question' }, recentImage] },
    { type: 'reasoning', encrypted_content: 'recent-state' }, { role: 'assistant', content: 'Recent answer' }];
  const out = compressResponsesInput(input, upstream);
  assert.equal(out[0], developer);
  assert.deepEqual(records(out).slice(0, 2), [['user', 'Old question\n[image omitted]'], ['assistant', 'Old answer']]);
  assert.doesNotMatch(JSON.stringify(out), /private-state/);
  assert.doesNotMatch(JSON.stringify(out), /base64,OLD/);
  assert.match(JSON.stringify(out), /base64,RECENT/);
  assert.deepEqual(out.slice(-2), input.slice(-2));
});

test('a late result moves the boundary past its whole tool exchange', () => {
  const input = [...turns(79), { role: 'user', content: 'Read both' },
    { type: 'function_call', name: 'read', call_id: 'first', arguments: '{}' },
    { type: 'function_call', name: 'read', call_id: 'late', arguments: '{}' },
    { type: 'function_call_output', call_id: 'first', output: 'first' },
    { role: 'assistant', content: 'Waiting' }, { type: 'function_call_output', call_id: 'late', output: 'second' },
    ...turns(19)];
  const out = compressResponsesInput(input, upstream);
  assert.ok(records(out).some(record => record[0] === 'result' && record[1] === 'late'));
  assert.equal(out.filter(i => i.role === 'assistant').length, 19);
  assert.equal(out.filter(isCall).length, 0);
  assert.equal(out.filter(isResult).length, 0);
  assert.deepEqual(out.filter(isCall).map(i => i.call_id), out.filter(isResult).map(i => i.call_id));
});

test('the active user request keeps its attachments when recent turns are tool work', () => {
  const image = { type: 'input_image', image_url: 'data:image/png;base64,ACTIVE' };
  const active = { role: 'user', content: [{ type: 'input_text', text: 'Fix the active task' }, image] };
  const input = [active];
  for (let i = 0; i < COMPRESS_AT; i++) {
    input.push({ role: 'assistant', content: `Step ${i}` }, { type: 'function_call', name: 'read', call_id: `id${i}`, arguments: '{}' },
      { type: 'function_call_output', call_id: `id${i}`, output: `Data ${i}` });
  }
  const out = compressResponsesInput(input, upstream);
  assert.equal(digests(out).length, 1);
  assert.equal(out[1], active);
  assert.match(JSON.stringify(out), /base64,ACTIVE/);
  assert.equal(out.filter(i => i.role === 'user').length, 2);
  assert.doesNotMatch(digests(out)[0].content[0].text, /Fix the active task/);
  assert.equal(out.filter(isCall).length, KEEP_RECENT);
  assert.equal(out.filter(isResult).length, KEEP_RECENT);
});

test('the compressed digest has a bounded size even with huge old tool output', () => {
  const input = [];
  for (let i = 0; i < COMPRESS_AT; i++) {
    input.push({ role: 'assistant', content: `Reply ${i}` }, { type: 'function_call', name: 'read', call_id: `id${i}`, arguments: '{}' },
      { type: 'function_call_output', call_id: `id${i}`, output: 'x'.repeat(20000) });
  }
  const out = compressResponsesInput(input, upstream);
  const text = digests(out)[0].content[0].text;
  assert.ok(text.length <= 50000, `digest was ${text.length} chars`);
  assert.match(text, /older records omitted/);
  assert.equal(records(out).filter(record => record[0] === 'assistant').length, COMPRESS_AT - KEEP_RECENT);
  assert.equal(out.length, 1 + KEEP_RECENT * 3);
  assert.deepEqual(out.slice(1), input.slice(-(KEEP_RECENT * 3)));
});
