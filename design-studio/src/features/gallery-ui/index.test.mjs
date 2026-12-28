import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const sourceUrl = new URL('./index.js', import.meta.url)
const source = await readFile(sourceUrl, 'utf8')
const galleryModule = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase()
    this.ownerDocument = ownerDocument
    this.children = []
    this.parentNode = null
    this.attributes = new Map()
    this.listeners = new Map()
    this.dataset = {}
    this.style = { backgroundColor: '' }
    this.className = ''
    this.value = ''
    this.type = ''
    this.disabled = false
    this.hidden = false
    this._textContent = ''
    this.selectionStart = 0
    this.selectionEnd = 0
    this.classList = { contains: (name) => this.className.split(/\s+/u).includes(name) }
  }

  get textContent() { return this._textContent + this.children.map((child) => child.textContent || '').join('') }
  set textContent(value) { this._textContent = String(value); this.children = [] }
  append(...children) {
    for (const child of children) {
      if (!child || typeof child !== 'object') continue
      child.parentNode?.removeChild?.(child)
      child.parentNode = this
      this.children.push(child)
    }
  }
  appendChild(child) { this.append(child); return child }
  replaceChildren(...children) { this.children.forEach((child) => { child.parentNode = null }); this.children = []; this.append(...children) }
  removeChild(child) {
    const index = this.children.indexOf(child)
    if (index >= 0) this.children.splice(index, 1)
    child.parentNode = null
  }
  replaceWith(node) {
    const parent = this.parentNode
    parent.children[parent.children.indexOf(this)] = node
    node.parentNode = parent
    this.parentNode = null
  }
  remove() { this.parentNode?.removeChild(this) }
  contains(target) { return target === this || this.children.some((child) => child.contains(target)) }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || []
    listeners.push(listener)
    this.listeners.set(type, listeners)
  }
  removeEventListener(type, listener) { this.listeners.set(type, (this.listeners.get(type) || []).filter((candidate) => candidate !== listener)) }
  dispatch(type, extra = {}) {
    const event = { type, target: this, key: '', ...extra }
    let current = this
    while (current) {
      event.currentTarget = current
      for (const listener of current.listeners.get(type) || []) listener(event)
      current = current.parentNode
    }
    return event
  }
  closest(selector) {
    let current = this
    while (current) {
      if (current.matches(selector)) return current
      current = current.parentNode
    }
    return null
  }
  matches(selector) {
    if (selector === '[data-action]') return !!this.dataset.action
    if (selector === 'textarea') return this.tagName === 'TEXTAREA'
    if (selector === 'button') return this.tagName === 'BUTTON'
    if (selector === '.gallery-ui__close') return this.classList.contains('gallery-ui__close')
    if (selector === '.gallery-ui__dialog-backdrop') return this.classList.contains('gallery-ui__dialog-backdrop')
    const focusKey = selector.match(/^\[data-focus-key="([^"]+)"\]$/u)
    if (focusKey) return this.dataset.focusKey === focusKey[1]
    const action = selector.match(/^\[data-action="([^"]+)"\]$/u)
    if (action) return this.dataset.action === action[1]
    const className = selector.match(/^\.([\w-]+)$/u)
    if (className) return this.classList.contains(className[1])
    if (selector === 'input[data-action="search"]') return this.tagName === 'INPUT' && this.dataset.action === 'search'
    if (/^[a-z][a-z0-9-]*$/iu.test(selector)) return this.tagName === selector.toUpperCase()
    return false
  }
  querySelectorAll(selector) {
    const result = []
    const visit = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) result.push(child)
        visit(child)
      }
    }
    visit(this)
    return result
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null }
  focus() { this.ownerDocument.activeElement = this }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end }
}

class FakeDocument {
  constructor() { this.activeElement = null }
  createElement(tagName) { return new FakeElement(tagName, this) }
}

function setup(catalog, context = {}) {
  const document = new FakeDocument()
  globalThis.document = document
  const root = document.createElement('main')
  const cleanup = galleryModule.mount(root, { catalog, ...context })
  const container = root.children[0]
  const find = (selector, predicate = () => true) => container.querySelectorAll(selector).find(predicate) || null
  return { document, root, container, cleanup, find }
}

const fixture = {
  templates: [{ id: 'panel', type: 'frame', name: '右侧栏面板', desc: '主内容在 574×762 面板内。', license: 'MIT', resource: { package: 'dsh-design-studio', relativePath: 'panel.html' } }],
  styles: [{ id: 'minimal', type: 'style', zh: '极简白', dzh: '留白与细线。', license: 'MIT', c: { bg: '#FAFAF9', surface: '#FFFFFF', primary: '#18181B' } }],
  components: [{ id: 'like-jelly', type: 'motion', zh: '果冻点赞', desc: '按下压扁后弹回。', prompt: '按钮有缩放回弹。', license: 'MIT' }],
  materials: [{ id: 'object-vase', type: 'material', alt: '玻璃花瓶', look: '绿色玻璃瓶身。', license: 'CC0-1.0' }],
  photos: [{ id: 'food-01', type: 'photo', alt: '桌面上的咖啡', tags: ['咖啡'], license: '未声明' }],
}

test('normalizes known resource families without turning remote metadata into image previews', () => {
  const catalog = galleryModule.normalizeGalleryCatalog(fixture)
  assert.deepEqual(Object.keys(catalog), ['templates', 'styles', 'components', 'materials', 'photos'])
  assert.equal(catalog.styles[0].title, '极简白')
  assert.equal(catalog.styles[0].raw.c.bg, '#FAFAF9')
  assert.equal(catalog.photos[0].description, '桌面上的咖啡')
  assert.equal(catalog.photos[0].preview, undefined)
})

test('renders truthful packaged content, opens selected details, and sends selected record only', async () => {
  const calls = []
  const sessionId = 'session-gallery'
  const { container, find, cleanup } = setup(fixture, {
    sessionId,
    onUseGalleryItem(record, options) {
      calls.push({ record, options })
      return { accepted: true, sessionId }
    },
  })

  assert.match(container.textContent, /随包的设计记录/u)
  assert.equal(find('[data-action="send"]')?.disabled, false)
  find('[data-action="category"]', (control) => control.dataset.category === 'photos')?.dispatch('click')
  assert.match(find('.gallery-ui__section-note')?.textContent || '', /JPEG 图片文件未随包提供/u)
  find('[data-action="category"]', (control) => control.dataset.category === 'templates')?.dispatch('click')

  find('[data-action="detail"]', (control) => control.dataset.itemId === 'panel')?.dispatch('click')
  assert.match(container.textContent, /右侧栏面板/u)
  assert.match(container.textContent, /主内容在 574×762 面板内/u)
  assert.notEqual(find('.gallery-ui__dialog'), null)
  assert.equal(find('.gallery-ui__close')?.getAttribute('aria-label'), '关闭资源详情')

  find('[data-action="send"]', (control) => control.dataset.itemId === 'panel')?.dispatch('click')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].record.id, 'panel')
  assert.equal(calls[0].options.action, 'use-gallery-item')
  assert.match(container.textContent, /已发送“右侧栏面板”到当前 AI 会话/u)
  cleanup()
})

test('search remains local and type filtering keeps text entered as literal text', () => {
  const { container, find, cleanup } = setup(fixture)
  const input = find('input[data-action="search"]')
  input.value = '<img src=x onerror=alert(1)>'
  input.selectionStart = input.value.length
  input.selectionEnd = input.value.length
  input.dispatch('input')
  assert.match(find('.gallery-ui__empty')?.textContent || '', /没有匹配的资源/u)
  assert.equal(find('[data-action="send"]'), null)
  assert.equal(find('[data-focus-key="search"]')?.value, input.value)
  assert.equal(container.querySelector('img'), null)
  cleanup()
})

test('missing, declined, and wrong-session send callbacks show explicit non-success status', async () => {
  const noCallback = setup(fixture)
  assert.match(noCallback.find('.gallery-ui__header-state')?.textContent || '', /当前宿主未接入 AI 会话发送能力/u)
  assert.equal(noCallback.find('[data-action="send"]')?.disabled, true)
  noCallback.cleanup()

  for (const response of [{ accepted: false, sessionId: 'session-gallery' }, { accepted: true, sessionId: 'another-session' }]) {
    const { container, find, cleanup } = setup(fixture, {
      sessionId: 'session-gallery',
      onUseGalleryItem() { return response },
    })
    find('[data-action="send"]', (control) => control.dataset.itemId === 'panel')?.dispatch('click')
    await new Promise((resolve) => setTimeout(resolve, 5))
    assert.doesNotMatch(container.textContent, /已发送“右侧栏面板”/u)
    assert.match(find('.gallery-ui__header-state')?.textContent || '', /未确认接受/u)
    cleanup()
  }
})

test('loads source on demand by exact component ID, displays it as text, and supports manual copy selection', async () => {
  const calls = []
  const { container, find, cleanup } = setup(fixture, {
    galleryComponentSourceUnavailableMessage: '当前宿主未注入 aicode.invoke。',
    onLoadGalleryComponentSource(id) {
      calls.push(id)
      return {
        id,
        license: 'MIT',
        source: '随包组件目录',
        code: ['<style data-comp>', '.item { color: red }', '</style>', '<div data-comp="like-jelly"><img src=x onerror=alert(1)></div>', '<script data-comp>window.pwned = true</script>'].join(String.fromCharCode(10)),
      }
    },
  })

  find('[data-action="category"]', (control) => control.dataset.category === 'components')?.dispatch('click')
  assert.equal(find('[data-action="source"]')?.getAttribute('aria-label'), '查看“果冻点赞”的随包源码')
  find('[data-action="source"]')?.dispatch('click')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(calls, ['like-jelly'])
  const code = find('.gallery-ui__source')
  assert.match(code?.value || '', /<script data-comp>/u)
  assert.equal(container.querySelector('img'), null)
  assert.equal(container.querySelector('script'), null)
  assert.match(container.textContent, /不会执行或插入页面/u)
  assert.equal(find('[data-action="copy-source"]')?.disabled, false)

  find('[data-action="copy-source"]')?.dispatch('click')
  await new Promise((resolve) => setImmediate(resolve))
  const selectedCode = find('.gallery-ui__source')
  assert.equal(selectedCode?.selectionStart, 0)
  assert.equal(selectedCode?.selectionEnd, selectedCode?.value.length)
  assert.match(container.textContent, /手动复制/u)
  cleanup()
})

test('source lookup remains disabled with an explicit explanation when host invoke is unavailable', () => {
  const { find, cleanup } = setup(fixture, { galleryComponentSourceUnavailableMessage: '当前页面未注入 aicode.invoke。' })
  find('[data-action="category"]', (control) => control.dataset.category === 'components')?.dispatch('click')
  const source = find('[data-action="source"]')
  assert.equal(source?.disabled, true)
  assert.match(source?.getAttribute('aria-label') || '', /aicode/u)
  find('[data-action="detail"]', (control) => control.dataset.itemId === 'like-jelly')?.dispatch('click')
  assert.equal(find('[data-action="load-source"]')?.disabled, true)
  assert.match(find('.gallery-ui__dialog')?.textContent || '', /未注入 aicode/u)
  cleanup()
})

test('thumbnails accept only bounded PNG and WebP data with matching headers and do not enter chat records', async () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X0X8AAAAASUVORK5CYII='
  const webp = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'
  const blocked = ['https://example.org/file.png', 'data:image/svg+xml;base64,PHN2Zy8+', png.replace('png', 'webp'), webp.replace('webp', 'png'), `${png}#x`, `data:image/png;base64,${'A'.repeat(184320)}`]
  const list = [png, webp, ...blocked].map((previewUrl, index) => ({ id: String(index), name: `外框 ${index}`, previewUrl }))
  const sent = []
  let back
  const { container, find, cleanup, document } = setup({ templates: list }, {
    onUseGalleryItem(record, options) { sent.push(record, options.item); return { accepted: true } },
    registerSystemBackHandler(handler) { back = handler; return () => { back = null } },
  })
  assert.deepEqual(container.querySelectorAll('img').map((image) => image.src), [png, webp])
  find('img').dispatch('error')
  assert.equal(container.querySelectorAll('img').length, 1)
  assert.match(container.textContent, /结构元数据/u)
  const open = find('[data-action="detail"]')
  open.dispatch('click')
  assert.ok(find('.gallery-ui__dialog'))
  assert.equal(back(), true)
  assert.equal(document.activeElement.dataset.focusKey, open.dataset.focusKey)
  assert.equal(back(), false)
  find('[data-action="send"]').dispatch('click')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(sent.length, 2)
  assert.ok(sent.every((item) => !Object.hasOwn(item, 'previewUrl')))
  assert.equal(list[0].previewUrl, png)
  cleanup()
  assert.equal(back, null)
})

test('photo samples identify generated imagery and never infer CC0 from a visible thumbnail', () => {
  const previewUrl = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'
  const photos = ['CC0-1.0', undefined, '', 'NOT_DECLARED'].map((license, id) => ({ id, license, previewUrl, type: 'photo', name: `示例 ${id}`, size: 138410 }))
  const { container, find, cleanup } = setup({ photos }, { onUseGalleryItem() {} })
  find('[data-action="category"]', (control) => control.dataset.category === 'photos').dispatch('click')
  assert.match(find('.gallery-ui__header-state').textContent, /可预览，发给助手的是说明，不含图片或源码/u)
  assert.match(find('.gallery-ui__section-note').textContent, /AI 生成示意图，非实拍/u)
  assert.ok(container.querySelectorAll('img').every((image) => image.alt.includes('非实拍')))
  const licenses = container.querySelectorAll('.gallery-ui__card').map((node) => node.querySelector('.gallery-ui__meta-value').textContent)
  assert.deepEqual(licenses, ['CC0-1.0', '未注明', '未注明', '未注明'])
  find('[data-action="detail"]').dispatch('click')
  const dialog = find('.gallery-ui__dialog')
  assert.match(dialog.textContent, /AI 生成示意图，非实拍/u)
  assert.match(dialog.textContent, /原件大小138410 字节/u)
  assert.doesNotMatch(dialog.textContent, /画布尺寸138410/u)
  cleanup()
})

test('gallery CSS keeps 320/390 layouts min-width aware and controls at least 44px', () => {
  const { container, find, cleanup } = setup(fixture)
  const css = container.children[0].textContent
  assert.match(css, /@media \(max-width: 360px\)/u)
  assert.match(css, /@media \(max-width: 600px\)/u)
  assert.match(css, /min-height: 44px/u)
  assert.match(css, /minmax\(min\(100%, 232px\), 1fr\)/u)
  assert.doesNotMatch(css, /overflow-x:\s*hidden/u)
  assert.match(css, /prefers-reduced-motion:\s*reduce/u)
  assert.match(css, /update:\s*slow/u)
  const controls = container.querySelectorAll('button')
  assert.ok(controls.every((control) => control.tagName === 'BUTTON'))
  cleanup()
})
