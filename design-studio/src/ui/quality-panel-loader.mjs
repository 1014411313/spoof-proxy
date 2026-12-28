import { checkStaticQuality, qualityLimits } from '../quality/index.mjs'
import { startLayoutCheck } from './quality-measure.mjs'

const REPORT_KEYS = ['report', 'qualityReport', 'quality', 'result']
const RECHECK_KEYS = ['onRecheck', 'recheck', 'runRecheck', 'review', 'refresh']
const SUBSCRIBE_KEYS = ['subscribe']
const LOCATE_KEYS = ['onLocateIssue', 'locateIssue', 'onLocate', 'locate']
const DRAFT_KEYS = ['onAddToChatDraft', 'addToChatDraft', 'onAddDraft', 'addDraft', 'onAddToChat', 'addToChat', 'onAddToConversation', 'draft']

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function text(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

function safeCall(callback, fallback) {
  try {
    return callback()
  } catch {
    return fallback
  }
}

function explicitCallback(context, names) {
  for (const container of [context, context?.callbacks, context?.actions, context?.handlers]) {
    if (!container || typeof container !== 'object') continue
    for (const name of names) {
      if (typeof container[name] === 'function') return container[name].bind(container)
    }
  }
  return null
}

function reportValue(value) {
  if (Array.isArray(value)) return value
  if (!isRecord(value)) return value
  for (const key of REPORT_KEYS) {
    if (value[key] !== undefined && value[key] !== null) return value[key]
  }
  return value
}

function reportFromContext(context) {
  const candidates = [
    ...REPORT_KEYS.map((key) => context?.[key]),
    ...REPORT_KEYS.map((key) => context?.data?.[key]),
    ...REPORT_KEYS.map((key) => context?.state?.[key]),
    safeCall(() => typeof context?.getState === 'function' ? context.getState() : undefined, undefined),
    context?.state,
    context?.data,
  ]
  const reportKeys = ['issues', 'findings', 'violations', 'problems', 'results', 'groups', 'status', 'state', 'phase', 'measurement', 'browserCheck', 'error']
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) continue
    if (Array.isArray(candidate)) return candidate
    if (!isRecord(candidate)) continue
    for (const key of REPORT_KEYS) {
      if (candidate[key] !== undefined && candidate[key] !== null) return reportValue(candidate[key])
    }
    if (reportKeys.some((key) => Object.hasOwn(candidate, key))) return candidate
  }
  return undefined
}

function isAbsolutePath(value) {
  return typeof value === 'string' && (/^(?:\/|[a-z]:[\\/])/i.test(value) || /^file:\/\//i.test(value))
}

function normalizeRelativePath(value) {
  if (typeof value !== 'string' || !value.trim()) return ''
  const path = value.trim().replaceAll('\\', '/')
  if (path.startsWith('/') || /^[a-z]:/i.test(path) || path.includes('\0')) return ''
  const parts = path.split('/').filter((part) => part && part !== '.')
  if (!parts.length || parts.some((part) => part === '..')) return ''
  return parts.join('/')
}

function basename(value) {
  const parts = String(value || '').replaceAll('\\', '/').split('/').filter(Boolean)
  const name = parts.at(-1) || 'preview.html'
  return /^[a-z0-9][a-z0-9._-]*$/i.test(name) ? name : 'preview.html'
}

function pathFromAbsolute(value, workspace) {
  if (typeof value !== 'string' || !value.trim()) return ''
  let absolute = value.trim().replaceAll('\\', '/')
  if (/^file:\/\//i.test(absolute)) absolute = absolute.replace(/^file:\/\//i, '')
  absolute = absolute.split(/[?#]/, 1)[0]
  const root = typeof workspace === 'string' && workspace.trim()
    ? workspace.trim().replaceAll('\\', '/').replace(/\/+$/, '')
    : ''
  if (root && absolute.startsWith(`${root}/`)) return normalizeRelativePath(absolute.slice(root.length + 1))
  return basename(absolute)
}

function screenCandidatePath(screen, index, sourcePath, isCurrent) {
  for (const candidate of [screen?.sourcePath, screen?.filePath, screen?.path]) {
    const path = normalizeRelativePath(candidate)
    if (path) return path
  }
  if (isCurrent && sourcePath) return sourcePath
  const id = text(screen?.id, `screen-${index + 1}`).replace(/[^a-z0-9._-]+/gi, '-')
  return `screens/${id || `screen-${index + 1}`}.html`
}

function stripPreviewBridge(html) {
  return html.replace(/<script\b(?=[^>]*\bdata-aicode-preview-bridge(?:\s|=|\/?>))[^>]*>[\s\S]*?<\/script\s*>/gi, '')
}

function neutralizeRewrittenDataResources(html) {
  let value = html.replace(/(\s(?:src|href|poster|xlink:href|srcset)\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/gi, (match, prefix, raw) => {
    const quoted = raw[0] === '"' || raw[0] === "'"
    const content = quoted ? raw.slice(1, -1) : raw
    if (!/\bdata:/i.test(content)) return match
    const quote = quoted ? raw[0] : '"'
    return `${prefix}${quote}#${quote}`
  })
  value = value.replace(/url\(\s*(?:"|')?data:[^)]*\)/gi, 'url("")')
  value = value.replace(/@import\s+(?:url\(\s*)?(?:"|')?data:[^;)}]*(?:\)|(?:"|'))?\s*;?/gi, '')
  return value
}

function prepareSnapshot(html) {
  return neutralizeRewrittenDataResources(stripPreviewBridge(html))
}

function validHtmlSnapshot(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function collectSnapshots(context) {
  const source = safeCall(() => typeof context.getCurrentPreviewSource === 'function'
    ? context.getCurrentPreviewSource()
    : null, null)
  const sourceUrl = isRecord(source) && isAbsolutePath(source.url) ? source.url : ''
  const sourcePath = sourceUrl ? pathFromAbsolute(sourceUrl, context.workspace) : ''
  const currentHtml = safeCall(() => typeof context.getCurrentPreviewHtml === 'function'
    ? context.getCurrentPreviewHtml()
    : '', '')
  const screens = Array.isArray(context.screens) ? context.screens : []
  const snapshots = []
  const seenHtml = new Set()

  const add = (html, screen, index, isCurrent) => {
    if (!validHtmlSnapshot(html) || seenHtml.has(html)) return
    seenHtml.add(html)
    snapshots.push({
      html: prepareSnapshot(html),
      screenId: text(screen?.id),
      title: text(screen?.title, isCurrent ? basename(sourceUrl) : `屏幕 ${index + 1}`),
      path: screenCandidatePath(screen, index, sourcePath, isCurrent),
    })
  }

  if (validHtmlSnapshot(currentHtml)) {
    const sourceId = source?.id || source?.screenId
    const currentScreen = screens.find((screen) => screen?.preview?.srcdoc === currentHtml && (!sourceId || screen.id === sourceId))
    add(currentHtml, currentScreen, 0, true)
  }
  screens.forEach((screen, index) => {
    const preview = screen?.preview
    if (!isRecord(preview) || preview.kind !== 'aicode-preview' || preview.sanitized !== true) return
    add(preview.srcdoc, screen, index, false)
  })

  return {
    sourceUrl,
    snapshots,
    sourceAvailable: Boolean(sourceUrl),
    screenCount: screens.length,
  }
}

function externalIssues(report) {
  if (Array.isArray(report)) return report
  if (!isRecord(report)) return []
  for (const key of ['issues', 'findings', 'violations', 'problems', 'results']) {
    if (Array.isArray(report[key])) return report[key]
  }
  if (!Array.isArray(report.groups)) return []
  const flattened = []
  for (const group of report.groups) {
    if (!isRecord(group)) continue
    const entries = [group.issues, group.findings, group.items].find(Array.isArray)
    if (!entries) continue
    for (const entry of entries) {
      flattened.push(isRecord(entry)
        ? { severity: entry.severity ?? group.severity, screen: entry.screen ?? group.screen, type: entry.type ?? group.type, ...entry }
        : entry)
    }
  }
  return flattened
}

function staticIssue(finding, snapshot, index) {
  const level = finding.severity === 'error' ? 'critical' : finding.severity === 'warning' ? 'medium' : 'info'
  const location = `${finding.file}${Number.isInteger(finding.line) ? `:${finding.line}` : ''}`
  return {
    id: `snapshot-static-${index + 1}-${finding.code}`,
    severity: level,
    screen: snapshot?.title || '当前快照',
    screenId: snapshot?.screenId || '',
    type: '快照静态检查',
    title: finding.message,
    summary: `快照静态结果：${location} · ${finding.code}`,
    description: finding.message,
    selector: location,
    evidence: `静态检查规则：${finding.code}`,
    code: finding.code,
    staticSnapshot: true,
  }
}

function scanSnapshot(context) {
  const collected = collectSnapshots(context)
  if (!collected.snapshots.length) {
    return {
      snapshotStatic: {
        available: false,
        checkedSnapshots: 0,
        checkedFiles: 0,
        sourceAvailable: collected.sourceAvailable,
        screenCount: collected.screenCount,
        message: '没有可检查的当前 HTML 快照。请先到“项目”打开 HTML 文件或生成安全预览，再返回质量检查。',
      },
      issues: [],
      findings: [],
      summary: { error: 0, warning: 0, info: 0, total: 0 },
      checkedFiles: 0,
      metrics: { bytes: 0, resources: 0 },
      browserCheck: { status: 'not-run' },
    }
  }

  const files = new Map()
  const snapshotsByPath = new Map()
  for (const snapshot of collected.snapshots) {
    let path = normalizeRelativePath(snapshot.path) || `screens/snapshot-${files.size + 1}.html`
    let suffix = 2
    while (files.has(path)) {
      const dot = path.toLowerCase().endsWith('.html') ? path.slice(0, -5) : path
      path = `${dot}-${suffix++}.html`
    }
    files.set(path, snapshot.html)
    snapshotsByPath.set(path, snapshot)
  }

  let checked
  try {
    checked = checkStaticQuality({ files })
  } catch (error) {
    const message = error instanceof Error ? error.message : '静态检查失败'
    return {
      snapshotStatic: {
        available: true,
        failed: true,
        checkedSnapshots: collected.snapshots.length,
        checkedFiles: 0,
        sourceAvailable: collected.sourceAvailable,
        screenCount: collected.screenCount,
        message: `当前快照静态检查失败：${message}`,
      },
      issues: [],
      findings: [],
      summary: { error: 0, warning: 0, info: 0, total: 0 },
      checkedFiles: 0,
      metrics: { bytes: 0, resources: 0 },
      browserCheck: { status: 'not-run' },
    }
  }
  const issues = checked.findings.map((finding, index) => staticIssue(finding, snapshotsByPath.get(finding.file), index))
  const limited = checked.findings.some((finding) => [
    'file-count-limit', 'file-size-limit', 'total-size-limit', 'path-depth-limit', 'resource-count-limit',
  ].includes(finding.code))
  return {
    snapshotStatic: {
      available: true,
      checkedSnapshots: collected.snapshots.length,
      checkedFiles: checked.checkedFiles,
      sourceAvailable: collected.sourceAvailable,
      screenCount: collected.screenCount,
      sourceUrl: collected.sourceUrl,
      limited,
      message: `已检查 ${collected.snapshots.length} 个当前安全预览快照，共 ${checked.checkedFiles} 个 HTML 文件；这是静态文本检查，不代表浏览器渲染、截图、布局测量或交互实测。运行时桥脚本已排除；安全预览可能已重写或内联资源，因此不验证原始本地资源文件是否存在。检查器上限：${qualityLimits.maxFiles} 个文件、单文件 ${qualityLimits.maxFileBytes} 字节、总量 ${qualityLimits.maxTotalBytes} 字节、资源 ${qualityLimits.maxResources} 项。`,
    },
    issues,
    findings: checked.findings,
    summary: checked.summary,
    checkedFiles: checked.checkedFiles,
    metrics: checked.metrics,
    browserCheck: checked.browserCheck,
  }
}

function mergeReport(staticResult, external, layoutCheck, screens) {
  const layoutIssues = layoutCheck.issues.map((issue) => {
    const index = /^layout-(\d+)-/.exec(issue.id)?.[1]
    return { ...issue, screenId: text(screens?.[index]?.id) }
  })
  const externalRecord = Array.isArray(external) ? {} : isRecord(external) ? external : {}
  const report = {
    ...externalRecord,
    snapshotStatic: staticResult.snapshotStatic,
    layoutCheck: { ...layoutCheck, issues: layoutIssues },
    issues: [...externalIssues(external), ...staticResult.issues, ...layoutIssues],
    staticSummary: staticResult.summary,
    staticFindings: staticResult.findings,
    checkedFiles: staticResult.checkedFiles,
    metrics: staticResult.metrics,
    browserCheck: isRecord(externalRecord.browserCheck)
      ? externalRecord.browserCheck
      : { status: layoutCheck.measured ? 'layout-only' : 'not-run' },
  }
  if (!isRecord(externalRecord.measurement)) {
    report.measurement = {
      status: 'partial',
      complete: false,
      note: staticResult.snapshotStatic.message,
    }
  }
  if (!report.status && !report.state && !report.phase) report.status = staticResult.snapshotStatic.failed ? 'error' : 'partial'
  return report
}

function validKey(value, limit = 4096) {
  return typeof value === 'string' && !!value && value === value.trim() && value.length <= limit && !/[\u0000-\u001f\u007f-\u009f]/u.test(value)
}

function readyScreen(screen) {
  return validKey(screen?.id, 160) && (!screen.status || screen.status === 'ready')
    && screen.preview?.kind === 'aicode-preview' && screen.preview.sanitized === true && validHtmlSnapshot(screen.preview.srcdoc)
}

function issueScreen(issue, screens) {
  if (!Array.isArray(screens)) return null
  const id = issue.screenId ?? issue.screen?.id
  const matches = screens.filter((screen) => id !== undefined ? screen?.id === id
    : !!issue.screen && (screen?.id === issue.screen || screen?.title === issue.screen))
  return matches.length === 1 && readyScreen(matches[0]) ? matches[0] : null
}

function currentIssue(issues, payload, action) {
  if (payload?.action !== action || !isRecord(payload.issue) || payload.issue !== payload.finding) return null
  const matches = issues.filter((issue, index) => {
    const id = [issue?.id, issue?.issueId, issue?.key, issue?.ruleId].find((value) => value != null && value !== '')
    return String(id ?? `issue-${index + 1}`) === payload.issueId
  })
  return matches.length === 1 && matches[0] === payload.issue ? matches[0] : null
}

function issueDraft(issue) {
  const lines = ['', '〔界面检查草稿〕', '请复核以下检查结果并给出修复建议。']
  const fields = [
    ['画面', issue.screen || issue.screenId], ['检查类型', issue.type || issue.category],
    ['问题', issue.title || issue.name || issue.message || issue.summary || issue.code],
    ['严重程度', issue.severity ?? issue.level], ['规则', issue.code],
    ['位置线索', issue.selector || issue.file], ['依据', issue.evidence || issue.summary || issue.description],
  ]
  for (const [label, value] of fields) {
    if (typeof value !== 'string' && !Number.isFinite(value)) continue
    const part = String(value).slice(0, 600).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu, ' ').trim()
    if (part && !/data:[^,]*;base64,/i.test(part)) lines.push(`${label}：${part}`)
  }
  return lines.some((line) => line.startsWith('问题：')) ? `${lines.join('\n')}\n` : ''
}

function installIssueActions(context, panel, isDisposed) {
  const { workspace, contextKey, sessionId = '', aicode: bridge } = context
  const chat = bridge?.chat
  const sameScope = (value) => isRecord(value) && value.visible !== false && value.ok !== false && !value.error
    && value.workspace === workspace && value.contextKey === contextKey && (value.sessionId ?? '') === sessionId
  if (!sameScope(context) || typeof bridge?.context !== 'function' || !validKey(contextKey) || !validKey(workspace)
    || !workspace.startsWith('/') || workspace === '/' || workspace.includes('\\') || /\/\.{1,2}(?:\/|$)/.test(workspace)
    || (sessionId !== '' && !validKey(sessionId, 256))) return

  const cancelled = { status: 'cancelled' }
  const failed = (message) => ({ ok: false, message })
  const changed = failed('工作区、会话、预览或检查结果已变化，请重新检查。')
  let busy = false
  async function perform(payload, action) {
    if (isDisposed() || busy) return cancelled
    busy = true
    let failure = '无法核验当前工作区和会话，请重新打开检查页。'
    try {
      const issue = currentIssue(panel.report.issues, payload, action)
      if (!issue) return failed('找不到当前问题，请重新检查。')
      const target = issueScreen(issue, context.screens)
      if (action === 'locate' && !target) return failed('无法确认问题对应的画面，请重新打开预览。')
      const source = context.getCurrentPreviewSource?.()
      const beforeId = source?.id ?? source?.screenId
      const beforeUrl = source?.url
      const beforeHtml = context.getCurrentPreviewHtml?.()
      const targetId = target?.id
      const targetHtml = target?.preview.srcdoc
      const current = (selected = false) => {
        if (!sameScope(context) || currentIssue(panel.report.issues, payload, action) !== issue) return false
        const design = context.designStore?.getState?.() ?? context.getDesignState?.()
        if (design && (design.workspace !== workspace || design.contextKey !== contextKey)) return false
        if (target) {
          const screen = issueScreen(issue, design?.screens ?? context.screens)
          if (screen?.id !== targetId || screen.preview.srcdoc !== targetHtml) return false
        }
        const preview = context.getCurrentPreviewSource?.()
        const id = preview?.id ?? preview?.screenId
        const html = context.getCurrentPreviewHtml?.()
        if (!selected) return beforeId === id && beforeUrl === preview?.url && beforeHtml === html
        return (!context.getCurrentPreviewSource || id === targetId) && (!context.getCurrentPreviewHtml || html === targetHtml)
      }
      const host = await bridge.context()
      if (isDisposed()) return cancelled
      if (!sameScope(host) || !current()) return changed
      if (action === 'draft') {
        const draft = issueDraft(issue)
        if (!draft) return failed('问题说明不完整，无法加入草稿。')
        failure = '无法确认草稿已写入，请检查当前聊天输入框。'
        const result = await chat.setDraft(draft, { sessionId, append: true })
        if (isDisposed() || ['cancelled', 'canceled'].includes(result?.status)) return cancelled
        if (result === false || result?.ok === false || result?.accepted === false || result?.success === false
          || ['error', 'failed', 'rejected', 'denied'].includes(result?.status)
          || result?.error || result?.denied || (result?.sessionId != null && result.sessionId !== sessionId)) return failed(failure)
        const after = await bridge.context()
        if (isDisposed()) return cancelled
        if (!sameScope(after) || !current()) return failed(failure)
        return { ok: true, message: '问题已追加到当前聊天草稿，尚未发送。' }
      }

      failure = '未能切换到对应画面，请稍后重试。'
      const selected = await context.onSelectPreviewScreen(targetId)
      if (isDisposed()) return cancelled
      if (selected !== true || !current(true)) return failed(failure)
      const after = await bridge.context()
      if (isDisposed()) return cancelled
      if (!sameScope(after) || !current(true)) return changed
      const store = context.designStore
      if (store && store.getState().selectedScreenId !== targetId) {
        store.dispatch({ type: 'screen.select', screenId: targetId })
        if (isDisposed()) return cancelled
        if (store.getState().selectedScreenId !== targetId || !current(true)) return changed
      }
      failure = '未能打开对应的预览页，请重试。'
      const navigation = context.navigate('preview')
      const leaving = isDisposed()
      const opened = await navigation
      if (isDisposed() && !leaving) return cancelled
      const route = context.ui?.getState?.()
      if (opened !== true || !current(true) || (route && (route.status !== 'ready'
        || !['device', 'preview', 'prototype'].includes(route.panelId)))) return failed(failure)
      return { ok: true, message: '已切换到问题所在的预览页。' }
    } catch {
      return isDisposed() ? cancelled : failed(failure)
    } finally {
      busy = false
    }
  }

  if (typeof context.onSelectPreviewScreen === 'function' && typeof context.navigate === 'function'
    && Array.isArray(context.screens) && context.screens.some(readyScreen) && !explicitCallback(context, LOCATE_KEYS)) {
    panel.onLocateIssue = (payload) => perform(payload, 'locate')
  }
  if (sessionId && typeof chat?.setDraft === 'function' && !explicitCallback(context, DRAFT_KEYS)) {
    panel.onAddToChatDraft = (payload) => perform(payload, 'draft')
  }
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  return () => {}
}

const loadQualityPanel = () => import('../features/quality-ui/index.js')

export function createQualityPanelLoader({ loadModule = loadQualityPanel } = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The quality panel requires a quality-ui mount export.')

    return {
      mount(root, context = {}) {
        const initialContext = isRecord(context) ? context : {}
        const recheck = explicitCallback(initialContext, RECHECK_KEYS)
        const subscribe = explicitCallback(initialContext, SUBSCRIBE_KEYS)
        let externalReport = reportFromContext(initialContext)
        let controller, disposed = false
        const listeners = new Set()
        const panelContext = {
          ...initialContext,
          callbacks: isRecord(initialContext.callbacks) ? { ...initialContext.callbacks } : {},
        }

        function publish(report) {
          panelContext.report = report
          for (const listener of listeners) listener(report)
          return report
        }

        function refresh() {
          controller?.abort()
          const active = controller = typeof AbortController === 'function' ? new AbortController() : null
          const checked = scanSnapshot(initialContext)
          const fallback = () => ({ status: 'not-run', measured: 0, total: checked.snapshotStatic.screenCount,
            issues: [], message: '当前宿主不支持安全沙盒，本机布局未测。' })
          const screens = initialContext.screens
          const check = safeCall(() => startLayoutCheck(root?.ownerDocument, screens, active?.signal), null)
          publish(mergeReport(checked, externalReport, check?.initial || fallback(), screens))
          if (!check?.done) return panelContext.report
          return check.done.catch(fallback).then((layout) => {
            if (disposed || active !== controller) return undefined
            return publish(mergeReport(checked, externalReport, layout, screens))
          })
        }

        panelContext.onRecheck = async (payload) => {
          const previous = controller
          const result = recheck ? await recheck(payload) : null
          if (disposed || previous !== controller) return undefined
          if (result != null) externalReport = result
          return refresh()
        }

        panelContext.subscribe = (listener) => {
          listeners.add(listener)
          const unsubscribe = subscribe?.((next) => {
            if (disposed || (initialContext.designStore && next === initialContext.designStore.getState?.())) return
            externalReport = next
            void refresh()
          })
          return () => { listeners.delete(listener); cleanupOf(unsubscribe)() }
        }

        void refresh()
        installIssueActions(initialContext, panelContext, () => disposed)
        const unmount = cleanupOf(mountFeature(root, panelContext))
        return () => {
          if (disposed) return
          disposed = true
          controller?.abort()
          listeners.clear()
          unmount()
        }
      },
    }
  }
}

export default createQualityPanelLoader
