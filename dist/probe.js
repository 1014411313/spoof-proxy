'use strict';

const ITEMS = ['connectivity', 'nonStream', 'stream', 'fingerprint', 'tool', 'image', 'concurrency'];
const REQUESTS = { connectivity: 1, nonStream: 1, stream: 1, fingerprint: 1, tool: 1, image: 1, concurrency: 3 };
const LIMIT = 1024 * 1024;
const TIMEOUT_MS = 30000;
const CHAT_FINISH = ['stop', 'length', 'tool_calls', 'content_filter', 'function_call'];
const RESPONSE_FINISH = ['completed', 'incomplete', 'failed', 'in_progress'];
const IMAGE_DATA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAKAAAACgCAIAAAAErfB6AAABXElEQVR42u3asQ0AIAgAQfZfGlewMAjkvjbReJ0SqdWFKwAswAIswAIswAIMWIAFWIAFWIAFGLAAC7AAC7AAC7AAAxZgARZgARZgAQYswAIswAIswAIM+G7pRc+O9ajKvSoDDBgwYMCAAQMGDBgwYMCAAQMGDBgwYMCzgNt9DwAGDBgwYMCAAQMGDBgwYMCAAQMGDBgwYMCAAQMGDBgwYMCAAQMGDBgwYMCAAQMGDPgr8MQBcYPvgAEDBgwYMGDAgAEDBgwYMGDAgAEDBtwHuNuDeyVwjg0wYMCAAQMGDBgwYMCAAQMGDBgwYMCAAQMGDBgwYMCAAQMGDBgwYMCAAQMGDBgwYMCADb4DBgwYMGDAgAEDBgwYMGDAgAEDBgwY8FZgLf9sEGABFmDAAizAAizAAizAgAVYgAVYgAVYgAELsAALsAALsAALMGABFmABFmABFmDAAizAAqyaDg4cU3gnmgBWAAAAAElFTkSuQmCC';

function createPlan(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('invalid_input');
  const allowed = new Set(['providerId', 'model', 'apiType', 'items']);
  if (Reflect.ownKeys(input).some((key) => typeof key !== 'string' || !allowed.has(key))) throw new TypeError('unknown_field');
  const normalized = {};
  for (const [key, max] of [['providerId', 64], ['model', 200]]) {
    if (typeof input[key] !== 'string') throw new TypeError('invalid_' + key);
    normalized[key] = input[key].trim();
    if (!normalized[key] || normalized[key].length > max) throw new TypeError('invalid_' + key);
  }
  if (input.apiType !== 'chat' && input.apiType !== 'responses') throw new TypeError('invalid_apiType');
  if (!Array.isArray(input.items) || input.items.some((item) => !ITEMS.includes(item)) || new Set(input.items).size !== input.items.length || !['connectivity', 'nonStream', 'stream'].every((item) => input.items.includes(item))) throw new TypeError('invalid_items');
  const items = input.items.slice();
  const requestCount = items.reduce((n, item) => n + REQUESTS[item], 0);
  return {
    providerId: normalized.providerId, model: normalized.model,
    apiType: input.apiType, items, requestCount,
    generationCount: items.reduce((n, item) => n + (item === 'connectivity' ? 0 : REQUESTS[item]), 0),
  };
}

function endpoint(apiType) {
  return apiType === 'chat' ? '/v1/chat/completions' : '/v1/responses';
}

function payload(plan, item, stream = false, challenge = '') {
  const prompt = item === 'fingerprint' ? 'Reply with exactly this string and nothing else: ' + challenge
    : item === 'tool' ? 'Call the probe tool with value "ok".'
      : item === 'image' ? '图片里的数字是什么？只回答数字。' : 'Reply with the single word: pong';
  if (plan.apiType === 'chat') {
    const body = { model: plan.model, messages: [{ role: 'user', content: prompt }], max_tokens: 32, stream };
    if (item === 'tool') {
      body.tools = [{ type: 'function', function: { name: 'probe', description: 'Probe tool call only.', parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false } } }];
      body.tool_choice = 'auto';
    }
    if (item === 'image') body.messages[0].content = [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: IMAGE_DATA } }];
    return body;
  }
  const body = { model: plan.model, input: prompt, max_output_tokens: 32, stream };
  if (item === 'tool') body.tools = [{ type: 'function', name: 'probe', description: 'Probe tool call only.', parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false }, strict: true }];
  if (item === 'image') body.input = [{ role: 'user', content: [{ type: 'input_text', text: prompt }, { type: 'input_image', image_url: IMAGE_DATA }] }];
  return body;
}

function classifyHttp(statusCode, headers) {
  if (statusCode >= 300 && statusCode < 400) return 'redirect';
  if (statusCode === 401 || statusCode === 403) return 'auth_failed';
  if (statusCode < 200 || statusCode >= 300) return 'http_error';
  const type = String(headers && (headers['content-type'] || headers['Content-Type']) || '').toLowerCase();
  if (type && !type.includes('json') && !type.includes('event-stream')) return 'non_json';
  return null;
}

async function readBytes(response, controller) {
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of response) {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += data.length;
      if (size > LIMIT) {
        controller.abort();
        if (typeof response.destroy === 'function') response.destroy();
        throw Object.assign(new Error(), { probeKind: 'response_too_large' });
      }
      chunks.push(data);
    }
  } catch (error) {
    if (error && error.probeKind) throw error;
    throw Object.assign(new Error(), { probeKind: controller.signal.aborted ? 'timeout' : 'request_failed' });
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function call(plan, deps, item, options = {}) {
  const controller = new AbortController();
  const externalSignal = options.signal;
  const started = Date.now();
  let response;
  let consumed = false;
  const abort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', abort, { once: true });
  }
  const timer = setTimeout(() => {
    controller.abort();
    if (response && typeof response.destroy === 'function') response.destroy();
  }, TIMEOUT_MS);
  try {
    const isConnectivity = item === 'connectivity';
    if (controller.signal.aborted) throw Object.assign(new Error(), { probeKind: 'abort_error' });
    const body = isConnectivity ? null : payload(plan, item, options.stream === true, options.challenge || '');
    try {
      response = await deps.request({ path: isConnectivity ? '/v1/models' : endpoint(plan.apiType), method: isConnectivity ? 'GET' : 'POST', headers: isConnectivity ? { accept: 'application/json' } : { 'content-type': 'application/json', accept: options.stream ? 'text/event-stream' : 'application/json' }, body, timeoutMs: TIMEOUT_MS, signal: controller.signal });
    } catch (error) {
      throw Object.assign(new Error(), { probeKind: externalSignal && externalSignal.aborted ? 'abort_error' : controller.signal.aborted ? 'timeout' : error && error.name === 'AbortError' ? 'abort_error' : 'request_failed' });
    }
    const statusCode = Number.isInteger(response && response.statusCode) ? response.statusCode : 0;
    const httpKind = classifyHttp(statusCode, response && response.headers);
    if (httpKind) {
      let errorText = '';
      if (statusCode === 400 && !isConnectivity) {
        try { errorText = await readBytes(response, controller); consumed = true; } catch (_) {}
        if (/stream_required|only accepts streaming|只支持流式|请.*stream.?\s*[:：]?\s*true/i.test(errorText)) return { ok: false, kind: 'stream_required', statusCode, totalMs: Date.now() - started };
      }
      return { ok: false, kind: httpKind, statusCode };
    }
    if (options.stream) {
      const type = String(response.headers && (response.headers['content-type'] || response.headers['Content-Type']) || '').toLowerCase();
      if (!type.includes('text/event-stream')) return { ok: false, kind: 'non_json', statusCode, totalMs: Date.now() - started };
      const parsed = await parseSse(response, controller, plan.apiType, started);
      consumed = true;
      return { ...parsed, statusCode };
    }
    const text = await readBytes(response, controller);
    consumed = true;
    let data;
    try { data = JSON.parse(text); } catch (_) { return { ok: false, kind: 'non_json', statusCode }; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, kind: 'invalid_response', statusCode };
    if (data.error || data.status === 'failed' || data.status === 'incomplete') return { ok: false, kind: 'error_structure', statusCode };
    if (isConnectivity) {
      const validModels = Array.isArray(data.data) && data.data.every((model) => model && typeof model === 'object' && typeof model.id === 'string');
      const metadata = { ...safeMetadata(data, plan.model), modelListed: validModels && data.data.some((model) => model.id === plan.model) };
      return { ok: validModels, kind: validModels ? 'ok' : 'invalid_response', statusCode, totalMs: Date.now() - started, metadata };
    }
    const content = plan.apiType === 'chat' ? chatContent(data) : responseContent(data);
    const hasContent = typeof content === 'string' && content.trim().length > 0;
    const hasToolCall = item === 'tool' && validToolCall(data, plan.apiType);
    return { ok: hasContent || hasToolCall, kind: hasContent || hasToolCall ? 'ok' : 'empty_content', statusCode, content, receivedChars: typeof content === 'string' ? content.length : 0, metadata: safeMetadata(data, plan.model), data, totalMs: Date.now() - started, finishStatus: plan.apiType === 'responses' ? (RESPONSE_FINISH.includes(data.status) ? data.status : null) : ((data.choices && data.choices[0] && CHAT_FINISH.includes(data.choices[0].finish_reason)) ? data.choices[0].finish_reason : null) };
  } catch (error) {
    const kind = externalSignal && externalSignal.aborted ? 'abort_error' : error && ['timeout', 'response_too_large', 'request_failed', 'abort_error'].includes(error.probeKind) ? error.probeKind : 'request_failed';
    return { ok: false, kind, statusCode: error && Number.isInteger(error.statusCode) ? error.statusCode : null, totalMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
    if (response && !consumed && typeof response.destroy === 'function') response.destroy();
    if (externalSignal) externalSignal.removeEventListener('abort', abort);
  }
}

function chatContent(data) {
  const message = data.choices && data.choices[0] && data.choices[0].message;
  if (message && typeof message.content === 'string') return message.content;
  return message && Array.isArray(message.content) ? message.content.map((part) => part && typeof part.text === 'string' ? part.text : '').join('') : '';
}

function responseContent(data) {
  if (typeof data.output_text === 'string') return data.output_text;
  if (!Array.isArray(data.output)) return '';
  return data.output.flatMap((item) => Array.isArray(item && item.content) ? item.content : []).map((part) => part && typeof part.text === 'string' ? part.text : '').join('');
}

function validToolCall(data, apiType) {
  if (apiType === 'chat') {
    const calls = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.tool_calls;
    return Array.isArray(calls) && calls.some((call) => call && (call.type === undefined || call.type === 'function') && call.function && typeof call.function.name === 'string' && validArguments(call.function.arguments));
  }
  return Array.isArray(data.output) && data.output.some((item) => item && item.type === 'function_call' && typeof item.name === 'string' && validArguments(item.arguments));
}

function validArguments(value) {
  if (typeof value !== 'string' || !value) return false;
  try { const parsed = JSON.parse(value); return !!parsed && typeof parsed === 'object' && !Array.isArray(parsed); } catch (_) { return false; }
}

function safeMetadata(data, expectedModel) {
  const out = {};
  if (['chat.completion', 'chat.completion.chunk', 'response', 'list'].includes(data.object)) out.object = data.object;
  out.modelMatchesRequested = typeof data.model === 'string' && data.model === expectedModel;
  out.hasSystemFingerprint = typeof data.system_fingerprint === 'string' && data.system_fingerprint.length > 0;
  if (RESPONSE_FINISH.includes(data.status)) out.status = data.status;
  return out;
}

async function parseSse(response, controller, apiType, started) {
  const decoder = new TextDecoder();
  let pending = '';
  let size = 0;
  let event = '';
  let dataLines = [];
  let contentLength = 0;
  let firstContentMs = null;
  let doneMarker = false;
  let finishReason = null;
  let complete = false;
  let failed = false;
  const record = () => {
    if (!dataLines.length) { event = ''; return; }
    const data = dataLines.join('\n');
    dataLines = [];
    if (data === '[DONE]') {
      if (apiType === 'chat') { doneMarker = true; complete = !!finishReason; }
      event = '';
      return;
    }
    let value;
    try { value = JSON.parse(data); } catch (_) { failed = true; event = ''; return; }
    if (!value || typeof value !== 'object') { event = ''; return; }
    if (apiType === 'chat') {
      const delta = value.choices && value.choices[0] && value.choices[0].delta;
      if (delta && typeof delta.content === 'string' && delta.content.length) {
        contentLength += delta.content.length;
        if (firstContentMs === null) firstContentMs = Date.now() - started;
      }
      const choice = value.choices && value.choices[0];
      if (choice && CHAT_FINISH.includes(choice.finish_reason)) finishReason = choice.finish_reason;
      complete = doneMarker && !!finishReason;
      if (value.error) failed = true;
    } else {
      const type = value.type || event;
      if (type === 'response.output_text.delta' && typeof value.delta === 'string' && value.delta.length) {
        contentLength += value.delta.length;
        if (firstContentMs === null) firstContentMs = Date.now() - started;
      }
      if (type === 'response.completed' && value.response && value.response.status === 'completed') complete = true;
      if (type === 'response.failed' || type === 'error' || value.error) failed = true;
    }
    event = '';
  };
  const processLine = (line) => {
    if (!line) { record(); return; }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') dataLines.push(value);
  };
  const processText = (text) => {
    pending += text;
    let newline;
    while ((newline = pending.indexOf('\n')) >= 0) {
      processLine(pending.slice(0, newline).replace(/\r$/, ''));
      pending = pending.slice(newline + 1);
    }
  };
  try {
    for await (const chunk of response) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.length;
      if (size > LIMIT) {
        controller.abort();
        if (typeof response.destroy === 'function') response.destroy();
        throw Object.assign(new Error(), { probeKind: 'response_too_large' });
      }
      processText(decoder.decode(bytes, { stream: true }));
    }
  } catch (error) {
    if (error && error.probeKind) throw error;
    throw Object.assign(new Error(), { probeKind: controller.signal.aborted ? 'timeout' : 'request_failed' });
  }
  processText(decoder.decode());
  if (pending) processLine(pending.replace(/\r$/, ''));
  record();
  return { ok: complete && !failed && contentLength > 0, kind: failed ? 'error_structure' : complete ? (contentLength ? 'ok' : 'empty_content') : 'incomplete_stream', firstContentMs, receivedChars: contentLength, finishStatus: complete ? (apiType === 'chat' ? finishReason : 'completed') : null, totalMs: Date.now() - started };
}

async function runPlan(plan, deps) {
  if (!plan || !Array.isArray(plan.items) || !deps || typeof deps.request !== 'function') throw new TypeError('invalid_dependencies');
  const selected = new Set(plan.items);
  const results = [];
  for (const id of ITEMS) {
    if (!selected.has(id)) {
      results.push({ id, status: 'not_tested', requestCount: 0, httpStatus: null, kind: 'not_tested', totalMs: null, firstContentMs: null, receivedChars: 0, finishStatus: null, metadata: {} });
      continue;
    }
    if (id === 'concurrency') {
      const outcomes = await Promise.all(Array.from({ length: 3 }, () => call(plan, deps, 'nonStream', { signal: deps.signal })));
      const passed = outcomes.filter((outcome) => outcome.ok).length;
      const uncertainKinds = ['timeout', 'abort_error', 'request_failed', 'stream_required'];
      const uncertain = outcomes.some((outcome) => uncertainKinds.includes(outcome.kind));
      const allAborted = outcomes.every((outcome) => outcome.kind === 'abort_error');
      const streamOnly = outcomes.every((outcome) => outcome.ok || outcome.kind === 'stream_required');
      const status = passed === 3 ? 'passed' : uncertain && outcomes.every((outcome) => outcome.ok || uncertainKinds.includes(outcome.kind)) ? 'undetermined' : 'failed';
      results.push({ id, status, requestCount: 3, httpStatus: null, kind: passed === 3 ? 'ok' : allAborted ? 'abort_error' : streamOnly ? 'stream_required' : status === 'undetermined' ? 'request_failed' : 'concurrency_failed', totalMs: Math.max(...outcomes.map((outcome) => outcome.totalMs || 0)), firstContentMs: null, receivedChars: 0, finishStatus: null, metadata: {}, passedCount: passed, failedCount: outcomes.filter((outcome) => !outcome.ok && !uncertainKinds.includes(outcome.kind)).length, kinds: outcomes.map((outcome) => outcome.kind) });
      continue;
    }
    const challenge = id === 'fingerprint' ? require('crypto').randomBytes(16).toString('hex') : '';
    const outcome = await call(plan, deps, id, { stream: id === 'stream', challenge, signal: deps.signal });
    let status = outcome.ok ? 'passed' : ['timeout', 'abort_error', 'request_failed', 'stream_required'].includes(outcome.kind) ? 'undetermined' : 'failed';
    const result = { id, status, requestCount: 1, httpStatus: outcome.statusCode ?? null, kind: outcome.kind, totalMs: outcome.totalMs ?? null, firstContentMs: id === 'stream' ? outcome.firstContentMs ?? null : null, receivedChars: outcome.receivedChars ?? 0, finishStatus: outcome.finishStatus ?? null, metadata: outcome.metadata || {} };
    if (id === 'fingerprint') {
      result.exactMatch = outcome.ok && outcome.content === challenge;
      result.kind = outcome.ok ? (result.exactMatch ? 'fingerprint_match' : 'fingerprint_mismatch') : outcome.kind;
      result.status = outcome.ok ? (result.exactMatch ? 'passed' : 'failed') : status;
    }
    if (id === 'tool') {
      result.toolCall = outcome.ok && validToolCall(outcome.data, plan.apiType);
      result.status = result.toolCall ? 'passed' : outcome.ok ? 'failed' : status;
    }
    if (id === 'image') {
      result.recognized42 = outcome.ok && outcome.content.trim() === '42';
      result.status = outcome.ok ? (result.recognized42 ? 'passed' : 'failed') : status;
      result.kind = outcome.ok ? (result.recognized42 ? 'image_recognized' : 'image_mismatch') : outcome.kind;
    }
    results.push(result);
  }
  return { results };
}

module.exports = { createPlan, runPlan };
