import { assertImageDimensions, IMAGE_ACCEPT, MAX_IMAGE_BYTES, MAX_REFERENCES, readLocalImage } from './image-file.mjs'

const STYLE_ID = 'aicode-references-ui-styles'

const CSS = `
.references-ui, .references-ui * { box-sizing: border-box; min-width: 0; }
.references-ui {
  --ref-bg: var(--bg, #0d111a);
  --ref-raised: var(--bg-raised, #131a26);
  --ref-surface: var(--surface, #182131);
  --ref-surface-strong: var(--surface-strong, #202c40);
  --ref-surface-muted: var(--surface-muted, #111925);
  --ref-ink: var(--text, #edf3ff);
  --ref-muted: var(--text-muted, #9caac2);
  --ref-subtle: var(--text-subtle, #71809a);
  --ref-border: var(--line, #2d3b52);
  --ref-border-strong: var(--line-strong, #435571);
  --ref-accent: var(--accent, #78a9ff);
  --ref-accent-strong: var(--accent-strong, #4d83ed);
  --ref-accent-soft: var(--accent-soft, rgba(120, 169, 255, .14));
  --ref-on-accent: var(--on-accent, #071323);
  --ref-focus: var(--focus, #b9d3ff);
  --ref-success: var(--success, #63d6a0);
  --ref-success-soft: var(--success-soft, rgba(99, 214, 160, .13));
  --ref-warning: var(--warning, #f0bd69);
  --ref-warning-soft: var(--warning-soft, rgba(240, 189, 105, .13));
  --ref-danger: var(--danger, #ff8293);
  --ref-danger-soft: var(--danger-soft, rgba(255, 130, 147, .13));
  width: 100%;
  min-width: 0;
  color: var(--ref-ink);
  background: var(--ref-bg);
  font: var(--ds-body,13px)/1.5 var(--font,system-ui,sans-serif);
  overflow-wrap: anywhere;
}
.references-ui [hidden] { display: none !important; }
.references-ui button, .references-ui input { font: inherit; }
.references-ui :focus-visible { outline: 2px solid var(--ref-focus); outline-offset: 2px; }
.references-ui__shell { display: grid; grid-template-columns: minmax(0,1fr); gap: var(--ds-gap,8px); width: 100%; max-width: 920px; margin: 0 auto; padding: var(--ds-pad,12px); }
.references-ui__header, .references-ui__import-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.references-ui__title, .references-ui__import-title { margin: 0; font-size: 14px; line-height: 1.4; }
.references-ui__intro, .references-ui__count, .references-ui__picker-note, .references-ui__paste-note { margin: 0; color: var(--ref-muted); font-size: 12px; }
.references-ui__count { flex: none; font-variant-numeric: tabular-nums; }
.references-ui__import { display: grid; gap: 7px; padding-bottom: 9px; border-bottom: 1px solid var(--ref-border); }
.references-ui__import-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.references-ui__import-actions .references-ui__button { flex: 1 1 112px; }
.references-ui .references-ui__button { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 7px 9px; border: 1px solid var(--ref-border); border-radius: 8px; background: var(--ref-surface); color: var(--ref-ink); font-weight: 600; line-height: 1.4; text-align: center; overflow-wrap: anywhere; cursor: pointer; }
.references-ui .references-ui__button--primary { border-color: var(--ref-accent); background: var(--ref-accent); color: var(--ref-on-accent); }
.references-ui .references-ui__button--danger { color: var(--ref-danger); background: transparent; }
.references-ui .references-ui__button:disabled, .references-ui [aria-disabled="true"] { opacity: .5; cursor: not-allowed; }
.references-ui button:not(:disabled):active { opacity: .75; }
.references-ui__file-label { display: inline-flex; align-items: center; min-height: 44px; color: var(--ref-accent); font-weight: 650; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.references-ui__file-label:focus-within { outline: 3px solid var(--ref-accent); outline-offset: 2px; border-radius: 3px; }
.references-ui__paste-target { display: flex; justify-content: center; font-size: 12px; align-items: center; width: 100%; min-width: 0; min-height: 44px; padding: 10px 12px; border: 1px dashed var(--ref-border-strong); border-radius: 9px; color: var(--ref-muted); background: var(--ref-surface-muted); overflow-wrap: anywhere; white-space: pre-wrap; cursor: text; }
.references-ui__paste-target:focus-visible { outline: 3px solid var(--ref-accent); outline-offset: 2px; }
.references-ui__paste-target:empty::before { content: attr(data-placeholder); }
.references-ui__file-input { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.references-ui__upload:empty, .references-ui__status:empty { display: none; }
.references-ui__upload { display: grid; gap: 8px; min-width: 0; padding-top: 3px; }
.references-ui__upload-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; }
.references-ui__upload-name { min-width: 0; margin: 0; overflow-wrap: anywhere; font-size: 12px; }
.references-ui__progress { width: 100%; height: 8px; accent-color: var(--ref-accent); }
.references-ui__status { min-height: 20px; margin: 0; color: var(--ref-muted); font-size: 12px; overflow-wrap: anywhere; }
.references-ui__status[data-kind="error"] { color: var(--ref-danger); }
.references-ui__status[data-kind="success"] { color: var(--ref-success); }
.references-ui__list { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,345px),1fr)); gap: var(--ds-gap,8px); min-width: 0; margin: 0; padding: 0; list-style: none; }
.references-ui__card { display: grid; grid-template-columns: minmax(66px,26%) minmax(0,1fr); gap: 8px; padding: 10px; border: 1px solid var(--ref-border); border-radius: var(--ds-corner,10px); background: var(--ref-surface); }
.references-ui__preview { display: grid; place-items: center; width: 100%; height: 96px; padding: 0; border: 1px solid var(--ref-border); border-radius: 9px; background: var(--ref-surface-muted); color: var(--ref-muted); font-size: 12px; text-align: center; }
.references-ui button.references-ui__preview { cursor: zoom-in; }
.references-ui__preview img { display: block; border-radius: 8px; width: 100%; height: 100%; object-fit: contain; }
.references-ui__expanded { grid-column: 1 / -1; display: grid; gap: 8px; min-width: 0; margin: 0; }
.references-ui__expanded img { display: block; width: 100%; max-height: 65vh; object-fit: contain; border-radius: 9px; background: var(--ref-surface-muted); }
.references-ui__expanded figcaption { min-width: 0; color: var(--ref-muted); font-size: 12px; overflow-wrap: anywhere; }
.references-ui__body { min-width: 0; }
.references-ui__name { margin: 0; overflow-wrap: anywhere; font-size: 14px; line-height: 1.35; font-weight: 700; }
.references-ui__meta { display: flex; flex-wrap: wrap; gap: 3px 10px; margin: 4px 0 0; }
.references-ui__meta-group { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 5px; }
.references-ui__meta-label { display: block; color: var(--ref-subtle); font-size: 11px; line-height: 1.35; }
.references-ui__meta-value { display: block; min-width: 0; overflow-wrap: anywhere; font-size: 12px; line-height: 1.4; }
.references-ui__color-value { display: inline-flex; align-items: center; gap: 5px; min-width: 0; }
.references-ui__swatch { flex: 0 0 auto; width: 13px; height: 13px; border: 1px solid var(--ref-border-strong); border-radius: 50%; }
.references-ui__actions { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1.3fr .85fr; gap: 6px; align-self: end; }
.references-ui .references-ui__actions .references-ui__button { padding-inline: 4px; }
.references-ui__empty, .references-ui__state { grid-column: 1/-1; display: grid; justify-items: start; gap: 5px; padding-block: 6px; }
.references-ui__empty-title, .references-ui__state-title { margin: 0; font-size: 14px; }
.references-ui__empty-copy, .references-ui__state-copy { margin: 0; color: var(--ref-muted); font-size: 12px; }
.references-ui__error { color: var(--ref-danger); }
.references-ui__drafted { grid-column: 1 / -1; margin: 0; color: var(--ref-success); font-size: 12px; }
.references-ui__live { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@media (max-width: 360px) {
  .references-ui__shell { padding: 10px; }
  .references-ui__card { padding: 8px; }
}
`

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function textValue(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim()
  if (isRecord(value)) return textValue(value.name ?? value.title ?? value.label ?? value.identifier ?? value.url)
  return ''
}

function finitePositive(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0
}

function formatBytes(value) {
  const bytes = finitePositive(value)
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function safeImageUrl(value) {
  if (typeof value !== 'string') return ''
  const url = value.trim()
  if (!url || url.length > 2_000_000) return ''
  if (/^blob:/i.test(url)) return url
  if (/^data:image\/(?:png|jpeg|webp);base64,[a-z\d+/]+=*$/i.test(url)) return url
  return ''
}

function normalizeReference(item, index) {
  if (!isRecord(item)) return null
  const dimensions = isRecord(item.dimensions) ? item.dimensions : isRecord(item.size) ? item.size : {}
  const width = finitePositive(item.width ?? dimensions.width)
  const height = finitePositive(item.height ?? dimensions.height)
  const file = item.file && typeof item.file === 'object' ? item.file : null
  const source = textValue(item.source ?? item.origin ?? item.filename ?? file?.name) || '未提供'
  const rawColor = textValue(item.dominantColor ?? item.primaryColor ?? item.color ?? (Array.isArray(item.palette) ? item.palette[0] : ''))
  const color = /^#[\da-f]{3}(?:[\da-f]{3})?(?:[\da-f]{2})?$/i.test(rawColor) ? rawColor : rawColor
  const license = textValue(item.license ?? item.licence ?? item.licenseName) || '未声明'
  const preview = item.previewUrl ?? item.thumbnailUrl ?? item.imageUrl ?? item.preview ?? item.thumbnail
  const sizeBytes = finitePositive(item.sizeBytes ?? item.bytes ?? file?.size)
  return {
    id: textValue(item.id) || `reference-${index + 1}`,
    name: textValue(item.name ?? item.title ?? file?.name) || '未命名参考图',
    source,
    width,
    height,
    sizeBytes,
    color,
    license,
    previewUrl: safeImageUrl(preview),
    raw: item,
  }
}

function makeElement(doc, tag, className = '', text = undefined) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function appendStyle(doc, root) {
  const shadowRoot = root?.host && root.ownerDocument === doc ? root : null
  if (shadowRoot) {
    if (shadowRoot.querySelector?.(`#${STYLE_ID}`)) return
  } else if (doc.getElementById?.(STYLE_ID)) return
  const style = makeElement(doc, 'style')
  style.id = STYLE_ID
  style.textContent = CSS
  if (shadowRoot) shadowRoot.append(style)
  else (doc.head || doc.documentElement).append(style)
}

function resolveCallback(context, names) {
  for (const name of names) {
    if (typeof context[name] === 'function') return context[name].bind(context)
    if (isRecord(context.callbacks) && typeof context.callbacks[name] === 'function') return context.callbacks[name].bind(context.callbacks)
  }
  return null
}

function snapshotFrom(context, value = undefined) {
  let candidate = value === undefined ? context : value
  if (value === undefined && typeof context.getReferences === 'function') {
    try { candidate = context.getReferences() } catch { return { status: 'error', error: true, items: [] } }
  }
  if (Array.isArray(candidate)) return { status: 'ready', error: false, items: candidate }
  if (!isRecord(candidate)) return { status: 'ready', error: false, items: [] }
  const items = Array.isArray(candidate.references)
    ? candidate.references
    : Array.isArray(candidate.items)
      ? candidate.items
      : Array.isArray(candidate.assets)
        ? candidate.assets
        : []
  const status = candidate.status === 'loading' || candidate.loading === true
    ? 'loading'
    : candidate.status === 'error' || candidate.error
      ? 'error'
      : 'ready'
  return { status, error: candidate.error, items }
}

function createObjectUrl(doc, file) {
  const urlApi = doc.defaultView?.URL || globalThis.URL
  if (!urlApi || typeof urlApi.createObjectURL !== 'function') return ''
  try { return urlApi.createObjectURL(file) } catch { return '' }
}

function inspectImage(doc, url, signal) {
  return new Promise((resolve) => {
    if (!url) return resolve({ valid: false })
    const image = doc.createElement('img')
    let settled = false
    const abort = () => finish({ valid: false })
    const timer = setTimeout(() => finish({ valid: false }), 10000)
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', abort)
      image.onload = image.onerror = null
      resolve(result)
    }
    signal?.addEventListener?.('abort', abort, { once: true })
    if (signal?.aborted) return abort()
    image.onload = () => {
      const width = finitePositive(image.naturalWidth || image.width)
      const height = finitePositive(image.naturalHeight || image.height)
      let color = ''
      try {
        const canvas = doc.createElement('canvas')
        canvas.width = 16
        canvas.height = 16
        const canvasContext = canvas.getContext('2d', { willReadFrequently: true })
        canvasContext?.drawImage(image, 0, 0, 16, 16)
        const pixels = canvasContext?.getImageData(0, 0, 16, 16).data
        if (pixels) {
          const buckets = new Map()
          for (let offset = 0; offset < pixels.length; offset += 4) {
            if (pixels[offset + 3] < 32) continue
            const channels = [pixels[offset], pixels[offset + 1], pixels[offset + 2]].map((part) => (part >> 4) * 16 + 8)
            const key = channels.map((part) => part.toString(16).padStart(2, '0')).join('')
            buckets.set(key, (buckets.get(key) || 0) + 1)
          }
          const primary = [...buckets].sort((left, right) => right[1] - left[1])[0]?.[0]
          if (primary) color = `#${primary}`
        }
      } catch {}
      finish({ valid: width > 0 && height > 0, width, height, color })
    }
    image.onerror = () => finish({ valid: false })
    try { image.src = url } catch { finish({}) }
  })
}

function isFileLike(value) {
  return value && typeof value === 'object' && typeof value.name === 'string' && Number.isFinite(Number(value.size)) && typeof value.type === 'string'
}

function errorMessage(error, fallback = '导入未完成，请检查图片后重试。') {
  return typeof error?.message === 'string' && error.message.length <= 180 && /[\u3400-\u9fff]/u.test(error.message) ? error.message : fallback
}

export function mount(root, context = {}) {
  const host = typeof root === 'string' ? globalThis.document?.querySelector(root) : root
  if (!host || typeof host.appendChild !== 'function' || !host.ownerDocument) throw new TypeError('references-ui mount 需要 DOM 容器')
  const options = isRecord(context) ? context : {}
  const doc = host.ownerDocument
  appendStyle(doc, host)

  const maxValue = Number(options.maxImageBytes)
  const maxImageBytes = Number.isFinite(maxValue) && maxValue > 0 ? Math.min(MAX_IMAGE_BYTES, Math.floor(maxValue)) : MAX_IMAGE_BYTES
  const picker = resolveCallback(options, ['onPickImage', 'pickImage'])
  const pasteCallback = resolveCallback(options, ['onPasteImage', 'pasteImage'])
  const importCallback = resolveCallback(options, ['onImportImage', 'importImage'])
  const removeCallback = resolveCallback(options, ['onRemoveReference', 'removeReference'])
  const addCallback = resolveCallback(options, ['onAddToDesign', 'addToDesign'])
  const retryCallback = resolveCallback(options, ['onRetry', 'retry'])
  const state = {
    snapshot: snapshotFrom(options),
    localItems: [],
    upload: null,
    statusText: '',
    statusKind: 'info',
    actionBusy: '',
    previewId: '',
    drafted: new Set(),
    pickerBusy: false,
    disposed: false,
    unsubscribe: null,
    activeJob: null,
    objectUrls: new Set(),
  }

  const panel = makeElement(doc, 'section', 'references-ui')
  panel.setAttribute('aria-label', textValue(options.label) || '参考图面板')
  panel.tabIndex = 0
  const shell = makeElement(doc, 'div', 'references-ui__shell')
  const header = makeElement(doc, 'header', 'references-ui__header')
  const heading = makeElement(doc, 'div', 'references-ui__heading')
  heading.append(makeElement(doc, 'h2', 'references-ui__title', textValue(options.title) || '本次参考图'))
  const count = makeElement(doc, 'p', 'references-ui__count')
  count.setAttribute('aria-live', 'polite')
  header.append(heading, count)

  const importSection = makeElement(doc, 'section', 'references-ui__import')
  importSection.setAttribute('aria-label', '添加参考图片')
  const importHead = makeElement(doc, 'div', 'references-ui__import-head')
  importHead.append(makeElement(doc, 'h2', 'references-ui__import-title', '添加图片'))
  const pickerNote = makeElement(doc, 'p', 'references-ui__picker-note', `PNG、JPEG、静态 WebP · 单张最多 ${formatBytes(maxImageBytes)} · 每边最多 4096 像素`)
  const importActions = makeElement(doc, 'div', 'references-ui__import-actions')
  const pickerButton = makeElement(doc, 'button', 'references-ui__button references-ui__button--primary', picker ? '从宿主选择' : '选择本地图片')
  pickerButton.type = 'button'
  pickerButton.addEventListener('click', async () => {
    if (state.disposed || options.disabled || state.activeJob || state.actionBusy || state.pickerBusy) return
    if (!picker) {
      fileInput?.click?.()
      return
    }
    state.pickerBusy = true
    render()
    try {
      const selected = await picker({ accept: IMAGE_ACCEPT, multiple: options.multiple === true, maxBytes: maxImageBytes })
      if (!state.disposed && selected) void handleFiles(selected, 'host-picker')
    } catch {
      if (!state.disposed) setStatus(errorMessage(), 'error')
    } finally {
      state.pickerBusy = false
      render()
    }
  })
  const pasteButton = makeElement(doc, 'button', 'references-ui__button', '粘贴图片')
  pasteButton.type = 'button'
  pasteButton.hidden = !pasteCallback
  pasteButton.disabled = Boolean(options.disabled || !pasteCallback)
  pasteButton.setAttribute('aria-label', '粘贴图片')
  pasteButton.addEventListener('click', async () => {
    if (state.disposed || !pasteCallback || options.disabled || state.activeJob || state.actionBusy || state.pickerBusy) return
    state.pickerBusy = true
    render()
    try {
      const result = await pasteCallback({ maxBytes: maxImageBytes })
      if (state.disposed) return
      if (result) await handleFiles(result, 'host-paste')
      else setStatus('剪贴板中没有图片。', 'info')
    } catch {
      if (!state.disposed) setStatus(errorMessage(), 'error')
    } finally {
      state.pickerBusy = false
      render()
    }
  })
  const fileLabel = makeElement(doc, 'label', 'references-ui__file-label', '选择本机图片')
  fileLabel.hidden = !picker
  const fileInput = makeElement(doc, 'input', 'references-ui__file-input')
  fileInput.type = 'file'
  fileInput.disabled = Boolean(options.disabled)
  fileInput.accept = IMAGE_ACCEPT
  fileInput.multiple = options.multiple === true
  fileInput.setAttribute('aria-label', '选择本机图片')
  fileInput.addEventListener('change', () => {
    const files = Array.from(fileInput.files || [])
    fileInput.value = ''
    void handleFiles(files, 'html-file-input')
  })
  if (picker) fileLabel.append(fileInput)
  else fileInput.hidden = true
  const pasteTarget = makeElement(doc, 'div', 'references-ui__paste-target')
  pasteTarget.tabIndex = options.disabled ? -1 : 0
  pasteTarget.setAttribute('role', 'button')
  pasteTarget.setAttribute('aria-label', '点此聚焦后粘贴图片；不会读取或保留剪贴板文字')
  pasteTarget.setAttribute('data-placeholder', '点此聚焦，再粘贴图片（不保存文字）')
  pasteTarget.setAttribute('spellcheck', 'false')
  pasteTarget.addEventListener('beforeinput', (event) => {
    event.preventDefault?.()
    if (!state.disposed && !options.disabled && event.inputType !== 'insertFromPaste') setStatus('此处只接收粘贴图片，文字不会保存。', 'info')
  })
  function focusPaste() {
    if (pasteTarget.tabIndex < 0) return
    pasteTarget.focus?.()
    setStatus('请使用系统粘贴或 Ctrl / ⌘ + V。没有粘贴选项时，请直接选图。')
  }
  pasteTarget.addEventListener('click', focusPaste)
  pasteTarget.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      focusPaste()
    }
  })
  const pasteNote = makeElement(doc, 'p', 'references-ui__paste-note', textValue(options.designUseHint) || (addCallback ? '图片只在此预览，确认后点“加入设计”。' : '当前仅能预览，未接入加入设计功能。'))
  importActions.append(pickerButton, pasteButton, fileLabel)
  importSection.append(importHead, importActions, pickerNote, pasteTarget, pasteNote)
  if (!picker) importSection.append(fileInput)

  const uploadRegion = makeElement(doc, 'div', 'references-ui__upload')
  const status = makeElement(doc, 'p', 'references-ui__status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  const list = makeElement(doc, 'ul', 'references-ui__list')
  const live = makeElement(doc, 'span', 'references-ui__live')
  live.setAttribute('aria-live', 'polite')
  shell.append(importSection, uploadRegion, status, header, list, live)
  panel.append(shell)
  host.appendChild(panel)

  function allItems() {
    const seen = new Set()
    const items = [...state.snapshot.items, ...state.localItems]
    return items.map(normalizeReference).filter(Boolean).filter((item) => {
      if (seen.has(item.id)) return false
      seen.add(item.id)
      return true
    })
  }

  function setStatus(message, kind = 'info') {
    state.statusText = message
    state.statusKind = kind
    if (!state.disposed) render()
  }

  function appendMetadata(container, label, value, colorValue = false) {
    const group = makeElement(doc, 'div', 'references-ui__meta-group')
    group.append(makeElement(doc, 'span', 'references-ui__meta-label', label))
    const valueNode = makeElement(doc, 'span', colorValue ? 'references-ui__meta-value references-ui__color-value' : 'references-ui__meta-value')
    if (colorValue && value && /^#[\da-f]{3}(?:[\da-f]{3})?(?:[\da-f]{2})?$/i.test(value)) {
      const swatch = makeElement(doc, 'span', 'references-ui__swatch')
      swatch.style.backgroundColor = value
      swatch.setAttribute('aria-hidden', 'true')
      valueNode.append(swatch)
    }
    valueNode.append(doc.createTextNode(value || '未提供'))
    group.append(valueNode)
    container.append(group)
  }

  function makeCard(item, index) {
    const entry = makeElement(doc, 'li', 'references-ui__card')
    const preview = makeElement(doc, item.previewUrl ? 'button' : 'div', 'references-ui__preview')
    preview.setAttribute('aria-label', item.previewUrl ? `${item.name} 预览` : `${item.name} 无预览`)
    if (item.previewUrl) {
      preview.type = 'button'
      preview.setAttribute('aria-expanded', String(state.previewId === item.id))
      preview.addEventListener('click', () => togglePreview(item.id, index, true))
      const image = makeElement(doc, 'img')
      image.alt = ''
      image.loading = 'lazy'
      image.referrerPolicy = 'no-referrer'
      image.src = item.previewUrl
      image.addEventListener('error', () => {
        image.remove()
        preview.textContent = '无预览'
      }, { once: true })
      preview.append(image)
    } else preview.textContent = '无预览'

    const body = makeElement(doc, 'div', 'references-ui__body')
    body.append(makeElement(doc, 'h3', 'references-ui__name', item.name))
    const meta = makeElement(doc, 'div', 'references-ui__meta')
    const dimensions = item.width && item.height ? `${item.width} × ${item.height} px` : '未提供'
    const bytes = formatBytes(item.sizeBytes) || '未提供'
    appendMetadata(meta, '来源', item.source)
    appendMetadata(meta, '尺寸', item.sizeBytes ? `${dimensions} / ${bytes}` : dimensions)
    appendMetadata(meta, '主色', item.color || '未提供', true)
    appendMetadata(meta, '许可', item.license)
    body.append(meta)

    const actions = makeElement(doc, 'div', 'references-ui__actions')
    const previewButton = makeElement(doc, 'button', 'references-ui__button', state.previewId === item.id ? '收起预览' : '预览')
    previewButton.type = 'button'
    previewButton.disabled = !item.previewUrl
    previewButton.setAttribute('aria-label', `预览${item.name}`)
    previewButton.setAttribute('aria-expanded', String(state.previewId === item.id))
    previewButton.addEventListener('click', () => togglePreview(item.id, index))
    const addButton = makeElement(doc, 'button', 'references-ui__button references-ui__button--primary', '加入设计')
    addButton.type = 'button'
    if (state.actionBusy === `add:${item.id}`) addButton.textContent = '加入中…'
    addButton.disabled = Boolean(options.disabled || !addCallback || state.actionBusy || state.activeJob)
    addButton.setAttribute('aria-label', `将${item.name}加入设计`)
    addButton.addEventListener('click', () => void runItemAction(item, 'add'))
    const removeButton = makeElement(doc, 'button', 'references-ui__button references-ui__button--danger', '移除')
    removeButton.type = 'button'
    const canRemoveLocal = state.localItems.some((candidate) => candidate.id === item.id)
    removeButton.disabled = Boolean(options.disabled || (!removeCallback && !canRemoveLocal) || state.actionBusy || state.activeJob)
    removeButton.setAttribute('aria-label', `移除${item.name}`)
    removeButton.addEventListener('click', () => void runItemAction(item, 'remove'))
    actions.append(previewButton, addButton, removeButton)
    entry.append(preview, body, actions)
    if (state.drafted.has(item.id)) entry.append(makeElement(doc, 'p', 'references-ui__drafted', '路径已加入对话草稿，尚未发送。'))
    if (state.previewId === item.id && item.previewUrl) {
      const expanded = makeElement(doc, 'figure', 'references-ui__expanded')
      const image = makeElement(doc, 'img')
      image.alt = item.name
      image.src = item.previewUrl
      expanded.append(image, makeElement(doc, 'figcaption', '', `${item.name} · ${dimensions}`))
      entry.append(expanded)
    }
    entry.dataset.referenceId = item.id
    entry.dataset.referenceIndex = String(index)
    return entry
  }

  function togglePreview(id, index, thumbnail = false) {
    if (state.disposed || !id) return
    state.previewId = state.previewId === id ? '' : id
    render()
    list.children[index]?.querySelector?.(thumbnail ? '.references-ui__preview' : '.references-ui__actions button')?.focus?.({ preventScroll: true })
  }

  function collapsePreview() {
    if (state.disposed || !state.previewId) return false
    const index = allItems().findIndex((item) => item.id === state.previewId)
    togglePreview(state.previewId, index)
    return index >= 0
  }

  function render() {
    if (state.disposed) return
    const items = allItems()
    const importDisabled = Boolean(options.disabled || state.activeJob || state.actionBusy || state.pickerBusy || items.length >= MAX_REFERENCES)
    pickerButton.disabled = importDisabled
    pasteButton.disabled = importDisabled || !pasteCallback
    fileInput.disabled = importDisabled
    panel.setAttribute('aria-busy', String(Boolean(state.activeJob || state.actionBusy || state.pickerBusy)))
    pasteTarget.tabIndex = importDisabled ? -1 : 0
    pasteTarget.setAttribute('aria-disabled', String(importDisabled))
    count.textContent = `${items.length} / ${MAX_REFERENCES} 张`
    status.textContent = options.disabled ? '当前只读，可以查看已有图片。' : state.statusText
    if (items.length >= MAX_REFERENCES && !options.disabled && state.statusKind !== 'error') status.textContent += ' 已达上限，请先移除一张。'
    status.dataset.kind = state.statusKind
    status.setAttribute('aria-live', state.statusKind === 'error' ? 'assertive' : 'polite')
    uploadRegion.replaceChildren()
    if (state.activeJob) {
      const job = state.activeJob
      const row = makeElement(doc, 'div', 'references-ui__upload-row')
      row.append(makeElement(doc, 'p', 'references-ui__upload-name', `${job.name} · ${job.progress}%`))
      const cancel = makeElement(doc, 'button', 'references-ui__button references-ui__button--danger', '取消')
      cancel.type = 'button'
      cancel.setAttribute('aria-label', `取消导入 ${job.name}`)
      cancel.addEventListener('click', cancelUpload)
      row.append(cancel)
      const progress = makeElement(doc, 'progress', 'references-ui__progress')
      progress.max = 100
      progress.value = job.progress
      progress.setAttribute('aria-label', `图片导入进度 ${job.progress}%`)
      uploadRegion.append(row, progress)
    }

    list.replaceChildren()
    if (state.snapshot.status === 'loading') {
      const placeholder = makeElement(doc, 'li', 'references-ui__state')
      placeholder.setAttribute('role', 'status')
      placeholder.append(makeElement(doc, 'h2', 'references-ui__state-title', '正在载入参考素材'), makeElement(doc, 'p', 'references-ui__state-copy', '正在读取当前设计中的图片。'))
      list.append(placeholder)
      return
    }
    if (state.snapshot.status === 'error' && items.length === 0) {
      const errorState = makeElement(doc, 'li', 'references-ui__state references-ui__error')
      errorState.setAttribute('role', 'alert')
      errorState.append(makeElement(doc, 'h2', 'references-ui__state-title', '参考素材载入失败'), makeElement(doc, 'p', 'references-ui__state-copy', '当前素材暂时无法读取。'))
      if (retryCallback) {
        const retry = makeElement(doc, 'button', 'references-ui__button', '重试')
        retry.type = 'button'
        retry.disabled = Boolean(options.disabled)
        retry.addEventListener('click', () => {
          try { retryCallback() } catch { setStatus('重试失败，请稍后再试。', 'error') }
        })
        errorState.append(retry)
      }
      list.append(errorState)
      return
    }
    if (!items.length) {
      const empty = makeElement(doc, 'li', 'references-ui__empty')
      empty.append(makeElement(doc, 'h2', 'references-ui__empty-title', '还没有参考图片'), makeElement(doc, 'p', 'references-ui__empty-copy', textValue(options.description) || '选图后可查看尺寸、主色和许可，未保存的图片会在关闭面板后清空。'))
      list.append(empty)
      return
    }
    items.forEach((item, index) => list.append(makeCard(item, index)))
  }

  async function runItemAction(item, action) {
    if (state.disposed || options.disabled || state.actionBusy || state.activeJob) return
    const isLocal = state.localItems.some((candidate) => candidate.id === item.id)
    const callback = action === 'add' ? addCallback : removeCallback
    if (!callback && !(action === 'remove' && isLocal)) return
    state.actionBusy = `${action}:${item.id}`
    render()
    try {
      const result = callback ? await callback(item.raw) : null
      if (state.disposed) return
      if (action === 'add' && result?.status === 'drafted') state.drafted.add(item.id)
      if (action === 'remove') state.drafted.delete(item.id)
      if (action === 'remove' && state.previewId === item.id) state.previewId = ''
      if (action === 'remove' && isLocal) {
        const original = state.localItems.find((candidate) => candidate.id === item.id)
        state.localItems = state.localItems.filter((candidate) => candidate.id !== item.id)
        releasePreview(original?.ownedPreviewUrl || original?.previewUrl)
      } else if (action === 'remove') {
        state.snapshot.items = state.snapshot.items.filter((candidate) => normalizeReference(candidate)?.id !== item.id)
      }
      const message = action === 'add' ? textValue(result?.message) || '已完成加入设计。' : `已移除“${item.name}”。工作区中已保存的副本不会删除。`
      setStatus(message, 'success')
    } catch (error) {
      if (!state.disposed) setStatus(errorMessage(error, action === 'add' ? '加入设计失败，请稍后重试。' : '移除失败，请稍后重试。'), 'error')
    } finally {
      state.actionBusy = ''
      render()
    }
  }

  function releasePreview(url) {
    if (!url || !state.objectUrls.has(url)) return
    const urlApi = doc.defaultView?.URL || globalThis.URL
    try { urlApi?.revokeObjectURL?.(url) } catch {}
    state.objectUrls.delete(url)
  }

  function cancelUpload() {
    const job = state.activeJob
    if (!job) return
    try { job.controller.abort() } catch {}
    state.activeJob = null
    state.upload = { status: 'canceled', name: job.name }
    state.statusText = `已取消导入“${job.name}”。`
    state.statusKind = 'info'
    render()
  }

  function updateProgress(job, value) {
    if (state.disposed || state.activeJob !== job || job.controller.signal.aborted) return
    const number = Number(value)
    if (!Number.isFinite(number)) return
    job.progress = Math.max(0, Math.min(100, Math.round(number)))
    render()
  }

  function normalizeReturnedItems(result) {
    if (Array.isArray(result)) return result.filter(isRecord)
    if (isRecord(result)) {
      if (Array.isArray(result.items)) return result.items.filter(isRecord)
      if (Array.isArray(result.references)) return result.references.filter(isRecord)
      if (isRecord(result.item)) return [result.item]
      return [result]
    }
    return []
  }

  async function processFile(file, source) {
    if (state.disposed || options.disabled) return
    if (allItems().length >= MAX_REFERENCES) return setStatus(`最多保留 ${MAX_REFERENCES} 张图片，请先移除一张。`, 'error')

    const AbortCtor = doc.defaultView?.AbortController || globalThis.AbortController
    if (typeof AbortCtor !== 'function') return setStatus('当前环境不支持可取消的图片导入。', 'error')
    const job = { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, name: file?.name || '图片', progress: 0, controller: new AbortCtor() }
    state.activeJob = job
    state.statusText = ''
    state.statusKind = 'info'
    render()
    let previewUrl = ''
    try {
      await readLocalImage(file, { maxBytes: maxImageBytes, signal: job.controller.signal, view: doc.defaultView })
      if (job.controller.signal.aborted || state.disposed || state.activeJob !== job) return
      previewUrl = createObjectUrl(doc, file)
      if (!previewUrl) throw new Error('当前设备无法预览本机图片，请换一张图片。')
      state.objectUrls.add(previewUrl)
      const inspected = await inspectImage(doc, previewUrl, job.controller.signal)
      if (job.controller.signal.aborted || state.disposed || state.activeJob !== job) {
        releasePreview(previewUrl)
        return
      }
      if (!inspected.valid) throw new Error('图片无法预览，请换一张完整图片。')
      assertImageDimensions(inspected.width, inspected.height)
      let returned = null
      if (importCallback) {
        returned = await importCallback(file, {
          source,
          signal: job.controller.signal,
          maxBytes: maxImageBytes,
          onProgress: (value) => updateProgress(job, value),
        })
      }
      if (job.controller.signal.aborted || state.disposed || state.activeJob !== job) {
        releasePreview(previewUrl)
        return
      }
      updateProgress(job, 100)
      const returnedItems = normalizeReturnedItems(returned)
      if (returnedItems.length) {
        const mapped = returnedItems.map((item, index) => ({
          ...item,
          id: item.id || `import-${job.id}-${index}`,
          source: item.source || (source === 'clipboard-event' || source === 'host-paste' ? '本机粘贴' : '本机图片'),
          name: item.name || item.title || file.name,
          sizeBytes: item.sizeBytes || file.size,
          width: item.width || inspected.width,
          height: item.height || inspected.height,
          dominantColor: item.dominantColor || item.primaryColor || inspected.color,
          previewUrl: item.previewUrl || item.imageUrl || previewUrl,
          ownedPreviewUrl: previewUrl,
          file,
        }))
        state.localItems.push(...mapped)
      } else {
        state.localItems.push({
          id: `local-${job.id}`,
          name: file.name || '本地参考图片',
          source: source === 'clipboard-event' || source === 'host-paste' ? '本机粘贴' : '本机图片',
          sizeBytes: file.size,
          width: inspected.width,
          height: inspected.height,
          dominantColor: inspected.color,
          license: '未声明',
          previewUrl,
          ownedPreviewUrl: previewUrl,
          file,
        })
      }
      state.activeJob = null
      state.statusText = '图片已导入参考列表。当前仅预览，关闭面板后会清空。'
      state.statusKind = 'success'
      render()
    } catch (error) {
      if (state.activeJob === job && !state.disposed) {
        state.activeJob = null
        releasePreview(previewUrl)
        state.statusText = job.controller.signal.aborted ? `已取消导入“${job.name}”。` : errorMessage(error)
        state.statusKind = job.controller.signal.aborted ? 'info' : 'error'
        render()
      } else releasePreview(previewUrl)
    }
  }

  async function handleFiles(input, source) {
    const files = isFileLike(input) ? [input] : Array.isArray(input) ? input : input && typeof input[Symbol.iterator] === 'function' ? Array.from(input) : []
    if (!files.length) return
    for (const file of files.slice(0, options.multiple === true ? MAX_REFERENCES : 1)) {
      if (state.disposed) return
      if (state.activeJob || state.actionBusy) return setStatus('请先完成或取消当前操作。', 'info')
      await processFile(file, source)
    }
  }

  function onPaste(event) {
    if (state.disposed || options.disabled || state.activeJob || state.actionBusy || state.pickerBusy) return
    const clipboard = event.clipboardData
    const files = []
    if (clipboard?.files) files.push(...Array.from(clipboard.files))
    if (!files.length && clipboard?.items) {
      for (const entry of Array.from(clipboard.items)) {
        if (entry.kind === 'file') {
          const file = entry.getAsFile?.()
          if (file) files.push(file)
        }
      }
    }
    const images = files.filter((file) => typeof file?.type === 'string' && file.type.toLowerCase().startsWith('image/'))
    if (!images.length) {
      if (clipboard && (clipboard.types?.length || clipboard.items?.length || clipboard.files?.length)) {
        event.preventDefault?.()
        setStatus('剪贴板里没有图片；文字不会保存。', 'info')
      }
      return
    }
    event.preventDefault?.()
    void handleFiles(images.slice(0, options.multiple === true ? MAX_REFERENCES : 1), 'clipboard-event')
  }

  const unregisterBack = typeof options.registerSystemBackHandler === 'function' ? options.registerSystemBackHandler(collapsePreview) : null
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && collapsePreview()) event.stopPropagation?.()
  })
  panel.addEventListener('paste', onPaste)
  render()
  if (typeof options.subscribe === 'function') {
    try {
      const result = options.subscribe((next) => {
        if (state.disposed) return
        state.snapshot = snapshotFrom(options, next)
        render()
      })
      if (typeof result === 'function') state.unsubscribe = result
      else if (result && typeof result.unsubscribe === 'function') state.unsubscribe = () => result.unsubscribe()
    } catch {
      state.snapshot = { status: 'error', error: true, items: [] }
      render()
    }
  }

  return () => {
    if (state.disposed) return
    state.disposed = true
    try { state.activeJob?.controller.abort() } catch {}
    try { state.unsubscribe?.() } catch {}
    try { unregisterBack?.() } catch {}
    panel.removeEventListener('paste', onPaste)
    for (const url of state.objectUrls) releasePreview(url)
    panel.remove()
  }
}

export default mount
