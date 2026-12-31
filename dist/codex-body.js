'use strict';

const TOP_LEVEL_FIELDS = new Set([
  'model', 'stream', 'service_tier', 'input', 'tools', 'tool_choice', 'parallel_tool_calls',
  'reasoning', 'store', 'stream_options', 'include', 'prompt_cache_key', 'prompt_cache_options',
  'text', 'client_metadata', 'access_programs', 'request_country',
]);
const COMPAT_FIELDS = new Set(['instructions']);
const REQUIRED_INCLUDE = 'reasoning.encrypted_content';

const ITEM_FIELDS = {
  message: new Set(['type', 'role', 'content', 'id', 'status', 'phase']),
  function_call: new Set(['type', 'id', 'status', 'name', 'namespace', 'arguments', 'call_id', 'encrypted_content']),
  function_call_output: new Set(['type', 'id', 'status', 'call_id', 'output', 'name']),
  custom_tool_call: new Set(['type', 'id', 'status', 'call_id', 'name', 'input']),
  custom_tool_call_output: new Set(['type', 'id', 'status', 'call_id', 'output', 'name']),
  reasoning: new Set(['type', 'id', 'summary', 'content', 'encrypted_content', 'status']),
  local_shell_call: new Set(['type', 'id', 'call_id', 'status', 'action']),
  local_shell_call_output: new Set(['type', 'id', 'call_id', 'output']),
  item_reference: new Set(['type', 'id']),
};

function contentPartType(item, part) {
  if (part && typeof part === 'object' && typeof part.type === 'string' && part.type && part.type !== 'text') return part.type;
  if (part && typeof part === 'object' && typeof part.type === 'string' && part.type === 'text') {
    return item.role === 'assistant' ? 'output_text' : 'input_text';
  }
  return item.role === 'assistant' ? 'output_text' : 'input_text';
}

function normalizeContentPart(item, part) {
  if (typeof part === 'string') return { type: contentPartType(item, null), text: part };
  if (!part || typeof part !== 'object' || Array.isArray(part)) return part;
  const type = contentPartType(item, part);
  if (part.type === type) return part;
  return { ...part, type };
}

function normalizeInput(body) {
  let changed = false;
  if (typeof body.input === 'string') {
    body.input = [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: body.input }] }];
    return true;
  }
  if (!Array.isArray(body.input)) return false;
  for (const item of body.input) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    if (!item.type && typeof item.role === 'string') {
      item.type = 'message';
      changed = true;
    }
    if (item.type === 'message') {
      if (typeof item.content === 'string') {
        item.content = [normalizeContentPart(item, item.content)];
        changed = true;
      } else if (Array.isArray(item.content)) {
        for (let i = 0; i < item.content.length; i += 1) {
          const part = item.content[i];
          const next = normalizeContentPart(item, part);
          if (next !== part) { item.content[i] = next; changed = true; }
        }
      }
      const allow = ITEM_FIELDS.message;
      for (const key of Object.keys(item)) {
        if (!allow.has(key)) { delete item[key]; changed = true; }
      }
    } else if (typeof item.type === 'string' && ITEM_FIELDS[item.type]) {
      const allow = ITEM_FIELDS[item.type];
      for (const key of Object.keys(item)) {
        if (!allow.has(key)) { delete item[key]; changed = true; }
      }
    }
  }
  return changed;
}

const TOOL_FIELDS = new Set(['type', 'name', 'description', 'parameters', 'strict']);

function normalizeTools(body) {
  if (!Array.isArray(body.tools)) return false;
  let changed = false;
  for (let i = 0; i < body.tools.length; i += 1) {
    const tool = body.tools[i];
    if (!tool || typeof tool !== 'object' || Array.isArray(tool)) continue;
    if (tool.type === 'function' && tool.function && typeof tool.function === 'object' && !Array.isArray(tool.function)) {
      const fn = tool.function;
      body.tools[i] = {
        type: 'function',
        name: typeof fn.name === 'string' ? fn.name : '',
        description: typeof fn.description === 'string' ? fn.description : '',
        parameters: fn.parameters && typeof fn.parameters === 'object' && !Array.isArray(fn.parameters) ? fn.parameters : { type: 'object', properties: {} },
        strict: typeof fn.strict === 'boolean' ? fn.strict : false,
      };
      changed = true;
      continue;
    }
    if (tool.type !== 'function') continue;
    if (typeof tool.strict !== 'boolean') { tool.strict = false; changed = true; }
    for (const key of Object.keys(tool)) {
      if (!TOOL_FIELDS.has(key)) { delete tool[key]; changed = true; }
    }
  }
  return changed;
}

function normalizeCodexResponsesBody(body, identity, cfg = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { changed: false };
  let changed = false;
  const drop = (key) => { delete body[key]; changed = true; };

  for (const key of Object.keys(body)) {
    if (TOP_LEVEL_FIELDS.has(key) || COMPAT_FIELDS.has(key)) continue;
    drop(key);
  }

  if (body.stream !== true) { body.stream = true; changed = true; }
  if (body.store !== false) { body.store = false; changed = true; }
  if (typeof body.tool_choice !== 'string' || !body.tool_choice) { body.tool_choice = 'auto'; changed = true; }
  if (body.parallel_tool_calls !== true) { body.parallel_tool_calls = true; changed = true; }
  if (!Array.isArray(body.include)) { body.include = [REQUIRED_INCLUDE]; changed = true; }
  else if (!body.include.includes(REQUIRED_INCLUDE)) { body.include = [REQUIRED_INCLUDE, ...body.include]; changed = true; }
  if (!body.reasoning || typeof body.reasoning !== 'object' || Array.isArray(body.reasoning)) {
    body.reasoning = { effort: 'medium', summary: 'auto' };
    changed = true;
  }
  if (identity) {
    if (body.prompt_cache_key !== identity.sessionId) { body.prompt_cache_key = identity.sessionId; changed = true; }
    const nextMeta = JSON.stringify(identity.clientMetadata);
    if (JSON.stringify(body.client_metadata || null) !== nextMeta) {
      body.client_metadata = { ...identity.clientMetadata };
      changed = true;
    }
  }
  if (normalizeInput(body)) changed = true;
  if (normalizeTools(body)) changed = true;
  return { changed };
}

module.exports = {
  TOP_LEVEL_FIELDS,
  COMPAT_FIELDS,
  REQUIRED_INCLUDE,
  normalizeCodexResponsesBody,
};
