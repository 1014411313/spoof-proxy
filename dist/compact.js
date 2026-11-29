'use strict';

const DEFAULTS = { enabled: false, maxTurns: 85, keepTail: 70, handoff: '' };
const CHAT_PATH = /\/(chat\/completions)(?:\?|$)/;
const RESPONSES_PATH = /\/(responses)(?:\?|$)/;

function settingsOf(config) {
  const source = config || {};
  const maxTurns = Number.isInteger(source.compactMaxTurns) ? source.compactMaxTurns : DEFAULTS.maxTurns;
  const keepTail = Number.isInteger(source.compactKeepTail) ? source.compactKeepTail : DEFAULTS.keepTail;
  return {
    enabled: source.compactEnabled === true,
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
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    for (const call of item.tool_calls || []) if (call.id) calls.set(call.id, i);
    if ((item.type === 'function_call' || item.type === 'custom_tool_call') && item.call_id) calls.set(item.call_id, i);
    const outputId = item.role === 'tool' ? item.tool_call_id
      : (item.type === 'function_call_output' || item.type === 'custom_tool_call_output') ? item.call_id : null;
    if (outputId && calls.has(outputId)) block(calls.get(outputId), i);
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
  const settings = settingsOf(config);
  if (!settings.enabled || !body || typeof body !== 'object') return { folded: false };
  const protocol = protocolOf(url);
  if (!protocol) return { folded: false };
  if (protocol === 'responses' && (body.previous_response_id || body.conversation)) {
    return { folded: false, skipped: '服务端续接未携带完整历史' };
  }
  const field = protocol === 'chat' ? 'messages' : 'input';
  const items = body[field];
  if (!Array.isArray(items) || items.length === 0) return { folded: false };
  if (items.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) return { folded: false };
  if (items.some((item) => item.type === 'item_reference')) return { folded: false, skipped: '只发送了条目引用' };
  const result = compactItems(items, settings, protocol);
  return { ...result, field, protocol };
}

function applyToBody(body, config, url) {
  const result = prepareBody(body, config, url);
  if (result.folded) body[result.field] = result.items;
  return result;
}

async function applyToBodyAsync(body, config, url, summarize) {
  const result = prepareBody(body, config, url);
  if (!result.folded) return result;
  if (config.compactAutoSummary !== false) {
    try {
      const brief = await summarize(result.dropped, result.protocol);
      if (brief === null) {
        result.summarySkipped = '摘要转入后台生成，本次使用内置摘录';
      } else {
        if (typeof brief !== 'string' || !brief.trim()) throw Error('自动摘要为空');
        const handoff = settingsOf(config).handoff;
        const text = brief + (handoff ? '\n\n[用户填写的重要事实，以用户最新原文为准]\n' + handoff : '');
        result.items[result.memoryIndex] = result.protocol === 'chat'
          ? { role: 'user', content: text }
          : { type: 'message', role: 'user', content: [{ type: 'input_text', text }] };
        result.summarized = true;
      }
    } catch (error) {
      // 摘要失败退回 compactItems 已生成的有损摘录，主请求继续，不阻断转发。
      result.summaryError = String((error && error.message) || error);
    }
  }
  body[result.field] = result.items;
  return result;
}

module.exports = { DEFAULTS, settingsOf, protocolOf, applyToBody, applyToBodyAsync, compactItems, safeBoundaries };
