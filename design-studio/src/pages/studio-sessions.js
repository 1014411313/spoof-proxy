(function () {
  'use strict';

  function label(value) {
    if (typeof value !== 'string' || value.length > 1024 || /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]|:\/\/|(?:pair|token|secret|key|code)\s*=|data:|bearer\s/i.test(value)) return '';
    return value.trim();
  }

  function progressMessage(progress, fallback) {
    const message = label(progress?.message);
    return message.length <= 120 && /[\u4e00-\u9fff]/.test(message)
      && /^(?:[\u4e00-\u9fff，。、：；！？… ]|AI|HTML)+$/.test(message) ? message : fallback;
  }

  function relative(value) {
    if (!label(value) || value.trim() !== value || /[\\?#:%]/.test(value)) return '';
    return value.split('/').every(part => part && part.trim() === part && !/^[.~]/.test(part)) ? value : '';
  }

  function validId(id) {
    return typeof id === 'string' && id.length <= 256 && !!id.trim() && !/[\u0000-\u001f]/.test(id);
  }

  function node(tag, text, className) {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  window.createStudioSessions = function ({ call, open }) {
    const get = id => document.getElementById(id);
    const picker = get('session-picker');
    const select = get('session-select');
    const find = get('session-find');
    const status = get('session-status');
    const retry = get('session-retry');
    const results = get('session-results');
    const titles = new Map();
    const candidateButtons = [];
    let scope, pending, timer, retryAction;
    let locked = false, waiting = false, requesting = false;
    let sequence = 0;

    function controls() {
      select.disabled = waiting || !titles.size;
      find.disabled = locked || requesting || !!pending || !titles.has(select.value);
      retry.disabled = locked || !retryAction;
      for (const button of candidateButtons) button.disabled = locked;
    }

    function setLocked(disabled, browserWaiting = disabled) {
      if (locked === disabled && waiting === browserWaiting) return;
      locked = disabled;
      waiting = browserWaiting;
      controls();
      if (!locked && scope && pending?.ready && pending.sessionId === select.value) void checkProgress();
    }

    function reset() {
      clearTimeout(timer);
      sequence++;
      requesting = false;
      candidateButtons.length = 0;
      retryAction = null;
      retry.hidden = retry.disabled = true;
      find.disabled = true;
      results.hidden = true;
      results.replaceChildren();
    }

    function current(stamp) {
      return stamp === sequence && !!scope && !document.hidden;
    }

    function notice(message, tone = '', retryWith) {
      if (status.textContent !== message) status.textContent = message;
      status.dataset.tone = tone;
      retryAction = retryWith;
      retry.hidden = !retryWith;
      controls();
    }

    function revealStatus() {
      const { top, bottom } = status.getBoundingClientRect();
      if (top < 0 || bottom > window.innerHeight) status.scrollIntoView({ block: 'center', inline: 'nearest' });
    }

    async function interact(run) {
      const work = run();
      const stamp = sequence;
      revealStatus();
      const focused = document.activeElement;
      const offset = window.scrollY;
      await work;
      if (current(stamp) && document.activeElement === focused && window.scrollY === offset) revealStatus();
    }

    function selected() {
      notice(titles.has(select.value) ? '查找该会话的项目，只有一个可用项目时会直接打开。' : '请先选择一个主会话。');
    }

    async function load() {
      reset();
      const stamp = sequence;
      titles.clear();
      select.replaceChildren(node('option', '正在读取主会话…'));
      notice('正在读取此工作区的会话列表…');
      let response;
      try { response = await call('sessions', {}); } catch (_) {}
      if (!current(stamp)) return;
      const placeholder = node('option', '请选择主会话');
      placeholder.value = '';
      placeholder.disabled = true;
      select.replaceChildren(placeholder);
      if (response?.ok !== true || !Array.isArray(response.sessions)) {
        notice('无法读取会话列表，请重试。', 'error', load);
        return;
      }
      for (const session of response.sessions) {
        if (!validId(session?.id) || titles.has(session.id)) continue;
        const title = label(session.title) || `未命名会话 ${titles.size + 1}`;
        titles.set(session.id, title);
        const option = node('option', session.id === scope.sessionId ? `${title}（当前）` : title);
        option.value = session.id;
        select.append(option);
      }
      if (pending && !titles.has(pending.sessionId)) pending = null;
      select.value = pending?.sessionId ?? (titles.has(scope.sessionId) ? scope.sessionId : '');
      if (!titles.size) notice('本工作区还没有可选的主会话。', '', load);
      else if (pending) await request('progress');
      else selected();
    }

    function candidateInfo(candidate) {
      const root = candidate?.project === '.';
      const project = root ? '工作区根目录' : relative(candidate?.project);
      const entry = relative(candidate?.entry);
      const kind = candidate?.kind;
      const target = relative(candidate?.output);
      const inside = path => /\.html?$/i.test(path) && (root || path.startsWith(`${project}/`));
      let action = '';
      if (validId(candidate?.id) && project) {
        if (kind === 'ready' && inside(entry)) action = '打开项目';
        if (kind === 'missing' && !candidate.entry && inside(target)) action = '让 AI 补建';
        if (kind === 'upgrade' && inside(entry) && inside(target) && target.toLowerCase() !== entry.toLowerCase()) action = '另存升级';
      }
      return { project, entry, kind, target, action };
    }

    function offerAssistance(assistance) {
      const stamp = sequence;
      const sessionId = select.value;
      function option(title, run) {
        const button = node('button', title, 'button button-secondary');
        button.type = 'button';
        button.disabled = locked;
        candidateButtons.push(button);
        button.addEventListener('click', () => {
          if (!current(stamp) || locked || requesting || button.disabled || select.value !== sessionId) return;
          button.disabled = true;
          run();
        });
        return button;
      }
      const card = node('div', '', 'session-candidate');
      card.append(option('请原会话 AI 找入口', () => {
        const details = node('div', '', 'session-candidate');
        details.append(node('strong', `会话：${titles.get(sessionId)}`));
        details.append(node('p', '确认后向该会话发送一次请求，消耗 token。只查找不写文件；允许补建时，若没有可用入口，请 AI 在项目的 design 目录另建静态 HTML，不改业务代码。'));
        details.append(option('发送查找请求', () => void interact(() => request('generate', assistance.find))));
        details.append(option('发送并允许补建', () => void interact(() => request('generate', assistance.prepare))));
        details.append(option('取消', discover));
        results.replaceChildren(details);
        notice('请核对目标会话和操作。');
      }));
      results.append(card);
      results.hidden = false;
    }

    function renderCandidates(candidates, progress, assistance) {
      const stamp = sequence;
      const sessionId = select.value;
      candidates.forEach((candidate, index) => {
        const { project, entry, kind, target, action } = candidateInfo(candidate);
        const card = node('div', '', 'session-candidate');
        const details = node('div', '');
        details.id = `session-details-${index}`;
        details.append(node('strong', `项目：${project || '无法核对'}`));
        if (entry) details.append(node('p', `入口：${entry}`, 'session-path'));
        if (candidate?.recommended && kind === 'ready') details.append(node('p', '原会话 AI 指定入口'));
        if (!action) {
          const reason = kind === 'blocked' && label(candidate.reason);
          details.append(node('p', reason || '无法核对项目或目标位置，请在原聊天中确认。'));
        } else if (kind !== 'ready') {
          details.append(node('p', kind === 'missing' ? '未找到可预览的设计页面。' : '原页面无法直接预览，将另存为新页面。'));
          details.append(node('p', `会话：${titles.get(sessionId)}`));
          details.append(node('p', `保存到：${target}`, 'session-path'));
          const cost = node('p', '向此会话发送 AI 请求会消耗 token，不覆盖原件。');
          cost.dataset.tone = 'pending';
          details.append(cost);
        }
        card.append(details);
        if (action) {
          const button = node('button', action, 'button button-secondary');
          candidateButtons.push(button);
          button.type = 'button';
          button.setAttribute('aria-describedby', details.id);
          button.addEventListener('click', () => {
            if (!current(stamp) || button.disabled || select.value !== sessionId) return;
            button.disabled = true;
            void interact(() => request(kind === 'ready' ? 'open' : 'generate', candidate.id));
          });
          card.append(button);
        }
        results.append(card);
      });
      results.hidden = !candidates.length;
      if (progress?.state === 'failed') notice(progressMessage(progress, '上次生成未完成，请核对项目后重试。'), 'error', discover);
      else if (!candidates.length) notice('没有找到相关项目，可重试或手动打开工作台。', '', discover);
      else if (!candidateButtons.length) notice('未找到可安全打开的项目。', 'error', discover);
      else notice(candidates.length > 1 ? '找到多个项目，请核对路径后选择。' : '请核对会话、项目和保存位置后再确认。');
      if (validId(assistance?.find) && validId(assistance?.prepare)) offerAssistance(assistance);
    }

    function discover() {
      return request('discover');
    }

    function checkProgress() {
      return request('progress');
    }

    async function request(action, candidateId, fromReport = false) {
      const sessionId = select.value;
      if (!scope || document.hidden || !titles.has(sessionId)) return;
      reset();
      const stamp = sequence;
      requesting = true;
      const tracking = action === 'generate' || action === 'progress';
      if (tracking) pending = { scope, sessionId };
      if (action !== 'progress') {
        const messages = { discover: '正在查找会话项目…', generate: '正在提交 AI 请求…', open: '正在打开项目…' };
        notice(messages[action], 'pending');
      } else controls();
      let response;
      try {
        if (action === 'open') response = await open(sessionId, candidateId);
        else response = await call(action, action === 'generate' ? { sessionId, candidateId } : { sessionId });
      } catch (_) {}
      if (!current(stamp) || select.value !== sessionId) return;
      requesting = false;
      if (response?.browserBusy) {
        pending = null;
        if (action === 'open') notice('项目已就绪，请在浏览器空闲后重试打开。', 'pending', () => request('open', candidateId));
        else notice('本次操作未提交，请在浏览器空闲后重新查找。', 'pending', discover);
        return;
      }
      if (response?.ok !== true) {
        if (tracking) notice('暂时无法确认生成进度，请重试查询。', 'error', checkProgress);
        else if (action === 'open') notice('打开项目失败，请重试。', 'error', () => request('open', candidateId));
        else notice('查找项目失败，请重试。', 'error', discover);
        return;
      }
      if (action === 'open') {
        notice('已请求打开项目，请查看工作台状态。');
        return;
      }
      const { progress, candidates } = response;
      const state = progress?.state;
      if (state === 'queued' || state === 'working' || state === 'approval') {
        pending = { scope, sessionId };
        const messages = { queued: 'AI 请求已排队。', working: 'AI 正在生成设计页面…', approval: '请返回原聊天授权，再回到此页查看进度。' };
        notice(progressMessage(progress, messages[state]), 'pending');
        timer = setTimeout(() => { if (current(stamp) && select.value === sessionId) void checkProgress(); }, 2000);
        return;
      }
      if (state === 'ready' && validId(progress.candidateId) && locked) {
        pending = { scope, sessionId, ready: true };
        notice('项目已就绪，等待浏览器空闲后继续。', 'pending');
        return;
      }
      pending = null;
      if (state === 'reported' && tracking) {
        await request('discover', undefined, true);
      } else if (state === 'ready') {
        if (validId(progress.candidateId)) await request('open', progress.candidateId);
        else notice('尚未核对生成的项目，请重新查找。', 'error', discover);
      } else if (action === 'discover' && Array.isArray(candidates) && (!progress || state === 'idle' || state === 'failed')) {
        const only = candidates.length === 1 ? candidateInfo(candidates[0]) : null;
        if (only?.action && only.kind === 'ready' && !locked && !fromReport && !candidates[0].recommended) await request('open', candidates[0].id);
        else renderCandidates(candidates, progress, response.assistance);
      } else {
        notice(state === 'failed' ? progressMessage(progress, '生成未完成，请核对原聊天后重试。') : '未能确认项目状态，请重新查找。', 'error', discover);
      }
    }

    function openRejected() {
      notice('已拒绝本次浏览器授权。');
    }

    function guard(sessionId) {
      const stamp = sequence;
      return () => current(stamp) && (sessionId === undefined || select.value === sessionId);
    }

    function suspend({ forget = false } = {}) {
      if (forget) pending = null;
      scope = null;
      reset();
      picker.hidden = select.disabled = true;
      select.replaceChildren();
      titles.clear();
      status.textContent = '';
    }

    function sameScope(context, other) {
      return other && context.workspace === other.workspace && context.contextKey === other.contextKey && context.sessionId === other.sessionId;
    }

    function sync(context) {
      if (!context?.workspace || document.hidden) return suspend();
      if (sameScope(context, scope)) return;
      if (!sameScope(context, pending?.scope)) pending = null;
      scope = { workspace: context.workspace, contextKey: context.contextKey, sessionId: context.sessionId };
      picker.hidden = false;
      return load();
    }

    select.addEventListener('change', () => {
      if (!scope || document.hidden || select.disabled) return;
      pending = null;
      reset();
      selected();
    });
    find.addEventListener('click', () => { if (!find.disabled && !document.hidden) void interact(discover); });
    retry.addEventListener('click', () => { if (!retry.disabled && !document.hidden) void interact(retryAction); });
    return { sync, suspend, guard, setLocked, openRejected };
  };
}());
