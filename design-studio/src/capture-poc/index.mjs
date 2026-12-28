export const CAPTURE_CHANNEL = 'aicode-design-capture-poc'
export const CAPTURE_VERSION = 1
export const SANDBOX_ORIGIN = 'null'
export const MAX_PNG_BYTES = 1024 * 1024
export const MAX_CAPTURE_PIXELS = 1_000_000
export const MAX_CAPTURE_EDGE = 1600
export const DEFAULT_CAPTURE_TIMEOUT_MS = 12_000
export const MAX_SVG_BYTES = 384 * 1024
export const MAX_DOM_NODES = 2000
export const CAPTURE_WARNING_CODES = Object.freeze([
  'foreignobject-rendering-unverified',
  'shadow-dom-coverage-unverified',
  'pseudo-elements-omitted',
  'scrolled-document-best-effort',
  'external-image-omitted',
  'external-style-resource-omitted',
  'webfont-not-guaranteed',
  'stylesheet-inaccessible',
  'canvas-content-omitted',
  'video-content-omitted',
  'media-content-omitted',
  'nested-content-omitted',
  'animation-sampled',
  'form-state-sampled',
  'resource-url-omitted',
])
const WARNING_SET = new Set(CAPTURE_WARNING_CODES)

export class CapturePocError extends Error {
  constructor(code, message = code) {
    super(message)
    this.name = 'CapturePocError'
    this.code = code
  }
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasExactKeys(value, keys) {
  if (!isPlainObject(value)) return false
  const actual = Object.keys(value).sort()
  const expected = [...keys].sort()
  return actual.length === expected.length && actual.every((key, index) => key === expected[index])
}

function validToken(value, maxLength) {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength && !/[\s\u0000-\u001f\u007f]/.test(value)
}

function validPngBase64(value, maxBytes) {
  if (typeof value !== 'string' || value.length < 32 || value.length > Math.ceil(maxBytes / 3) * 4) return false
  if (value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return false
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  const decodedBytes = value.length / 4 * 3 - padding
  return decodedBytes >= 24 && decodedBytes <= maxBytes
}

function decodeBase64(value) {
  let binary
  if (typeof atob === 'function') binary = atob(value)
  else if (typeof Buffer !== 'undefined') binary = Buffer.from(value, 'base64').toString('binary')
  else throw new CapturePocError('base64-unavailable', '当前运行环境没有 PNG base64 解码器')
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function readU32(bytes, offset) {
  return bytes[offset] * 0x1000000 + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3]
}

export function inspectPng(bytes, { maxBytes = MAX_PNG_BYTES, maxPixels = MAX_CAPTURE_PIXELS, maxEdge = MAX_CAPTURE_EDGE } = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 24 || bytes.byteLength > maxBytes) {
    throw new CapturePocError('invalid-png-size', 'PNG 字节数不符合限制')
  }
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  if (!signature.every((byte, index) => bytes[index] === byte)) throw new CapturePocError('invalid-png-signature', 'PNG 签名无效')
  if (readU32(bytes, 8) !== 13 || bytes[12] !== 73 || bytes[13] !== 72 || bytes[14] !== 68 || bytes[15] !== 82) {
    throw new CapturePocError('invalid-png-ihdr', 'PNG 缺少标准 IHDR 头')
  }
  const width = readU32(bytes, 16)
  const height = readU32(bytes, 20)
  if (width < 1 || height < 1 || width > maxEdge || height > maxEdge || width * height > maxPixels) {
    throw new CapturePocError('png-dimensions-out-of-range', 'PNG IHDR 尺寸超出像素或边长限制')
  }
  return { width, height, bytes: bytes.byteLength }
}

function validateResponseEnvelope(value) {
  if (!isPlainObject(value)
    || value.channel !== CAPTURE_CHANNEL
    || value.version !== CAPTURE_VERSION
    || !['capture:result', 'capture:error'].includes(value.type)
    || !validToken(value.requestId, 128)
    || !validToken(value.nonce, 128)) return null

  if (value.type === 'capture:error') {
    if (!hasExactKeys(value, ['channel', 'version', 'type', 'requestId', 'nonce', 'payload'])) return null
    const payload = value.payload
    if (!hasExactKeys(payload, ['code']) || !validToken(payload.code, 64)) return null
    return { type: value.type, requestId: value.requestId, nonce: value.nonce, payload }
  }

  if (!hasExactKeys(value, ['channel', 'version', 'type', 'requestId', 'nonce', 'payload'])) return null
  const payload = value.payload
  if (!hasExactKeys(payload, ['pngBase64', 'width', 'height', 'partial', 'warnings'])
    || typeof payload.width !== 'number' || !Number.isInteger(payload.width)
    || typeof payload.height !== 'number' || !Number.isInteger(payload.height)
    || typeof payload.partial !== 'boolean'
    || !Array.isArray(payload.warnings) || payload.warnings.length > CAPTURE_WARNING_CODES.length
    || payload.warnings.some(item => !WARNING_SET.has(item))) return null
  return { type: value.type, requestId: value.requestId, nonce: value.nonce, payload }
}

function randomToken(byteLength) {
  if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== 'function') {
    throw new CapturePocError('secure-random-unavailable', '需要 Web Crypto 安全随机数，不能退回弱随机数')
  }
  const bytes = new Uint8Array(byteLength)
  globalThis.crypto.getRandomValues(bytes)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  const base64 = typeof btoa === 'function'
    ? btoa(binary)
    : (typeof Buffer !== 'undefined' ? Buffer.from(bytes).toString('base64') : '')
  if (!base64) throw new CapturePocError('secure-random-unavailable', '当前运行环境不能编码安全随机数')
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function createCaptureController({
  eventTarget = globalThis.window,
  frame,
  timeoutMs = DEFAULT_CAPTURE_TIMEOUT_MS,
  requestIdFactory = () => randomToken(16),
  nonceFactory = () => randomToken(24),
} = {}) {
  if (!eventTarget || typeof eventTarget.addEventListener !== 'function' || typeof eventTarget.removeEventListener !== 'function') {
    throw new TypeError('eventTarget must be a Window-like message event target')
  }
  if (!frame || !frame.contentWindow || typeof frame.contentWindow.postMessage !== 'function') {
    throw new TypeError('frame.contentWindow must be a postMessage target')
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) throw new TypeError('timeoutMs must be between 100 and 60000')

  const expectedSource = frame.contentWindow
  let pending = null
  let disposed = false

  const onMessage = event => {
    if (!pending || !event || event.source !== expectedSource || event.origin !== SANDBOX_ORIGIN) return
    const message = validateResponseEnvelope(event.data)
    if (!message || message.requestId !== pending.requestId || message.nonce !== pending.nonce) return

    const active = pending
    pending = null
    globalThis.clearTimeout(active.timer)
    if (message.type === 'capture:error') {
      active.reject(new CapturePocError(message.payload.code, `隔离 iframe 截图失败：${message.payload.code}`))
      return
    }

    try {
      if (!validPngBase64(message.payload.pngBase64, MAX_PNG_BYTES)) throw new CapturePocError('invalid-png-base64', 'PNG 编码长度无效')
      const png = decodeBase64(message.payload.pngBase64)
      const dimensions = inspectPng(png)
      if (dimensions.width !== message.payload.width || dimensions.height !== message.payload.height) {
        throw new CapturePocError('png-dimension-mismatch', '报告尺寸与 PNG IHDR 不一致')
      }
      active.resolve({
        png,
        width: dimensions.width,
        height: dimensions.height,
        partial: message.payload.partial,
        warnings: [...message.payload.warnings],
      })
    } catch (error) {
      active.reject(error instanceof Error ? error : new CapturePocError('invalid-result'))
    }
  }

  eventTarget.addEventListener('message', onMessage)

  return Object.freeze({
    request() {
      if (disposed) return Promise.reject(new CapturePocError('controller-disposed'))
      if (pending) return Promise.reject(new CapturePocError('capture-in-progress', '一次只允许一个进行中的 capture'))

      let requestId
      let nonce
      try {
        requestId = requestIdFactory()
        nonce = nonceFactory()
        if (!validToken(requestId, 128) || !validToken(nonce, 128)) throw new CapturePocError('invalid-correlation-token')
      } catch (error) {
        return Promise.reject(error)
      }

      return new Promise((resolve, reject) => {
        const timer = globalThis.setTimeout(() => {
          if (!pending || pending.requestId !== requestId) return
          pending = null
          reject(new CapturePocError('capture-timeout', '等待 sandbox iframe 截图结果超时'))
        }, timeoutMs)
        pending = { requestId, nonce, timer, resolve, reject }
        try {
          expectedSource.postMessage({
            channel: CAPTURE_CHANNEL,
            version: CAPTURE_VERSION,
            type: 'capture:request',
            requestId,
            nonce,
          }, '*')
        } catch (error) {
          globalThis.clearTimeout(timer)
          pending = null
          reject(error instanceof Error ? error : new CapturePocError('post-message-failed'))
        }
      })
    },
    dispose() {
      if (disposed) return
      disposed = true
      eventTarget.removeEventListener('message', onMessage)
      if (pending) {
        globalThis.clearTimeout(pending.timer)
        const active = pending
        pending = null
        active.reject(new CapturePocError('controller-disposed'))
      }
    },
    get busy() {
      return pending !== null
    },
  })
}

export function createCaptureAgentSource(parentOrigin) {
  if (typeof parentOrigin !== 'string' || !parentOrigin || parentOrigin === '*' || parentOrigin === 'null') {
    throw new TypeError('Pass the exact non-opaque parent window origin; wildcard and null origins are not accepted')
  }
  let parsedOrigin
  try {
    parsedOrigin = new URL(parentOrigin).origin
  } catch {
    throw new TypeError('parentOrigin must be an absolute URL origin')
  }
  if (parsedOrigin !== parentOrigin) throw new TypeError('parentOrigin must be the canonical exact window.location.origin')

  const serializedOrigin = JSON.stringify(parentOrigin)
  return String.raw`(() => {
'use strict';
const CHANNEL = 'aicode-design-capture-poc';
const VERSION = 1;
const EXPECTED_PARENT_ORIGIN = ${serializedOrigin};
const MAX_PNG_BYTES = 1048576;
const MAX_PIXELS = 1000000;
const MAX_EDGE = 1600;
const MAX_SVG_BYTES = 393216;
const MAX_DOM_NODES = 2000;
const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const SVG_NS = 'http://www.w3.org/2000/svg';
let busy = false;
let foreignObjectSupport;
const warn = (warnings, code) => { warnings.add(code); };
const fail = (code) => { const error = new Error(code); error.code = code; throw error; };
const isToken = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max && !(/[\s\u0000-\u001f\u007f]/.test(value));
const exactKeys = (value, names) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value).sort();
  const expected = names.slice().sort();
  return keys.length === expected.length && keys.every((key, index) => key === expected[index]);
};
const response = (type, requestId, nonce, payload) => {
  try { window.parent.postMessage({ channel: CHANNEL, version: VERSION, type, requestId, nonce, payload }, EXPECTED_PARENT_ORIGIN); } catch (_) {}
};
const utf8 = value => new TextEncoder().encode(value);
const base64 = bytes => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let offset = 0; offset < bytes.length; offset += 3) {
    const first = bytes[offset];
    const hasSecond = offset + 1 < bytes.length;
    const hasThird = offset + 2 < bytes.length;
    const second = hasSecond ? bytes[offset + 1] : 0;
    const third = hasThird ? bytes[offset + 2] : 0;
    out += alphabet[first >> 2] + alphabet[((first & 3) << 4) | (second >> 4)];
    out += hasSecond ? alphabet[((second & 15) << 2) | (third >> 6)] : '=';
    out += hasThird ? alphabet[third & 63] : '=';
  }
  return out;
};
const dataSvgUrl = value => 'data:image/svg+xml;base64,' + base64(utf8(value));
const readU32 = (bytes, offset) => bytes[offset] * 0x1000000 + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3];
const validatePng = bytes => {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.byteLength < 24 || bytes.byteLength > MAX_PNG_BYTES || !signature.every((byte, index) => bytes[index] === byte)) fail('invalid-png');
  if (readU32(bytes, 8) !== 13 || bytes[12] !== 73 || bytes[13] !== 72 || bytes[14] !== 68 || bytes[15] !== 82) fail('invalid-png-ihdr');
  const width = readU32(bytes, 16);
  const height = readU32(bytes, 20);
  if (!width || !height || width > MAX_EDGE || height > MAX_EDGE || width * height > MAX_PIXELS) fail('capture-dimensions-out-of-range');
  return { width, height };
};
const withTimeout = (promise, ms, code) => Promise.race([promise, new Promise((_, reject) => window.setTimeout(() => reject(Object.assign(new Error(code), { code })), ms))]);
const loadImage = (url, ms) => new Promise((resolve, reject) => {
  const image = new Image();
  const timer = window.setTimeout(() => {
    image.onload = null;
    image.onerror = null;
    image.src = '';
    reject(Object.assign(new Error('image-timeout'), { code: 'image-timeout' }));
  }, ms);
  image.onload = () => { window.clearTimeout(timer); resolve(image); };
  image.onerror = () => {
    window.clearTimeout(timer);
    reject(Object.assign(new Error('svg-image-load-failed'), { code: 'svg-image-load-failed' }));
  };
  image.src = url;
});
const fileBuffer = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(Object.assign(new Error('png-read-failed'), { code: 'png-read-failed' }));
  reader.readAsArrayBuffer(blob);
});
const canvasBlob = canvas => new Promise((resolve, reject) => {
  try {
    if (typeof canvas.toBlob !== 'function') return reject(Object.assign(new Error('canvas-to-blob-unavailable'), { code: 'canvas-to-blob-unavailable' }));
    canvas.toBlob(blob => blob ? resolve(blob) : reject(Object.assign(new Error('png-encode-failed'), { code: 'png-encode-failed' })), 'image/png');
  } catch (error) { reject(error); }
});
async function probeForeignObject() {
  if (foreignObjectSupport !== undefined) return foreignObjectSupport;
  const svg = '<svg xmlns="' + SVG_NS + '" xmlns:xhtml="' + XHTML_NS + '" width="1" height="1"><foreignObject x="0" y="0" width="1" height="1"><div xmlns="' + XHTML_NS + '" style="width:1px;height:1px;background:rgb(17,34,51)"></div></foreignObject></svg>';
  try {
    const image = await loadImage(dataSvgUrl(svg), 1500);
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) fail('canvas-unavailable');
    context.drawImage(image, 0, 0);
    const pixel = context.getImageData(0, 0, 1, 1).data;
    foreignObjectSupport = pixel[0] === 17 && pixel[1] === 34 && pixel[2] === 51 && pixel[3] === 255;
  } catch (_) { foreignObjectSupport = false; }
  return foreignObjectSupport;
}
function inspectStyleSheets(warnings) {
  const visit = rules => {
    for (const rule of rules) {
      if (rule.type === 5 || String(rule.cssText || '').toLowerCase().startsWith('@font-face')) warn(warnings, 'webfont-not-guaranteed');
      if (rule.cssRules) visit(rule.cssRules);
    }
  };
  for (const sheet of Array.from(document.styleSheets || [])) {
    try { visit(sheet.cssRules || []); } catch (_) { warn(warnings, 'stylesheet-inaccessible'); }
  }
}
function inlineStyle(element, clone, warnings, styleBudget) {
  let computed;
  try { computed = window.getComputedStyle(element); } catch (_) { return; }
  const declarations = [];
  for (let index = 0; index < computed.length; index += 1) {
    const property = computed.item(index);
    if (!property) continue;
    let value = computed.getPropertyValue(property);
    if (!value) continue;
    if (property.startsWith('animation') || property.startsWith('transition')) {
      if (value !== 'none' && value !== '0s' && value !== '0s ease 0s 1 normal none running') warn(warnings, 'animation-sampled');
      if (property === 'animation' || property === 'animation-name') value = 'none';
      else if (property === 'transition' || property === 'transition-property') value = 'none';
    }
    value = value.replace(/url\(([^)]*)\)/gi, (match, raw) => {
      const url = String(raw).trim().replace(/^['"]|['"]$/g, '');
      if (/^data:/i.test(url)) return match;
      warn(warnings, 'external-style-resource-omitted');
      return 'none';
    });
    const declaration = property + ':' + value + ';';
    styleBudget.bytes += declaration.length * 2;
    if (styleBudget.bytes > MAX_SVG_BYTES) fail('computed-style-budget-exceeded');
    declarations.push(declaration);
  }
  clone.setAttribute('style', declarations.join(''));
}
function isDataImage(value) {
  return typeof value === 'string' && /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);/i.test(value.trim());
}
function scrubUrlAttributes(source, clone, warnings) {
  for (const attribute of Array.from(clone.attributes || [])) {
    const name = attribute.name.toLowerCase();
    const value = attribute.value || '';
    if (name.startsWith('on') || name === 'srcdoc') {
      clone.removeAttribute(attribute.name);
      continue;
    }
    if (name === 'srcset') {
      if (value) warn(warnings, 'external-image-omitted');
      clone.removeAttribute(attribute.name);
      continue;
    }
    if (name === 'src' || name === 'poster' || name === 'background') {
      if (value && !isDataImage(value)) {
        warn(warnings, source.tagName.toLowerCase() === 'video' ? 'video-content-omitted' : 'external-image-omitted');
        clone.removeAttribute(attribute.name);
      }
      continue;
    }
    if (name === 'href' || name === 'xlink:href') {
      if (value && !value.startsWith('#') && !isDataImage(value)) {
        warn(warnings, 'resource-url-omitted');
        clone.setAttribute(attribute.name, '#');
      }
    }
  }
}
function copyLiveState(source, clone, warnings, styleBudget) {
  const tag = source.tagName.toLowerCase();
  if (tag === 'input') {
    const value = String(source.value || '');
    styleBudget.bytes += value.length * 2;
    if (styleBudget.bytes > MAX_SVG_BYTES) fail('live-state-budget-exceeded');
    clone.setAttribute('value', value);
    if (source.checked) clone.setAttribute('checked', ''); else clone.removeAttribute('checked');
    if (source.type === 'password' || source.type === 'file') clone.setAttribute('value', '');
    warn(warnings, 'form-state-sampled');
  } else if (tag === 'textarea') {
    const value = String(source.value || '');
    styleBudget.bytes += value.length * 2;
    if (styleBudget.bytes > MAX_SVG_BYTES) fail('live-state-budget-exceeded');
    clone.textContent = value;
    warn(warnings, 'form-state-sampled');
  } else if (tag === 'select') {
    const sourceOptions = Array.from(source.options || []);
    const cloneOptions = Array.from(clone.options || []);
    sourceOptions.forEach((option, index) => {
      if (cloneOptions[index]) {
        if (option.selected) cloneOptions[index].setAttribute('selected', '');
        else cloneOptions[index].removeAttribute('selected');
      }
    });
    warn(warnings, 'form-state-sampled');
  }
}
function makePlaceholder(source, styleText) {
  const placeholder = document.createElementNS(XHTML_NS, 'div');
  placeholder.setAttribute('style', styleText + 'animation:none!important;transition:none!important;');
  const box = source.getBoundingClientRect();
  if (box.width > 0) placeholder.style.width = box.width + 'px';
  if (box.height > 0) placeholder.style.height = box.height + 'px';
  return placeholder;
}
function prepareClone(root, width, height, warnings) {
  const walker = document.createTreeWalker(root, 0xFFFFFFFF);
  const sourceNodes = [root];
  let sourceBytes = 0;
  let visited = 1;
  const addSourceText = value => {
    sourceBytes += String(value || '').length * 2;
    if (sourceBytes > MAX_SVG_BYTES) fail('source-dom-byte-budget-exceeded');
  };
  if (root.attributes) for (const attribute of Array.from(root.attributes)) addSourceText(attribute.value);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    visited += 1;
    if (visited > MAX_DOM_NODES) fail('dom-node-budget-exceeded');
    if (node.nodeType === 1) {
      sourceNodes.push(node);
      if (node.attributes) for (const attribute of Array.from(node.attributes)) addSourceText(attribute.value);
    } else if (node.nodeType === 3 || node.nodeType === 8) addSourceText(node.nodeValue);
  }
  const clone = root.cloneNode(true);
  const cloneNodes = [clone, ...Array.from(clone.querySelectorAll('*'))];
  const pairs = sourceNodes.map((source, index) => [source, cloneNodes[index]]).filter(pair => pair[1]);
  const styleBudget = { bytes: 0 };
  for (const [source, target] of pairs) {
    if (source.shadowRoot) warn(warnings, 'shadow-dom-coverage-unverified');
    const before = window.getComputedStyle(source, '::before').content;
    const after = window.getComputedStyle(source, '::after').content;
    if ((before && before !== 'none' && before !== 'normal') || (after && after !== 'none' && after !== 'normal')) warn(warnings, 'pseudo-elements-omitted');
    const tag = source.tagName.toLowerCase();
    if (tag === 'style' || tag === 'link' || tag === 'base') {
      target.remove();
      continue;
    }
    inlineStyle(source, target, warnings, styleBudget);
    scrubUrlAttributes(source, target, warnings);
    copyLiveState(source, target, warnings, styleBudget);
    if (tag === 'canvas') {
      warn(warnings, 'canvas-content-omitted');
      target.replaceWith(makePlaceholder(source, target.getAttribute('style') || ''));
    } else if (tag === 'video') {
      warn(warnings, 'video-content-omitted');
      target.replaceWith(makePlaceholder(source, target.getAttribute('style') || ''));
    } else if (tag === 'audio' || tag === 'object' || tag === 'embed' || tag === 'iframe') {
      warn(warnings, tag === 'audio' ? 'media-content-omitted' : 'nested-content-omitted');
      target.replaceWith(makePlaceholder(source, target.getAttribute('style') || ''));
    } else if (tag === 'script' || tag === 'noscript') {
      target.remove();
    }
  }
  clone.setAttribute('style', (clone.getAttribute('style') || '') + 'width:' + width + 'px!important;height:' + height + 'px!important;max-width:none!important;max-height:none!important;overflow:hidden!important;animation:none!important;transition:none!important;');
  return clone;
}
async function captureViewport() {
  const warnings = new Set(['foreignobject-rendering-unverified', 'shadow-dom-coverage-unverified']);
  const width = Math.floor(window.innerWidth || document.documentElement.clientWidth || 0);
  const height = Math.floor(window.innerHeight || document.documentElement.clientHeight || 0);
  if (!width || !height || width > MAX_EDGE || height > MAX_EDGE || width * height > MAX_PIXELS) fail('capture-dimensions-out-of-range');
  if (window.scrollX || window.scrollY) warn(warnings, 'scrolled-document-best-effort');
  if (typeof document.fonts !== 'undefined' && document.fonts.size) warn(warnings, 'webfont-not-guaranteed');
  if (document.fonts && document.fonts.ready) {
    await Promise.race([document.fonts.ready.catch(() => {}), new Promise(resolve => window.setTimeout(resolve, 500))]);
  }
  inspectStyleSheets(warnings);
  if (!await probeForeignObject()) fail('foreignobject-not-supported-by-this-webview');
  const root = document.documentElement;
  if (!root) fail('document-root-unavailable');
  const clone = prepareClone(root, width, height, warnings);
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('xmlns', SVG_NS);
  svg.setAttribute('xmlns:xhtml', XHTML_NS);
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
  const foreign = document.createElementNS(SVG_NS, 'foreignObject');
  foreign.setAttribute('x', '0');
  foreign.setAttribute('y', '0');
  foreign.setAttribute('width', String(width));
  foreign.setAttribute('height', String(height));
  const container = document.createElementNS(XHTML_NS, 'div');
  container.setAttribute('xmlns', XHTML_NS);
  container.setAttribute('style', 'width:' + width + 'px;height:' + height + 'px;overflow:hidden;');
  container.appendChild(clone);
  foreign.appendChild(container);
  svg.appendChild(foreign);
  const serialized = new XMLSerializer().serializeToString(svg);
  const sourceBytes = utf8(serialized);
  if (sourceBytes.byteLength > MAX_SVG_BYTES) fail('svg-byte-budget-exceeded');
  const image = await loadImage(dataSvgUrl(serialized), 5000);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) fail('canvas-unavailable');
  context.clearRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  const blob = await withTimeout(canvasBlob(canvas), 3000, 'png-encode-timeout');
  if (blob.size > MAX_PNG_BYTES) fail('png-byte-budget-exceeded');
  const buffer = await fileBuffer(blob);
  const bytes = new Uint8Array(buffer);
  const dimensions = validatePng(bytes);
  return { pngBase64: base64(bytes), width: dimensions.width, height: dimensions.height, warnings: Array.from(warnings).slice(0, 32) };
}
function onMessage(event) {
  if (!event || event.source !== window.parent || event.origin !== EXPECTED_PARENT_ORIGIN) return;
  const message = event.data;
  if (!message || message.channel !== CHANNEL || message.version !== VERSION || message.type !== 'capture:request'
    || !exactKeys(message, ['channel', 'version', 'type', 'requestId', 'nonce'])
    || !isToken(message.requestId, 128) || !isToken(message.nonce, 128)) return;
  if (busy) {
    response('capture:error', message.requestId, message.nonce, { code: 'capture-in-progress' });
    return;
  }
  busy = true;
  const task = captureViewport();
  let taskSettled = false;
  let timedOut = false;
  const releaseAfterSettlement = () => {
    taskSettled = true;
    if (timedOut) busy = false;
  };
  task.then(releaseAfterSettlement, releaseAfterSettlement);
  withTimeout(task, 9000, 'capture-timeout')
    .then(result => response('capture:result', message.requestId, message.nonce, {
      pngBase64: result.pngBase64,
      width: result.width,
      height: result.height,
      partial: true,
      warnings: result.warnings
    }))
    .catch(error => response('capture:error', message.requestId, message.nonce, { code: String(error && error.code || 'capture-failed').slice(0, 64) }))
    .finally(() => {
      timedOut = true;
      if (taskSettled) busy = false;
    });
}
window.addEventListener('message', onMessage);
})();`
}
