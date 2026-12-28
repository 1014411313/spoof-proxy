(function () {
  'use strict';

  const host = window.aicode;
  const get = id => document.getElementById(id);
  const status = get('status');
  const refresh = get('refresh');
  const open = get('open');

  function text(value, fallback = '') {
    if (typeof value !== 'string' || /:\/\/|(?:pair|token|secret|key|code)=|data:image|[\u0000-\u001f]/i.test(value)) return fallback;
    return value.trim().slice(0, 180) || fallback;
  }

  function display(node, message, tone = '') {
    if (node.textContent !== message) node.textContent = message;
    node.dataset.tone = tone;
  }

  function theme(value) {
    if (value === 'light' || value === 'dark') document.documentElement.dataset.theme = value;
  }

  document.addEventListener('aicode:theme', event => theme(event.detail?.theme));

  function launcher() {
    const approve = get('allow');
    const reject = get('reject');
    const dockButton = get('dock');
    const back = get('back');
    const copy = get('copy');
    const stop = get('stop');
    const confirm = get('confirm');
    const moreStatus = get('more-status');
    let running = false;
    let dock = false;
    let opening = false;
    let contextConflict = false;
    let serviceRevision, stopRevision;
    let focusAfterOpen = false;
    let approvalId = '';
    let generation = 0;
    let timer;
    let busy = false;
    let visible = !document.hidden;
    let workspace = null;
    let binding = null;
    let sessionScope, checking, preparing, projectOpen;
    const sessions = typeof window.createStudioSessions === 'function' ? window.createStudioSessions({
      call: sessionCall,
      open: (sessionId, candidateId) => sessionCall('open', { sessionId, candidateId }),
    }) : null;

    function sameScope(context, scope) {
      return !!scope && context?.workspace === scope.workspace && (context.contextKey ?? '') === scope.contextKey
        && (context.sessionId ?? '') === scope.sessionId;
    }

    function clearSessions(forget = true) {
      projectOpen = null;
      sessionScope = null;
      sessions?.suspend({ forget: forget || !!preparing });
      preparing = null;
    }

    function syncSessions() {
      if (!sessions || sessionScope || !workspace || contextConflict || !visible || document.hidden) return;
      sessionScope = workspace;
      void sessions.sync(workspace);
    }

    function hostAvailable() {
      return window.aicode === host && typeof host?.invoke === 'function' && typeof host?.context === 'function';
    }

    function contextFailed() {
      suspend(true);
      visible = !document.hidden;
      render({ ok: false, message: '读取工作台状态失败，点右上角刷新重试。' });
      buttons();
    }

    function verify(context) {
      if (!hostAvailable()) contextFailed();
      else if (document.hidden || context?.visible === false) suspend();
      else if (sameScope(context, workspace)) return true;
      else {
        suspend(true);
        resume();
      }
      return false;
    }

    async function sessionCall(action, options = {}) {
      const scope = sessionScope;
      const selected = sessions.guard?.(options.sessionId);
      const current = () => scope && scope === sessionScope && visible && !document.hidden && !contextConflict
        && sameScope(workspace, scope) && (!selected || selected());
      const failed = { ok: false };
      async function valid() {
        while (current()) {
          if (checking) {
            await checking;
            continue;
          }
          if (!hostAvailable()) {
            contextFailed();
            return false;
          }
          try {
            const context = await host.context();
            if (!checking) return current() && verify(context);
          } catch (_) {
            if (current()) contextFailed();
            return false;
          }
        }
        return false;
      }
      if (!current()) return failed;
      if (action === 'open') {
        while (checking && current()) await checking;
        if (!current()) return failed;
        if (opening || approvalId) return { ok: false, browserBusy: true };
        return await request('open', options) ?? failed;
      }
      if (action === 'generate') preparing = current;
      try {
        if (!await valid() || !current()) return failed;
        if (action === 'generate' && (opening || approvalId)) return { ok: false, browserBusy: true };
        if (preparing === current) preparing = null;
        const result = await host.invoke('ui.studio.browser', { action, context: workspace, ...options });
        if (!await valid() || !current()) return failed;
        if (result?.contextConflict) {
          render(result);
          buttons();
          return failed;
        }
        return result;
      } finally {
        if (preparing === current) preparing = null;
      }
    }

    async function invalidate() {
      const context = binding;
      if (!context) return;
      binding = null;
      try { await host.invoke('ui.studio.browser', { action: 'invalidate', context }); } catch (_) {}
    }

    function buttons() {
      const locked = !visible || busy;
      const unavailable = locked || !workspace || contextConflict;
      const waiting = opening || !!approvalId;
      refresh.disabled = locked;
      open.disabled = unavailable || waiting;
      sessions?.setLocked(open.disabled, waiting);
      approve.disabled = reject.disabled = unavailable || !approvalId;
      dockButton.disabled = unavailable || (!running && !dock);
      copy.disabled = open.disabled || typeof host.clipboard?.write !== 'function';
      stop.disabled = confirm.disabled = locked || !workspace || !running;
    }

    function keyboardFocus(inView) {
      const target = document.activeElement;
      if (target === document.body || target?.disabled || !target?.matches?.(':focus-visible')) return null;
      const { left, right, top, bottom, width, height } = target.getBoundingClientRect();
      if (!width || !height) return null;
      const intersects = right > 0 && left < window.innerWidth && bottom > 0 && top < window.innerHeight;
      return intersects === inView ? target : null;
    }

    function confirmation(show) {
      stopRevision = show ? serviceRevision : undefined;
      get('confirm-stop').hidden = !show;
      stop.setAttribute('aria-expanded', String(show));
    }

    function notice(message = '', tone = '') {
      moreStatus.hidden = !message;
      display(moreStatus, message, tone);
    }

    function render(result) {
      const known = typeof result.running === 'boolean';
      const conflict = result.contextConflict === true || (contextConflict && result.ok === false && result.running !== false);
      const revision = Number.isSafeInteger(result.serviceRevision) && result.serviceRevision >= 0 ? result.serviceRevision : undefined;
      if (revision !== serviceRevision || conflict !== contextConflict || running !== result.running
        || (!running && dock && result.dock === false)) {
        confirmation(false);
        notice();
      }
      if (conflict || (running && result.running === false)) clearSessions();
      if (conflict !== contextConflict) get('stop-title').textContent = conflict ? '停止其他入口的工作台服务？' : '停止工作台服务？';
      contextConflict = conflict;
      serviceRevision = revision;
      running = result.running === true;
      dock = !contextConflict && result.dock === true;
      opening = !contextConflict && result.opening === true;
      const connected = !contextConflict && result.connected === true;
      const approval = contextConflict ? null : result.approval;
      approvalId = running && typeof approval?.id === 'string' && approval.id.length <= 200 ? approval.id : '';
      display(get('running'), known ? running ? '运行中' : '未启动' : '待确认', running ? 'good' : '');
      display(get('connected'), connected ? '已连接' : opening ? '打开中' : known ? '未连接' : '待确认', connected ? 'good' : opening ? 'pending' : '');
      display(get('dock-state'), known ? dock ? '已打开' : '未打开' : '待确认', dock ? 'good' : '');
      get('approval').hidden = !approvalId;
      get('approval-title').textContent = approvalId ? text(approval.label, '打开内置浏览器中的工作台') : '';
      get('approval-summary').textContent = approvalId ? '只处理当前浏览器请求，不会授权后续操作。' : '';
      get('open-label').textContent = opening ? '正在打开工作台…' : connected ? '回到工作台' : '打开工作台';
      dockButton.setAttribute('aria-pressed', String(dock));
      dockButton.textContent = dock ? '关闭悬浮窗' : '打开悬浮窗';
      if (contextConflict) display(status, text(result.message, '工作台已从其他入口启动。请返回原入口，或保存后在下方确认停止服务。'), 'error');
      else if (result.ok === false) display(status, text(result.message, '操作未完成，请重试。'), 'error');
      else if (approvalId) display(status, '请先核对下方浏览器请求。', 'pending');
      else if (result.message) display(status, text(result.message, '请刷新工作台状态。'), opening ? 'error' : '');
      else if (opening) display(status, '正在准备内置浏览器标签…', 'pending');
      else if (connected) display(status, '连接就绪，可在 AiCode 浏览器中继续编辑。', 'good');
      else if (running) display(status, '本地服务已启动，等待浏览器连接。');
      else display(status, '打开后，将在本机启动服务并创建浏览器标签。');
    }

    function validLink(url) {
      if (typeof url !== 'string' || url.length > 2048 || /[\s\u0000-\u001f]/.test(url)) return false;
      const parsed = new URL(url);
      return parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1' && Number(parsed.port) > 0
        && /^#pair=[A-Za-z0-9_-]{43}$/.test(parsed.hash) && url === `${parsed.origin}/pages/studio.html${parsed.hash}`;
    }

    async function request(action, { polling = false, ...options } = {}) {
      if (!visible || document.hidden || busy || (contextConflict && action !== 'status' && action !== 'stop')) return;
      const selected = action === 'open' && options.candidateId ? sessions?.guard?.(options.sessionId) : null;
      clearTimeout(timer);
      const ticket = ++generation;
      let finishCheck, sync = false;
      checking = new Promise(resolve => { finishCheck = resolve; });
      busy = !polling;
      if (busy) {
        focusAfterOpen = action === 'open';
        buttons();
      }
      const args = { action, ...options };
      if (serviceRevision !== undefined && (action === 'dock' || action === 'undock' || action === 'decide')) {
        args.serviceRevision = serviceRevision;
        args.context = workspace;
      }
      if (action === 'open') {
        projectOpen = null;
        notice();
        display(status, '正在打开工作台…', 'pending');
      }
      if (action === 'link') notice('正在申请一次性链接…');
      if (action === 'stop') {
        clearSessions();
        if (stopRevision !== undefined) args.serviceRevision = stopRevision;
        confirmation(false);
        notice('正在停止本地服务…');
      }
      if (action === 'decide') {
        approvalId = '';
        get('approval').hidden = true;
        display(status, '正在提交本次决定…', 'pending');
      }
      const previousApprovalId = approvalId;
      let visibleFocus, nextBinding, verified = false;
      try {
        const context = await host.context();
        if (ticket !== generation) return;
        if (!hostAvailable()) return contextFailed();
        if (document.hidden || context?.visible === false) return suspend();
        if (action !== 'status' && !verify(context)) return;
        if (selected && !selected()) {
          display(status, '会话选择已变更，请重新查找项目。');
          return;
        }
        verified = true;
        if (action === 'status' || action === 'open' || action === 'link') {
          const { workspace: path, contextKey = '' } = context || {};
          const sessionId = context?.sessionId ?? '';
          const starting = action !== 'status' && !running;
          const mustInvalidate = binding && (path !== binding.workspace || contextKey !== binding.contextKey);
          if (mustInvalidate) void invalidate();
          if (mustInvalidate || (workspace && !sameScope(context, workspace))) {
            clearSessions();
            busy = true;
            render({ message: '正在确认工作台状态…' });
            notice();
            buttons();
          }
          if (typeof path !== 'string' || !path || typeof contextKey !== 'string' || !contextKey || typeof sessionId !== 'string') {
            clearSessions();
            workspace = null;
            render({ ok: false, message: '请先在 AiCode 中打开一个本地工作区。' });
            get('workspace').textContent = '尚未选择工作区';
            return;
          }
          theme(context.theme);
          nextBinding = { workspace: path, contextKey, sessionId };
          if (!binding || starting) binding = nextBinding;
          workspace = { ...nextBinding, theme: context.theme === 'light' ? 'light' : 'dark' };
          get('workspace').textContent = text(context.workspaceName, text(path.split('/').filter(Boolean).pop(), '当前工作区'));
          args.context = workspace;
        }
        const result = await host.invoke('ui.studio.browser', args);
        if (ticket !== generation) return;
        if (document.hidden) return suspend();
        if (!hostAvailable()) return contextFailed();
        if (typeof result?.ok !== 'boolean') throw new Error();
        if (action === 'status') {
          sync = result.ok && !result.contextConflict && typeof result.running === 'boolean';
          if (!sync) clearSessions();
        }
        if (!previousApprovalId && result.approval?.id) visibleFocus = keyboardFocus(true);
        if (typeof result.running === 'boolean' || result.contextConflict || !result.ok) render(result);
        if (projectOpen && serviceRevision !== projectOpen.revision) projectOpen = null;
        if (result.ok && !contextConflict) {
          if (selected && (opening || approvalId)) projectOpen = { selected, revision: serviceRevision };
          if (action === 'decide' && options.choice === 'reject') {
            if (projectOpen?.selected()) sessions.openRejected();
            projectOpen = null;
          }
          if (!opening && !approvalId) projectOpen = null;
        }
        if (nextBinding && !contextConflict) binding = nextBinding;
        if (action === 'link' && !contextConflict && result.ok) {
          if (!validLink(result.url)) throw new Error();
          await host.clipboard.write(result.url);
          if (ticket === generation) notice('已复制。请在 90 秒内粘贴到 AiCode 浏览器，仅限一次。', 'good');
        } else if (action === 'stop' || action === 'link') {
          const success = result.ok && !contextConflict;
          notice(success ? '服务已停止。' : text(result.message, '操作未完成，请重试。'), success ? 'good' : 'error');
        }
        return result;
      } catch (_) {
        if (ticket !== generation) return;
        if (action === 'status' || !verified || !hostAvailable()) return contextFailed();
        if (action === 'link') notice('未能复制临时链接，请检查剪贴板权限后重试。', 'error');
        else if (action === 'stop') notice('停止失败，请刷新服务状态后重试。', 'error');
        else display(status, '操作未完成，请刷新状态后重试。', 'error');
      } finally {
        finishCheck();
        if (ticket === generation) {
          checking = null;
          busy = false;
          buttons();
          if (sync) syncSessions();
          const focused = document.activeElement;
          const inApproval = previousApprovalId && (focused === approve || focused === reject);
          if (approvalId && approvalId !== previousApprovalId && !reject.disabled && (focusAfterOpen || inApproval)) reject.focus();
          else if (approvalId && visibleFocus && keyboardFocus(false) === visibleFocus) {
            visibleFocus.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
          if (!opening || approvalId) focusAfterOpen = false;
          if (visible && (running || dock || opening || action !== 'status')) {
            timer = setTimeout(() => request('status', { polling: true }), opening || action === 'decide' ? 850 : 3000);
          }
        }
      }
    }

    function suspend(forget = false) {
      visible = false;
      generation++;
      checking = null;
      clearSessions(forget);
      clearTimeout(timer);
      busy = false;
      workspace = null;
      get('workspace').textContent = '正在确认工作区…';
      render({});
      display(status, '等待更新工作台状态…');
      notice();
      buttons();
    }

    function resume() {
      if (visible || document.hidden) return;
      visible = true;
      void request('status');
    }

    if (typeof host?.ui?.close === 'function') {
      back.disabled = false;
      back.addEventListener('click', async () => {
        suspend(true);
        const ticket = generation;
        try { await host.ui.close(); } catch (_) {
          if (ticket !== generation) return;
          if (hostAvailable()) resume();
          display(status, '请用系统返回键回到 AiCode。', 'error');
        }
      });
    }
    if (!hostAvailable()) {
      clearSessions();
      render({ ok: false, message: '宿主接口不可用，请从 AiCode 项目工具打开设计工作台。' });
      get('workspace').textContent = '未连接 AiCode';
      return;
    }
    document.addEventListener('focusin', () => { focusAfterOpen = false; });
    refresh.addEventListener('click', () => request('status'));
    open.addEventListener('click', () => request('open'));
    dockButton.addEventListener('click', () => request(dock ? 'undock' : 'dock'));
    copy.addEventListener('click', () => request('link'));
    stop.addEventListener('click', () => {
      if (stop.disabled) return;
      notice();
      confirmation(true);
      get('cancel').focus();
    });
    get('cancel').addEventListener('click', () => { confirmation(false); stop.focus(); });
    get('more').addEventListener('toggle', () => { if (!get('more').open) confirmation(false); });
    confirm.addEventListener('click', () => {
      if (!confirm.disabled && !get('confirm-stop').hidden && stopRevision === serviceRevision) void request('stop');
    });
    for (const [button, choice] of [[approve, 'once'], [reject, 'reject']]) {
      let pressedId;
      button.addEventListener('pointerdown', () => { pressedId = approvalId; });
      button.addEventListener('pointercancel', () => { pressedId = undefined; });
      button.addEventListener('click', () => {
        const requestId = pressedId ?? approvalId;
        pressedId = undefined;
        if (requestId && requestId === approvalId) void request('decide', { requestId, choice });
      });
    }
    document.addEventListener('visibilitychange', () => document.hidden ? suspend() : resume());
    window.addEventListener('pagehide', () => suspend());
    window.addEventListener('pageshow', resume);
    host.events?.on?.(event => {
      if (event?.name !== 'ui.lifecycle') return;
      const { reason, visible: shown, contextKey } = event.payload || {};
      if (reason === 'contextChanged') {
        const sameWorkspace = typeof contextKey === 'string' && contextKey && workspace && contextKey === workspace.contextKey;
        if (sameWorkspace) {
          if (visible && !document.hidden) void request('status');
          else resume();
          return;
        }
        suspend(true);
        void invalidate();
        if (shown !== false) resume();
        return;
      }
      if (reason === 'hidden' || shown === false) { suspend(); return; }
      resume();
    });
    void request('status');
  }

  function pngDimensions(url) {
    const prefix = 'data:image/png;base64,';
    if (typeof url !== 'string' || url.length > 524288 || !url.startsWith(prefix + 'iVBORw0KGgo')) throw new Error();
    const encoded = url.slice(prefix.length);
    if (encoded.length < 32 || encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error();
    const bytes = Uint8Array.from(atob(encoded.slice(0, 32)), value => value.charCodeAt(0));
    const header = new DataView(bytes.buffer);
    const width = header.getUint32(16);
    const height = header.getUint32(20);
    if (header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452 || !width || !height
      || width > 4096 || height > 4096 || width * height > 4194304) throw new Error();
    return { width, height };
  }

  function floating() {
    const overlay = host?.overlay;
    const title = get('title');
    const frame = get('frame');
    const empty = get('empty');
    const viewer = get('viewer');
    const fold = get('fold');
    const close = get('close');
    const drag = get('drag-region');
    const dragHint = drag.title;
    const browserStatus = get('browser-status');
    const approvalBox = get('approval');
    const approvalTitle = get('approval-title');
    const allow = get('allow');
    const reject = get('reject');
    let opening = false;
    let approval;
    let focusAfterOpen = false;
    let lastDecision = 0;
    let dragSequence = 0;
    let projectTitle = '等待工作台';
    let pending;
    let sequence = 0;
    let timer;
    let revision, imageReport;
    let foreground = true;
    let active = true;
    let closing;
    let closeFailed = false;
    let listening = false;
    let updating = '';
    let feedbackUntil = 0;
    const live = window.createDockView?.({
      request: (action, options) => update(action, undefined, options),
      announce: options => post(`pick-${Date.now()}-${sequence}`, { action: 'selection', ...options })
        .catch(() => reportUpdate('选区尚未同步到工作台，请重新选择。', 'error')),
      resize: async (width, height) => {
        if (typeof overlay?.resize === 'function') await overlay.resize(width, height);
        void dragRegion();
      },
      report: (message, tone) => { if (Date.now() >= feedbackUntil || tone !== 'good') reportUpdate(message, tone); },
    });

    title.setAttribute('role', 'status');
    title.setAttribute('aria-live', 'polite');

    function inView() {
      return active && foreground && !document.hidden;
    }

    function visible() {
      return inView() && !viewer.hidden && !closing;
    }

    function buttons() {
      const busy = !visible() || !listening || (updating !== '' && updating !== 'poll');
      refresh.disabled = busy;
      open.disabled = busy || opening || !!approval;
      reject.disabled = busy || !approval;
      allow.disabled = busy || !approval?.label;
      live?.lock(busy || opening || !!approval);
    }

    function browserNotice(message = '', tone = '') {
      browserStatus.hidden = !message;
      display(browserStatus, message, tone);
    }

    function setApproval(next) {
      const id = typeof next?.id === 'string' && /^[\w.:-]{1,200}$/.test(next.id) ? next.id : '';
      const label = id && text(next.label);
      if (id && approval?.id === id && approval.label === label) return;
      if (id && (document.activeElement === allow || document.activeElement === reject)) focusAfterOpen = true;
      approval = id ? { id, label } : null;
      approvalBox.hidden = !approval;
      approvalTitle.textContent = approval ? label || '无法核对操作，请拒绝后重试。' : '';
      approvalTitle.scrollTop = 0;
      buttons();
    }

    function renderBrowser(result, choice) {
      const waiting = opening || approval;
      const valid = result.ok && result.running !== false;
      opening = valid && result.opening === true;
      setApproval(valid ? result.approval : null);
      if (result.browserMessage) browserNotice(text(result.browserMessage, '无法确认浏览器状态，请重试。'), valid ? '' : 'error');
      else if (!result.ok || result.running === false) browserNotice();
      else if (result.approval && !approval) browserNotice('授权信息异常，请刷新。', 'error');
      else if (approval) browserNotice();
      else if (choice === 'reject') browserNotice('已拒绝本次浏览器请求。');
      else if (opening) browserNotice('正在切回工作台…', 'pending');
      else if (waiting || updating === 'open' || choice) browserNotice('请在 AiCode 浏览器查看工作台。', 'good');
      else browserNotice();
    }

    function clear() {
      live?.reset();
      frame.removeAttribute('src');
      frame.hidden = true;
      empty.hidden = false;
      revision = undefined;
      projectTitle = '等待工作台';
      display(title, projectTitle);
    }

    function pause() {
      clearTimeout(timer);
      sequence++;
      pending?.reject();
      updating = '';
      opening = focusAfterOpen = false;
      setApproval(null);
      browserNotice();
    }

    async function post(requestId, args) {
      const sent = await overlay.postMessage({ type: 'studio.browser', requestId, args });
      if (sent === false || sent?.ok === false || sent?.delivered === false) throw new Error();
    }

    function send(requestId, args) {
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => pending?.reject(), 10000);
        function finish(callback, value) {
          if (pending?.requestId !== requestId) return;
          clearTimeout(timeout);
          pending = null;
          callback(value);
        }
        pending = { requestId, resolve: value => finish(resolve, value), reject: () => finish(reject) };
        post(requestId, args).catch(() => finish(reject));
      });
    }

    function reportUpdate(message, tone) {
      if (!closeFailed) display(status, message, tone);
    }

    async function update(action = 'poll', choice, options) {
      if (!visible() || !listening) return;
      if (updating && (updating !== 'poll' || action === 'poll')) return;
      clearTimeout(timer);
      pending?.reject();
      updating = action;
      const browserAction = action === 'open' || action === 'decide';
      const stamp = ++sequence;
      const args = { action: action === 'poll' ? 'snapshot' : action, ...options };
      if (live && args.action === 'snapshot') Object.assign(args, live.query());
      if (action === 'poll' && revision !== undefined) args.revision = revision;
      if (live && action === 'snapshot') args.retry = true;
      if (live && args.action === 'snapshot' && imageReport) {
        args.imageReport = imageReport;
        imageReport = undefined;
      }
      if (action !== 'poll') {
        if (closeFailed) display(status, '等待同步画面…', 'pending');
        closeFailed = false;
        focusAfterOpen = browserAction;
        buttons();
      }
      if (action !== 'poll') feedbackUntil = 0;
      if (action === 'draft') display(status, '正在核对版本并追加草稿…', 'pending');
      if (action === 'open') browserNotice('正在打开工作台…', 'pending');
      else if (action === 'snapshot') display(status, '正在刷新画面…', 'pending');
      else if (action === 'decide') {
        args.requestId = approval.id;
        args.choice = choice;
        setApproval(null);
        browserNotice('正在提交本次决定…', 'pending');
      }
      let received = false;
      try {
        const result = await send(`dock-${Date.now()}-${stamp}`, args);
        if (stamp !== sequence) return;
        if (typeof result?.ok !== 'boolean') throw new Error();
        received = true;
        if (live && action === 'draft') {
          feedbackUntil = Date.now() + 5000;
          if (!result.ok) live.stale();
          reportUpdate(text(result.message, '草稿写入结果未确认。'), result.ok && result.accepted ? 'good' : 'error');
          return;
        }
        renderBrowser(result, choice);
        if (result.running === false) {
          clear();
          reportUpdate(text(result.message, '请先从项目工具启动工作台。'), 'error');
        } else if (browserAction) {
          if (!result.ok && !result.browserMessage) browserNotice(text(result.message, '操作未完成，请重试。'), 'error');
        } else if (!result.ok) {
          live?.stale();
          reportUpdate(text(result.message, '刷新失败，请重试。'), 'error');
        } else if (live && result.preview?.fallback && result.preview.token && (result.image || result.unchanged)) {
          let bitmap;
          if (result.image) {
            imageReport = { revision: result.revision, shown: false };
            const { width, height } = pngDimensions(result.image);
            bitmap = new Image();
            bitmap.src = result.image;
            await bitmap.decode();
            if (stamp !== sequence) return;
            if (bitmap.naturalWidth !== width || bitmap.naturalHeight !== height) throw new Error();
          }
          if (live.render({ ...result.preview, unchanged: result.unchanged }, bitmap)) {
            frame.hidden = empty.hidden = true;
            revision = result.revision;
            if (bitmap && document.body.dataset.live === 'true') imageReport = { revision, shown: true };
            display(title, projectTitle = text(result.preview.title, '当前项目'));
          } else revision = undefined;
        } else if (live && result.preview && live.render(result.preview)) {
          if (result.preview.waiting) {
            frame.removeAttribute('src');
            frame.hidden = true;
            empty.hidden = false;
            revision = undefined;
            display(title, projectTitle = '等待工作台');
          } else if (live.showing) {
            frame.hidden = empty.hidden = true;
            revision = undefined;
            display(title, projectTitle = text(result.preview.title, '当前项目'));
          }
        } else if (result.image) {
          const { width, height } = pngDimensions(result.image);
          const image = new Image();
          image.src = result.image;
          await image.decode();
          if (stamp !== sequence) return;
          if (image.naturalWidth !== width || image.naturalHeight !== height) throw new Error();
          revision = result.revision;
          projectTitle = text(result.title, '当前项目');
          display(title, projectTitle);
          live?.snapshot();
          frame.src = result.image;
          frame.alt = `项目静态画面，${width} × ${height} 像素`;
          frame.hidden = false;
          empty.hidden = true;
          reportUpdate(`${live ? '当前为兼容预览' : '已更新'} · ${width} × ${height} px`, 'good');
        } else if (!frame.hidden && (result.unchanged || (revision !== undefined && result.revision === revision))) {
          if (action === 'snapshot' || status.dataset.tone === 'pending' || status.dataset.tone === 'error') {
            reportUpdate(live ? '当前为兼容预览，画面没有变化。' : '已刷新，画面没有变化。', 'good');
          }
        } else if (live && result.preview?.fallback) {
          if (!frame.hidden) {
            frame.removeAttribute('src');
            frame.hidden = true;
            revision = undefined;
            empty.hidden = false;
          }
          revision = undefined;
          reportUpdate(result.preview.syncing ? '正在同步新版画面，请保持工作台在前台。' : '请切回工作台，确认页面已加载后点刷新。', 'pending');
        } else {
          if (!opening && !approval && !result.browserMessage) clear();
          reportUpdate(text(result.message, frame.hidden ? '等待浏览器同步项目画面。' : '正在显示上次画面。'));
        }
      } catch (_) {
        if (stamp !== sequence) return;
        if (!received) {
          opening = false;
          setApproval(null);
          browserNotice();
        }
        if (browserAction) browserNotice('浏览器操作未确认，请刷新后重试。', 'error');
        else {
          live?.stale();
          if (action === 'draft') {
            feedbackUntil = Date.now() + 5000;
            reportUpdate('请核对目标会话草稿，避免重复追加。', 'error');
          } else reportUpdate(frame.hidden && !live?.showing ? '暂时无法更新，请重试。' : '刷新失败，仍显示上一张图。', 'error');
        }
      } finally {
        if (stamp === sequence) {
          updating = '';
          buttons();
          if (approval && focusAfterOpen && !reject.disabled) reject.focus();
          if (approval || !opening) focusAfterOpen = false;
          timer = setTimeout(() => update(), opening || approval || browserAction ? 850 : 2000);
        }
      }
    }

    function sync() {
      if (!inView() && closing) {
        clearTimeout(closing.timer);
        closing = null;
        close.disabled = false;
        fold.disabled = typeof overlay?.resize !== 'function';
      }
      if (visible()) void update();
      else pause();
    }

    async function dragRegion() {
      const region = live && viewer.hidden ? fold : drag;
      const { left, top, width, height } = region.getBoundingClientRect();
      if (!width || !height) return;
      const stamp = ++dragSequence;
      let hint = dragHint;
      try { await overlay.setDragRegion({ left, top, width, height }); }
      catch (_) { hint = '当前无法拖动'; }
      if (stamp === dragSequence) drag.title = hint;
    }

    close.disabled = typeof overlay?.close !== 'function' && typeof overlay?.postMessage !== 'function';
    close.addEventListener('click', () => {
      if (closing || !inView()) return;
      const attempt = {};
      closing = attempt;
      close.disabled = fold.disabled = true;
      closeFailed = false;
      pause();
      if (viewer.hidden) display(title, '正在关闭…', 'pending');
      else display(status, '正在关闭悬浮窗…', 'pending');
      async function fallback() {
        if (closing !== attempt || attempt.started || !inView()) return;
        attempt.started = true;
        clearTimeout(attempt.timer);
        try {
          const result = await overlay.close();
          if (result === false || result?.ok === false || result?.closed === false) throw new Error();
        } catch (_) {
          if (closing !== attempt || !inView()) return;
          closing = null;
          close.disabled = false;
          fold.disabled = typeof overlay?.resize !== 'function';
          if (viewer.hidden) display(title, '关闭失败，请重试', 'error');
          else {
            closeFailed = true;
            display(status, '关闭失败，请从设计工作台关闭。', 'error');
          }
          sync();
        }
      }
      attempt.timer = setTimeout(fallback, 1500);
      post(`dock-${Date.now()}-${sequence}`, { action: 'close' }).catch(fallback);
    });
    fold.disabled = typeof overlay?.resize !== 'function';
    fold.addEventListener('click', async () => {
      const expand = viewer.hidden;
      fold.disabled = true;
      if (closeFailed) {
        closeFailed = false;
        display(status, '等待同步画面…', 'pending');
      }
      try {
        await overlay.resize(...(live ? live.dimensions(!expand) : [264, expand ? 448 : 56]));
        viewer.hidden = !expand;
        live?.fold(!expand);
        if (expand) display(title, projectTitle);
        fold.setAttribute('aria-expanded', String(expand));
        fold.setAttribute('aria-label', expand ? '收起悬浮窗' : '展开悬浮窗');
        void dragRegion();
        sync();
      } catch (_) {
        if (expand) display(title, '展开失败，请重试', 'error');
        else display(status, '收起失败，请重试。', 'error');
      } finally { fold.disabled = !!closing; }
    });
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pagehide', () => { active = false; sync(); clear(); });
    window.addEventListener('pageshow', () => { active = true; sync(); });
    if (typeof overlay?.postMessage !== 'function' || typeof overlay?.onMessage !== 'function') {
      display(status, '浮窗通信不可用，请返回设计工作台。', 'error');
      return;
    }
    try {
      overlay.onMessage(message => {
        if (message?.type === 'studio.browser' && pending && message.requestId === pending.requestId) pending.resolve(message.result);
        if (message?.type === 'appState' && typeof message.foreground === 'boolean') {
          foreground = message.foreground;
          sync();
        }
        if (message?.type === 'resize') void dragRegion();
        if (message?.type === 'click' && live && viewer.hidden && inView() && !fold.disabled) fold.click();
      });
      listening = true;
    } catch (_) {
      display(status, '监听浮窗消息失败，请重新打开。', 'error');
      return;
    }
    refresh.addEventListener('click', () => update('snapshot'));
    open.addEventListener('click', () => update('open'));
    document.addEventListener('focusin', () => { focusAfterOpen = false; });
    for (const [button, choice] of [[allow, 'once'], [reject, 'reject']]) {
      let pressed;
      button.addEventListener('pointerdown', () => { pressed = approval; });
      button.addEventListener('pointercancel', () => { pressed = null; });
      button.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        if (event.repeat) event.preventDefault();
        else pressed = approval;
      });
      button.addEventListener('click', event => {
        const target = pressed === undefined && !event?.detail ? approval : pressed;
        pressed = undefined;
        if (!approval || button.disabled || target !== approval) return;
        if (event?.detail && (event.detail > 1 || Date.now() - lastDecision < 400)) return;
        lastDecision = Date.now();
        void update('decide', choice);
      });
    }
    window.addEventListener('resize', dragRegion);
    void dragRegion();
    sync();
  }

  if (document.body.classList.contains('dock')) floating();
  else launcher();
}());
