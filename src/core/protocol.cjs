'use strict';

const crypto = require('node:crypto');

const slug = model => `bridge-${model.id}`;
const placeholder = model => `MODEL_PLACEHOLDER_M${model.slot}`;

function matchesModel(model, name) {
  return [slug(model), placeholder(model), `models/${placeholder(model)}`].includes(name);
}

function allocateCatalogSlots(catalog, models) {
  if (!catalog.models || Array.isArray(catalog.models)) throw new Error('Unrecognized Antigravity model catalog.');
  const used = new Set(Object.values(catalog.models).map(m => m.model));
  return models.map(model => {
    let slot = model.slot;
    if (used.has(placeholder({ slot }))) {
      slot = 599;
      while (slot >= 400 && used.has(placeholder({ slot }))) slot--;
    }
    if (slot < 400) throw new Error('No unused native custom-model slots remain.');
    used.add(placeholder({ slot }));
    return { ...model, slot };
  });
}

// Antigravity 2.39 reads the active conversation budget from the model's
// checkpointer. Catalog maxTokens alone leaves the planner at its 256K default.
function checkpointExperiment(model) {
  const limit = model.contextWindow;
  const config = {
    enabled: true,
    strategy: 'CHECKPOINT_STRATEGY_SAME_MODEL',
    checkpoint_model: placeholder(model),
    use_last_planner_model: true,
    is_sync: true,
    max_token_limit: String(limit),
    // Keep the summary and compaction margin within small custom windows too.
    max_output_tokens: String(Math.min(model.maxOutputTokens, 32768, Math.floor(limit / 4))),
    token_threshold: String(Math.min(50000, Math.floor(limit / 5))),
    max_overhead_ratio: '0.15',
    max_user_requests: 10,
    include_last_user_message: true,
    include_running_task_snapshots: true,
    include_subagent_snapshots: true,
    include_artifact_snapshots: true,
    use_model_reported_token_count: true,
  };
  return { stringValue: JSON.stringify(config) };
}

function mergeCatalog(catalog, models) {
  const result = structuredClone(catalog);
  if (!result.models || Array.isArray(result.models)) throw new Error('Unrecognized Antigravity model catalog. Built-in catalog was preserved.');
  const reserved = new Set(Object.values(result.models).map(m => m.model));
  for (const model of models) {
    if (reserved.has(placeholder(model))) throw new Error('A custom model slot conflicts with the Google catalog.');
    result.models[slug(model)] = {
      displayName: model.label,
      description: `${model.profileName} - ${model.model}`,
      model: placeholder(model),
      apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
      modelProvider: 'MODEL_PROVIDER_GOOGLE',
      tokenizerType: 'LLAMA_WITH_SPECIAL',
      maxTokens: model.contextWindow,
      maxOutputTokens: model.maxOutputTokens,
      ...(model.contextWindow && { modelExperiments: { experiments: {
        CASCADE_USE_EXPERIMENT_CHECKPOINTER: checkpointExperiment(model),
      } } }),
      supportsImages: model.supportsImages,
      supportsThinking: false,
      recommended: false,
    };
  }
  const sorts = Array.isArray(result.agentModelSorts) ? result.agentModelSorts : Object.values(result.agentModelSorts || {});
  for (const sort of sorts) {
    const group = Array.isArray(sort.groups) ? sort.groups[0] : undefined;
    if (Array.isArray(group?.modelIds)) group.modelIds.push(...models.map(slug).filter(id => !group.modelIds.includes(id)));
  }
  return result;
}

function normalizeSchema(schema) {
  if (Array.isArray(schema)) return schema.map(normalizeSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const result = {};
  for (const [key, value] of Object.entries(schema)) {
    if (['propertyOrdering', 'nullable'].includes(key)) continue;
    if (key === 'type') result.type = Array.isArray(value) ? value.map(v => String(v).toLowerCase()) : String(value).toLowerCase();
    else if (['minItems', 'maxItems', 'minProperties', 'maxProperties', 'minLength', 'maxLength', 'minimum', 'maximum', 'multipleOf'].includes(key) && typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) result[key] = Number(value);
    else if (['properties', '$defs', 'definitions', 'patternProperties'].includes(key)) {
      result[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, normalizeSchema(child)]));
    } else if (['items', 'additionalProperties', 'anyOf', 'allOf', 'oneOf', 'not'].includes(key)) result[key] = normalizeSchema(value);
    else result[key] = value;
  }
  if (schema.nullable && result.type) result.type = [...new Set([].concat(result.type, 'null'))];
  return result;
}

function toolAlias(name) {
  if (/^[A-Za-z0-9_-]{1,64}$/.test(name)) return name;
  return `${name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 46)}_${crypto.createHash('sha256').update(name).digest('hex').slice(0, 12)}`;
}

function contentParts(parts, supportsImages) {
  const result = [];
  for (const part of parts || []) {
    if (part.thought || part.functionCall || part.functionResponse) continue;
    if (typeof part.text === 'string' && part.text) result.push({ type: 'text', text: part.text });
    const inline = part.inlineData || part.inline_data;
    if (inline) {
      const mime = inline.mimeType || inline.mime_type || '';
      if (mime.startsWith('image/')) {
        if (!supportsImages) throw new Error('This model is configured without image support. Enable images for a vision-capable model.');
        result.push({ type: 'image_url', image_url: { url: `data:${mime};base64,${inline.data}` } });
      } else if (/^(text\/|application\/json$)/.test(mime)) result.push({ type: 'text', text: Buffer.from(inline.data, 'base64').toString('utf8') });
      else throw new Error(`Unsupported inline attachment type: ${mime}. Use Antigravity file tools to read it.`);
    }
    if (part.fileData || part.file_data) throw new Error('Remote and local file references require Antigravity file tools. The bridge does not read files outside the agent tool flow.');
  }
  return result.every(p => p.type === 'text') ? result.map(p => p.text).join('\n') : result;
}

function toChatRequest(body, model, stream) {
  const messages = [];
  const names = new Map();
  const pending = [];
  const instructions = body.systemInstruction || body.system_instruction;
  if (instructions?.parts) messages.push({ role: 'system', content: instructions.parts.map(p => p.text || '').join('\n') });
  const tools = (body.tools || []).flatMap(group => (group.functionDeclarations || group.function_declarations || []).map(fn => {
    const alias = toolAlias(fn.name);
    if (names.has(alias) && names.get(alias) !== fn.name) throw new Error('Tool name collision.');
    names.set(alias, fn.name);
    return { type: 'function', function: { name: alias, description: fn.description || '',
      parameters: normalizeSchema(fn.parametersJsonSchema || fn.parameters || { type: 'object', properties: {} }) } };
  }));
  for (const [index, item] of (body.contents || []).entries()) {
    const parts = item.parts || [];
    const calls = parts.filter(p => p.functionCall).map((p, callIndex) => {
      const fn = p.functionCall;
      const id = fn.id || `call_${crypto.createHash('sha256').update(JSON.stringify([index, callIndex, fn])).digest('hex').slice(0, 24)}`;
      pending.push({ name: fn.name, id, resolved: false });
      return { id, type: 'function', function: { name: toolAlias(fn.name), arguments: typeof fn.args === 'string' ? fn.args : JSON.stringify(fn.args || {}) } };
    });
    if (calls.length) {
      const message = { role: 'assistant', content: contentParts(parts, model.supportsImages) || null, tool_calls: calls };
      const thought = parts.filter(p => p.thought).map(p => p.text || '').join('');
      if (thought) message.reasoning_content = thought;
      messages.push(message);
    }
    for (const part of parts.filter(p => p.functionResponse)) {
      const fn = part.functionResponse;
      const match = pending.find(p => !p.resolved && (fn.id ? p.id === fn.id : p.name === fn.name));
      if (!match) throw new Error('Tool result does not match a preceding tool call. Start a new conversation after switching providers.');
      match.resolved = true;
      messages.push({ role: 'tool', tool_call_id: match.id, content: typeof fn.response === 'string' ? fn.response : JSON.stringify(fn.response ?? {}) });
      if (fn.parts?.length) {
        const attachments = contentParts(fn.parts, model.supportsImages);
        if (Array.isArray(attachments) ? attachments.length : attachments) messages.push({ role: 'user', content: attachments });
      }
    }
    const content = contentParts(parts, model.supportsImages);
    if (!calls.length && (Array.isArray(content) ? content.length : content)) {
      const message = { role: item.role === 'model' ? 'assistant' : 'user', content };
      const thought = parts.filter(p => p.thought).map(p => p.text || '').join('');
      if (thought && message.role === 'assistant') message.reasoning_content = thought;
      messages.push(message);
    }
  }
  const payload = { model: model.model, messages, stream };
  if (tools.length) payload.tools = tools;
  const config = body.generationConfig || body.generation_config || {};
  const outputLimit = Math.min(config.maxOutputTokens || config.max_output_tokens || model.maxOutputTokens, model.maxOutputTokens);
  const reasoning = /(^|\/)(o[134](?:-|$)|gpt-5)/i.test(model.model);
  const tokenParameter = model.tokenParameter === 'auto' || !model.tokenParameter ? (reasoning ? 'max_completion_tokens' : 'max_tokens') : model.tokenParameter;
  if (tokenParameter !== 'none') payload[tokenParameter] = outputLimit;
  if (model.reasoningEffort) payload.reasoning_effort = model.reasoningEffort;
  if (!reasoning && !model.reasoningEffort && Number.isFinite(config.temperature)) payload.temperature = config.temperature;
  const mode = body.toolConfig?.functionCallingConfig;
  if (tools.length && mode?.mode === 'NONE') payload.tool_choice = 'none';
  else if (tools.length && mode?.mode === 'ANY') {
    const allowed = mode.allowedFunctionNames;
    payload.tool_choice = allowed?.length === 1 ? { type: 'function', function: { name: toolAlias(allowed[0]) } } : 'required';
  }
  if (config.responseMimeType === 'application/json') {
    payload.response_format = config.responseSchema ? { type: 'json_schema', json_schema: { name: 'response', schema: normalizeSchema(config.responseSchema), strict: false } } : { type: 'json_object' };
  }
  return { payload, names };
}

function toResponsesRequest(chat) {
  const input = [];
  const instructions = [];
  for (const msg of chat.messages) {
    if (msg.role === 'system') instructions.push(msg.content);
    else if (msg.role === 'tool') input.push({ type: 'function_call_output', call_id: msg.tool_call_id, output: msg.content });
    else {
      if (msg.content) {
        const content = (Array.isArray(msg.content) ? msg.content : [{ type: 'text', text: msg.content }]).map(p => p.type === 'image_url'
          ? { type: 'input_image', image_url: p.image_url.url }
          : { type: msg.role === 'assistant' ? 'output_text' : 'input_text', text: p.text });
        input.push({ role: msg.role, content });
      }
      for (const call of msg.tool_calls || []) input.push({ type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments });
    }
  }
  const result = { model: chat.model, input, stream: chat.stream, store: false };
  if (instructions.length) result.instructions = instructions.join('\n\n');
  if (chat.tools) result.tools = chat.tools.map(t => ({ type: 'function', ...t.function, strict: false }));
  if (chat.max_tokens || chat.max_completion_tokens) result.max_output_tokens = chat.max_tokens || chat.max_completion_tokens;
  if (chat.reasoning_effort) result.reasoning = { effort: chat.reasoning_effort };
  if (chat.temperature !== undefined) result.temperature = chat.temperature;
  if (chat.tool_choice) result.tool_choice = typeof chat.tool_choice === 'object' ? { type: 'function', name: chat.tool_choice.function.name } : chat.tool_choice;
  if (chat.response_format) {
    const format = chat.response_format;
    result.text = { format: format.type === 'json_schema' ? { type: 'json_schema', ...format.json_schema } : format };
  }
  return result;
}

function functionPart(call, names) {
  const fn = call.function || call;
  const name = names.get(fn.name);
  if (!name) throw new Error('Provider returned a tool that was not declared in this request.');
  let args;
  try { args = typeof fn.arguments === 'string' ? JSON.parse(fn.arguments || '{}') : (fn.arguments || {}); }
  catch { throw new Error('Provider returned invalid JSON tool arguments.'); }
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Tool arguments must be a JSON object.');
  return { functionCall: { name, args, id: call.call_id || call.id || `call_${crypto.randomBytes(12).toString('hex')}` } };
}

function nativeResponse(parts, finishReason, usage) {
  const response = { candidates: [{ index: 0, content: { role: 'model', parts } }] };
  if (finishReason) response.candidates[0].finishReason = finishReason;
  if (usage) response.usageMetadata = {
    promptTokenCount: usage.prompt_tokens ?? usage.input_tokens ?? 0,
    candidatesTokenCount: usage.completion_tokens ?? usage.output_tokens ?? 0,
    totalTokenCount: usage.total_tokens ?? ((usage.input_tokens || 0) + (usage.output_tokens || 0)),
  };
  return response;
}

const finish = reason => reason === 'length' ? 'MAX_TOKENS' : reason === 'content_filter' ? 'SAFETY' : 'STOP';

function fromChatResponse(data, names) {
  const choice = data.choices?.[0];
  if (!choice?.message) throw new Error('Provider did not return a Chat Completions message.');
  const parts = [];
  const msg = choice.message;
  if (msg.reasoning_content || msg.reasoning) parts.push({ text: msg.reasoning_content || msg.reasoning, thought: true });
  if (typeof msg.content === 'string' && msg.content) parts.push({ text: msg.content });
  if (msg.refusal) parts.push({ text: msg.refusal });
  for (const call of msg.tool_calls || []) parts.push(functionPart(call, names));
  return nativeResponse(parts, finish(choice.finish_reason), data.usage);
}

function fromResponsesResponse(data, names) {
  if (data.error || data.status === 'failed') throw new Error('Responses API reported a failed response.');
  const parts = [];
  for (const item of data.output || []) {
    if (item.type === 'function_call') parts.push(functionPart(item, names));
    if (item.type === 'message') for (const p of item.content || []) {
      if (p.type === 'output_text') parts.push({ text: p.text });
      if (p.type === 'refusal') parts.push({ text: p.refusal });
    }
  }
  return nativeResponse(parts, data.status === 'incomplete' ? 'MAX_TOKENS' : 'STOP', data.usage);
}

class StreamTranslator {
  constructor(mode, names) { this.mode = mode; this.names = names; this.calls = new Map(); this.finished = false; this.sawContent = false; }

  accept(data) {
    if (this.finished) {
      if (this.mode === 'chat' && data.usage) return [nativeResponse([], undefined, data.usage)];
      return [];
    }
    const outputs = [];
    const emitText = (text, thought = false) => {
      if (text) { outputs.push(nativeResponse([{ text, ...(thought ? { thought: true } : {}) }])); this.sawContent = true; }
    };
    if (this.mode === 'responses') {
      if (data.type === 'error' || data.type === 'response.failed') throw new Error('Responses API stream failed.');
      if (data.type === 'response.output_text.delta') emitText(data.delta);
      if (data.type === 'response.refusal.delta') emitText(data.delta);
      if (data.type === 'response.completed' || data.type === 'response.incomplete') {
        const final = fromResponsesResponse(data.response, this.names);
        // Text arrived as deltas; completed output supplies complete tool arguments.
        final.candidates[0].content.parts = final.candidates[0].content.parts.filter(p => p.functionCall || !this.sawContent);
        outputs.push(final);
        this.finished = true;
      }
      return outputs;
    }
    if (data.error) throw new Error('Chat Completions stream reported an error.');
    const choice = data.choices?.[0];
    if (!choice) return data.usage ? [nativeResponse([], undefined, data.usage)] : [];
    const delta = choice.delta || {};
    emitText(delta.reasoning_content || delta.reasoning, true);
    emitText(delta.content);
    emitText(delta.refusal);
    for (const call of delta.tool_calls || []) {
      const previous = this.calls.get(call.index ?? 0) || { id: '', function: { name: '', arguments: '' } };
      if (call.id) previous.id = call.id;
      previous.function.name += call.function?.name || '';
      previous.function.arguments += call.function?.arguments || '';
      if (previous.function.arguments.length > 8 * 1024 * 1024) throw new Error('Tool arguments exceed the bridge limit.');
      this.calls.set(call.index ?? 0, previous);
    }
    if (choice.finish_reason) {
      outputs.push(nativeResponse([...this.calls.values()].map(call => functionPart(call, this.names)), finish(choice.finish_reason), data.usage));
      this.finished = true;
    }
    return outputs;
  }

  end() {
    if (!this.finished) throw new Error('Provider stream ended before its completion event.');
  }
}

module.exports = { slug, placeholder, matchesModel, allocateCatalogSlots, mergeCatalog, normalizeSchema, toolAlias, toChatRequest, toResponsesRequest,
  fromChatResponse, fromResponsesResponse, StreamTranslator, nativeResponse };
