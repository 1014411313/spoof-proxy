const SESSION_ID = 'plugin:mi.design-studio:browser'
const BROWSER_TOOL = 'browser'
const TOOL_TIMEOUT_MS = 28_000
const WORKBENCH_PATH = '/pages/studio.html'

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

class BrowserTabsError extends Error {}

function fail(message) {
  return new BrowserTabsError(message)
}

function validateOrigin(origin) {
  if (typeof origin !== 'string' || origin.length === 0 || origin.endsWith('/')) {
    throw new TypeError('origin 必须是不带末尾斜杠的本地运行时地址。')
  }
  let parsed
  try {
    parsed = new URL(origin)
  } catch {
    throw new TypeError('origin 必须是不带末尾斜杠的本地运行时地址。')
  }
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || !parsed.port || parsed.port === '0'
    || parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '' || parsed.origin !== origin) {
    throw new TypeError('origin 必须是 http://127.0.0.1:随机端口，且不带末尾斜杠。')
  }
  return origin
}

function parseApprovalArguments(approval) {
  if (typeof approval?.argsPreview !== 'string' || approval.argsPreview.length === 0 || approval.argsPreview.length > 4000) {
    return null
  }
  try {
    const value = JSON.parse(approval.argsPreview)
    return record(value) ? value : null
  } catch {
    return null
  }
}

function approvalMatches(approval, action) {
  if (!record(approval) || typeof approval.id !== 'string' || !/^[\w.:-]{1,200}$/u.test(approval.id)
    || approval.sessionId !== SESSION_ID || approval.toolName !== BROWSER_TOOL
    || (action.approvalId && action.approvalId !== approval.id)) return false
  const args = parseApprovalArguments(approval)
  const keys = Object.keys(action.args)
  return args !== null && Object.keys(args).length === keys.length
    && keys.every((key) => Object.hasOwn(args, key) && args[key] === action.args[key])
}

function safeActionData(result, action) {
  if (!record(result) || result.status !== 'success' || result.dataTruncated === true || !record(result.data)
    || result.data.ok !== true || result.data.action !== action.args.action
    || (action.args.tabId && result.data.tabId !== undefined && result.data.tabId !== action.args.tabId)) {
    throw fail(action.failureMessage)
  }
}

function requireTabId(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200 || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw fail('浏览器未返回有效标签标识。')
  }
  return value
}

function getTab(data, tabId) {
  const tabs = data?.detail?.tabs
  if (!Array.isArray(tabs)) throw fail('浏览器未返回可核验的标签列表。')
  const matches = tabs.filter((tab) => record(tab) && tab.id === tabId)
  if (matches.length > 1) throw fail('浏览器返回的标签标识不唯一。')
  return matches[0]
}

function imageFromResult(result) {
  if (!record(result) || result.imagesTruncated === true || !Array.isArray(result.images)
    || result.images.length !== 1) return null
  const image = result.images[0]
  if (!record(image) || !['image/png', 'image/jpeg', 'image/webp'].includes(image.mimeType)
    || typeof image.base64 !== 'string' || image.base64.length === 0
    || image.base64.length > 2 * 1024 * 1024 || image.base64.length % 4 !== 0
    || !/^[A-Za-z0-9+/]+={0,2}$/u.test(image.base64)) return null
  return { mimeType: image.mimeType, base64: image.base64 }
}

export function createBrowserTabs({ hostCall, origin, issueLink, connected }) {
  if (typeof hostCall !== 'function' || typeof issueLink !== 'function' || typeof connected !== 'function') {
    throw new TypeError('hostCall、issueLink 与 connected 必须是函数。')
  }
  const workbench = `${validateOrigin(origin)}${WORKBENCH_PATH}`
  const pairPrefix = `${workbench}#pair=`

  let disposed = false
  let opening = false
  let capturing = false
  let ownedTab = null
  let candidateTab = null
  let activeAction = null
  let lastMessage, disposing

  async function hostPending() {
    try {
      const result = await hostCall('host.tools.pending', { sessionId: SESSION_ID })
      if (!record(result) || !Object.prototype.hasOwnProperty.call(result, 'approval')) {
        throw fail('无法读取浏览器授权状态。')
      }
      return result.approval
    } catch {
      throw fail('无法读取浏览器授权状态。')
    }
  }

  async function executeAction(args, label, failureMessage) {
    if (disposed) throw fail('浏览器调度已停止。')
    if (activeAction) throw fail('已有浏览器操作正在等待完成。')
    const action = { args, label, failureMessage, submitted: false, decisionStarted: false, resolved: false }
    activeAction = action
    try {
      const priorApproval = await hostPending()
      if (disposed) throw fail('浏览器调度已停止。')
      if (priorApproval !== null) throw fail('专用浏览器会话中已有未处理授权，请先处理后重试。')
      action.submitted = true
      const result = await hostCall('host.tools.execute', {
        name: BROWSER_TOOL,
        arguments: args,
        sessionId: SESSION_ID,
        timeoutMs: TOOL_TIMEOUT_MS
      })
      if (disposed) throw fail('浏览器调度已停止。')
      safeActionData(result, action)
      return result
    } catch (error) {
      if (error instanceof BrowserTabsError) throw error
      throw fail(failureMessage)
    } finally {
      activeAction = null
    }
  }

  async function runAction(args, label, failureMessage) {
    const result = await executeAction(args, label, failureMessage)
    return result.data
  }

  function freshLink() {
    let link
    try {
      link = issueLink()
    } catch {
      throw fail('无法签发工作台链接。')
    }
    if (typeof link !== 'string' || !link.startsWith(pairPrefix)
      || !/^[A-Za-z0-9_.~-]{1,512}$/u.test(link.slice(pairPrefix.length))) {
      throw fail('无法签发有效工作台链接。')
    }
    return link
  }

  function matchesUrl(url, target) {
    return url === workbench || url === target.url
  }

  async function verifyTab(target) {
    const data = await runAction(
      { action: 'listTabs' },
      '核验工作台标签',
      '无法核验内置浏览器标签。'
    )
    const tab = getTab(data, target.id)
    const isCandidate = candidateTab === target
    if (isCandidate) candidateTab = null
    if (!tab || !matchesUrl(tab.url, target)) {
      if (isCandidate) throw fail('新标签未能核验为本工作台。')
      if (ownedTab === target) ownedTab = null
      return false
    }
    if (tab.url === workbench) target.url = workbench
    if (isCandidate) ownedTab = target
    return true
  }

  async function openInternal() {
    const previous = ownedTab ?? candidateTab
    if (previous && await verifyTab(previous)) {
      const tabId = previous.id
      const selected = await runAction(
        { action: 'selectTab', tabId },
        '切换到工作台标签',
        '无法切换到工作台标签。'
      )
      if (selected.url !== undefined && !matchesUrl(selected.url, previous)) {
        ownedTab = null
        throw fail('标签已离开工作台，已停止操作。')
      }
      if (connected() === true) return
      const url = freshLink()
      await runAction(
        { action: 'navigate', url, tabId },
        '重新连接工作台',
        '无法重新连接工作台。'
      )
      previous.url = url
      if (!await verifyTab(previous)) throw fail('重新连接后的标签未能核验为本工作台。')
      return
    }
    const url = freshLink()
    const data = await runAction(
      { action: 'newTab', url },
      '打开新的工作台标签',
      '无法在内置浏览器打开工作台。'
    )
    if (disposed) return
    candidateTab = { id: requireTabId(data.tabId), url }
    await verifyTab(candidateTab)
  }

  function open(onSettled) {
    if (disposed || opening || capturing) return onSettled ? false : undefined
    opening = true
    lastMessage = undefined
    void openInternal().catch((error) => {
      lastMessage = error instanceof BrowserTabsError ? error.message : '打开内置浏览器失败。'
    }).finally(() => {
      opening = false
      if (!disposed) onSettled?.(!lastMessage)
    })
    if (onSettled) return true
  }

  async function status() {
    const action = activeAction
    if (!disposed && action?.submitted && !action.decisionStarted) {
      let approval
      try {
        approval = await hostPending()
      } catch {
        return { opening, message: '无法读取浏览器授权状态。' }
      }
      if (!disposed && action === activeAction && !action.decisionStarted) {
        if (approvalMatches(approval, action)) {
          action.approvalId = approval.id
          return { opening, approval: { id: approval.id, label: action.label } }
        }
        if (approval !== null) return { opening, message: '浏览器授权与当前操作无法匹配，未提供批准入口。' }
      }
    }
    if (disposed) return { opening: false, message: '浏览器调度已停止。' }
    return lastMessage ? { opening, message: lastMessage } : { opening }
  }

  async function decide(requestId, allow) {
    if (disposed || typeof requestId !== 'string' || typeof allow !== 'boolean') {
      throw fail('没有可处理的浏览器授权。')
    }
    const action = activeAction
    if (!action?.submitted || action.decisionStarted || action.approvalId !== requestId) {
      throw fail('该浏览器授权已失效或不属于当前操作。')
    }
    action.decisionStarted = true
    let approval
    try {
      approval = await hostPending()
    } catch {
      action.decisionStarted = false
      throw fail('无法核验浏览器授权，未提交决定。')
    }
    if (disposed || activeAction !== action || !approvalMatches(approval, action)) {
      action.decisionStarted = false
      throw fail('该浏览器授权已失效或无法核验。')
    }
    try {
      action.decision = hostCall('host.tools.resolve', { requestId, choice: allow ? 'once' : 'reject' })
      const result = await action.decision
      if (result?.ok !== true) throw fail('浏览器授权决定未被宿主接受。')
      action.resolved = true
    } catch {
      action.decisionStarted = false
      throw fail('浏览器授权决定未被宿主接受。')
    }
    return { ok: true }
  }

  function dispose() {
    if (disposed) return disposing
    disposed = true
    ownedTab = null
    candidateTab = null
    lastMessage = undefined
    const action = activeAction
    if (!action?.submitted || action.resolved) return
    action.decisionStarted = true
    disposing = (async () => {
      if (action.decision) await Promise.resolve(action.decision).catch(() => {})
      if (action.resolved || activeAction !== action) return
      for (let attempt = 0; attempt < 3 && activeAction === action; attempt++) {
        const approval = await hostPending()
        if (activeAction !== action || (approval && !approvalMatches(approval, action))) return
        if (approval) {
          action.approvalId = approval.id
          const result = await hostCall('host.tools.resolve', { requestId: approval.id, choice: 'reject' })
          if (result?.ok === true) return
        }
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 150))
      }
    })().catch(() => {})
    return disposing
  }

  async function capture() {
    if (disposed) throw fail('浏览器调度已停止。')
    if (opening) throw fail('请等待工作台打开后再截图。')
    if (capturing) throw fail('已有截图操作正在进行。')
    const target = ownedTab
    if (!target) throw fail('尚无已核验的工作台标签。')
    capturing = true
    try {
      if (!await verifyTab(target)) throw fail('当前标签不再指向本工作台，已拒绝截图。')
      const result = await executeAction(
        { action: 'screenshot', tabId: target.id },
        '截取已核验的工作台',
        '内置浏览器截图失败。'
      )
      const image = imageFromResult(result)
      if (!image) throw fail('宿主未返回有效且完整的工作台截图。')
      const { tabId, url } = result.data
      if ((url !== undefined && !matchesUrl(url, target))
        || ((tabId === undefined || url === undefined) && !await verifyTab(target))) {
        throw fail('截图标签发生变化，已丢弃截图。')
      }
      if (disposed) throw fail('浏览器调度已停止。')
      return image
    } finally {
      capturing = false
    }
  }

  return { open, status, decide, dispose, capture }
}
