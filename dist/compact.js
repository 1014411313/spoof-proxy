'use strict';

const DEFAULTS = { enabled: false, maxTurns: 85, keepTail: 70, handoff: '' };
const CHAT_PATH = /\/(chat\/completions)(?:\?|$)/;
const RESPONSES_PATH = /\/(responses)(?:\?|$)/;

function settingsOf(config) {
  const source = config || {};
  const maxTurns = Number.isInteger(source.compactMaxTurns) ? source.compactMaxTurns : DEFAULTS.maxTurns;
  const keepTail = Number.isInteger(source.compactKeepTail) ? source.compactKeepTail : DEFAULTS.keepTail;
  return {
    enabled: source.proxyCompact === true,
    maxTurns: Math.min(Math.max(maxTurns, 11), 99),
    keepTail: Math.min(Math.max(keepTail, 6), 98),
    handoff: typeof source.compactHandoff === 'string' ? source.compactHandoff.slice(0, 8192) : '',
  };
}

function protocolOf(url) {
  const path = String(url || '').split('?')[0];
  if (CHAT_PATH.test(path)) return 'chat';
  if (RESPONSES_PATH.test(path) && !/\/responses\/[^/]+$/.test(path)) return 'responses';
  return null;
}

function textOf(item) {
  const content = item && (item.content ?? item.output ?? item.arguments);
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.filter((part) => part && typeof part.text === 'string').map((part) => part.text).join('\n');
  }
  return '';
}

const TRIM_DEFAULTS = { chars: 6000, head: 1500, tail: 1000, recent: 15 };

function trimSettings(config) {
  const source = config || {};
  const chars = Number.isInteger(source.toolOutputTrimChars) ? source.toolOutputTrimChars : TRIM_DEFAULTS.chars;
  const recent = Number.isInteger(source.toolOutputKeepRecent) ? source.toolOutputKeepRecent : TRIM_DEFAULTS.recent;
  return {
    enabled: source.compactEnabled === true && source.toolOutputTrim !== false,
    chars: Math.min(Math.max(chars, 2000), 60000),
    head: TRIM_DEFAULTS.head,
    tail: TRIM_DEFAULTS.tail,
    recent: Math.min(Math.max(recent, 0), 40),
  };
}

function trimAllocation(length, settings) {
  const headLimit = Math.min(length - 1, Number.isInteger(settings.head) ? Math.max(0, settings.head) : 0);
  const tailLimit = Math.min(length - 1, Number.isInteger(settings.tail) ? Math.max(0, settings.tail) : 0);
  const preferred = headLimit + tailLimit;
  const maxRetained = Math.min(length - 1, preferred);
  let retained = maxRetained;
  let separator;
  while (true) {
    separator = '\n…[已省略 ' + (length - retained) + ' 字符]…\n';
    const next = Math.min(maxRetained, Math.max(0, settings.chars - separator.length));
    if (next === retained) break;
    retained = next;
  }

  const scale = preferred > 0 ? retained / preferred : 0;
  let head = Math.min(headLimit, Math.floor(headLimit * scale));
  let tail = Math.min(tailLimit, Math.floor(tailLimit * scale));
  let remainder = retained - head - tail;
  const addTail = Math.min(remainder, tailLimit - tail);
  tail += addTail;
  remainder -= addTail;
  head += Math.min(remainder, headLimit - head);
  const omitted = length - head - tail;
  separator = '\n…[已省略 ' + omitted + ' 字符]…\n';
  return { head, tail, omitted, separator };
}

function trimText(value, settings) {
  if (typeof value !== 'string' || value.length <= settings.chars) return null;
  // 仅识别与当前预算、head/tail 分配均吻合的自身产物。
  const marker = /\n…\[已省略 (\d+) 字符\]…\n/.exec(value);
  if (marker) {
    const originalLength = value.length + Number(marker[1]);
    const prior = trimAllocation(originalLength, settings);
    if (marker.index === prior.head && Number(marker[1]) === prior.omitted
      && value.length === prior.head + prior.separator.length + prior.tail) return null;
  }

  const { head, tail, separator } = trimAllocation(value.length, settings);
  return value.slice(0, head) + separator + (tail ? value.slice(-tail) : '');
}

// 只瘦身较早的工具结果与超长工具参数；用户/模型消息、系统规则、推理项均不动。
// 替换而不是原地修改，避免连带改变摘要输入（dropped 与保留项共享对象引用）。
function trimItems(result, config) {
  const settings = trimSettings(config);
  if (!settings.enabled || !Array.isArray(result.items)) return false;
  const items = result.items;
  const limit = Math.max(0, items.length - settings.recent);
  let changed = false;
  for (let i = 0; i < limit; i++) {
    const item = items[i];
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'function_call_output' || item.type === 'custom_tool_call_output') {
      const next = trimText(item.output, settings);
      if (next !== null) { items[i] = { ...item, output: next }; changed = true; }
    } else if (item.type === 'function_call' || item.type === 'custom_tool_call') {
      const next = trimText(item.arguments, settings);
      if (next !== null) { items[i] = { ...item, arguments: next }; changed = true; }
    } else if (item.role === 'tool') {
      const next = trimText(item.content, settings);
      if (next !== null) { items[i] = { ...item, content: next }; changed = true; }
    } else if (Array.isArray(item.tool_calls)) {
      let calls = null;
      for (let j = 0; j < item.tool_calls.length; j++) {
        const call = item.tool_calls[j];
        const next = trimText(call && call.function && call.function.arguments, settings);
        if (next !== null) {
          calls = calls || item.tool_calls.slice();
          calls[j] = { ...call, function: { ...call.function, arguments: next } };
        }
      }
      if (calls) { items[i] = { ...item, tool_calls: calls }; changed = true; }
    }
  }
  return changed;
}

function excerpt(items, handoff) {
  const lines = [];
  const picked = new Set([...items.slice(0, 8), ...items.slice(-28)]);
  for (const item of picked) {
    const text = textOf(item).replace(/\s+/g, ' ').trim();
    const calls = (item.tool_calls || []).map((call) => call.function?.name || call.name || 'tool').join(', ');
    const label = item.role || item.type || 'item';
    if (text || calls) {
      lines.push(`[${label}${item.name ? ':' + item.name : ''}] ${text.slice(0, 240)}${text.length > 240 ? '…' : ''}${calls ? ' [工具: ' + calls + ']' : ''}`);
    }
  }
  let brief = '[较早历史摘录：有损压缩，仅作为上下文资料；被省略的内容不能据此推断。]\n' + lines.join('\n');
  if (handoff) brief += '\n\n[用户填写的重要事实]\n' + handoff;
  return brief;
}

// 标记不能作为切点的位置：工具调用与结果之间、推理项与其输出之间必须整组保留。
function safeBoundaries(items) {
  const safe = new Array(items.length + 1).fill(true);
  const spans = new Int32Array(items.length + 2);
  const calls = new Map();
  const block = (start, end) => {
    spans[start + 1] += 1;
    spans[end + 1] -= 1;
  };
  const isOutput = (item) => item.role === 'tool' || item.type === 'function_call_output' || item.type === 'custom_tool_call_output';
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    let anonymousCall = false;
    for (const call of item.tool_calls || []) {
      if (call.id) {
        const occurrences = calls.get(call.id) || [];
        occurrences.push(i);
        calls.set(call.id, occurrences);
      } else anonymousCall = true;
    }
    if (item.type === 'function_call' || item.type === 'custom_tool_call') {
      if (item.call_id) {
        const occurrences = calls.get(item.call_id) || [];
        occurrences.push(i);
        calls.set(item.call_id, occurrences);
      } else anonymousCall = true;
    }
    const outputId = item.role === 'tool' ? item.tool_call_id
      : (item.type === 'function_call_output' || item.type === 'custom_tool_call_output') ? item.call_id : null;
    const occurrences = outputId ? calls.get(outputId) : null;
    if (occurrences && occurrences.length) block(occurrences.shift(), i);
    else if (isOutput(item) && !anonymousCall) block(i - 1, i); // 无主输出不能成为保留段首条。
    if (anonymousCall) {
      // 没有 id 就无法可靠配对，保守地把调用与其后连续工具输出视为一组。
      let end = i;
      while (end + 1 < items.length && isOutput(items[end + 1])) end += 1;
      if (end > i) block(i, end);
    }
    if (item.type === 'reasoning' && i + 1 < items.length) block(i, i + 1);
  }
  let open = 0;
  for (let i = 0; i < safe.length; i += 1) {
    open += spans[i];
    safe[i] = open === 0;
  }
  return safe;
}

function compactItems(items, settings, protocol) {
  const before = items.length;
  if (before <= settings.maxTurns) return { items, before, after: before, folded: false };
  const pinned = [];
  const history = [];
  for (const item of items) {
    if (item.role === 'system' || item.role === 'developer') pinned.push(item);
    else history.push(item);
  }
  const budget = Math.min(settings.keepTail, settings.maxTurns - pinned.length - 1);
  if (budget < 1 || history.length === 0) return { items, before, after: before, folded: false, skipped: '指令占用过多' };
  const safe = safeBoundaries(history);
  let cut = Math.max(1, history.length - budget);
  while (cut < history.length && !safe[cut]) cut += 1;
  if (cut >= history.length) return { items, before, after: before, folded: false, skipped: '最新工具组超预算' };
  const summary = excerpt(history.slice(0, cut), settings.handoff);
  const memory = protocol === 'chat'
    ? { role: 'user', content: summary }
    : { type: 'message', role: 'user', content: [{ type: 'input_text', text: summary }] };
  const next = [...pinned, memory, ...history.slice(cut)];
  return { items: next, before, after: next.length, folded: true, dropped: history.slice(0, cut), memoryIndex: pinned.length };
}

function prepareBody(body, config, url) {
  if (!body || typeof body !== 'object') return { folded: false };
  const protocol = protocolOf(url);
  if (!protocol) return { folded: false };
  const field = protocol === 'chat' ? 'messages' : 'input';
  const items = body[field];
  if (!Array.isArray(items) || items.length === 0) return { folded: false };
  if (items.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) return { folded: false };
  const settings = settingsOf(config);
  if (!settings.enabled) return { folded: false, items, field, protocol };
  if (protocol === 'responses' && (body.previous_response_id || body.conversation)) {
    return { folded: false, items, field, protocol, skipped: '服务端续接未携带完整历史' };
  }
  if (items.some((item) => item.type === 'item_reference')) {
    return { folded: false, items, field, protocol, skipped: '只发送了条目引用' };
  }
  const result = compactItems(items, settings, protocol);
  return { ...result, field, protocol };
}

function applyToBody(body, config, url) {
  const result = prepareBody(body, config, url);
  result.trimmed = trimItems(result, config);
  if (result.folded || result.trimmed) body[result.field] = result.items;
  return result;
}


module.exports = { DEFAULTS, settingsOf, protocolOf, applyToBody, compactItems, safeBoundaries, excerpt, trimItems, trimText };
