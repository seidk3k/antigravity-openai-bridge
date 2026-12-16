'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { startRouter, googleRequest } = require('../src/core/router.cjs');

async function server(t, handler) {
  const app = http.createServer(handler);
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => new Promise(resolve => { app.close(resolve); app.closeAllConnections(); }));
  return `http://127.0.0.1:${app.address().port}`;
}

async function read(req) { const chunks = []; for await (const chunk of req) chunks.push(chunk); return Buffer.concat(chunks).toString(); }
function send(res, value, status = 200) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); }
const nativeBody = model => ({ model, project: 'private-google-project', request: { contents: [{ role: 'user', parts: [{ text: 'Hello' }] }] } });

test('native model listing and custom generation isolate Google authorization and metadata', async t => {
  let googleCalls = 0;
  const google = await server(t, async (req, res) => {
    googleCalls++;
    assert.equal(req.headers.authorization, 'Bearer google-secret');
    if (req.url === '/v1internal:fetchAvailableModels') send(res, { models: { google: { model: 'GOOGLE', quotaInfo: { remainingFraction: .5 } } }, agentModelSorts: [{ groups: [{ modelIds: ['google'] }] }] });
    else send(res, { originalGoogleResponse: true });
  });
  let providerBody;
  const provider = await server(t, async (req, res) => {
    assert.equal(req.url, '/prefix/v1/chat/completions');
    assert.equal(req.headers.authorization, 'Bearer provider-secret');
    assert.equal(req.headers['x-goog-user-project'], undefined);
    assert.equal(req.headers['x-custom'], 'provider-header');
    assert.equal(req.headers['user-agent'], 'opencode/2.5.1');
    providerBody = await read(req);
    const data = JSON.parse(providerBody);
    assert.equal(data.model, 'upstream-model');
    send(res, { choices: [{ message: { content: 'Provider answer' }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 3, total_tokens: 7 } });
  });
  const models = [{ id: 'abc', slot: 400, label: 'Custom', profileName: 'Provider', model: 'upstream-model', baseUrl: `${provider}/prefix/v1`, apiKey: 'provider-secret', headers: { 'x-custom': 'provider-header', 'User-Agent': 'another-client' }, spoofOpenCode: true, apiMode: 'chat', contextWindow: 128000, maxOutputTokens: 8192 }];
  const router = await startRouter({ loadModels: () => models, cloudOrigin: google, genaiOrigin: google });
  t.after(router.close);
  const headers = { 'content-type': 'application/json', authorization: 'Bearer google-secret', 'x-goog-user-project': 'private-google-project' };
  const catalog = await fetch(`${router.cloudUrl}/v1internal:fetchAvailableModels`, { method: 'POST', headers, body: '{}' }).then(r => r.json());
  assert.equal(catalog.models['bridge-abc'].displayName, 'Custom');
  assert.equal(catalog.models.google.quotaInfo.remainingFraction, .5);
  const custom = await fetch(`${router.cloudUrl}/v1internal:generateContent`, { method: 'POST', headers, body: JSON.stringify(nativeBody('bridge-abc')) }).then(r => r.json());
  assert.equal(custom.response.candidates[0].content.parts[0].text, 'Provider answer');
  assert.ok(!providerBody.includes('private-google-project'));
  assert.ok(!providerBody.includes('google-secret'));
  const builtin = await fetch(`${router.cloudUrl}/v1internal:generateContent`, { method: 'POST', headers, body: JSON.stringify(nativeBody('google')) }).then(r => r.json());
  assert.equal(builtin.originalGoogleResponse, true);
  assert.equal(googleCalls, 2);
});

test('streamed text and complete tool calls reach Antigravity in Cloud Code envelopes', async t => {
  const upstream = await server(t, async (req, res) => {
    await read(req);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const events = [
      { choices: [{ delta: { content: 'Hello 👋' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'tool-one', function: { name: 'read', arguments: '{"path":' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"README.md"}' } }] } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ];
    const bytes = Buffer.from(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n');
    for (let i = 0; i < bytes.length; i += 3) res.write(bytes.subarray(i, i + 3));
    res.end();
  });
  const model = { id: 'stream', slot: 400, model: 'm', baseUrl: `${upstream}/v1`, apiMode: 'chat', apiKey: '', headers: {}, maxOutputTokens: 8192 };
  const router = await startRouter({ loadModels: () => [model] });
  t.after(router.close);
  const body = nativeBody('bridge-stream');
  body.request.tools = [{ functionDeclarations: [{ name: 'read', parameters: { type: 'OBJECT' } }] }];
  const response = await fetch(`${router.cloudUrl}/v1internal:streamGenerateContent?alt=sse`, { method: 'POST', body: JSON.stringify(body) });
  const events = (await response.text()).trim().split('\n\n').map(line => JSON.parse(line.slice(6)));
  assert.equal(events[0].response.candidates[0].content.parts[0].text, 'Hello 👋');
  assert.equal(events[1].response.candidates[0].content.parts[0].functionCall.args.path, 'README.md');
  assert.equal(events[1].response.candidates[0].content.parts[0].functionCall.id, 'tool-one');
});

test('Responses routing uses the selected endpoint and translates final usage', async t => {
  const upstream = await server(t, async (req, res) => {
    assert.equal(req.url, '/v1/responses');
    const body = JSON.parse(await read(req));
    assert.equal(body.input[0].content[0].text, 'Hello');
    assert.equal(body.store, false);
    send(res, { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Responses answer' }] }], usage: { input_tokens: 2, output_tokens: 3, total_tokens: 5 } });
  });
  const router = await startRouter({ loadModels: () => [{ id: 'r', slot: 400, model: 'm', baseUrl: `${upstream}/v1`, apiMode: 'responses', maxOutputTokens: 8192 }] });
  t.after(router.close);
  const data = await fetch(`${router.cloudUrl}/v1internal:generateContent`, { method: 'POST', body: JSON.stringify(nativeBody('bridge-r')) }).then(r => r.json());
  assert.equal(data.response.candidates[0].content.parts[0].text, 'Responses answer');
  assert.equal(data.response.usageMetadata.totalTokenCount, 5);
});

test('Google failures are preserved and custom authorization failures never fall back', async t => {
  let googleCalls = 0;
  const google = await server(t, (_req, res) => { googleCalls++; send(res, { error: { message: 'Google quota exceeded' } }, 429); });
  let customCalls = 0;
  const custom = await server(t, (_req, res) => { customCalls++; send(res, { error: 'raw secret from untrusted provider' }, 401); });
  const router = await startRouter({ loadModels: () => [{ id: 'x', slot: 400, model: 'm', baseUrl: `${custom}/v1`, apiMode: 'chat', maxOutputTokens: 8192 }], cloudOrigin: google });
  t.after(router.close);
  const googleResponse = await fetch(`${router.cloudUrl}/v1internal:fetchAvailableModels`, { method: 'POST', body: '{}' });
  assert.equal(googleResponse.status, 429);
  assert.equal((await googleResponse.json()).error.message, 'Google quota exceeded');
  const customResponse = await fetch(`${router.cloudUrl}/v1internal:generateContent`, { method: 'POST', body: JSON.stringify(nativeBody('bridge-x')) });
  assert.equal(customResponse.status, 401);
  assert.ok(!(await customResponse.text()).includes('raw secret'));
  assert.equal(customCalls, 1);
  assert.equal(googleCalls, 1);
});

test('Google placeholder model IDs stay on Google and custom slot collisions are reassigned', async t => {
  let googleGeneration = 0;
  const google = await server(t, async (req, res) => {
    if (req.url === '/v1internal:fetchAvailableModels') send(res, { models: { builtin: { model: 'MODEL_PLACEHOLDER_M400' } }, agentModelSorts: [{ groups: [{ modelIds: ['builtin'] }] }] });
    else { googleGeneration++; send(res, { google: true }); }
  });
  let customGeneration = 0;
  const custom = await server(t, async (_req, res) => { customGeneration++; send(res, { choices: [{ message: { content: 'Custom' }, finish_reason: 'stop' }] }); });
  const router = await startRouter({ loadModels: () => [{ id: 'x', slot: 400, model: 'm', baseUrl: `${custom}/v1`, apiMode: 'chat', maxOutputTokens: 8192 }], cloudOrigin: google });
  t.after(router.close);
  const catalog = await fetch(`${router.cloudUrl}/v1internal:fetchAvailableModels`, { method: 'POST', body: '{}' }).then(r => r.json());
  assert.equal(catalog.models.builtin.model, 'MODEL_PLACEHOLDER_M400');
  assert.equal(catalog.models['bridge-x'].model, 'MODEL_PLACEHOLDER_M599');
  const builtIn = await fetch(`${router.cloudUrl}/v1internal:generateContent`, { method: 'POST', body: JSON.stringify(nativeBody('MODEL_PLACEHOLDER_M400')) }).then(r => r.json());
  assert.equal(builtIn.google, true);
  const customResult = await fetch(`${router.cloudUrl}/v1internal:generateContent`, { method: 'POST', body: JSON.stringify(nativeBody('MODEL_PLACEHOLDER_M599')) }).then(r => r.json());
  assert.equal(customResult.response.candidates[0].content.parts[0].text, 'Custom');
  assert.equal(googleGeneration, 1);
  assert.equal(customGeneration, 1);
});

test('bridge rejects browser-origin requests, unknown paths, and removed custom models', async t => {
  const router = await startRouter({ loadModels: () => [] });
  t.after(router.close);
  assert.equal((await fetch(`${router.cloudUrl}/v1internal:fetchAvailableModels`, { headers: { origin: 'https://example.com' } })).status, 403);
  const origin = new URL(router.cloudUrl).origin;
  assert.equal((await fetch(`${origin}/v1internal:fetchAvailableModels`)).status, 403);
  assert.equal((await fetch(`${router.cloudUrl}/v1internal:generateContent`, { method: 'POST', body: JSON.stringify(nativeBody('bridge-removed')) })).status, 404);
});

test('provider redirects are not followed and cancellation aborts upstream work', async t => {
  let received = false;
  let redirectTargetCalled = false;
  let closePromise;
  const target = await server(t, (_req, res) => { redirectTargetCalled = true; send(res, {}); });
  const upstream = await server(t, async (req, res) => {
    await read(req);
    received = true;
    if (req.url.includes('/redirect/')) { res.writeHead(302, { location: `${target}/collect` }); res.end(); return; }
    closePromise = once(res, 'close');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"started"}}]}\n\n');
  });
  let prefix = 'redirect';
  const router = await startRouter({ loadModels: () => [{ id: 'x', slot: 400, model: 'm', baseUrl: `${upstream}/${prefix}/v1`, apiMode: 'chat', maxOutputTokens: 8192 }] });
  t.after(router.close);
  const redirected = await fetch(`${router.cloudUrl}/v1internal:generateContent`, { method: 'POST', body: JSON.stringify(nativeBody('bridge-x')) });
  assert.equal(redirected.status, 502);
  assert.equal(redirectTargetCalled, false);
  prefix = 'stream';
  const abort = new AbortController();
  const response = await fetch(`${router.cloudUrl}/v1internal:streamGenerateContent`, { method: 'POST', body: JSON.stringify(nativeBody('bridge-x')), signal: abort.signal });
  await response.body.getReader().read();
  abort.abort();
  assert.equal(received, true);
  await closePromise;
});

test('Google metadata falls back directly when the proxy gateway fails, without replaying generation', async t => {
  let directCalls = 0;
  const directServer = http.createServer(async (req, res) => {
    directCalls++;
    await read(req);
    send(res, { direct: true });
  });
  directServer.listen(0, '0.0.0.0');
  await once(directServer, 'listening');
  t.after(() => new Promise(resolve => { directServer.close(resolve); directServer.closeAllConnections(); }));
  // 127.0.0.2 bypasses the transport's 127.0.0.1 NO_PROXY entry so the proxy is exercised.
  const direct = `http://127.0.0.2:${directServer.address().port}`;
  let proxyCalls = 0;
  const proxy = await server(t, (req, res) => {
    proxyCalls++;
    req.resume();
    send(res, { error: 'proxy gateway failed' }, 502);
  });
  const options = { method: 'POST', body: Buffer.from('{}'), headers: { 'content-type': 'application/json' } };
  const metadata = await googleRequest(`${direct}/v1internal:loadCodeAssist`, options, proxy, true);
  assert.equal(metadata.statusCode, 200);
  const chunks = [];
  for await (const chunk of metadata) chunks.push(chunk);
  assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString()), { direct: true });
  assert.equal(proxyCalls, 1);
  assert.equal(directCalls, 1);

  const generation = await googleRequest(`${direct}/v1internal:generateContent`, options, proxy, false);
  assert.equal(generation.statusCode, 502);
  generation.resume();
  await once(generation, 'end');
  assert.equal(proxyCalls, 2);
  assert.equal(directCalls, 1);
});

test('Google metadata reports a routing failure when both proxy and direct fail', async t => {
  const directServer = http.createServer((req, res) => { req.resume(); send(res, { error: 'down' }, 503); });
  directServer.listen(0, '0.0.0.0');
  await once(directServer, 'listening');
  t.after(() => new Promise(resolve => { directServer.close(resolve); directServer.closeAllConnections(); }));
  const direct = `http://127.0.0.2:${directServer.address().port}`;
  const proxy = await server(t, (req, res) => { req.resume(); send(res, { error: 'proxy down' }, 502); });
  await assert.rejects(
    googleRequest(`${direct}/v1internal:loadCodeAssist`, { method: 'POST', body: Buffer.from('{}') }, proxy, true),
    error => error.code === 'EGOOGLEROUTE' && /proxy HTTP 502; direct HTTP 503/.test(error.message),
  );
});

test('Google account metadata failures are explained separately from provider failures', async t => {
  const dead = http.createServer((_req, res) => res.end());
  dead.listen(0, '127.0.0.1');
  await once(dead, 'listening');
  const deadOrigin = `http://127.0.0.1:${dead.address().port}`;
  await new Promise(resolve => { dead.close(resolve); });
  const diagnostics = [];
  const model = { id: 'x', slot: 400, model: 'm', baseUrl: `${deadOrigin}/v1`, apiMode: 'chat', maxOutputTokens: 8192 };
  const router = await startRouter({ loadModels: () => [model], cloudOrigin: deadOrigin, genaiOrigin: deadOrigin,
    onDiagnostic: message => diagnostics.push(message) });
  t.after(router.close);

  const metadata = await fetch(`${router.cloudUrl}/v1internal:loadCodeAssist`, { method: 'POST', body: '{}' });
  assert.equal(metadata.status, 502);
  const metadataBody = await metadata.json();
  assert.match(metadataBody.error.message, /Google account service is unreachable/);
  assert.doesNotMatch(metadataBody.error.message, /provider settings/);
  assert.ok(diagnostics.some(message => message.includes('Google account request failed')));

  const provider = await fetch(`${router.cloudUrl}/v1internal:generateContent`, { method: 'POST', body: JSON.stringify(nativeBody('bridge-x')) });
  assert.equal(provider.status, 502);
  const providerBody = await provider.json();
  assert.match(providerBody.error.message, /Bridge request failed\. Check the provider settings/);
});

test('a stalled event stream still times out and closes the provider connection', async t => {
  const upstream = await server(t, (req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"started"}}]}\n\n');
  });
  const model = { id: 'stall', model: 'm', apiMode: 'chat', baseUrl: upstream, timeoutMs: 300, maxOutputTokens: 8192 };
  const router = await startRouter({ loadModels: () => [model] });
  t.after(router.close);
  const guard = AbortSignal.timeout(5000);
  const response = await fetch(`${router.cloudUrl}/v1internal:streamGenerateContent`, { method: 'POST',
    body: JSON.stringify(nativeBody('bridge-stall')), signal: guard });
  assert.equal(response.status, 200);
  await assert.rejects(response.text());
  assert.equal(guard.aborted, false);
});
