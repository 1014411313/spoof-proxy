import assert from 'node:assert/strict'
import test from 'node:test'
import { mount } from './index.mjs'
import { assertImageDimensions, readLocalImage } from './image-file.mjs'

class FakeNode {
  constructor(document, tagName = '#text', text = '') {
    this.ownerDocument = document
    this.tagName = tagName.toUpperCase()
    this.children = []
    this.attributes = new Map()
    this.listeners = new Map()
    this.dataset = {}
    this.style = { setProperty(name, value) { this[name] = value } }
    this._textContent = text
    this.value = ''
    this.files = []
    this.hidden = false
    this.disabled = false
    this.parentNode = null
  }

  get textContent() {
    return this._textContent + this.children.map((child) => child.textContent).join('')
  }
  set textContent(value) {
    this._textContent = String(value ?? '')
    this.children = []
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node == null) continue
      if (typeof node === 'string') node = this.ownerDocument.createTextNode(node)
      node.parentNode = this
      this.children.push(node)
    }
  }

  appendChild(node) { this.append(node); return node }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes) }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  removeAttribute(name) { this.attributes.delete(name) }
  addEventListener(name, callback) {
    const listeners = this.listeners.get(name) || []
    listeners.push(callback)
    this.listeners.set(name, listeners)
  }
  removeEventListener(name, callback) { this.listeners.set(name, (this.listeners.get(name) || []).filter((entry) => entry !== callback)) }
  dispatch(name, event = {}) {
    const detail = { target: this, preventDefault() { this.defaultPrevented = true }, ...event }
    for (const callback of this.listeners.get(name) || []) callback(detail)
    return detail
  }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((node) => node !== this)
    this.parentNode = null
  }
  find(predicate) {
    if (predicate(this)) return this
    for (const child of this.children) {
      const found = child.find(predicate)
      if (found) return found
    }
    return null
  }
  findAll(predicate, output = []) {
    if (predicate(this)) output.push(this)
    for (const child of this.children) child.findAll(predicate, output)
    return output
  }
}

class FakeDocument {
  constructor() {
    this.head = new FakeNode(this, 'head')
    this.documentElement = new FakeNode(this, 'html')
    this.urls = new Set()
    this.revoked = []
    this.defaultView = {
      AbortController,
      URL: {
        createObjectURL: () => {
          const value = `blob:test-${this.urls.size + 1}`
          this.urls.add(value)
          return value
        },
        revokeObjectURL: (value) => this.revoked.push(value),
      },
    }
  }
  createElement(tag) {
    const node = new FakeNode(this, tag)
    if (String(tag).toLowerCase() === 'img') {
      node.naturalWidth = 640
      node.naturalHeight = 480
      Object.defineProperty(node, 'src', {
        set(value) {
          this._src = value
          queueMicrotask(() => this.onload?.())
        },
        get() { return this._src },
      })
    }
    if (String(tag).toLowerCase() === 'canvas') {
      node.getContext = () => ({
        drawImage() {},
        getImageData(_x, _y, width, height) {
          const data = new Uint8ClampedArray(width * height * 4)
          for (let offset = 0; offset < data.length; offset += 4) data.set([17, 34, 51, 255], offset)
          return { data }
        },
      })
    }
    return node
  }
  createTextNode(text) { return new FakeNode(this, '#text', String(text)) }
  getElementById(id) { return this.head.find((node) => node.id === id) || this.documentElement.find((node) => node.id === id) }
}

function fixture(context = {}) {
  const document = new FakeDocument()
  const root = new FakeNode(document, 'main')
  const dispose = mount(root, context)
  return { document, root, panel: root.children[0], dispose }
}

function button(root, label) {
  return root.find((node) => node.tagName === 'BUTTON' && node.textContent === label)
}

function imageFile(name = 'sample.png', size = 64, type = 'image/png', width = 640, height = 480) {
  const bytes = new Uint8Array(Math.max(size, 33))
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return { name, size, type, lastModified: 1, async arrayBuffer() { return bytes.buffer } }
}

async function tick() {
  await new Promise((resolve) => setImmediate(resolve))
}

test('renders imported references and their source, dimensions, color, and license safely', () => {
  const fixtureState = fixture({
    references: [{
      id: 'one',
      name: '<img src=x onerror=alert(1)>',
      source: '设计资料库',
      width: 1200,
      height: 800,
      sizeBytes: 2048,
      dominantColor: '#abc',
      license: 'CC BY 4.0',
      previewUrl: 'javascript:alert(1)',
    }],
    onAddToDesign() {},
  })
  assert.match(fixtureState.panel.textContent, /设计资料库/)
  assert.match(fixtureState.panel.textContent, /1200 × 800 px/)
  assert.match(fixtureState.panel.textContent, /#abc/)
  assert.match(fixtureState.panel.textContent, /CC BY 4\.0/)
  assert.match(fixtureState.panel.textContent, /<img src=x onerror=alert\(1\)>/)
  assert.equal(fixtureState.panel.find((node) => node.tagName === 'IMG'), null)
  assert.equal(button(fixtureState.panel, '加入设计').disabled, false)
  fixtureState.dispose()
})

test('uses a concise local file input with explicit raster-only limits', () => {
  const fixtureState = fixture()
  assert.match(fixtureState.panel.textContent, /PNG、JPEG、静态 WebP/)
  assert.match(fixtureState.panel.textContent, /4096 像素/)
  assert.equal(button(fixtureState.panel, '选择本地图片').textContent, '选择本地图片')
  const input = fixtureState.panel.find((node) => node.tagName === 'INPUT')
  assert.equal(input.type, 'file')
  assert.equal(input.accept, 'image/png,image/jpeg,image/webp')
  fixtureState.dispose()
})

test('accepts a clipboard paste gesture without reading clipboard outside the event', async () => {
  let imported = null
  const fixtureState = fixture({ onImportImage(file) { imported = file } })
  const pasted = fixtureState.panel.dispatch('paste', {
    clipboardData: { files: [imageFile('pasted.png')] },
  })
  assert.equal(pasted.defaultPrevented, true)
  await tick()
  assert.equal(imported.name, 'pasted.png')
  assert.match(fixtureState.panel.textContent, /图片已导入参考列表/)
  fixtureState.dispose()
})

test('focusable paste target blocks text-only clipboard data without retaining any text', () => {
  const value = fixture()
  const target = value.panel.find((node) => node.className === 'references-ui__paste-target')
  assert.equal(target.tabIndex, 0)
  assert.equal(target.attributes.get('role'), 'button')
  assert.equal(target.attributes.get('contenteditable'), undefined)
  assert.match(target.attributes.get('aria-label'), /不会读取或保留剪贴板文字/u)
  const result = value.panel.dispatch('paste', { clipboardData: { types: ['text/plain'], items: [], files: [] } })
  assert.equal(result.defaultPrevented, true)
  assert.equal(target.textContent, '')
  const typing = target.dispatch('beforeinput', { inputType: 'insertText' })
  assert.equal(typing.defaultPrevented, true)
  assert.equal(target.textContent, '')
  assert.match(value.panel.textContent, /文字不会保存/u)
  value.dispose()
})

test('uses HTML file fallback to show local image dimensions, primary color, and explicit license gap', async () => {
  const fixtureState = fixture()
  const input = fixtureState.panel.find((node) => node.tagName === 'INPUT')
  input.files = [imageFile('local.png', 2048)]
  input.dispatch('change')
  await tick()
  assert.match(fixtureState.panel.textContent, /本机图片/)
  assert.match(fixtureState.panel.textContent, /640 × 480 px/)
  assert.match(fixtureState.panel.textContent, /#182838/)
  assert.match(fixtureState.panel.textContent, /未声明/)
  assert.ok(button(fixtureState.panel, '移除'))
  button(fixtureState.panel, '移除').dispatch('click')
  await tick()
  assert.match(fixtureState.panel.textContent, /还没有参考图片/)
  fixtureState.dispose()
})

test('rejects oversized and non-image files before calling the host importer', async () => {
  let calls = 0
  const fixtureState = fixture({ maxImageBytes: 100, onImportImage() { calls += 1 } })
  const input = fixtureState.panel.find((node) => node.tagName === 'INPUT')
  input.files = [imageFile('large.png', 101)]
  input.dispatch('change')
  await tick()
  assert.equal(calls, 0)
  assert.match(fixtureState.panel.textContent, /图片超过大小上限/)
  input.files = [imageFile('notes.txt', 20, 'text/plain')]
  input.dispatch('change')
  await tick()
  assert.equal(calls, 0)
  assert.match(fixtureState.panel.textContent, /请选择 PNG、JPEG/)
  fixtureState.dispose()
})

test('passes progress and AbortSignal to importer, renders cancel and releases preview on cancel', async () => {
  let observedSignal
  let resolveImport
  const fixtureState = fixture({
    onImportImage(_file, options) {
      observedSignal = options.signal
      options.onProgress(37)
      return new Promise((resolve) => { resolveImport = resolve })
    },
  })
  const input = fixtureState.panel.find((node) => node.tagName === 'INPUT')
  input.files = [imageFile('pending.png')]
  input.dispatch('change')
  await tick()
  assert.equal(observedSignal.aborted, false)
  assert.match(fixtureState.panel.textContent, /37%/)
  const cancel = button(fixtureState.panel, '取消')
  assert.ok(cancel)
  cancel.dispatch('click')
  assert.equal(observedSignal.aborted, true)
  assert.match(fixtureState.panel.textContent, /已取消导入/)
  resolveImport({ id: 'late' })
  await tick()
  assert.equal(fixtureState.document.revoked.length, 1)
  fixtureState.dispose()
})

test('merges returned host metadata into the imported file reference', async () => {
  const fixtureState = fixture({
    onImportImage() {
      return { id: 'host-import', name: '宿主已保存图片', license: '授权许可', source: '云端素材库' }
    },
  })
  const input = fixtureState.panel.find((node) => node.tagName === 'INPUT')
  input.files = [imageFile('returned.png', 512)]
  input.dispatch('change')
  await tick()
  assert.match(fixtureState.panel.textContent, /宿主已保存图片/)
  assert.match(fixtureState.panel.textContent, /授权许可/)
  assert.match(fixtureState.panel.textContent, /云端素材库/)
  assert.match(fixtureState.panel.textContent, /640 × 480 px/)
  fixtureState.dispose()
})

test('reports import failure and disposes subscription', async () => {
  let rejectImport
  let unsubscribeCount = 0
  const fixtureState = fixture({
    onImportImage() { return new Promise((_resolve, reject) => { rejectImport = reject }) },
    subscribe() { return () => { unsubscribeCount += 1 } },
  })
  const input = fixtureState.panel.find((node) => node.tagName === 'INPUT')
  input.files = [imageFile('failure.png')]
  input.dispatch('change')
  await tick()
  rejectImport(new Error('upload failed'))
  await tick()
  assert.match(fixtureState.panel.textContent, /导入未完成/)
  fixtureState.dispose()
  assert.equal(unsubscribeCount, 1)
})

test('supports host picker, add and remove callbacks with button disabled states', async () => {
  const calls = []
  const fixtureState = fixture({
    references: [{ id: 'host-ref', name: '已有参考', source: '宿主', width: 400, height: 300, license: '内部授权' }],
    onPickImage() { calls.push('pick'); return null },
    onAddToDesign(item) { calls.push(`add:${item.id}`) },
    onRemoveReference(item) { calls.push(`remove:${item.id}`) },
  })
  button(fixtureState.panel, '从宿主选择').dispatch('click')
  await tick()
  button(fixtureState.panel, '加入设计').dispatch('click')
  await tick()
  button(fixtureState.panel, '移除').dispatch('click')
  await tick()
  assert.deepEqual(calls, ['pick', 'add:host-ref', 'remove:host-ref'])
  assert.match(fixtureState.panel.textContent, /还没有参考图片/)
  fixtureState.dispose()
})

test('offers an explicit expanded preview and releases the original URL on removal', async () => {
  const value = fixture({ onAddToDesign() { return { message: '真实路径已加入草稿，尚未发送。' } } })
  const input = value.panel.find((node) => node.tagName === 'INPUT')
  input.files = [imageFile('本机截图.png')]
  input.dispatch('change')
  await tick()
  assert.equal(button(value.panel, '预览').disabled, false)
  button(value.panel, '预览').dispatch('click')
  assert.ok(value.panel.find((node) => node.tagName === 'FIGURE'))
  assert.equal(button(value.panel, '收起预览').attributes.get('aria-expanded'), 'true')
  button(value.panel, '加入设计').dispatch('click')
  await tick()
  assert.match(value.panel.textContent, /真实路径已加入草稿，尚未发送/u)
  button(value.panel, '移除').dispatch('click')
  await tick()
  assert.equal(value.panel.find((node) => node.tagName === 'FIGURE'), null)
  assert.equal(value.document.revoked.length, 1)
  value.dispose()
})

test('blocks all network image previews and SVG data URLs without assigning image src', () => {
  const value = fixture({ references: [
    { id: 'https', imageUrl: 'https://example.invalid/image.png' },
    { id: 'http', previewUrl: 'http://example.invalid/image.png' },
    { id: 'svg', previewUrl: 'data:image/svg+xml;base64,PHN2Zy8+' },
    { id: 'file', previewUrl: 'file:///etc/private.png' },
  ] })
  assert.equal(value.panel.find((node) => node.tagName === 'IMG'), null)
  assert.ok(value.panel.findAll((node) => node.tagName === 'BUTTON' && node.textContent === '预览').every((node) => node.disabled))
  value.dispose()
})

test('rejects oversized dimensions, disguised SVG and invalid image content before import', async () => {
  let calls = 0
  const value = fixture({ onImportImage() { calls += 1 } })
  const input = value.panel.find((node) => node.tagName === 'INPUT')
  input.files = [imageFile('huge.png', 64, 'image/png', 5000)]
  input.dispatch('change')
  await tick()
  assert.match(value.panel.textContent, /每边最多 4096/u)
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')
  input.files = [{ name: 'disguised.png', type: 'image/png', size: svg.length, arrayBuffer: async () => svg.buffer }]
  input.dispatch('change')
  await tick()
  assert.match(value.panel.textContent, /不支持 SVG/u)
  input.files = [imageFile('actual.svg')]
  input.dispatch('change')
  await tick()
  assert.match(value.panel.textContent, /不支持 SVG/u)
  assert.equal(calls, 0)
  assert.equal(value.document.urls.size, 0)
  value.dispose()
})

test('cancel and unmount during file reading ignore late bytes and create no preview', async () => {
  for (const shouldDispose of [false, true]) {
    let release
    const value = fixture()
    const file = imageFile()
    const bytes = await file.arrayBuffer()
    file.arrayBuffer = () => new Promise((resolve) => { release = resolve })
    const input = value.panel.find((node) => node.tagName === 'INPUT')
    input.files = [file]
    input.dispatch('change')
    if (shouldDispose) value.dispose()
    else button(value.panel, '取消').dispatch('click')
    release(bytes)
    await tick()
    assert.equal(value.document.urls.size, 0)
    if (!shouldDispose) assert.match(value.panel.textContent, /已取消导入/u)
    value.dispose()
  }
})

test('a late picker result after unmount does not import or create a URL', async () => {
  let resolvePick
  let calls = 0
  const value = fixture({
    onPickImage() { return new Promise((resolve) => { resolvePick = resolve }) },
    onImportImage() { calls += 1 },
  })
  button(value.panel, '从宿主选择').dispatch('click')
  value.dispose()
  resolvePick(imageFile())
  await tick()
  assert.equal(calls, 0)
  assert.equal(value.document.urls.size, 0)
})

test('limits one panel to eight references and disables import while adding to a design', async () => {
  let resolveAdd
  const value = fixture({ multiple: true, onAddToDesign() { return new Promise((resolve) => { resolveAdd = resolve }) } })
  const input = value.panel.find((node) => node.tagName === 'INPUT')
  input.files = Array.from({ length: 8 }, (_, index) => imageFile(`${index}.png`))
  input.dispatch('change')
  await tick()
  assert.equal(value.panel.findAll((node) => node.className === 'references-ui__card').length, 8)
  assert.equal(input.disabled, true)
  button(value.panel, '移除').dispatch('click')
  await tick()
  assert.equal(input.disabled, false)
  button(value.panel, '加入设计').dispatch('click')
  assert.equal(input.disabled, true)
  resolveAdd({ message: '已加入草稿。' })
  await tick()
  assert.equal(input.disabled, false)
  value.dispose()
})

test('validates exact file bytes, image kinds, dimensions and cancellation in the shared reader', async () => {
  assert.equal((await readLocalImage(imageFile())).extension, 'png')
  await assert.rejects(readLocalImage(imageFile('large.png', 1024 * 1024 + 1)), /大小上限/u)
  await assert.rejects(readLocalImage(imageFile('remote.png', 64, 'image/svg+xml')), /不支持 SVG/u)
  await assert.rejects(readLocalImage(imageFile('https://example.invalid/image.png')), /不支持 SVG 或网址/u)
  await assert.rejects(readLocalImage(imageFile('mismatch.jpg', 64, 'image/jpeg')), /类型与内容不一致/u)
  const inconsistent = imageFile()
  inconsistent.size += 1
  await assert.rejects(readLocalImage(inconsistent), /文件大小不一致/u)
  await assert.rejects(readLocalImage(imageFile(), { signal: AbortSignal.abort() }), /已取消/u)
  assert.throws(() => assertImageDimensions(4096, 4096), /1600 万像素/u)
  assert.throws(() => assertImageDimensions(0, 10), /无法读取/u)
  assert.doesNotThrow(() => assertImageDimensions(4000, 4000))
})

test('reads bounded JPEG, lossy, lossless, and extended WebP headers', async () => {
  const cases = []
  cases.push({ type: 'image/jpeg', extension: 'jpg', bytes: Uint8Array.from([255, 216, 255, 192, 0, 8, 8, 0, 20, 0, 30, 0, 255, 217]) })
  for (const kind of ['VP8 ', 'VP8L', 'VP8X']) {
    const bytes = new Uint8Array(30)
    const view = new DataView(bytes.buffer)
    bytes.set(new TextEncoder().encode('RIFF'), 0)
    view.setUint32(4, 22, true)
    bytes.set(new TextEncoder().encode('WEBP' + kind), 8)
    view.setUint32(16, 10, true)
    if (kind === 'VP8 ') {
      bytes.set([157, 1, 42], 23)
      view.setUint16(26, 30, true)
      view.setUint16(28, 20, true)
    } else if (kind === 'VP8L') {
      bytes[20] = 47
      view.setUint32(21, 29 | (19 << 14), true)
    } else {
      bytes[24] = 29
      bytes[27] = 19
    }
    cases.push({ type: 'image/webp', extension: 'webp', bytes })
  }
  for (const item of cases) {
    const result = await readLocalImage({ name: `local.${item.extension}`, type: item.type, size: item.bytes.length, arrayBuffer: async () => item.bytes.buffer })
    assert.equal(result.width, 30)
    assert.equal(result.height, 20)
    assert.equal(result.extension, item.extension)
  }
  const animated = cases.at(-1)
  animated.bytes[20] = 2
  await assert.rejects(readLocalImage({ name: 'animated.webp', type: 'image/webp', size: animated.bytes.length, arrayBuffer: async () => animated.bytes.buffer }), /动态 WebP/u)
})

test('handles loading, empty, error, and disabled states', () => {
  const loading = fixture({ status: 'loading' })
  assert.match(loading.panel.textContent, /正在载入参考素材/)
  loading.dispose()
  const empty = fixture()
  assert.match(empty.panel.textContent, /还没有参考图片/)
  empty.dispose()
  const error = fixture({ status: 'error', error: true, onRetry() {} })
  assert.match(error.panel.textContent, /参考素材载入失败/)
  assert.ok(button(error.panel, '重试'))
  error.dispose()
  const disabled = fixture({ disabled: true, references: [{ id: 'locked', name: '只读' }], onAddToDesign() {} })
  assert.equal(button(disabled.panel, '加入设计').disabled, true)
  disabled.dispose()
})
