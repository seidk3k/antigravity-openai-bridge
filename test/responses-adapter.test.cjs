'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const zlib = require('node:zlib');
const { Readable } = require('node:stream');
const { parseSSE } = require('../src/core/transport.cjs');
const { ResponsesAccumulator } = require('../src/core/relay.cjs');
const { startResponsesAdapter } = require('../src/core/responses-adapter.cjs');
const { startRouter } = require('../src/core/router.cjs');

async function fixture(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}/v1`;
}

test('stream-only coding gateways support native non-streaming compaction and streamed tools', async t => {
  let requests = 0;
  const upstream = await fixture(t, async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    requests++;
    assert.equal(req.headers['user-agent'], 'opencode/2.5.1');
    assert.equal(req.headers.authorization, 'Bearer synthetic-provider-key');
    assert.equal(req.headers['x-goog-user-project'], undefined);
    assert.equal(body.stream, true);
    assert.equal(body.store, false);
    assert.equal(body.model, 'fixture-model');
    const response = { status: 'completed', output: [], usage: { input_tokens: 4, output_tokens: 3, total_tokens: 7 } };
    const events = [
      { type: 'response.output_text.delta', output_index: 0, item_id: 'native-message', delta: 'Gateway response' },
      { type: 'response.function_call_arguments.delta', output_index: 1, item_id: 'native-item', delta: '{"Path":' },
      { type: 'response.function_call_arguments.done', output_index: 1, item_id: 'native-item',
        name: 'read_file', call_id: 'native-tool', arguments: '{"Path":"fixture.txt"}' },
      { type: 'response.completed', response },
    ];
    res.writeHead(200, { 'content-type': 'Text/Event-Stream ; Charset=UTF-8' });
    res.end(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''));
  });
  const credentials = { apiKey: 'synthetic-provider-key', headers: { 'user-agent': 'opencode/2.5.1' } };
  const adapter = await startResponsesAdapter({ state: { upstreamBaseUrl: upstream, token: 'fixture-token', profileId: 'fixture' }, loadCredentials: () => credentials });
  t.after(adapter.close);
  const model = { ...credentials, id: 'fixture', slot: 400, model: 'fixture-model', baseUrl: adapter.url, apiMode: 'responses', maxOutputTokens: 8192 };
  const router = await startRouter({ loadModels: () => [model] });
  t.after(router.close);
  const body = { model: 'bridge-fixture', request: { contents: [{ role: 'user', parts: [{ text: 'Summarize context' }] }],
    tools: [{ functionDeclarations: [{ name: 'read_file', parameters: { type: 'object', properties: {} } }] }] } };
  const options = { method: 'POST', headers: { authorization: 'Bearer google-secret', 'x-goog-user-project': 'private-google-project' }, body: JSON.stringify(body) };
  const nonstream = await fetch(`${router.cloudUrl}/v1internal:generateContent`, options);
  assert.equal(nonstream.status, 200);
  const data = await nonstream.json();
  assert.equal(data.response.candidates[0].content.parts[0].text, 'Gateway response');
  assert.equal(data.response.candidates[0].content.parts[1].functionCall.id, 'native-tool');
  assert.equal(data.response.usageMetadata.totalTokenCount, 7);
  const stream = await fetch(`${router.cloudUrl}/v1internal:streamGenerateContent`, options);
  const events = (await stream.text()).trim().split('\n\n').map(line => JSON.parse(line.slice(6)));
  assert.equal(events[0].response.candidates[0].content.parts[0].text, 'Gateway response');
  assert.equal(events[1].response.candidates[0].content.parts[0].functionCall.args.Path, 'fixture.txt');
  assert.equal(requests, 2);
});

test('adapter denies browser requests and incorrect keys without contacting the gateway', async t => {
  const adapter = await startResponsesAdapter({ state: { upstreamBaseUrl: 'https://example.invalid/v1', token: 'fixture-token', profileId: 'fixture' },
    loadCredentials: () => ({ apiKey: 'expected-key', headers: {} }) });
  t.after(adapter.close);
  const denied = await fetch(adapter.url + '/responses', { method: 'POST', headers: { origin: 'https://example.com' }, body: '{}' });
  assert.equal(denied.status, 403);
  const wrongKey = await fetch(adapter.url + '/responses', { method: 'POST', headers: { authorization: 'Bearer wrong-key' }, body: '{}' });
  assert.equal(wrongKey.status, 401);
});

test('gateway rejections report a category without retaining echoed request text or credentials', async t => {
  const upstream = await fixture(t, (req, res) => {
    req.resume();
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'context_length_exceeded', message: 'private-prompt sample-key' } }));
  });
  let last;
  const adapter = await startResponsesAdapter({ state: { upstreamBaseUrl: upstream, token: 'fixture' },
    loadCredentials: () => ({ apiKey: 'sample-key' }), onStatus: report => { last = report; } });
  t.after(adapter.close);
  const response = await fetch(adapter.url + '/responses', { method: 'POST', headers: { authorization: 'Bearer sample-key' },
    body: JSON.stringify({ input: 'private-prompt' }) });
  assert.equal(response.status, 400);
  const result = await response.text();
  assert.equal(last.lastFailure.category, 'context_length');
  assert.equal(last.lastFailure.status, 400);
  assert.doesNotMatch(JSON.stringify({ last, result }), /private-prompt|sample-key/);
});

test('the gateway turn limit takes precedence over generic context window advice', async t => {
  const upstream = await fixture(t, (req, res) => {
    req.resume();
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'session_turn_limit_exceeded', type: 'invalid_request_error',
      message: '100 turns reached. Compact the model context window.' } }));
  });
  let last;
  const adapter = await startResponsesAdapter({ state: { upstreamBaseUrl: upstream, token: 'fixture' },
    loadCredentials: () => ({}), onStatus: report => { last = report; } });
  t.after(adapter.close);
  const response = await fetch(adapter.url + '/responses', { method: 'POST', body: '{}' });
  assert.equal(response.status, 400);
  await response.text();
  assert.equal(last.lastFailure.category, 'session_turn_limit');
});

test('active Responses streams outlive the idle timeout through both the router and adapter', async t => {
  const upstream = await fixture(t, (req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = 'data: {"type":"response.output_text.delta","delta":"a"}\n\n';
    res.write(chunk);
    let remaining = 8;
    const timer = setInterval(() => {
      if (--remaining) res.write(chunk);
      else {
        clearInterval(timer);
        res.end('data: {"type":"response.completed","response":{"status":"completed","output":[]}}\n\n');
      }
    }, 75);
    res.on('close', () => clearInterval(timer));
  });
  const timeoutMs = 350;
  const adapter = await startResponsesAdapter({ state: { upstreamBaseUrl: upstream, token: 'fixture', timeoutMs }, loadCredentials: () => ({}) });
  t.after(adapter.close);
  const model = { id: 'long', model: 'fixture', apiMode: 'responses', baseUrl: adapter.url, timeoutMs, maxOutputTokens: 8192 };
  const router = await startRouter({ loadModels: () => [model] });
  t.after(router.close);
  const response = await fetch(`${router.cloudUrl}/v1internal:streamGenerateContent`, { method: 'POST',
    body: JSON.stringify({ model: 'bridge-long', request: { contents: [] } }), signal: AbortSignal.timeout(5000) });
  const events = (await response.text()).trim().split('\n\n').map(line => JSON.parse(line.slice(6)).response.candidates[0]);
  assert.equal(events.flatMap(e => e.content.parts).map(p => p.text).join(''), 'aaaaaaaa');
  assert.equal(events.at(-1).finishReason, 'STOP');
});

test('the adapter derives a stable prompt cache key and keeps a client key', async t => {
  const keys = [];
  const upstream = await fixture(t, async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    keys.push(JSON.parse(Buffer.concat(chunks)).prompt_cache_key);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ output: [] }));
  });
  const adapter = await startResponsesAdapter({ state: { upstreamBaseUrl: upstream, token: 'fixture' },
    loadCredentials: () => ({}) });
  t.after(adapter.close);
  const send = body => fetch(adapter.url + '/responses', { method: 'POST', body: JSON.stringify(body) });
  const input = [{ role: 'user', content: 'Fix the bug' }];
  await (await send({ input })).text();
  await (await send({ input: [...input, { role: 'assistant', content: 'Checking' },
    { type: 'function_call', call_id: 'call_1', name: 'read', arguments: '{}' },
    { type: 'function_call_output', call_id: 'call_1', output: 'ok' }] })).text();
  await (await send({ input, prompt_cache_key: 'client-session' })).text();
  assert.match(keys[0], /^ag_[a-f0-9]{40}$/);
  assert.equal(keys[1], keys[0]);
  assert.equal(keys[2], 'client-session');
});

test('a cache pause is reported and briefly stops repeated upstream calls', async t => {
  let upstreamCalls = 0;
  const upstream = await fixture(t, (req, res) => {
    upstreamCalls++;
    req.resume();
    res.writeHead(429, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'openai_low_cache_paused',
      message: '当前账号近期 GPT 缓存命中率过低，已暂停调度' } }));
  });
  let credentials = { apiKey: 'first-key' };
  let last;
  const adapter = await startResponsesAdapter({ state: { upstreamBaseUrl: upstream, token: 'fixture' },
    loadCredentials: () => credentials, onStatus: report => { last = report; } });
  t.after(adapter.close);
  const send = () => fetch(adapter.url + '/responses', { method: 'POST',
    headers: { authorization: `Bearer ${credentials.apiKey}` }, body: '{}' });
  const first = await send();
  assert.equal(first.status, 429);
  const advice = (await first.json()).error;
  assert.equal(advice.code, 'cache_paused');
  assert.match(advice.message, /wait|usage|support/i);
  assert.doesNotMatch(advice.message, /different.*key|rotat|bypass/i);
  const blocked = await send();
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).error.code, 'cache_paused');
  assert.equal(upstreamCalls, 1);
  assert.equal(last.cachePauses, 1);
  assert.equal(last.cacheBlocked, 1);
  assert.equal(last.lastFailure.category, 'cache');
  credentials = { apiKey: 'second-key' };
  const refreshed = await send();
  assert.equal(refreshed.status, 429);
  await refreshed.text();
  assert.equal(upstreamCalls, 2);
  assert.equal(last.cachePauses, 2);
});


test('buffered sparse Responses preserve content-part snapshots and tool identity exactly like the streamed events', async t => {
  const events = [
    { type: 'response.output_text.delta', output_index: 0, item_id: 'message', content_index: 0, delta: 'Hello ' },
    { type: 'response.content_part.done', output_index: 0, item_id: 'message', content_index: 0, part: { type: 'output_text', text: 'Hello world' } },
    { type: 'response.content_part.done', output_index: 0, item_id: 'message', content_index: 1, part: { type: 'refusal', refusal: 'Not that.' } },
    { type: 'response.function_call_arguments.delta', output_index: 1, item_id: 'tool', delta: '{"value":' },
    { type: 'response.function_call_arguments.done', output_index: 1, item_id: 'tool', name: 'fixture', call_id: 'fixture-call', arguments: '{"value":42}' },
    { type: 'response.completed', response: { id: 'fixture-response', status: 'completed', output: [], usage: { total_tokens: 9 } } },
  ];
  const text = events.map(event => `data: ${JSON.stringify(event)}\r\n\r\n`).join('');
  const upstream = await fixture(t, (req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': ' Text/Event-Stream ; charset=utf-8' });
    res.end(text);
  });
  const adapter = await startResponsesAdapter({ state: { upstreamBaseUrl: upstream, token: 'fixture' }, loadCredentials: () => ({}) });
  t.after(adapter.close);
  const send = stream => fetch(adapter.url + '/responses', { method: 'POST', body: JSON.stringify({ stream }) });
  const buffered = await send(false);
  assert.equal(buffered.status, 200);
  const result = await buffered.json();
  assert.equal(result.output[0].content[0].text, 'Hello world');
  assert.equal(result.output[0].content[1].refusal, 'Not that.');
  assert.equal(result.output[1].name, 'fixture');
  assert.equal(result.output[1].call_id, 'fixture-call');
  assert.equal(result.output[1].arguments, '{"value":42}');
  assert.equal(result.usage.total_tokens, 9);
  const streamed = await send(true);
  assert.equal(streamed.status, 200);
  const accumulator = new ResponsesAccumulator();
  for await (const event of parseSSE(Readable.from([await streamed.text()]))) accumulator.accept(event);
  assert.deepEqual(result, accumulator.finish());
});

test('buffered adapter failures and EOF never produce partial successful responses or retain raw provider errors', async t => {
  let events;
  let last;
  const upstream = await fixture(t, (req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''));
  });
  const adapter = await startResponsesAdapter({ state: { upstreamBaseUrl: upstream, token: 'fixture' }, loadCredentials: () => ({}),
    onStatus: report => { last = report; } });
  t.after(adapter.close);
  const partial = { type: 'response.function_call_arguments.done', output_index: 0, item_id: 'tool', name: 'fixture', call_id: 'fixture-call', arguments: '{"value":"private-prompt"}' };
  for (const tail of [
    [],
    [{ type: 'error', message: 'private-key private-prompt' }],
    [{ type: 'response.failed', response: { error: { message: 'private-key' } } }],
    [{ type: 'response.completed', response: { status: 'in_progress', output: [] } }],
    [{ type: 'response.completed', response: { status: 'completed', error: { message: 'private-key' }, output: [] } }],
    [{ type: 'response.function_call_arguments.done', output_index: 0, item_id: 'tool', name: 'changed', arguments: '{}' },
      { type: 'response.completed', response: { status: 'completed', output: [] } }],
  ]) {
    events = [partial, ...tail];
    const response = await fetch(adapter.url + '/responses', { method: 'POST', body: '{"stream":false}' });
    assert.equal(response.status, 502);
    const text = await response.text();
    assert.ok(JSON.parse(text).error);
    assert.doesNotMatch(text + JSON.stringify(last), /private-key|private-prompt|fixture-call|arguments/);
  }
  assert.equal(last.failures, 6);
});

test('adapter decodes compressed 2xx buffered SSE, streamed SSE and raw JSON before forwarding without stale encoding headers', async t => {
  const events = [
    { type: 'response.output_text.delta', delta: 'Compressed text' },
    { type: 'response.completed', response: { status: 'completed', output: [] } },
  ];
  const text = events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('');
  const json = '{"data":[{"id":"fixture"}]}';
  let encoding;
  const encode = { gzip: zlib.gzipSync, br: zlib.brotliCompressSync, deflate: zlib.deflateSync };
  const upstream = await fixture(t, (req, res) => {
    req.resume();
    const models = req.url.endsWith('/models');
    const bytes = encode[encoding](models ? json : text);
    res.writeHead(201, { 'content-type': models ? 'application/json' : 'Text/Event-Stream ; charset=utf-8',
      'content-encoding': encoding, 'content-length': bytes.length });
    res.end(bytes);
  });
  const adapter = await startResponsesAdapter({ state: { upstreamBaseUrl: upstream, token: 'fixture' }, loadCredentials: () => ({}) });
  t.after(adapter.close);
  for (encoding of Object.keys(encode)) {
    for (const stream of [false, true]) {
      const response = await fetch(adapter.url + '/responses', { method: 'POST', body: JSON.stringify({ stream }) });
      assert.equal(response.status, 201, encoding);
      assert.equal(response.headers.get('content-encoding'), null);
      assert.equal(response.headers.get('content-length'), null);
      if (stream) assert.equal(await response.text(), text);
      else assert.equal((await response.json()).output[0].content[0].text, 'Compressed text');
    }
    const response = await fetch(adapter.url + '/models');
    assert.equal(response.status, 201);
    assert.equal(response.headers.get('content-encoding'), null);
    assert.equal(response.headers.get('content-length'), null);
    assert.equal(await response.text(), json);
  }
});

test('adapter rejects unsupported and corrupt provider encodings without forwarding compressed bytes or raw errors', async t => {
  let encoding;
  let last;
  const upstream = await fixture(t, (req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': 'text/event-stream', 'content-encoding': encoding });
    res.end('private-key private-prompt');
  });
  const adapter = await startResponsesAdapter({ state: { upstreamBaseUrl: upstream, token: 'fixture' }, loadCredentials: () => ({}),
    onStatus: report => { last = report; } });
  t.after(adapter.close);
  for (encoding of ['fixture-unsupported', 'gzip', 'br', 'deflate']) {
    const response = await fetch(adapter.url + '/responses', { method: 'POST', body: '{}' });
    assert.equal(response.status, 502, encoding);
    assert.doesNotMatch(await response.text() + JSON.stringify(last), /private-key|private-prompt|Z_DATA_ERROR|EPROVIDERENCODING/);
  }
});

test('adapter uses the exact parsed SSE MIME type rather than a substring match', async t => {
  const json = '{"output":[]}';
  const upstream = await fixture(t, (req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': 'application/json; note=text/event-stream' });
    res.end(json);
  });
  const adapter = await startResponsesAdapter({ state: { upstreamBaseUrl: upstream, token: 'fixture' }, loadCredentials: () => ({}) });
  t.after(adapter.close);
  const response = await fetch(adapter.url + '/responses', { method: 'POST', body: '{}' });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), json);
});
