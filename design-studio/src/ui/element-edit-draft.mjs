import { createHtmlExport } from '../export/html-document.mjs'
import { DEFAULT_PICKER_BRIDGE, PREVIEW_CSP, PREVIEW_PROTOCOL_VERSION } from '../preview-runtime/index.mjs'
import { previewRootLang } from './mock-preview.mjs'

const HTML = 'http://www.w3.org/1999/xhtml'
const SVG = 'http://www.w3.org/2000/svg'
const TEXT_TAGS = new Set('a abbr address b bdi bdo blockquote button caption cite code data dd del dfn div dt em figcaption h1 h2 h3 h4 h5 h6 i ins kbd label legend li mark p pre q s samp small span strong sub summary sup td th time u var'.split(' '))
const SHAPES = new Set('svg g path rect circle ellipse line polygon polyline text tspan'.split(' '))
const MAX_SOURCE_BYTES = 2 * 1024 * 1024
const MAX_COPY_BYTES = 512 * 1024
const POLICY = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`
const BRIDGE_START = '<script data-aicode-preview-bridge>window.__AICODE_PREVIEW_CONFIG__='
const BRIDGE_END = `;${DEFAULT_PICKER_BRIDGE}</script>`
const MAX_ELEMENTS = 12000
const MAX_LOCAL_OPTIONS = 200
const MAX_EDITS = 50
const SELECTOR_PART = /^(?:#[A-Za-z_][\w-]*|[A-Za-z][\w-]*(?:\.[A-Za-z_][\w-]*){0,2}(?::nth-of-type\([1-9]\d{0,4}\))?)$/u
let copyNumber = 0

function inertPreview(doc, source, requestId, url) {
  if (typeof source !== 'string' || !source.trim() || source.includes('\0')) throw new Error('请先打开要编辑的安全预览。')
  if (source.length > MAX_SOURCE_BYTES || new TextEncoder().encode(source).byteLength > MAX_SOURCE_BYTES) {
    throw new Error('当前安全预览超过 2 MiB，无法创建编辑草稿。')
  }
  const head = /<head\b[^>]*>/iu.exec(source)
  const start = source.indexOf(BRIDGE_START)
  const end = source.indexOf(BRIDGE_END, start)
  if (!head || !source.startsWith(POLICY, head.index + head[0].length) || source.indexOf(POLICY) !== source.lastIndexOf(POLICY)
    || start < 0 || end < 0 || end - start > 16384) throw new Error('未找到运行时的安全预览封装。')
  let config
  try { config = JSON.parse(source.slice(start + BRIDGE_START.length, end)) } catch {}
  if (config?.version !== PREVIEW_PROTOCOL_VERSION || typeof config.fingerprint !== 'string' || !/^[a-f0-9]{32}$/u.test(config.fingerprint)
    || typeof config.entry !== 'string' || !config.entry || (url && url !== config.entry && !url.endsWith(`/${config.entry}`))
    || (requestId && config.requestId !== requestId)) throw new Error('安全预览来源与当前页面不符。')
  const inert = doc?.createElement?.('template')?.content?.ownerDocument
  if (!inert || inert === doc || inert.defaultView) throw new Error('此设备不支持隔离解析，无法编辑本地副本。')
  const html = inert.createElement('html')
  html.innerHTML = source.slice(0, start) + source.slice(end + BRIDGE_END.length)
  const lang = previewRootLang(source)
  if (lang !== undefined) html.setAttribute('lang', lang)
  const nodes = html.querySelectorAll('*')
  if (nodes.length > MAX_ELEMENTS) throw new Error('预览元素过多，无法创建编辑草稿。')
  for (const node of nodes) {
    if (node.localName === 'script') throw new Error('安全预览不能包含其他脚本。')
    if (/^(?:template|noscript|iframe|frame|object|embed|applet|portal|base|link)$/iu.test(node.localName)
      || (node.localName === 'meta' && node.hasAttribute('http-equiv'))) {
      node.remove()
      continue
    }
    for (const attribute of Array.from(node.attributes)) {
      if (/^(?:on.*|srcdoc|autofocus|action|formaction|ping)$/iu.test(attribute.name)) node.removeAttributeNode(attribute)
    }
  }
  const body = html.querySelector('body')
  if (!body) throw new Error('安全预览中没有可编辑的页面正文。')
  return { html, body }
}

function textLeaf(node) {
  return node.namespaceURI === HTML && TEXT_TAGS.has(node.localName)
    && (node.childNodes.length === 0 || (node.childNodes.length === 1 && node.firstChild.nodeType === 3))
    && node.textContent.length <= 2048
}

function localPath(node, body) {
  const parts = []
  for (let item = node; item && item !== body; item = item.parentElement) {
    if (parts.length >= 24 || item.namespaceURI !== HTML || !/^[a-z][\w-]*$/u.test(item.localName)) return ''
    let position = 1
    for (let sibling = item.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (sibling.localName === item.localName) position++
    }
    parts.unshift(`${item.localName}:nth-of-type(${position})`)
  }
  const path = `body > ${parts.join(' > ')}`
  return path.length <= 1024 ? path : ''
}

function normalizedText(value) {
  return value.replace(/\s+/gu, ' ').trim().slice(0, 2048)
}

function resolvePreviewElement(html, body, selected) {
  const parts = selected.selector.split(/\s*>\s*/u)
  if (parts.length > 24 || !parts.every(part => SELECTOR_PART.test(part))) throw new Error('选中元素的路径不受支持，请改用本地文本列表。')
  const matches = html.querySelectorAll(selected.selector)
  const node = matches[0]
  if (matches.length !== 1 || !body.contains(node) || node === body || selected.tag.toLowerCase() !== node.localName
    || (selected.id && node.getAttribute('id') !== selected.id)
    || (selected.classes && !selected.classes.every(name => node.classList.contains(name)))
    || !(node.namespaceURI === HTML || (node.namespaceURI === SVG && SHAPES.has(node.localName)))
    || /^(?:style|meta|title|textarea|noscript|script|template)$/u.test(node.localName)) {
    throw new Error('无法唯一核对所选元素，请重新选择。')
  }
  return node
}

function validatedChanges(draft, validators, node) {
  const styles = draft.styleChanges
  const attrs = draft.attributes
  if (!validators.validateStyleChanges(styles) || !attrs || typeof attrs !== 'object'
    || ![Object.prototype, null].includes(Object.getPrototypeOf(attrs))
    || !Object.entries(attrs).every(([name, value]) => validators.validateHtmlAttributeValue(name, value))) {
    throw new Error('草稿中包含不允许的样式或属性。')
  }
  const hasText = Object.hasOwn(draft, 'text')
  if (hasText && (!textLeaf(node) || !validators.validateTextDraft(draft.text))) {
    throw new Error('只能为普通文本叶节点设置有效纯文本，不能覆盖子元素。')
  }
  const declarations = Object.entries(styles)
  const probe = node.ownerDocument.createElement('span').style
  for (const [name, value] of declarations) {
    probe.setProperty(name, value)
    if (!probe.getPropertyValue(name)) throw new Error(`当前设备不支持此样式值：${name}。`)
  }
  return { declarations, attributes: Object.entries(attrs), text: hasText ? draft.text : undefined }
}

export function createElementEditDraft({ document, context, validators, writer, verifyMessage, isActive, verifyScope }) {
  const source = context.getCurrentPreviewHtml()
  const url = context.getCurrentPreviewSource?.()?.url
  const requestId = context.previewRequestId
  const { html, body } = inertPreview(document, source, requestId, url)
  const local = []
  const history = []
  let revision = 0
  let savedRevision = 0
  let saving = false
  for (const node of body.querySelectorAll('*')) {
    if (!textLeaf(node) || !node.textContent.trim() || node.closest('[hidden], [inert], [aria-hidden="true"]')) continue
    const selector = localPath(node, body)
    if (!selector) continue
    local.push({ node, selector })
    if (local.length === MAX_LOCAL_OPTIONS) break
  }

  function isCurrent() {
    return context.previewRequestId === requestId && context.getCurrentPreviewHtml() === source
      && context.getCurrentPreviewSource?.()?.url === url
  }

  function check() {
    if (!isActive()) throw new Error('元素编辑面板已卸载。')
    if (!isCurrent()) throw new Error('预览已变化，请重新打开元素编辑面板。')
    if (saving) throw new Error('正在保存副本，请稍候。')
  }

  function targetFor(node, selector, localIndex, verified) {
    const target = {
      localIndex,
      canEditText: textLeaf(node),
      selection() {
        const element = {
          tag: node.localName,
          selector,
          text: textLeaf(node) ? node.textContent : normalizedText(node.textContent),
          id: (node.getAttribute('id') || '').slice(0, 256),
          role: (node.getAttribute('role') || '').slice(0, 256),
          ariaLabel: (node.getAttribute('aria-label') || '').slice(0, 256),
          classes: Array.from(node.classList).slice(0, 32).map(name => name.slice(0, 128)),
        }
        const selection = { element, rect: verified ? { ...verified.rect } : { x: 0, y: 0, width: 0, height: 0 } }
        if (verified?.point) selection.point = { ...verified.point }
        if (!validators.validateElementSelectPayload(selection)) throw new Error('元素摘要未通过校验，请重新选择。')
        return selection
      },
      summary() {
        const values = new Map()
        for (const edit of history) {
          if (edit.node === node) {
            for (const [key, value] of edit.values) values.set(key, value)
          }
        }
        return Array.from(values, ([name, value]) => `${name}: ${value}`).join(' · ')
      },
      apply(draft) {
        check()
        if (history.length >= MAX_EDITS) throw new Error(`每份草稿最多可应用 ${MAX_EDITS} 次修改，请先另存副本或撤销。`)
        if (draft?.expectedRevision !== revision || !validators.validateElementSelectPayload(draft.selection)
          || draft.selection.element.tag !== node.localName || draft.selection.element.selector !== selector) {
          throw new Error('所选元素或草稿版本已变化，请重新选择。')
        }
        const { declarations, attributes, text } = validatedChanges(draft, validators, node)
        const names = attributes.map(([name]) => name)
        if (declarations.length) names.push('style')
        const previous = names.map(name => [name, node.getAttribute(name)])
        const oldText = text === undefined ? undefined : node.textContent
        function revert() {
          for (const [name, value] of previous) {
            if (value === null) node.removeAttribute(name)
            else node.setAttribute(name, value)
          }
          if (oldText !== undefined) node.textContent = oldText
        }
        try {
          for (const [name, value] of declarations) node.style.setProperty(name, value.trim())
          for (const [name, value] of attributes) node.setAttribute(name, value)
          if (text !== undefined) node.textContent = text
          if (oldText === text && previous.every(([name, value]) => node.getAttribute(name) === value)) throw new Error('修改与当前副本相同。')
          target.selection()
        } catch (error) {
          revert()
          throw error
        }
        history.push({ node, target, revert, oldText, values: [...declarations, ...attributes] })
        revision++
        return { revision }
      },
    }
    return Object.freeze(target)
  }

  return Object.freeze({
    isCurrent,
    get revision() { return revision },
    get count() { return history.length },
    get canSave() { return typeof writer?.save === 'function' && typeof verifyScope === 'function' && typeof url === 'string' && !!url.trim() },
    get saved() { return savedRevision === revision && revision > 0 },
    options() {
      return local.map(({ node }, index) => `${index + 1}. ${node.localName} · ${normalizedText(node.textContent).slice(0, 56) || '（空文本）'}`)
    },
    selectLocal(index) {
      check()
      if (!Number.isInteger(index) || !local[index]) throw new Error('所选文本不在本地列表中。')
      const { node, selector } = local[index]
      return targetFor(node, selector, index, null)
    },
    selectTrusted(message) {
      check()
      if (!verifyMessage(message) || (requestId && message.requestId !== requestId)
        || !validators.validateElementSelectPayload(message.payload)) throw new Error('所选元素未通过当前预览来源校验。')
      const selected = message.payload.element
      const node = resolvePreviewElement(html, body, selected)
      const originalText = history.find(edit => edit.node === node && edit.oldText !== undefined)?.oldText ?? node.textContent
      if (textLeaf(node) && selected.text !== undefined && normalizedText(originalText) !== normalizedText(selected.text)) {
        throw new Error('所选元素的原始文本已变化，请重新选择。')
      }
      return targetFor(node, selected.selector, null, message.payload)
    },
    undo() {
      check()
      const edit = history.at(-1)
      if (!edit) throw new Error('没有可撤销的草稿修改。')
      edit.revert()
      history.pop()
      revision++
      return edit.target
    },
    async save() {
      check()
      if (!this.canSave) throw new Error('缺少可信预览来源或工作区文件写入能力。')
      if (!history.length || this.saved) throw new Error('没有需要另存的草稿修改。')
      saving = true
      try {
        await verifyScope()
        if (!isActive() || !isCurrent()) throw new Error('面板已卸载或预览已变化，未写入副本。')
        const outputPath = `exports/element-edit-${Date.now()}-${++copyNumber}.html`
        const expectedPath = `${context.workspace.replace(/\/+$/u, '')}/${outputPath}`
        if (url === outputPath || url === expectedPath) throw new Error('副本和原网页路径相同，已拒绝保存。')
        const result = createHtmlExport({ title: '元素编辑副本', screens: [{ id: 'edited-page', title: '编辑后的页面', html: html.outerHTML }] })
        if (result.bytes > MAX_COPY_BYTES) throw new Error('副本超过 512 KiB，无法在本机重新打开，未写入文件。')
        const response = await writer.save({ format: 'HTML', outputPath, result })
        if (!isActive() || !isCurrent()) throw new Error('面板已卸载或预览已变化，请在工作区核实文件状态。')
        if (response?.status !== 'saved' || response.path !== expectedPath) throw new Error('宿主未确认副本保存路径，请在工作区核实。')
        savedRevision = revision
        return response
      } finally {
        saving = false
      }
    },
  })
}
