'use strict';

function isAssistant(item) {
  return !!item && typeof item === 'object' && !Array.isArray(item) && item.role === 'assistant';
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

module.exports = { countAssistantTurns, toolBoundary, addMaintenanceHint, HANDOFF_MARK };
