import { createHtmlExport } from '../export/html-document.mjs'
import { encodeZip } from '../export/zip.mjs'
import { readImageHeader } from '../features/handoff-ui/image-diff.mjs'
import { previewOptions, withPreviewState } from './mock-preview.mjs'
import { createExportWriter } from './panels.mjs'

const MAX_SCREENS = 12
const LIMIT = 1024 * 1024
const TIMEOUT_MS = 45_000
const CONFIRM_MS = 35_000
const SAVE_MS = 5_000
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069\ud800-\udfff\\%?#:]/u
const OVER_BUDGET = '交接包超过 1 MiB'
const STYLES = `
.browser-handoff-dialog{box-sizing:border-box;width:min(calc(100% - 24px),520px);max-height:88vh;max-height:min(88dvh,760px);overflow:auto;padding:18px;border:1px solid var(--line,#39424a);border-radius:var(--radius-xl,14px);background:var(--surface,#202326);color:var(--text,#eff2f5);font:inherit;box-shadow:var(--shadow,0 24px 72px #0006);overflow-wrap:anywhere}
.browser-handoff-dialog[open]{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr) auto;gap:12px}
.browser-handoff-dialog::backdrop{background:#080c11ad}
.browser-handoff-dialog *{box-sizing:border-box;min-width:0}
.browser-handoff-dialog h2{margin:0;font-size:var(--ds-title,16px)}
.browser-handoff-dialog .handoff-details{overflow:auto;overscroll-behavior:contain;padding:4px}
.browser-handoff-dialog p{margin:0 0 10px;line-height:1.55}
.browser-handoff-dialog ul{padding-inline-start:22px;margin:8px 0 16px}
.browser-handoff-dialog li{margin:6px 0;unicode-bidi:isolate}
.browser-handoff-dialog label{display:grid;grid-template-columns:minmax(0,1fr);gap:6px}
.browser-handoff-dialog input{width:100%;min-height:44px;padding:8px 10px;border:1px solid var(--line-strong,#7c899a);border-radius:var(--radius-md,10px);background:var(--bg,#121416);color:inherit;font:inherit;font-size:16px}
.browser-handoff-dialog .handoff-status{color:var(--text-muted,#bbc4d0)}
.browser-handoff-dialog .handoff-error{color:var(--danger,#ff939d)}
.browser-handoff-dialog .browser-handoff-actions{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.65fr);gap:10px}
.browser-handoff-dialog button{min-height:46px;padding:8px;border:1px solid var(--line-strong,#7c899a);border-radius:var(--radius-md,10px);background:transparent;color:inherit;font:inherit;font-weight:650;white-space:normal}
.browser-handoff-dialog button:focus-visible,.browser-handoff-dialog input:focus-visible{outline:2px solid var(--accent,#8cb8ff);outline-offset:2px}
.browser-handoff-dialog .browser-handoff-confirm{border-color:var(--accent,#8cb8ff);background:var(--accent,#8cb8ff);color:var(--on-accent,#101820)}
.browser-handoff-dialog :disabled{opacity:.65}
@media(max-width:360px){.browser-handoff-dialog{padding:12px}.browser-handoff-dialog[open]{gap:8px}}
@media(prefers-reduced-motion:reduce),(update:slow){.browser-handoff-dialog *{scroll-behavior:auto;transition:none;animation:none}}`

function confirmation(document, { lines, directory, framework, count, batch }) {
  function node(tag, text = '', className = '') {
    const element = document.createElement(tag)
    element.textContent = text
    if (className) element.className = className
    return element
  }
  const dialog = node('dialog', '', 'browser-handoff-dialog')
  if (typeof dialog.showModal !== 'function' || typeof dialog.close !== 'function') return null
  dialog.setAttribute('aria-labelledby', 'browser-handoff-title')
  dialog.setAttribute('aria-describedby', 'browser-handoff-description')
  const title = node('h2', `确认交接 · 第 ${batch} 批 · ${count} 屏`)
  title.id = 'browser-handoff-title'
  const details = node('div', '', 'handoff-details')
  const description = node('p', `目标框架：${framework}。ZIP 包含清单、全部 HTML 安全快照和可用的 PNG 截图，合计不超过 1 MiB。不生成实现代码，不覆盖文件，不发送会话任务。`)
  description.id = 'browser-handoff-description'
  const target = node('p', `保存目录：${directory}`)
  const label = node('label', '交接文件名')
  const input = node('input')
  input.type = 'text'
  input.autocomplete = 'off'
  input.spellcheck = false
  input.maxLength = 160
  input.value = `design-handoff-${new Date().toISOString().slice(0, 19).replace(/[:T]/gu, '-')}-${batch}.zip`
  input.setAttribute('aria-describedby', 'browser-handoff-status')
  label.append(input)
  const list = node('ul')
  for (const line of lines) list.append(node('li', line.replace(/^[-•]\s*/u, '')))
  details.append(description, target, label, list)
  const footer = node('div')
  const hint = `${CONFIRM_MS / 1000} 秒内确认，取消或超时不保存。`
  const status = node('p', hint, 'handoff-status')
  status.id = 'browser-handoff-status'
  status.setAttribute('role', 'status')
  input.addEventListener('input', () => {
    if (input.disabled || !input.hasAttribute('aria-invalid') || !safeName(input.value)) return
    input.removeAttribute('aria-invalid')
    status.className = 'handoff-status'
    status.textContent = hint
  })
  const actions = node('div', '', 'browser-handoff-actions')
  const cancel = node('button', '取消')
  cancel.type = 'button'
  cancel.autofocus = true
  const confirm = node('button', '确认并保存 ZIP', 'browser-handoff-confirm')
  confirm.type = 'button'
  actions.append(cancel, confirm)
  footer.append(status, actions)
  dialog.append(node('style', STYLES), title, details, footer)
  return { dialog, input, status, cancel, confirm }
}

function safeName(value) {
  return typeof value === 'string' && value.length <= 160 && !value.includes('..')
    && /^[\p{L}\p{N}][\p{L}\p{N}._-]*\.zip$/iu.test(value) && new TextEncoder().encode(value).length <= 200
}

function relativeDirectory(dest, workspace) {
  if (typeof workspace !== 'string' || !workspace.startsWith('/') || workspace.startsWith('//') || UNSAFE.test(workspace)) return null
  const root = workspace.replace(/\/+$/u, '')
  if (!root) return null
  if (dest === '未指定') return 'handoff'
  if (dest === root) return ''
  if (typeof dest !== 'string' || !dest.startsWith(`${root}/`) || UNSAFE.test(dest) || dest.length > 4096) return null
  const relative = dest.slice(root.length + 1)
  return relative.split('/').some(part => !part || part.trim() !== part || /^[.~]/u.test(part)) ? null : relative
}

async function matchesCurrent(context, selected) {
  try {
    const source = await context.getExportScreens()
    if (!Array.isArray(source)) return false
    return selected.every(({ id, html, path, width, height, state }) => {
      const matches = source.filter(screen => screen?.id === id)
      const item = matches[0]
      if (matches.length !== 1 || typeof html !== 'string' || !html.trim() || (item.path && item.path !== path)
        || (item.width != null && item.width !== width) || (item.height != null && item.height !== height)) return false
      if (!state) return item.html === html
      return previewOptions(item.html).states.some(entry => entry.name === state) && withPreviewState(item.html, state) === html
    })
  } catch { return false }
}

function snapshots(selected, directory, framework, batch) {
  const entries = []
  let bytes = 0
  const screens = selected.map(({ id, title, path, width, height, html, state }, index) => {
    const snapshot = `screens/screen-${String(index + 1).padStart(4, '0')}.html`
    const result = createHtmlExport({ title, screens: [{ id, title, html }] })
    bytes += result.bytes
    if (bytes > LIMIT) throw new Error(OVER_BUDGET)
    entries.push({ path: snapshot, data: result.content })
    return { id, title, path: path || null, state: state || null, width: width ?? null, height: height ?? null, snapshot, screenshot: null, omission: null }
  })
  const manifest = {
    schemaVersion: 1, batch, frameworkTarget: framework, destination: directory,
    status: '仅交接安全快照，未生成目标框架实现代码，未运行或验收。',
    source: '工作台已核验的本地安全预览；HTML 快照禁用脚本和网络访问，已移除预览桥。',
    screens,
  }
  return { manifest, entries, remaining: LIMIT - bytes, images: [] }
}

async function screenshots(bundle, selected, render, api, deadline, status) {
  const controller = new AbortController()
  const stop = () => controller.abort()
  api.signal.addEventListener('abort', stop, { once: true })
  const timeout = setTimeout(stop, Math.max(0, deadline - Date.now()))
  const stopped = new Promise(resolve => controller.signal.addEventListener('abort', () => resolve(null), { once: true }))
  const imageApi = { ...api, signal: controller.signal }
  try {
    for (const [index, screen] of selected.entries()) {
      if (api.signal.aborted) return
      const item = bundle.manifest.screens[index]
      if (controller.signal.aborted || Date.now() >= deadline) {
        item.omission = '截图时间不足'
        continue
      }
      status.textContent = `正在生成安全截图 ${index + 1}/${selected.length}…`
      const { width, height } = screen
      try {
        const png = await Promise.race([render(screen, { width, height }, imageApi), stopped])
        if (controller.signal.aborted || Date.now() >= deadline) {
          item.omission = '截图时间不足'
          continue
        }
        if (png?.mime !== 'image/png' || !(png.bytes instanceof Uint8Array)) throw new Error()
        const header = readImageHeader(png.bytes, 'image/png')
        if (header.width !== width || header.height !== height) throw new Error()
        if (png.bytes.length > bundle.remaining) {
          item.omission = OVER_BUDGET
          continue
        }
        item.screenshot = `screenshots/screen-${String(index + 1).padStart(4, '0')}.png`
        bundle.images.push({ index, path: item.screenshot, data: png.bytes })
        bundle.remaining -= png.bytes.length
      } catch {
        item.omission = controller.signal.aborted ? '截图时间不足' : '无法生成有效 PNG'
      }
    }
  } finally {
    clearTimeout(timeout)
    api.signal.removeEventListener('abort', stop)
  }
}

function packageZip({ manifest, entries, images }) {
  for (;;) {
    const omitted = manifest.screens.flatMap(({ omission }, index) => omission ? [`第 ${index + 1} 屏（${omission}）`] : [])
    manifest.screenshots = { included: images.length, omitted }
    try {
      return encodeZip([
        { path: 'handoff/manifest.json', data: JSON.stringify(manifest, null, 2) },
        ...entries, ...images.map(({ path, data }) => ({ path, data })),
      ], { maxZipEntries: MAX_SCREENS * 2 + 1, maxOutputBytes: LIMIT, maxZipEntryBytes: LIMIT, maxZipTotalBytes: LIMIT })
    } catch (error) {
      if (error?.code !== 'too-large' || !images.length) throw error
      const item = manifest.screens[images.pop().index]
      item.screenshot = null
      item.omission = OVER_BUDGET
    }
  }
}

function saveIssue(error) {
  const message = typeof error?.message === 'string' ? error.message : ''
  if (message.includes('临时文件可能残留')) return '临时文件可能残留，请检查目标目录。'
  if (error?.code === 'FILE_EXISTS' || message.includes('拒绝覆盖')) return '同名文件已存在或无法确认目标，拒绝覆盖。请更换文件名。'
  if (message.includes('上下文已变化')) return '工作区上下文已变化，请核对原目标目录。'
  if (message.includes('已重命名')) return '文件已重命名，但宿主未确认最终状态，请检查目标目录。'
  return '请检查目标目录和工作区连接，确认文件状态后再试。'
}

export async function offerHandoff({ api, args = {}, selected, lines, dest, render }) {
  const document = globalThis.document
  const context = api?.context
  if (typeof document?.createElement !== 'function' || typeof document.body?.append !== 'function'
    || typeof context?.getExportScreens !== 'function' || typeof render !== 'function') return null
  const started = Date.now()
  const deadline = started + TIMEOUT_MS
  const controller = new AbortController()
  const { signal } = controller
  const active = () => !signal.aborted && !api.signal?.aborted && Date.now() < deadline
  const writer = createExportWriter(context, active)
  if (!writer?.canWriteBinary) return null
  const relative = relativeDirectory(dest, context.workspace)
  const framework = args.framework ?? 'same'
  const batch = args.batch ?? 1
  if (relative === null || !Array.isArray(selected) || !selected.length || selected.length > MAX_SCREENS
    || !Array.isArray(lines) || !lines.every(line => typeof line === 'string') || !Number.isSafeInteger(batch) || batch < 1 || batch > 10000
    || !['same', 'react', 'vue', 'next', 'html', 'uniapp', 'weapp', 'flutter', 'lvgl', 'qml'].includes(framework)) {
    return { text: '交接失败：工作区、目标目录或交接清单无效；未写入文件。' }
  }
  const directory = [context.workspace.replace(/\/+$/u, ''), relative].filter(Boolean).join('/')
  const screens = selected.map((screen, index) => ({ ...screen, state: args.screens?.[index]?.split('?state=')[1] }))
  const changed = { text: '交接已取消：无法核对所选屏幕或屏幕已变化，未写入文件。' }
  let ui, unregister, confirmTimer, saving = false
  const cancel = () => { controller.abort('取消'); return true }
  const expire = () => controller.abort('超时')
  const timeout = setTimeout(expire, TIMEOUT_MS)
  const stopped = new Promise(resolve => signal.addEventListener('abort', () => resolve(null), { once: true }))
  const cancelled = () => ({ text: `交接已取消${signal.reason === '超时' || Date.now() >= deadline ? '（超时）' : ''}：${saving ? '未确认保存结果，请检查目标目录。' : '未写入文件。'}` })
  api.signal?.addEventListener('abort', cancel, { once: true })
  document.defaultView?.addEventListener('pagehide', cancel, { once: true })
  try {
    if (!active()) return cancelled()
    const current = await Promise.race([matchesCurrent(context, screens), stopped])
    if (!active() || Date.now() >= started + CONFIRM_MS) { expire(); return cancelled() }
    if (!current) return changed
    if (document.querySelector?.('.browser-handoff-dialog')) return { text: '已有交接请求等待处理，本次未写入文件。' }
    ui = confirmation(document, { directory, framework, count: screens.length, batch, lines: lines.slice(-screens.length) })
    if (!ui) return null
    const confirmed = new Promise(resolve => {
      ui.confirm.addEventListener('click', event => {
        if (!event.isTrusted || document.hidden || ui.confirm.disabled || !ui.dialog.open || !ui.dialog.isConnected) return
        if (!active() || Date.now() >= started + CONFIRM_MS) return expire()
        if (!safeName(ui.input.value)) {
          ui.input.setAttribute('aria-invalid', 'true')
          ui.status.className = 'handoff-error'
          ui.status.textContent = '请以文字或数字开头，仅用文字、数字、点、短横线、下划线，以 .zip 结尾，不能含连续的点。'
          ui.input.focus()
          return
        }
        clearTimeout(confirmTimer)
        ui.input.removeAttribute('aria-invalid')
        ui.confirm.disabled = ui.input.disabled = true
        ui.confirm.textContent = '生成中…'
        ui.status.className = 'handoff-status'
        ui.status.textContent = '正在核对所选屏幕…'
        resolve(ui.input.value)
      })
    })
    ui.cancel.addEventListener('click', cancel)
    ui.dialog.addEventListener('cancel', cancel)
    ui.dialog.addEventListener('close', cancel)
    confirmTimer = setTimeout(expire, Math.max(0, started + CONFIRM_MS - Date.now()))
    try {
      unregister = context.registerSystemBackHandler?.(cancel)
      document.body.append(ui.dialog)
      ui.dialog.showModal()
    } catch { return null }
    const filename = await Promise.race([confirmed, stopped])
    if (!active()) return cancelled()
    if (!await Promise.race([matchesCurrent(context, screens), stopped])) return active() ? changed : cancelled()
    if (!active()) return cancelled()
    let zip, bundle
    try {
      bundle = snapshots(screens, directory, framework, batch)
      if (!active()) return cancelled()
      await screenshots(bundle, screens, render, { ...api, signal }, deadline - SAVE_MS, ui.status)
      if (!active()) return cancelled()
      zip = packageZip(bundle)
    } catch {
      return { text: '交接失败：安全快照无效或交接包超过 1 MiB；未写入文件。请减少屏幕或内嵌资源后重试。' }
    }
    if (!active()) return cancelled()
    if (!await Promise.race([matchesCurrent(context, screens), stopped])) return active() ? changed : cancelled()
    if (!active()) return cancelled()
    const outputPath = relative ? `${relative}/${filename}` : filename
    ui.cancel.disabled = true
    ui.confirm.textContent = '保存中…'
    ui.status.textContent = `正在保存到 ${directory}/${filename}`
    saving = true
    try {
      const result = { format: 'ZIP', content: zip, bytes: zip.byteLength, mediaType: 'application/zip' }
      const saved = await Promise.race([writer.save({ format: 'ZIP', outputPath, result }), stopped])
      if (!saved) return cancelled()
      try { context.onExportSaved?.(saved) } catch {}
      const { included, omitted } = bundle.manifest.screenshots
      const note = omitted.length ? `未附截图：${omitted.join('；')}。` : ''
      return { text: `交接文件已保存：${saved.path}（${saved.bytes} 字节）。第 ${batch} 批：清单、${screens.length} 屏 HTML 安全快照、${included}/${screens.length} 张 PNG 截图。${note}目标框架：${framework}；未生成实现代码、运行或验收，未发送会话任务。` }
    } catch (error) {
      if (!active()) return cancelled()
      return { text: `交接保存未成功确认：${saveIssue(error)}` }
    }
  } finally {
    clearTimeout(timeout)
    clearTimeout(confirmTimer)
    api.signal?.removeEventListener('abort', cancel)
    document.defaultView?.removeEventListener('pagehide', cancel)
    if (typeof unregister === 'function') unregister()
    if (ui?.dialog.open) ui.dialog.close()
    ui?.dialog.remove()
  }
}
