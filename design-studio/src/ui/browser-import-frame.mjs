const LIBRARY = 'data://design-studio/frames'
const KIND = 'aicode-design-studio.frames'
const MAX_LIBRARY = 512 * 1024
const MAX_MANIFEST = 64 * 1024
const MAX_WAIT = 35_000
const MAX_REQUEST = 45_000
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/u
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/u
const bytes = value => new TextEncoder().encode(value).byteLength
const record = value => !!value && typeof value === 'object' && !Array.isArray(value)
const sameScope = (value, scope) => value?.workspace === scope.workspace && value.contextKey === scope.contextKey
let importing = false

class ImportError extends Error {}

function requireValue(condition, reason) {
  if (!condition) throw new ImportError(reason)
}

function validText(value, max) {
  return typeof value === 'string' && value.trim() && value.length <= max && !UNSAFE.test(value)
}

function validPath(dir, { workspace, contextKey }) {
  return validText(workspace, 4096) && validText(contextKey, 4096) && validText(dir, 4096)
    && workspace.startsWith('/') && !workspace.split('/').slice(1).some(part => !part || part === '.' || part === '..')
    && !/[\\%?#:]/u.test(dir) && (dir === workspace || (dir.startsWith(`${workspace}/`)
      && dir.slice(workspace.length + 1).split('/').every(part => part && !/^[.~]/u.test(part) && part.trim() === part
        && !/^(?:id_rsa|id_ed25519|authorized_keys)$/iu.test(part))))
}

function field(value, max, optional = false) {
  if (optional && (value === undefined || value === '')) return ''
  requireValue(validText(value, max) && !/[<>]/u.test(value), 'frame.json 的名称、说明或槽位文字无效。')
  return value.trim()
}

function manifest(raw) {
  let data
  try { data = JSON.parse(raw.replace(/^\ufeff/u, '')) } catch { throw new ImportError('frame.json 不是有效的 JSON。') }
  requireValue(record(data) && typeof data.id === 'string' && ID.test(data.id) && data.id !== 'dsh', 'frame.json 的画框 ID 无效或已保留。')
  requireValue(Array.isArray(data.size) && data.size.length === 2 && data.size.every(n => Number.isInteger(n) && n >= 200 && n <= 4000),
    'frame.json 的 size 应为 [宽, 高]，各为 200–4000 的整数。')
  const name = field(data.name, 30)
  const description = field(data.desc, 300, true)
  const [width, height] = data.size
  const css = data.css === undefined ? [] : typeof data.css === 'string' ? [data.css] : data.css
  const fileName = file => validText(file, 80) && /^[\w-][\w.-]*$/u.test(file)
  requireValue(Array.isArray(css) && css.length <= 8 && css.every(file => fileName(file) && /\.css$/iu.test(file)),
    'frame.json 只能引用最多 8 个同目录 CSS 文件。')
  const files = new Set(css)
  const ids = new Set()
  requireValue(Array.isArray(data.frames) && data.frames.length >= 1 && data.frames.length <= 8, 'frame.json 需要 1–8 个画框位置。')
  const positions = data.frames.map(position => {
    requireValue(record(position) && typeof position.id === 'string' && ID.test(position.id) && !ids.has(position.id)
      && fileName(position.file) && /\.html?$/iu.test(position.file), '画框位置 ID 无效、重复或未引用同目录 HTML 文件。')
    ids.add(position.id)
    files.add(position.file)
    requireValue(record(position.slots) && Object.hasOwn(position.slots, 'main')
      && Object.keys(position.slots).every(key => /^[a-z][a-z0-9-]{0,30}$/u.test(key)), '每个画框位置都需要有效的 slots.main。')
    for (const value of Object.values(position.slots)) field(value, 200, true)
    return field(position.name, 30)
  })
  return { files, frame: { id: `personal-${data.id}`, name, title: name, description, width, height, size: { width, height }, positions, version: '本机导入' } }
}

function appendFrame(raw, scope, frame) {
  let data = { kind: KIND, version: 1, scope, frames: [] }
  const invalid = '个人画框库无效或与当前工作区不匹配。'
  if (raw !== null) {
    try { data = JSON.parse(raw) } catch { throw new ImportError(invalid) }
    requireValue(record(data) && Object.keys(data).length === 4 && data.kind === KIND && data.version === 1
      && sameScope(data.scope, scope) && Object.keys(data.scope).length === 2 && Array.isArray(data.frames), invalid)
  }
  requireValue(data.frames.length < 500, '个人画框库已达到 500 个画框的上限。')
  const ids = new Set()
  const normalized = value => value.trim().normalize('NFKC').toLowerCase()
  for (const item of data.frames) {
    const title = item?.title ?? item?.name
    const size = item?.size ?? item
    const dimensions = Array.isArray(size) ? size : [size?.width ?? size?.w, size?.height ?? size?.h]
    requireValue(record(item) && !item.builtIn && validText(item.id, 128) && /^[\w.:-]+$/u.test(item.id) && !ids.has(item.id)
      && validText(title, 120) && dimensions.length === 2 && dimensions.every(n => Number.isInteger(n) && n >= 64 && n <= 8000), invalid)
    ids.add(item.id)
    requireValue(item.id !== frame.id && item.id !== frame.id.slice('personal-'.length) && normalized(title) !== normalized(frame.name),
      '个人画框库已有同名或相同 ID 的画框，不会覆盖。')
  }
  data.frames.push(frame)
  const content = JSON.stringify(data)
  requireValue(bytes(content) <= MAX_LIBRARY, '导入后个人画框库将超过 512 KiB。')
  return content
}

function confirmFrame(doc, dialog, dir, frame, signal) {
  const node = (tag, text) => {
    const el = doc.createElement(tag)
    el.textContent = text
    return el
  }
  dialog.className = 'browser-import-frame'
  dialog.setAttribute('aria-label', '导入个人画框')
  const style = node('style', `
    .browser-import-frame { box-sizing:border-box;width:min(100% - 24px,480px);max-height:90vh;max-height:min(90dvh,700px);padding:16px;border:1px solid var(--line);border-radius:16px;background:var(--surface);color:var(--text);font:inherit;box-shadow:var(--shadow);overflow-wrap:anywhere }
    .browser-import-frame[open] { display:grid;grid-template-rows:auto minmax(0,1fr) auto;gap:12px }
    .browser-import-frame::backdrop { background:rgba(8,12,17,.66) }
    .browser-import-frame h2 { margin:0;font-size:17px }
    .browser-import-frame section { min-width:0;overflow:auto;overscroll-behavior:contain }
    .browser-import-frame p { margin:0 0 8px;line-height:1.55 }
    .browser-import-frame dl { margin:0;padding:10px 12px;border-radius:10px;background:var(--surface-muted) }
    .browser-import-frame dt,.browser-import-frame small { color:var(--text-muted);font-size:12px }
    .browser-import-frame dd { margin:0;font-size:14px;unicode-bidi:plaintext }
    .browser-import-frame dd + dt { margin-top:8px }
    .browser-import-frame footer { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px }
    .browser-import-frame small { grid-column:1/-1 }
    .browser-import-frame button { min-width:0;min-height:46px;border:1px solid var(--line);background:transparent;border-radius:10px;color:inherit;font:inherit;font-weight:650;cursor:pointer }
    .browser-import-frame button:last-child { border-color:var(--accent);background:var(--accent);color:var(--on-accent) }
  `)
  const details = doc.createElement('section')
  const list = doc.createElement('dl')
  for (const [label, value] of [['画框名称', frame.name], ['画布尺寸', `${frame.width} × ${frame.height} px`],
    ['包含位置', frame.positions.join('、')], ['说明', frame.description], ['来源目录', dir]]) {
    if (value) list.append(node('dt', label), node('dd', value))
  }
  details.append(node('p', '仅将名称、说明、尺寸和位置名添加到本工作区的个人画框库。不导入页面、样式或图片，不执行脚本。'), list)
  const footer = doc.createElement('footer')
  const cancel = node('button', '取消')
  const confirm = node('button', '确认导入')
  cancel.type = confirm.type = 'button'
  cancel.autofocus = true
  footer.append(node('small', '35 秒内未确认将自动取消。'), cancel, confirm)
  dialog.append(style, node('h2', '导入个人画框？'), details, footer)
  doc.body.append(dialog)
  return new Promise(resolve => {
    const deadline = Date.now() + MAX_WAIT
    let done = false
    const finish = status => {
      if (done) return
      done = true
      clearTimeout(timeout)
      signal.removeEventListener('abort', decline)
      if (dialog.open) dialog.close()
      dialog.remove()
      resolve(status)
    }
    const decline = () => finish('cancel')
    const timeout = setTimeout(() => finish('timeout'), MAX_WAIT)
    signal.addEventListener('abort', decline, { once: true })
    dialog.addEventListener('cancel', decline)
    dialog.addEventListener('close', decline)
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape' || event.key === 'Tab') event.stopPropagation()
    })
    cancel.addEventListener('click', decline)
    confirm.addEventListener('click', event => {
      if (!event.isTrusted || !dialog.open || !dialog.isConnected || signal.aborted) return
      finish(Date.now() < deadline ? 'confirm' : 'timeout')
    })
    try { dialog.showModal() } catch { finish('unavailable') }
  })
}

export async function importFrame(dir, api) {
  const doc = globalThis.document
  const bridge = api?.context?.aicode
  const fs = bridge?.fs
  if (!doc?.body?.append || !doc.createElement || typeof bridge?.context !== 'function'
    || !['stat', 'read', 'mkdir', 'write'].every(method => typeof fs?.[method] === 'function')
    || typeof globalThis.crypto?.subtle?.digest !== 'function') return null
  const dialog = doc.createElement('dialog')
  if (typeof dialog.showModal !== 'function' || typeof dialog.close !== 'function') return null
  const { workspace, contextKey } = api.context
  const scope = { workspace, contextKey }
  if (!validPath(dir, scope)) return { text: '导入失败：只支持当前工作区内的本地绝对目录，未写入画框。' }
  if (importing) return { text: '已有画框导入正在进行，请稍后再试。' }
  importing = true
  const controller = new AbortController()
  const stop = () => controller.abort()
  const aborted = new Promise(resolve => controller.signal.addEventListener('abort', () => resolve(), { once: true }))
  const deadline = Date.now() + MAX_REQUEST
  const timer = setTimeout(stop, MAX_REQUEST)
  const win = doc.defaultView ?? globalThis.window
  api.signal?.addEventListener('abort', stop, { once: true })
  win?.addEventListener('pagehide', stop, { once: true })
  let requested = false
  function check() {
    requireValue(!controller.signal.aborted && !api.signal?.aborted && Date.now() < deadline, '请求已取消或超时。')
    requireValue(sameScope(api.context, scope), '工作区已切换。')
  }
  async function call(operation) {
    check()
    const value = await Promise.race([operation(), aborted])
    check()
    if (value === false || value?.ok === false || value?.success === false || value?.denied || value?.truncated || value?.error !== undefined) throw new Error()
    return value
  }
  async function checkpoint() {
    requireValue(sameScope(await call(() => bridge.context()), scope), '工作区已切换。')
  }
  async function stat(path, limit, optional = false) {
    const info = await call(() => fs.stat(path, { contextKey }))
    const message = path.startsWith('data://') ? '个人画框库文件状态或大小无效。' : '请检查目录、frame.json 及引用文件是否存在、大小合规且不是链接。'
    requireValue(record(info) && !info.isSymlink && !info.isSymbolicLink, message)
    if (optional && info.exists === false) return null
    requireValue(info.exists === true && (limit === undefined ? info.isDir === true
      : info.isDir === false && info.isFile !== false && Number.isSafeInteger(info.size) && info.size > 0 && info.size <= limit), message)
    return info
  }
  async function read(path, limit, optional = false) {
    const info = await stat(path, limit, optional)
    if (!info) return null
    const value = await call(() => fs.read(path, { contextKey, encoding: 'utf8', maxBytes: limit }))
    const text = typeof value === 'string' ? value : value?.content
    requireValue(typeof text === 'string' && text.length <= limit && bytes(text) === info.size, '读取内容不完整或文件已变化。')
    return text
  }
  try {
    await checkpoint()
    await stat(dir)
    const source = `${dir}/frame.json`
    const raw = await read(source, MAX_MANIFEST)
    const { files, frame } = manifest(raw)
    const checkFiles = async () => {
      for (const file of files) await stat(`${dir}/${file}`, MAX_LIBRARY)
    }
    await checkFiles()
    const input = new TextEncoder().encode(JSON.stringify([workspace, contextKey]))
    const digest = new Uint8Array(await call(() => globalThis.crypto.subtle.digest('SHA-256', input)))
    requireValue(digest.length === 32, '无法确认私有画框库位置。')
    const target = `${LIBRARY}/${Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')}.json`
    const before = await read(target, MAX_LIBRARY, true)
    const content = appendFrame(before, scope, frame)
    await checkpoint()
    const decision = await confirmFrame(doc, dialog, dir, frame, controller.signal)
    if (decision === 'unavailable') return { text: '已核验画框目录，但无法打开用户确认窗口，未写入画框。' }
    if (decision === 'timeout') return { text: '画框导入已取消：35 秒内未确认，未写入画框。' }
    if (decision !== 'confirm') return { text: '画框导入已取消，未写入画框。' }
    await checkpoint()
    requireValue(await read(source, MAX_MANIFEST) === raw, 'frame.json 已变化，请重新确认。')
    await checkFiles()
    if (before === null) await call(() => fs.mkdir(LIBRARY, { contextKey }))
    requireValue(await read(target, MAX_LIBRARY, true) === before, '个人画框库已变化，请重新确认。')
    await checkpoint()
    await call(() => {
      requested = true
      return fs.write(target, content, { contextKey })
    })
    requireValue(await read(target, MAX_LIBRARY) === content, '保存结果与预期不一致。')
    await checkpoint()
    return { saved: true, text: `已确认并保存个人画框「${frame.name}」（${frame.width} × ${frame.height}，${frame.positions.length} 个位置）。仅导入画框信息，不含 HTML、CSS、图片或可运行的外壳。` }
  } catch (error) {
    if (requested) return { text: '已发出画框保存请求，但无法核实结果。请在原工作区的个人画框库中检查后再试。' }
    return { text: `画框导入失败：${error instanceof ImportError ? error.message : '无法核验目录或个人画框库。'}未写入画框。` }
  } finally {
    clearTimeout(timer)
    win?.removeEventListener('pagehide', stop)
    api.signal?.removeEventListener('abort', stop)
    importing = false
  }
}
