import { DEFAULT_PICKER_BRIDGE, hasUnsafePreviewMarkup, PREVIEW_CSP, PREVIEW_PROTOCOL_VERSION, SANDBOX_ATTRIBUTE, SANDBOX_ORIGIN } from '../preview-runtime/index.mjs'

const MAX_SOURCE = 2 * 1024 * 1024
const POLICY = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`
const BRIDGE_START = '<script data-aicode-preview-bridge>window.__AICODE_PREVIEW_CONFIG__='
const BRIDGE_END = `;${DEFAULT_PICKER_BRIDGE}</script>`
const RULES = new Map([
  ['horizontal-overflow', ['页面横向溢出', 'high']],
  ['out-of-bounds', ['元素横向出界', 'medium']],
  ['small-target', ['控件点击区过小', 'medium']],
])

function validatedSource(preview) {
  const html = preview?.srcdoc
  if (preview?.kind !== 'aicode-preview' || preview.sanitized !== true || typeof html !== 'string'
    || html.length > MAX_SOURCE || new TextEncoder().encode(html).byteLength > MAX_SOURCE) return null
  const head = /<head\b[^>]*>/i.exec(html)
  const start = html.indexOf(BRIDGE_START)
  const end = html.indexOf(BRIDGE_END, start)
  if (!head || !html.startsWith(POLICY, head.index + head[0].length) || html.indexOf(POLICY) !== html.lastIndexOf(POLICY)
    || start < html.indexOf(POLICY) + POLICY.length || end < 0 || end - start > 16384) return null
  let config
  try { config = JSON.parse(html.slice(start + BRIDGE_START.length, end)) } catch { return null }
  if (config?.version !== PREVIEW_PROTOCOL_VERSION || typeof config.fingerprint !== 'string' || !/^[a-f0-9]{32}$/.test(config.fingerprint)
    || typeof config.entry !== 'string' || !config.entry || (config.requestId !== undefined && typeof config.requestId !== 'string')) return null
  const source = (html.slice(0, start) + html.slice(end + BRIDGE_END.length)).replace(POLICY, '')
  return hasUnsafePreviewMarkup(source) ? null : source
}

function inspectLayout(requestId) {
  document.currentScript.remove()
  window.addEventListener('load', async () => {
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 100)
      requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve() }))
    })
    await document.fonts?.ready
    const width = window.innerWidth
    const height = window.innerHeight
    const doc = document.documentElement
    const body = document.body
    const viewport = doc.clientWidth || width
    const scrollWidth = doc.scrollWidth
    const kind = document.querySelector('meta[name="dsh-design"]')?.content.trim().toLowerCase().split(/[\s,;]+/)[0]
    const minTap = ['app', 'miniprogram', 'tablet'].includes(kind) ? 44 : kind === 'embedded' ? (width <= 480 ? 36 : 44) : 24
    const findings = []
    const all = body.querySelectorAll('*')
    let limited = all.length > 4000
    function add(code, el, evidence) {
      if (findings.length >= 20) { limited = true; return }
      const path = []
      for (let node = el; node && path.length < 4; node = node.parentElement) {
        if (node.id && /^[a-z][\w-]{0,60}$/i.test(node.id)) { path.unshift('#' + node.id); break }
        const n = node.parentElement ? Array.prototype.indexOf.call(node.parentElement.children, node) + 1 : 1
        path.unshift(`${node.localName}:nth-child(${n})`)
      }
      const { x, y, width, height } = el.getBoundingClientRect()
      findings.push({ code, selector: path.join(' > ').slice(0, 240), evidence,
        tag: el.localName, rect: { x, y, width, height } })
    }
    if (scrollWidth > viewport + 1) add('horizontal-overflow', doc, `文档宽 ${scrollWidth}px，视口可用宽 ${viewport}px，超出 ${scrollWidth - viewport}px。`)
    const scrolling = new WeakSet()
    const hidden = new WeakSet()
    for (let i = 0; i < Math.min(all.length, 4000); i++) {
      const el = all[i]
      const parent = el.parentElement
      const style = getComputedStyle(el)
      if (hidden.has(parent) || style.display === 'none' || style.opacity === '0' || style.contentVisibility === 'hidden') {
        hidden.add(el)
        continue
      }
      const inScroll = scrolling.has(parent)
      if (inScroll || (/^(auto|scroll)$/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1)) scrolling.add(el)
      if (style.visibility !== 'visible' || el.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1) continue
      if (!inScroll) {
        const box = parent.getBoundingClientRect()
        const clipped = parent !== body && box.width > 0 && /^(hidden|clip)$/.test(getComputedStyle(parent).overflowX)
        const left = clipped ? Math.max(box.left, 0) : 0
        const right = clipped ? Math.min(box.right, viewport) : viewport
        if (r.left < left - 1 || r.right > right + 1) {
          add('out-of-bounds', el, `元素横向范围 ${Math.round(r.left)}–${Math.round(r.right)}px，可见范围 ${Math.round(left)}–${Math.round(right)}px。`)
        }
      }
      if (Math.min(r.width, r.height) < minTap && el.matches('button,input,select,textarea,a[href],[role=button],[role=tab],[role=switch]')
        && !(style.display === 'inline' && el.matches('a') && parent.matches('p,li,span'))) {
        add('small-target', el, `点击区 ${Math.round(r.width)}×${Math.round(r.height)}px，建议至少 ${minTap}×${minTap}px。`)
      }
    }
    window.parent.postMessage({ type: 'aicode:quality-layout', requestId, width, height, scrollWidth, limited, findings }, '*')
  }, { once: true })
}

function validResult(data, requestId, screen) {
  return data?.type === 'aicode:quality-layout' && data.requestId === requestId
    && data.width === screen.width && data.height === screen.height
    && Number.isSafeInteger(data.scrollWidth) && data.scrollWidth >= 0 && typeof data.limited === 'boolean'
    && Array.isArray(data.findings) && data.findings.length <= 20 && data.findings.every((item) =>
      RULES.has(item?.code) && typeof item.selector === 'string' && item.selector.length <= 240
      && typeof item.evidence === 'string' && item.evidence.length <= 200)
}

function runFrame(doc, source, screen, signal, timeout) {
  const view = doc.defaultView
  return new Promise((resolve) => {
    let frame, timer
    function finish(result) {
      clearTimeout(timer)
      view.removeEventListener('message', receive)
      signal.removeEventListener('abort', cancel)
      frame?.remove()
      resolve(result)
    }
    function cancel() { finish({ reason: '容器受限或测量已取消' }) }
    let requestId
    function receive(event) {
      if (!event.source || event.source !== frame.contentWindow || event.origin !== SANDBOX_ORIGIN) return
      if (validResult(event.data, requestId, screen)) finish(event.data)
    }
    try {
      frame = doc.createElement('iframe')
      if (!('sandbox' in frame) || !('srcdoc' in frame)) return cancel()
      const random = () => Array.from(view.crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, '0')).join('')
      const nonce = random()
      requestId = random()
      const policy = POLICY.replace("script-src 'unsafe-inline' data:", `script-src 'nonce-${nonce}'; script-src-attr 'none'`)
      if (!policy.includes(`'nonce-${nonce}'`)) return cancel()
      frame.setAttribute('sandbox', SANDBOX_ATTRIBUTE)
      frame.setAttribute('aria-hidden', 'true')
      frame.setAttribute('inert', '')
      frame.tabIndex = -1
      frame.style.cssText = `position:fixed;top:0;left:0;opacity:0;pointer-events:none;border:0;padding:0;max-width:none;max-height:none;width:${screen.width}px;height:${screen.height}px;z-index:-1`
      frame.onerror = cancel
      view.addEventListener('message', receive)
      signal.addEventListener('abort', cancel, { once: true })
      timer = setTimeout(() => finish({ reason: '超时，宿主可能限制了沙盒或脚本' }), timeout)
      frame.srcdoc = `<!doctype html><html><head>${policy}<script nonce="${nonce}">(${inspectLayout})('${requestId}')</script>${source}`
      doc.body.appendChild(frame)
      frame.getBoundingClientRect()
    } catch { cancel() }
  })
}

function summary(total, screens, issues) {
  const measured = screens.filter((item) => !item.reason).length
  const complete = total > 0 && measured === total && !screens.some((item) => item.limited)
  const status = complete ? 'complete' : measured ? 'partial' : 'not-run'
  const message = screens.map(({ label, reason, limited, scrollWidth }) => `${label}：${reason ? `未测（${reason}）` : `文档宽 ${scrollWidth}px${limited ? '（达到检查上限，部分未测）' : ''}`}`).join('；')
  return { status, measured, total, issues, screens, message: message || '没有可测量的安全预览屏幕。' }
}

export function startLayoutCheck(doc, screens, signal) {
  const list = Array.isArray(screens) ? screens : []
  const results = []
  const pending = []
  for (const [index, screen] of list.slice(0, 256).entries()) {
    const { width, height, preview, title, status } = screen || {}
    const validSize = [width, height].every((n) => Number.isInteger(n) && n >= 64 && n <= 8000)
    const label = `${typeof title === 'string' && title ? title.slice(0, 240) : `屏幕 ${index + 1}`}${validSize ? ` ${width}×${height}` : ''}`
    const item = { label, width, height, index }
    results.push(item)
    if (!validSize) item.reason = '屏幕尺寸无效'
    else if (status && status !== 'ready') item.reason = '屏幕未就绪'
    else if (!doc?.body || !doc.defaultView?.crypto?.getRandomValues || !doc.defaultView.addEventListener || !doc.defaultView.removeEventListener || !signal) item.reason = '当前容器不支持隔离测量'
    else {
      const source = validatedSource(preview)
      if (!source) item.reason = '安全预览校验未通过'
      else pending.push({ item, source })
    }
  }
  if (list.length > 256) results.push({ label: `其余 ${list.length - 256} 屏`, reason: '超过屏幕上限' })
  if (!pending.length) return { initial: summary(list.length, results, []) }
  async function measure() {
    const issues = []
    const deadline = Date.now() + 8000
    for (const { item, source } of pending) {
      const timeout = Math.min(deadline - Date.now(), 2200)
      if (signal.aborted || timeout <= 0 || issues.length >= 100) {
        item.reason = '已取消或达到批次上限'
        continue
      }
      const result = await runFrame(doc, source, item, signal, timeout)
      if (result.reason) { item.reason = result.reason; continue }
      item.scrollWidth = result.scrollWidth
      item.limited = result.limited
      for (const [index, finding] of result.findings.entries()) {
        if (issues.length >= 100) { item.limited = true; break }
        const [title, severity] = RULES.get(finding.code)
        const { tag, rect } = finding
        const located = typeof tag === 'string' && /^[a-z][\w-]{0,63}$/i.test(tag) && rect && rect.width > 0 && rect.height > 0
          && [rect.x, rect.y, rect.width, rect.height].every(n => Number.isFinite(n) && Math.abs(n) <= 1e7)
        issues.push({ id: `layout-${item.index}-${index}-${finding.code}`, code: finding.code, title, severity,
          ...(located ? { tag, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } } : {}),
          screen: item.label, type: '本机布局测量', selector: finding.selector, summary: finding.evidence,
          evidence: `${item.width}×${item.height} · ${finding.evidence}`, measuredLayout: true })
      }
    }
    return summary(list.length, results, issues)
  }
  return { initial: { status: 'loading', measured: 0, total: list.length, issues: [], message: '正在按屏幕宽高逐一测量，静态结果可先查看。' }, done: measure() }
}
