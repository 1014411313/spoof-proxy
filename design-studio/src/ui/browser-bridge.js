(function () {
  'use strict';

  if (window.top !== window || window.aicode) return;
  const { location, history, document } = window;
  const handlers = new Set(['ui.studio.preview', 'ui.studio.readMock', 'tools.find_components']);
  const actions = new Set(['diagnostics.list', 'diagnostics.clear', 'dock', 'undock', 'live', 'snapshot', 'design.save', 'design.bind', 'design.sessions', 'design.candidates', 'design.assist', 'design.open', 'design.selection']);
  const commands = new Set(['open', 'preview', 'pick', 'ai', 'live', 'refresh', 'snapshot', 'dock-selection', 'dock-select']);
  const tools = new Set(['preview_page', 'check_design', 'look_design', 'extract_design_system', 'handoff_design', 'compare_design', 'save_frame']);
  const reopen = '请回到 AiCode 插件页，重新打开设计工作台。';
  const offline = '与 AiCode 的连接已中断。正在重连，请先保留未保存的内容。';
  const treeCodes = new Set([
    'FS_STAT_FAILED', 'FS_STAT_INVALID', 'FS_PATH_UNVERIFIED', 'FS_NOT_FOUND', 'FS_NOT_DIRECTORY',
    'FS_LIST_FAILED', 'FS_LIST_INVALID', 'FS_LIST_TOO_LARGE', 'FS_CONTEXT_CHANGED', 'CONNECTION_EXPIRED', 'CONNECTION_LOST',
  ]);
  const listeners = new Set();
  const requests = new Set();
  let session, scope, localCurrent, notice, noticeObserver, timer, toolHandler, runningTool, backHandler;
  let revision = 0;
  let sequence = 0, binding = 0;
  let backRevision = 0;
  let releasingBack = false;
  let polling = false;
  let disposed = false;
  let state = Object.freeze({ connected: null, dock: false, current: null });

  function emit(name, detail) {
    window.dispatchEvent(new window.CustomEvent(name, { detail }));
  }

  function status(connected, data = {}) {
    const dock = typeof data.dock === 'boolean' ? data.dock : state.dock;
    const current = Object.hasOwn(data, 'current') ? data.current : state.current;
    if (state.connected === connected && state.dock === dock && JSON.stringify(state.current) === JSON.stringify(current)) return;
    state = Object.freeze({ connected, dock, current });
    emit('studio:state', state);
  }

  function message(text) {
    if (!text) {
      noticeObserver?.disconnect();
      noticeObserver = null;
      notice?.remove();
      notice = null;
      return;
    }
    if (!notice) {
      notice = document.createElement('div');
      notice.id = 'browser-notice';
      notice.setAttribute('role', 'alert');
      const views = ['live-view', 'workbench-view', 'app'].map(id => document.getElementById(id));
      const place = () => {
        const view = views.find(node => node && !node.hidden) || document.body;
        if (notice && notice.parentNode !== view) view.prepend(notice);
      };
      noticeObserver = new window.MutationObserver(place);
      for (const view of views) {
        if (view && view.id !== 'app') noticeObserver.observe(view, { attributeFilter: ['hidden'] });
      }
      place();
    }
    if (notice.textContent !== text) notice.textContent = text;
  }

  function invalidate() {
    revision++;
    sequence = binding = 0;
    session = null;
    polling = false;
    clearTimeout(timer);
    runningTool?.abort();
    for (const controller of requests) controller.abort();
  }

  function disconnect(expired, reason) {
    if (disposed) return;
    if (expired) invalidate();
    status(false);
    message(reason || (expired ? `此工作台未配对或已过期。${reopen}` : offline));
  }

  function connectionError(expired) {
    return Object.assign(new Error(expired ? reopen : offline), { code: expired ? 'CONNECTION_EXPIRED' : 'CONNECTION_LOST' });
  }

  async function post(url, data) {
    const issued = revision;
    const body = JSON.stringify(data);
    const headers = { 'Content-Type': 'application/json' };
    if (url === '/api/call') headers['X-Studio-Session'] = session;
    const controller = new AbortController();
    requests.add(controller);
    const timeout = setTimeout(() => controller.abort(), 30000);
    let response, envelope;
    try {
      response = await window.fetch(url, {
        method: 'POST', mode: 'same-origin', credentials: 'omit', cache: 'no-store', redirect: 'error',
        referrerPolicy: 'same-origin', referrer: '', headers, body, signal: controller.signal,
      });
      if (response.status !== 401 && response.status !== 403) envelope = await response.json();
    } catch {
      throw connectionError(issued !== revision);
    } finally {
      clearTimeout(timeout);
      requests.delete(controller);
    }
    if (issued !== revision) throw connectionError(true);
    if (response.status === 401 || response.status === 403) {
      disconnect(true);
      throw connectionError(true);
    }
    if (!response.ok || envelope?.ok !== true) {
      if (data.method === 'design.save' && treeCodes.has(envelope?.code)) {
        throw Object.assign(new Error('保存核验失败。'), { code: envelope.code });
      }
      if (data.method === 'fs.stat' || data.method === 'fs.list' || data.method === 'context') {
        const fallback = data.method === 'context' ? 'FS_CONTEXT_CHANGED' : data.method === 'fs.stat' ? 'FS_STAT_FAILED' : 'FS_LIST_FAILED';
        const code = treeCodes.has(envelope?.code) ? envelope.code : fallback;
        throw Object.assign(new Error('工作区请求失败，请重试。'), { code });
      }
      throw new Error(typeof envelope?.message === 'string' ? envelope.message.slice(0, 240) : '本机工作台请求失败。');
    }
    return envelope.result;
  }

  async function pair(reconnect = false) {
    invalidate();
    const issued = revision;
    try {
      const fragment = location.hash;
      backRevision++;
      releasingBack = false;
      if (fragment) history.replaceState(backHandler ? { studioBack: true, backRevision } : { studioBase: true }, '', location.pathname);
      if (reconnect) status(false);
      if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(location.origin) || location.pathname !== '/pages/studio.html'
          || !/^#pair=[a-zA-Z0-9_-]{43}$/.test(fragment)) throw new Error(reopen);
      const result = await post('/api/pair', { pair: fragment.slice(6) });
      if (issued !== revision || disposed) return;
      if (typeof result?.token !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(result.token)) throw new Error(reopen);
      const { workspace, contextKey } = result.context || {};
      if (scope && (!workspace || !contextKey || workspace !== scope.workspace || contextKey !== scope.contextKey)) {
        disconnect(true, `工作区已变更。请保留草稿并关闭此标签。${reopen}`);
        return;
      }
      const sessionId = result.context?.sessionId;
      const restore = scope && localCurrent && sessionId === scope.sessionId && (!result.current || result.current.path === localCurrent.path);
      if (scope && !restore) localCurrent = null;
      scope = { workspace, contextKey, sessionId };
      session = result.token;
      message('');
      if (restore) publish(localCurrent);
      status(true, result);
      if (reconnect && !document.hidden) lifecycle('resumed');
      schedule(0);
    } catch {
      if (issued === revision) disconnect(true);
    }
  }

  async function call(method, args = {}) {
    const issued = revision;
    await ready;
    if (issued !== revision || !session || disposed) throw connectionError(true);
    const result = await post('/api/call', { method, args });
    if (issued !== revision || !session || disposed) throw connectionError(true);
    return result;
  }

  function pageFields(page) {
    if (!page) return null;
    const { path, paths, title, screenId, width, height } = page;
    return { path, paths, title, screenId, width, height };
  }

  function publish(current) {
    void call('current', { current, seq: ++sequence, binding }).catch(() => {});
  }

  async function bind({ sessionId, path, candidateId, current }) {
    const page = pageFields(current);
    if (!page?.screenId || page.path !== path) throw new Error('请重新打开设计后再绑定。');
    const issued = revision;
    const seq = ++sequence;
    const active = () => issued === revision && session && !disposed;
    let expected = seq;
    let result;
    try {
      result = await call('design.bind', { sessionId, path, candidateId, current: page, seq });
      if (result?.ok === false) return result;
    } catch (error) {
      if (!active() || sequence !== seq || error.code !== 'CONNECTION_LOST') throw error;
      // 回查也占用序号，未到达的旧提交不能在回查后生效。
      expected = ++sequence;
      const actual = await call('design.binding', { seq: expected });
      if (actual?.binding !== seq || actual.sessionId !== sessionId || actual.current?.path !== path
        || actual.current.screenId !== page.screenId) throw error;
      result = { ok: true, binding: seq };
    }
    if (!active() || sequence !== expected || result?.ok !== true || result.binding !== seq) throw new Error('绑定结果已失效，请重新核对当前设计。');
    binding = seq;
    scope.sessionId = sessionId;
    localCurrent = page;
    status(true, { current: page });
    return result;
  }

  function lifecycle(reason) {
    const payload = { reason, visible: !document.hidden, contextKey: scope?.contextKey };
    for (const listener of listeners) {
      try { listener({ name: 'ui.lifecycle', payload }); } catch {}
    }
  }

  function schedule(delay) {
    clearTimeout(timer);
    if (!disposed && session && !polling) timer = setTimeout(poll, delay);
  }

  async function answer({ id, tool, args, deadline: jobDeadline }) {
    if (typeof id !== 'string' || !id || id.length > 128) return;
    if (document.hidden && (tool === 'handoff_design' || tool === 'save_frame')) {
      return call('toolResult', { id, error: '此操作需要用户确认。请切回 AiCode 浏览器工作台，在前台重试并确认。' });
    }
    const now = Date.now();
    const budget = tool === 'preview_page' && Number.isFinite(jobDeadline)
      ? Math.min(45000, jobDeadline - now - 1000) : 45000;
    const cancelledMessage = '设计任务已超时或取消。';
    if (budget <= 0) return call('toolResult', { id, error: cancelledMessage });
    const issued = revision;
    const controller = new AbortController();
    const { signal } = controller;
    runningTool = controller;
    const deadline = now + budget;
    const timeout = setTimeout(() => controller.abort(), budget);
    let reply;
    try {
      if (!tools.has(tool) || !toolHandler) throw new Error();
      const cancelled = new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      const task = tool === 'preview_page' ? toolHandler(tool, args, signal, deadline) : toolHandler(tool, args, signal);
      const result = await Promise.race([task, cancelled]);
      if (Date.now() >= deadline) controller.abort();
      if (signal.aborted) throw new Error();
      reply = { id, result };
    } catch {
      if (!signal.aborted && Date.now() >= deadline) controller.abort();
      reply = { id, error: signal.aborted ? cancelledMessage : '工作台无法完成此设计任务，请检查当前页面和工具参数。' };
    } finally {
      clearTimeout(timeout);
      if (runningTool === controller) runningTool = null;
    }
    if (issued === revision && session && !disposed) await call('toolResult', reply);
  }

  async function poll() {
    if (polling || disposed || !session) return;
    const issued = revision;
    const handler = toolHandler;
    const requested = sequence;
    const visible = !document.hidden;
    polling = true;
    try {
      const result = await call('poll', { tools: !!handler, visible });
      if (issued !== revision) return;
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
      const resumed = state.connected === false;
      message('');
      const current = requested === sequence && (result.binding ?? 0) === binding;
      status(true, current ? result : { dock: result.dock });
      if (resumed && !document.hidden) lifecycle('resumed');
      if (current && Array.isArray(result.commands)) {
        for (const command of result.commands) {
          if (commands.has(command?.command)) emit('studio:action', command);
        }
      }
      if (result.job) await answer(result.job);
    } catch {
      if (issued === revision && session) disconnect(false);
    } finally {
      if (issued === revision) {
        polling = false;
        const wake = (toolHandler && toolHandler !== handler) || (!visible && !document.hidden);
        schedule(wake ? 0 : document.hidden ? 5000 : 1500);
      }
    }
  }

  function pushBackGuard() {
    history.pushState({ studioBack: true, backRevision }, '', location.pathname);
  }

  function restoreBackGuard() {
    if (!disposed && backHandler && history.state?.studioBase) pushBackGuard();
  }

  function onBack(handler) {
    if (typeof handler !== 'function') throw new TypeError('需要返回处理函数。');
    backHandler = handler;
    if (!history.state?.studioBack) pushBackGuard();
    return () => { if (handler === backHandler) backHandler = null; };
  }

  function acceptFragment() {
    if (disposed || !location.hash.startsWith('#pair=')) return false;
    ready = pair(true);
    return true;
  }

  window.addEventListener('hashchange', acceptFragment);
  window.addEventListener('click', restoreBackGuard, true);
  window.addEventListener('studio:action', restoreBackGuard);
  window.addEventListener('popstate', event => {
    if (disposed || acceptFragment() || !backHandler) return;
    const previous = event.state;
    if (previous?.studioBack && (previous.backRevision ?? backRevision) === backRevision) return;
    let consumed = false;
    if (!releasingBack) {
      try { consumed = backHandler(); } catch { return; }
    }
    releasingBack = false;
    if (consumed === true) pushBackGuard();
    else if (consumed === false && (previous?.studioBase || previous?.studioBack)) {
      releasingBack = previous.studioBack === true;
      history.back();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (disposed) return;
    lifecycle(document.hidden ? 'hidden' : 'resumed');
    schedule(document.hidden ? 5000 : 0);
  });
  window.addEventListener('pagehide', event => {
    clearTimeout(timer);
    if (event.persisted) return;
    disposed = true;
    invalidate();
    message('');
    toolHandler = backHandler = localCurrent = null;
    listeners.clear();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      restoreBackGuard();
      schedule(0);
    }
  });
  window.addEventListener('studio:current', ({ detail }) => {
    if (disposed) return;
    localCurrent = pageFields(detail);
    if (session || !scope) publish(localCurrent);
  });

  let ready = pair();
  window.aicode = Object.freeze({
    context: () => call('context'),
    async invoke(handler, args = {}) {
      if (!handlers.has(handler)) throw new Error('浏览器不支持此插件调用。');
      return call('invoke', { handler, args });
    },
    events: Object.freeze({
      on(listener) {
        if (typeof listener !== 'function') throw new TypeError('需要事件处理函数。');
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    }),
    ui: Object.freeze({ onBack: async handler => onBack(handler) }),
    browser: Object.freeze({
      get state() { return state; },
      onBack,
      onTool(handler) {
        if (typeof handler !== 'function') throw new TypeError('需要设计工具处理函数。');
        toolHandler = handler;
        schedule(0);
        return () => {
          if (toolHandler !== handler) return;
          toolHandler = null;
          runningTool?.abort();
        };
      },
      diagnose(event) {
        if (session && !disposed) void call('diagnostics.event', { event, binding }).catch(() => {});
      },
      async request(method, args = {}) {
        if (!actions.has(method)) throw new Error('浏览器不支持此工作台操作。');
        if (method === 'diagnostics.list' || method === 'diagnostics.clear') return call(method, { binding });
        if (method === 'design.bind') return bind(args);
        if (method === 'design.assist') return call(method, { binding, sessionId: args.sessionId, candidateId: args.candidateId });
        if (method === 'design.open') {
          const seq = ++sequence;
          const result = await call(method, { ...args, seq });
          if (seq !== sequence) throw new Error('页面已切换，请重新查找。');
          return result;
        }
        if (method === 'design.selection' || method === 'snapshot' || method === 'design.save') {
          return call(method, { ...args, binding });
        }
        return call(method, args);
      },
    }),
    fs: Object.freeze({
      stat: (path, options) => call('fs.stat', { ...options, path }),
      list: (path, options) => call('fs.list', { ...options, path }),
      read: (path, options) => call('fs.read', { ...options, path }),
      readBinary: (path, options) => call('fs.readBinary', { ...options, path }),
      write: (path, content, options) => call('fs.write', { ...options, path, content }),
      writeBinary: (path, base64, options) => call('fs.writeBinary', { ...options, path, base64 }),
      rename: (from, to, options) => call('fs.rename', { ...options, from, to }),
      mkdir: (path, options) => call('fs.mkdir', { ...options, path }),
      delete: (path, options) => call('fs.delete', { ...options, path }),
    }),
    chat: Object.freeze({
      createSession: options => call('chat.createSession', options),
      getSession: sessionId => call('chat.getSession', { sessionId }),
      listMessages: (sessionId, options = {}) => call('chat.listMessages', { ...options, sessionId }),
      getRunState: sessionId => call('chat.getRunState', { sessionId }),
      sendMessage: (sessionId, text) => call('chat.sendMessage', { sessionId, text }),
      openSession: sessionId => call('chat.openSession', { sessionId }),
      setDraft: (text, options) => call('chat.setDraft', { ...options, text }),
    }),
    clipboard: Object.freeze({ write: text => call('clipboard.write', { text }) }),
    share: Object.freeze({ text: (text, options) => call('share.text', { ...options, text }) }),
  });
})();
