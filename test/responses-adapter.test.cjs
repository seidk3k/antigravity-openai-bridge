'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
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
    const response = { status: 'completed', output: [
      { type: 'message', content: [{ type: 'output_text', text: 'Gateway response' }] },
      { type: 'function_call', call_id: 'native-tool', name: 'read_file', arguments: '{"Path":"fixture.txt"}' },
    ], usage: { input_tokens: 4, output_tokens: 3, total_tokens: 7 } };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'Gateway response' })}\n\n` +
      `data: ${JSON.stringify({ type: 'response.completed', response })}\n\n`);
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
  assert.equal((await first.json()).error.code, 'cache_paused');
  const blocked = await send();
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).error.code, 'cache_paused');
  assert.equal(upstreamCalls, 1);
  assert.equal(last.cachePauses, 1);
  assert.equal(last.cacheBlocked, 1);
  assert.equal(last.lastFailure.category, 'cache');
  credentials = { apiKey: 'second-key' };
  const bypass = await send();
  assert.equal(bypass.status, 429);
  await bypass.text();
  assert.equal(upstreamCalls, 2);
  assert.equal(last.cachePauses, 2);
});

