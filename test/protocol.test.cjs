'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { toChatRequest, toResponsesRequest, fromChatResponse, StreamTranslator, mergeCatalog, allocateCatalogSlots, normalizeSchema, toolAlias } = require('../src/core/protocol.cjs');
const { parseSSE } = require('../src/core/transport.cjs');

const model = { model: 'gpt-5-test', maxOutputTokens: 8192, tokenParameter: 'auto', supportsImages: true };

test('tool history preserves parallel calls to the same function, mixed text, and replies without IDs', () => {
  const result = toChatRequest({ systemInstruction: { parts: [{ text: 'Follow project instructions.' }] },
    tools: [{ functionDeclarations: [{ name: 'read_file', parameters: { type: 'OBJECT', properties: { file: { type: 'STRING' } } } }] }],
    contents: [
      { role: 'user', parts: [{ text: 'Read both files' }] },
      { role: 'model', parts: [{ text: 'Opening them.' }, { functionCall: { name: 'read_file', args: { file: 'one' } } }, { functionCall: { name: 'read_file', args: { file: 'two' } } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'read_file', response: { text: 'one' } } }, { functionResponse: { name: 'read_file', response: { text: 'two' } } }, { text: 'Compare them.' }] },
    ] }, model, false);
  const calls = result.payload.messages[2].tool_calls;
  assert.equal(result.payload.messages[2].content, 'Opening them.');
  assert.notEqual(calls[0].id, calls[1].id);
  assert.equal(result.payload.messages[3].tool_call_id, calls[0].id);
  assert.equal(result.payload.messages[4].tool_call_id, calls[1].id);
  assert.equal(result.payload.messages[5].content, 'Compare them.');
  assert.equal(result.payload.max_completion_tokens, 8192);
  assert.equal(result.payload.tools[0].function.parameters.properties.file.type, 'string');
});

test('schema normalization leaves user property names and enum values intact', () => {
  assert.deepEqual(normalizeSchema({ type: 'OBJECT', properties: { type: { type: 'STRING', enum: ['UPPER'] } }, propertyOrdering: ['type'] }),
    { type: 'object', properties: { type: { type: 'string', enum: ['UPPER'] } } });
  assert.deepEqual(normalizeSchema({ type: 'STRING', nullable: true }), { type: ['string', 'null'] });
  assert.deepEqual(normalizeSchema({ type: 'ARRAY', maxItems: '12', items: { type: 'INTEGER', minimum: '1' } }), { type: 'array', maxItems: 12, items: { type: 'integer', minimum: 1 } });
});

test('long native tool names map back to the exact declared function', () => {
  const name = 'mcp_' + 'very_long_tool_name_'.repeat(5);
  const { names } = toChatRequest({ tools: [{ functionDeclarations: [{ name }] }] }, model, false);
  const response = fromChatResponse({ choices: [{ message: { content: 'Reading', tool_calls: [{ id: 'call1', function: { name: toolAlias(name), arguments: '{"x":1}' } }] }, finish_reason: 'tool_calls' }] }, names);
  assert.ok(toolAlias(name).length <= 64);
  assert.equal(response.candidates[0].content.parts[1].functionCall.name, name);
  assert.throws(() => fromChatResponse({ choices: [{ message: { tool_calls: [{ function: { name: 'undeclared', arguments: '{}' } }] } }] }, names));
  assert.throws(() => fromChatResponse({ choices: [{ message: { tool_calls: [{ function: { name: toolAlias(name), arguments: '{' } }] } }] }, names));
});

test('images use proper multimodal blocks and file references are never read by the bridge', () => {
  const body = { contents: [{ role: 'user', parts: [{ text: 'Describe' }, { inlineData: { mimeType: 'image/png', data: 'AQID' } }] }] };
  const result = toChatRequest(body, model, true);
  assert.equal(result.payload.messages[0].content[1].image_url.url, 'data:image/png;base64,AQID');
  assert.throws(() => toChatRequest(body, { ...model, supportsImages: false }, false));
  assert.throws(() => toChatRequest({ contents: [{ parts: [{ fileData: { fileUri: 'file:///private' } }] }] }, model, false));
});

test('Responses API uses function call items and disables server-side conversation storage', () => {
  const request = toResponsesRequest({ model: 'test', stream: true, messages: [
    { role: 'system', content: 'Instructions' }, { role: 'user', content: 'Hi' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'id1', function: { name: 'read', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'id1', content: 'result' },
  ], tools: [{ type: 'function', function: { name: 'read', parameters: {} } }], max_tokens: 100, reasoning_effort: 'high' });
  assert.equal(request.instructions, 'Instructions');
  assert.equal(request.input[1].type, 'function_call');
  assert.equal(request.input[2].call_id, 'id1');
  assert.equal(request.tools[0].name, 'read');
  assert.equal(request.store, false);
  assert.deepEqual(request.reasoning, { effort: 'high' });
});

test('max reasoning is passed unchanged to Chat Completions and Responses', () => {
  const { payload } = toChatRequest({ contents: [{ role: 'user', parts: [{ text: 'Analyze this code.' }] }] }, { ...model, reasoningEffort: 'max' }, true);
  assert.equal(payload.reasoning_effort, 'max');
  assert.deepEqual(toResponsesRequest(payload).reasoning, { effort: 'max' });
});

test('SSE handles split UTF-8, CRLF, multiline data, and a final event without newline', async () => {
  const text = 'data: {"word":\r\ndata: "Привет 👋"}\r\n\r\ndata: {"last":true}';
  const bytes = Buffer.from(text);
  const chunks = [...bytes].map(b => Buffer.from([b]));
  const output = [];
  for await (const event of parseSSE(Readable.from(chunks))) output.push(event);
  assert.deepEqual(output, [{ word: 'Привет 👋' }, { last: true }]);
});

test('concurrent streams with the same provider ID keep tool arguments separate', () => {
  const names = new Map([['read', 'read']]);
  const one = new StreamTranslator('chat', names);
  const two = new StreamTranslator('chat', names);
  const delta = (id, args) => ({ id: 'provider-shared-id', choices: [{ delta: { tool_calls: [{ index: 0, id, function: { name: 'read', arguments: args } }] } }] });
  one.accept(delta('first', '{"n":1'));
  two.accept(delta('second', '{"n":2'));
  one.accept({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '}' } }] } }] });
  two.accept({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '}' } }] } }] });
  const end = { choices: [{ delta: {}, finish_reason: 'tool_calls' }] };
  assert.deepEqual(one.accept(end)[0].candidates[0].content.parts[0].functionCall.args, { n: 1 });
  assert.deepEqual(two.accept(end)[0].candidates[0].content.parts[0].functionCall.args, { n: 2 });
  one.end(); two.end();
  assert.throws(() => new StreamTranslator('chat', names).end());
});

test('catalog injection preserves Google models and quota fields byte-for-byte as JSON values', () => {
  const builtIn = { displayName: 'Google model', model: 'MODEL_GEMINI', quotaInfo: { remainingFraction: .25 }, disabled: true };
  const catalog = { models: { google: builtIn }, agentModelSorts: [{ groups: [{ modelIds: ['google'] }] }], quota: { credits: 12 }, userTier: 'PRO' };
  const result = mergeCatalog(catalog, [{ id: '123', slot: 400, label: 'Custom', model: 'upstream', profileName: 'API', contextWindow: 128000, maxOutputTokens: 8192 }]);
  assert.deepEqual(result.models.google, builtIn);
  assert.deepEqual(result.quota, catalog.quota);
  assert.equal(result.models['bridge-123'].model, 'MODEL_PLACEHOLDER_M400');
  assert.deepEqual(catalog.agentModelSorts[0].groups[0].modelIds, ['google']);
  assert.ok(result.agentModelSorts[0].groups[0].modelIds.includes('bridge-123'));
});

test('custom slots avoid placeholder IDs already used by Google and each other', () => {
  const catalog = { models: { google: { model: 'MODEL_PLACEHOLDER_M400' }, another: { model: 'MODEL_PLACEHOLDER_M599' } } };
  const allocated = allocateCatalogSlots(catalog, [{ id: 'a', slot: 400 }, { id: 'b', slot: 599 }]);
  assert.equal(allocated[0].slot, 598);
  assert.equal(allocated[1].slot, 597);
  assert.equal(catalog.models.google.model, 'MODEL_PLACEHOLDER_M400');
});

test('the native compaction budget follows each custom context window and assigned slot', () => {
  const builtin = { model: 'MODEL_PLACEHOLDER_M400', modelExperiments: { experiments: {
    CASCADE_USE_EXPERIMENT_CHECKPOINTER: { stringValue: '{"max_token_limit":"256000"}' },
  } } };
  const catalog = { models: { builtin } };
  const models = allocateCatalogSlots(catalog, [
    { id: 'large', slot: 400, contextWindow: 1050000, maxOutputTokens: 128000 },
    { id: 'small', slot: 401, contextWindow: 4096, maxOutputTokens: 512 },
  ]);
  const merged = mergeCatalog(catalog, models);
  assert.deepEqual(merged.models.builtin, builtin);
  for (const model of models) {
    const entry = merged.models[`bridge-${model.id}`];
    const checkpoint = JSON.parse(entry.modelExperiments.experiments.CASCADE_USE_EXPERIMENT_CHECKPOINTER.stringValue);
    assert.equal(entry.maxTokens, model.contextWindow);
    assert.equal(entry.maxOutputTokens, model.maxOutputTokens);
    assert.equal(checkpoint.max_token_limit, String(model.contextWindow));
    assert.equal(checkpoint.checkpoint_model, entry.model);
    assert.equal(checkpoint.strategy, 'CHECKPOINT_STRATEGY_SAME_MODEL');
    assert.ok(Number(checkpoint.max_output_tokens) <= model.maxOutputTokens);
    assert.ok(Number(checkpoint.token_threshold) + Number(checkpoint.max_output_tokens) < model.contextWindow);
  }
});

test('Responses stream emits text once and tools only from a completed response', () => {
  const translator = new StreamTranslator('responses', new Map([['read', 'read']]));
  assert.equal(translator.accept({ type: 'response.output_text.delta', delta: 'Hello' })[0].candidates[0].content.parts[0].text, 'Hello');
  const final = translator.accept({ type: 'response.completed', response: { status: 'completed', output: [
    { type: 'message', content: [{ type: 'output_text', text: 'Hello' }] }, { type: 'function_call', call_id: 'resp-call', name: 'read', arguments: '{}' },
  ], usage: { input_tokens: 3, output_tokens: 4, total_tokens: 7 } } })[0];
  assert.equal(final.candidates[0].content.parts.length, 1);
  assert.equal(final.candidates[0].content.parts[0].functionCall.id, 'resp-call');
  assert.equal(final.usageMetadata.totalTokenCount, 7);
  translator.end();
});
