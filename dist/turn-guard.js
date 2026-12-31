'use strict';

const crypto = require('node:crypto');
const compact = require('./compact');

const DEFAULTS = {
  limit: 96,
  keepTail: 30,
  minLimit: 21,
  maxLimit: 99,
  minKeepTail: 6,
  maxStates: 512,
};

const foldStates = new Map();

function isAssistant(item) {
  return !!item && typeof item === 'object' && !Array.isArray(item) && item.role === 'assistant';
}

function isPinned(item) {
  return !!item && typeof item === 'object' && !Array.isArray(item) && (item.role === 'system' || item.role === 'developer');
}

// Responses 会拆开文字和并行工具调用；收到结果后，下一次调用才属于新一轮。
function* assistantTurnEnds(input) {
  let end = -1;
  let hasMessage = false;
  let hasOutput = false;
  for (let i = 0; i < input.length; i++) {
    const item = input[i];
    if (item?.type === 'reasoning') continue;
    const message = isAssistant(item);
    const call = item?.type === 'function_call' || item?.type === 'custom_tool_call' || item?.type === 'local_shell_call';
    const output = item?.role === 'tool' || item?.type === 'function_call_output' || item?.type === 'custom_tool_call_output' || item?.type === 'local_shell_call_output';
    if (output) {
      if (end >= 0) { end = i; hasOutput = true; }
      continue;
    }
    if (end >= 0 && (hasOutput || (message && hasMessage) || (!message && !call))) {
      yield end;
      end = -1;
      hasMessage = false;
      hasOutput = false;
    }
    if (message || call) {
      end = i;
      if (message) hasMessage = true;
    }
  }
  if (end >= 0) yield end;
}

function countAssistantTurns(input) {
  if (!Array.isArray(input)) return 0;
  let count = 0;
  for (const end of assistantTurnEnds(input)) count++;
  return count;
}

// 只在末尾整批工具都已回传时收尾，不能把普通用户输入或半组并行结果当成暂停点。
function toolBoundary(items) {
  if (!Array.isArray(items)) return false;
  const outputs = new Set();
  const take = id => typeof id === 'string' && id.length > 0 && !outputs.has(id) && outputs.add(id);
  let matched = false;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item?.type === 'reasoning') continue;
    if (item?.role === 'tool' || ['function_call_output', 'custom_tool_call_output', 'local_shell_call_output'].includes(item?.type)) {
      if (matched) break;
      if (!take(item.tool_call_id ?? item.call_id)) return false;
    } else if (['function_call', 'custom_tool_call', 'local_shell_call'].includes(item?.type)) {
      if (!outputs.delete(item.call_id)) return false;
      matched = true;
    } else if (item?.role === 'user' && Array.isArray(item.content) && item.content.length && !matched) {
      if (!item.content.every(part => part?.type === 'tool_result' && take(part.tool_use_id))) return false;
    } else if (isAssistant(item)) {
      const calls = Array.isArray(item.tool_calls) ? item.tool_calls : Array.isArray(item.content) ? item.content.filter(part => part?.type === 'tool_use') : [];
      if (calls.length) {
        if (!calls.every(call => outputs.delete(call?.id))) return false;
        matched = true;
      }
      break;
    } else break;
  }
  return matched && outputs.size === 0;
}

const HANDOFF_MARK = '【聚流待续】';
function addMaintenanceHint(body, path, pause) {
  const hint = pause
    ? `聚流：本轮需要暂停以压缩上下文。不要再调用工具。若任务未完且不需等待用户决定，首行单独写 ${HANDOFF_MARK}，然后简要交接已完成、待办、关键文件和下一步，结束回复。若已完成、已取消或需要用户确认，请正常答复，不写标记。压缩后由插件负责续接。`
    : '聚流：本会话即将压缩。请完成手头步骤，不再开启新的大型任务，准备交接当前进度。';
  const append = text => text ? text + '\n\n' + hint : hint;
  if (/\/responses\/?$/.test(path)) {
    if (body.instructions != null && typeof body.instructions !== 'string') return false;
    body.instructions = append(body.instructions);
  } else if (/\/chat\/completions\/?$/.test(path)) {
    const system = body.messages.find(item => item?.role === 'system' || item?.role === 'developer');
    if (!system) body.messages.unshift({ role: 'system', content: hint });
    else if (typeof system.content === 'string') system.content = append(system.content);
    else if (Array.isArray(system.content)) system.content.push({ type: 'text', text: hint });
    else return false;
  } else if (/\/messages\/?$/.test(path)) {
    if (Array.isArray(body.system)) body.system.push({ type: 'text', text: hint });
    else if (body.system == null || typeof body.system === 'string') body.system = append(body.system);
    else return false;
    return true;
  } else return false;
  if (pause && Array.isArray(body.tools) && body.tools.length) body.tool_choice = 'none';
  return true;
}

function settingsOf(cfg) {
  const rawLimit = Number.isInteger(cfg?.assistantTurnLimit) ? cfg.assistantTurnLimit : DEFAULTS.limit;
  const limit = Math.min(Math.max(rawLimit, DEFAULTS.minLimit), DEFAULTS.maxLimit);
  const rawKeep = Number.isInteger(cfg?.assistantKeepTail) ? cfg.assistantKeepTail : DEFAULTS.keepTail;
  const keepTail = Math.min(Math.max(rawKeep, DEFAULTS.minKeepTail), limit - 1);
  return { enabled: cfg?.assistantTurnGuard === true, limit, keepTail };
}

function itemHash(item) {
  return crypto.createHash('sha256').update(JSON.stringify(item)).digest('hex');
}

function summaryMessage(text) {
  return { type: 'message', role: 'user', content: [{ type: 'input_text', text }] };
}

function chooseCut(history, keepTail) {
  const ends = Array.from(assistantTurnEnds(history));
  if (ends.length <= keepTail) return 0;
  let cut = ends[ends.length - keepTail - 1] + 1;
  const safe = compact.safeBoundaries(history);
  while (cut < history.length && !safe[cut]) cut += 1;
  return cut;
}

function resetFoldStates() {
  foldStates.clear();
}

function applyToBody(body, cfg = {}, options = {}) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.input)) return { changed: false, folded: false };
  const settings = settingsOf(cfg);
  const key = typeof options.key === 'string' && options.key && options.key !== 'anonymous' ? options.key : null;
  const raw = body.input;
  const rawCount = countAssistantTurns(raw);
  const pinned = [];
  const history = [];
  for (const item of raw) {
    if (isPinned(item)) pinned.push(item);
    else history.push(item);
  }

  // 兜底摘要冻结后的前缀复用不受守卫开关限制：守卫关着也要继续吃同一份缓存
  const state = key ? foldStates.get(key) : null;
  if (state) {
    let anchorIndex = -1;
    for (let i = 0; i < history.length; i += 1) {
      if (itemHash(history[i]) === state.anchorHash) { anchorIndex = i; break; }
    }
    if (anchorIndex >= 0) {
      const tail = history.slice(anchorIndex);
      const tailCount = countAssistantTurns(tail);
      if (options.reuseOnly || tailCount < settings.limit) {
        body.input = [...pinned, summaryMessage(state.summary), ...tail];
        return {
          changed: true, folded: false, reused: true,
          before: rawCount, after: tailCount, limit: settings.limit, keepTail: settings.keepTail,
        };
      }
    }
    if (key) foldStates.delete(key);
  }

  if (options.reuseOnly || !settings.enabled) {
    return { changed: false, folded: false, before: rawCount, limit: settings.limit, keepTail: settings.keepTail };
  }

  if (rawCount < settings.limit) {
    return { changed: false, folded: false, before: rawCount, limit: settings.limit, keepTail: settings.keepTail };
  }
  if (!history.length) {
    return { changed: false, folded: false, before: rawCount, limit: settings.limit, keepTail: settings.keepTail };
  }

  let cut = chooseCut(history, settings.keepTail);
  if (cut <= 0) return { changed: false, folded: false, before: rawCount, limit: settings.limit, keepTail: settings.keepTail, skipped: '无安全折叠边界' };
  if (cut >= history.length) return { changed: false, folded: false, before: rawCount, limit: settings.limit, keepTail: settings.keepTail, skipped: '最新工具组超出保留预算' };
  if (countAssistantTurns(history.slice(cut)) > settings.keepTail) {
    return { changed: false, folded: false, before: rawCount, limit: settings.limit, keepTail: settings.keepTail, skipped: '安全边界外助手消息过多' };
  }

  const handoff = typeof options.handoff === 'string' ? options.handoff : '';
  const summary = compact.excerpt(history.slice(0, cut), handoff);
  if (key) {
    foldStates.set(key, { summary, anchorHash: itemHash(history[cut]) });
    if (foldStates.size > DEFAULTS.maxStates) foldStates.delete(foldStates.keys().next().value);
  }
  body.input = [...pinned, summaryMessage(summary), ...history.slice(cut)];
  return {
    changed: true, folded: true, reused: false,
    before: rawCount, after: countAssistantTurns(body.input),
    limit: settings.limit, keepTail: settings.keepTail, dropped: cut,
  };
}

function archiveMaterial(body, cfg = {}) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.input)) return '';
  const settings = settingsOf(cfg);
  const history = [];
  for (const item of body.input) {
    if (item && typeof item === 'object' && !Array.isArray(item) && !isPinned(item)) history.push(item);
  }
  if (!history.length) return '';
  let cut = chooseCut(history, settings.keepTail);
  if (cut <= 0) cut = Math.max(0, history.length - settings.keepTail);
  const parts = [];
  for (const item of history.slice(0, cut)) {
    const label = item.role || item.type || 'item';
    let text = '';
    const content = item.content;
    if (typeof content === 'string') text = content;
    else if (Array.isArray(content)) {
      text = content.map((part) => (part && typeof part === 'object' ? (typeof part.text === 'string' ? part.text : '') : typeof part === 'string' ? part : '')).filter(Boolean).join('\n');
    }
    if (item.role === 'assistant' && Array.isArray(item.tool_calls)) {
      text += item.tool_calls.map((call) => '\n[工具调用] ' + (call?.function?.name || call?.name || 'tool') + ' ' + String(call?.function?.arguments || call?.arguments || '').slice(0, 500)).join('');
    }
    if (!text.trim()) continue;
    parts.push('[' + label + '] ' + text.replace(/\s+/g, ' ').slice(0, 1500));
  }
  const joined = parts.join('\n');
  return joined.length > 160000 ? joined.slice(-160000) : joined;
}

function foldWithSummary(body, cfg = {}, options = {}) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.input)) return { changed: false, folded: false };
  const settings = settingsOf(cfg);
  const key = typeof options.key === 'string' && options.key && options.key !== 'anonymous' ? options.key : null;
  const summary = typeof options.summary === 'string' ? options.summary.trim() : '';
  if (!key || !summary) return { changed: false, folded: false };
  const raw = body.input;
  const rawCount = countAssistantTurns(raw);
  const pinned = [];
  const history = [];
  for (const item of raw) {
    if (isPinned(item)) pinned.push(item);
    else history.push(item);
  }
  if (!history.length) return { changed: false, folded: false };
  const cut = chooseCut(history, settings.keepTail);
  if (cut <= 0 || cut >= history.length) return { changed: false, folded: false };
  if (countAssistantTurns(history.slice(cut)) > settings.keepTail) return { changed: false, folded: false };
  foldStates.set(key, { summary, anchorHash: itemHash(history[cut]) });
  if (foldStates.size > DEFAULTS.maxStates) foldStates.delete(foldStates.keys().next().value);
  body.input = [...pinned, summaryMessage(summary), ...history.slice(cut)];
  return {
    changed: true, folded: true, reused: false, archived: true,
    before: rawCount, after: countAssistantTurns(body.input),
    limit: settings.limit, keepTail: settings.keepTail, dropped: cut,
  };
}

module.exports = { DEFAULTS, countAssistantTurns, toolBoundary, addMaintenanceHint, HANDOFF_MARK, settingsOf, applyToBody, resetFoldStates, foldWithSummary, archiveMaterial };
