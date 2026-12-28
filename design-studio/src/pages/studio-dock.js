import { isSafeInlineBitmap } from '../content-security/index.mjs';

const HTML = new Set(('a abbr address article aside b bdi bdo blockquote br button caption code col colgroup dd del details div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr i img input label legend li main mark menu meter nav ol optgroup option output p picture pre progress q s section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul wbr').split(' '));
const SVG = new Set('svg g path rect line polygon polyline ellipse circle text tspan defs lineargradient radialgradient stop clippath mask title desc'.split(' '));
const SVG_ATTR = new Set('viewbox d points x y x1 y1 x2 y2 dx dy rx ry r cx cy fx fy fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset fill-rule clip-rule fill-opacity stroke-opacity opacity offset stop-color stop-opacity transform gradientunits gradienttransform text-anchor font-size font-weight preserveaspectratio clip-path mask'.split(' '));
const ATTR = new Set('id class style title alt dir lang width height colspan rowspan open checked selected placeholder role aria-label'.split(' '));
const SVG_NS = 'http://www.w3.org/2000/svg';
const CONTROL = new Set(['button', 'input', 'select', 'textarea', 'fieldset']);
const STYLE = ['color', 'backgroundColor', 'fontSize', 'fontWeight', 'borderRadius', 'padding', 'display'];
const get = name => document.getElementById(`dock-${name}`);

function valid(condition) {
  if (!condition) throw new Error('当前页面需要兼容预览。');
}

function label(value, fallback) {
  const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return name && !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]|(?:https?|javascript|file|blob|data):|(?:pair|token|secret)=/iu.test(name) ? name : fallback;
}

function safeStyle(source, page) {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@import\s+(?:url\([^)]*\)|"[^"]*"|'[^']*'|[^;])+;?/giu, '');
  const safe = css.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/giu, (match, double, single, plain) => {
    const value = (double ?? single ?? plain).trim();
    return value.startsWith('#') && /^#[A-Za-z_][\w:.-]*$/u.test(value) || isSafeInlineBitmap(value) ? match : 'none';
  });
  const inspected = safe.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/giu, '');
  valid(!/\\|@(?!media\b|supports\b|layer\b|font-face\b|(?:-webkit-)?keyframes\b)|:host|::slotted|::part|(?:src|paint|element|expression)\s*\(|-moz-binding|behavior\s*:/i.test(inspected));
  return safe.replace(/(\d+(?:\.\d+)?)(?:[dls])?v([hw])\b/gi, (_, n, direction) => `${Number(n) * (direction.toLowerCase() === 'w' ? page.width : page.height) / 100}px`);
}

function buildPage(page) {
  valid(typeof page.html === 'string' && page.html.length <= 384 * 1024);
  const doc = new DOMParser().parseFromString(page.html, 'text/html');
  const host = document.createElement('div');
  host.id = 'dock-paper';
  host.setAttribute('aria-hidden', 'true');
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = ':host{all:initial;display:block} [data-page]{background:white;color:black;font:16px/normal sans-serif} [data-body]{margin:8px} *{animation:none!important;transition:none!important;scroll-behavior:auto!important;caret-color:transparent!important}';
  root.append(style);
  let count = 0, bitmaps = 0;

  function clone(source, depth) {
    valid(++count <= 6000 && depth <= 64);
    if (source.nodeType === 3) return document.createTextNode(source.data);
    if (source.nodeType !== 1) return null;
    const tag = source.localName.toLowerCase();
    if (tag === 'style') {
      const sheet = document.createElement('style');
      const css = safeStyle(source.textContent, page);
      sheet.textContent = css.replace(/:root\b|(^|[\s,>{+~])html(?=[\s,.#:{[>+~]|$)/gi, (_, space) => `${space || ''}[data-page]`)
        .replace(/(^|[\s,>{+~])body(?=[\s,.#:{[>+~]|$)/gi, '$1[data-body]');
      root.append(sheet);
      return null;
    }
    if (['meta', 'title', 'noscript', 'link', 'source'].includes(tag)) return null;
    const svg = source.namespaceURI === SVG_NS;
    const wrapper = tag === 'body' || tag === 'html';
    valid(svg ? SVG.has(tag) : wrapper || HTML.has(tag));
    const node = svg ? document.createElementNS(SVG_NS, source.localName) : document.createElement(wrapper ? 'div' : tag);
    if (wrapper) node.setAttribute(tag === 'body' ? 'data-body' : 'data-page', '');
    for (const attr of source.attributes) {
      const name = attr.name.toLowerCase();
      if (tag === 'img' && name === 'src') {
        valid(isSafeInlineBitmap(attr.value) && ++bitmaps <= 32);
        node.src = attr.value;
      } else if (ATTR.has(name) || svg && SVG_ATTR.has(name)) {
        const value = name === 'style' || svg && SVG_ATTR.has(name) ? safeStyle(attr.value, page) : attr.value;
        node.setAttribute(attr.name, value);
      } else if (tag === 'input' && name === 'type' && /^(?:radio|checkbox|range|button|text|number|search|email)$/i.test(attr.value)) {
        node.type = attr.value;
      }
    }
    if (CONTROL.has(tag)) node.disabled = true;
    if (tag === 'img') valid(node.hasAttribute('src'));
    if (tag !== 'html') for (const child of source.childNodes) {
      const next = clone(child, depth + 1);
      if (next) node.append(next);
    }
    return node;
  }

  for (const sheet of doc.head.querySelectorAll('style')) clone(sheet, 0);
  const html = clone(doc.documentElement, 0);
  const body = clone(doc.body, 0);
  valid(body.children.length || body.textContent.trim());
  html.append(body);
  root.append(html);
  return { root, host, body };
}

function elementPath(node, body) {
  const parts = [];
  while (node && node !== body) {
    let index = 1;
    for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (sibling.localName === node.localName) index++;
    }
    parts.unshift(`${node.localName}:nth-of-type(${index})`);
    node = node.parentElement;
  }
  const path = ['body', ...parts].join(' > ');
  valid(node === body && path.length <= 512);
  return path;
}

window.createDockView = function ({ request, announce, resize, report }) {
  const screen = get('live'), viewport = get('viewport'), hit = get('hit'), marker = get('marker');
  const size = get('size'), tools = get('tools'), target = get('target'), add = get('add'), clear = get('clear');
  const position = get('position'), context = get('context'), prev = get('prev'), next = get('next');
  const pick = get('pick'), box = get('box'), plus = get('in'), minus = get('out');
  let page, rendered, selection, gesture, incompatible, received, notice;
  let editing = false, rectangle = false, locked = true, fresh = false, frozen = false;
  let zoom = 1, scale = 1, height = 0;

  function buttons() {
    const disabled = !fresh || locked || !editing || frozen;
    prev.disabled = disabled || page?.index === 0;
    next.disabled = disabled || page?.index + 1 >= page?.count;
    add.disabled = disabled || !selection || !page?.bound;
    clear.disabled = disabled;
    clear.hidden = !selection;
    pick.disabled = box.disabled = disabled;
    plus.disabled = disabled || zoom >= 4;
    minus.disabled = disabled || zoom <= 1;
    size.disabled = locked || frozen;
    size.hidden = !rendered;
    tools.hidden = !editing || !rendered;
    position.textContent = page ? `${page.index + 1}/${page.count}` : '';
    size.setAttribute('aria-label', editing ? '切换到迷你预览' : '展开选区工具');
    size.setAttribute('aria-pressed', String(editing));
    pick.setAttribute('aria-pressed', String(!rectangle));
    box.setAttribute('aria-pressed', String(rectangle));
    document.body.dataset.mode = frozen ? 'ball' : editing ? 'edit' : 'mini';
    document.body.dataset.box = String(rectangle && editing);
    document.body.dataset.live = String(fresh);
    if (selection) {
      const { name, locator, rect } = selection;
      target.textContent = `${name || '已选区域'} · ${rect.width}×${rect.height} ${locator || `(${rect.x}, ${rect.y})`}`;
      target.title = target.textContent;
    } else {
      target.removeAttribute('title');
      target.textContent = !fresh ? '等待新画面，暂时无法点选' : !page.bound ? '请在工作台绑定会话' : rectangle ? '拖动框选，仅追加到草稿' : '点选元素，仅追加到草稿';
    }
  }

  function highlight(rect) {
    marker.hidden = !rect;
    if (!rect) return;
    Object.assign(marker.style, { left: `${rect.x * scale}px`, top: `${rect.y * scale}px`, width: `${rect.width * scale}px`, height: `${rect.height * scale}px` });
  }

  function layout() {
    if (!rendered || !page || screen.hidden || !screen.clientWidth || !screen.clientHeight) return;
    scale = Math.min(screen.clientWidth / page.width, screen.clientHeight / page.height) * zoom;
    const { host } = rendered;
    Object.assign(host.style, { width: `${page.width}px`, height: `${page.height}px`, transform: `scale(${scale})` });
    height = Math.min(32768, Math.max(page.height, host.scrollHeight));
    host.style.height = `${height}px`;
    viewport.style.width = `${page.width * scale}px`;
    viewport.style.height = `${height * scale}px`;
    viewport.style.marginTop = `${Math.max(0, (screen.clientHeight - height * scale) / 2)}px`;
    highlight(selection?.rect);
  }

  function choose(value, send = true) {
    selection = value;
    gesture = null;
    buttons();
    highlight(value?.rect);
    if (send && fresh) announce({ token: page.token, selection: value });
  }

  function point(event) {
    const rect = viewport.getBoundingClientRect();
    return { x: Math.min(page.width, Math.max(0, Math.round((event.clientX - rect.left) / scale))),
      y: Math.min(height, Math.max(0, Math.round((event.clientY - rect.top) / scale))) };
  }

  function region(a, b) {
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
  }

  function element(event) {
    if (rendered.bitmap) {
      const { x, y } = point(event);
      let best;
      for (const item of rendered.targets) {
        const r = item.rect;
        if (x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height
          && (!best || r.width * r.height <= best.rect.width * best.rect.height)) best = item;
      }
      if (best) return best;
      const side = Math.min(48, page.width, page.height);
      return { kind: 'region', rect: { x: Math.max(0, Math.min(page.width - side, x - side / 2)),
        y: Math.max(0, Math.min(page.height - side, y - side / 2)), width: side, height: side } };
    }
    const { root, body } = rendered;
    let node;
    hit.style.pointerEvents = 'none';
    try { node = root.elementFromPoint(event.clientX, event.clientY); }
    finally { hit.style.pointerEvents = ''; }
    valid(node && body.contains(node));
    const style = getComputedStyle(node);
    const styles = {};
    for (const key of STYLE) {
      const value = style[key];
      if (value && value.length <= 96 && /^[\w .,()%+-]+$/.test(value)) styles[key] = value;
    }
    const bounds = node.getBoundingClientRect();
    const rect = region(point({ clientX: bounds.left, clientY: bounds.top }), point({ clientX: bounds.right, clientY: bounds.bottom }));
    valid(rect.width && rect.height);
    const name = label(node.getAttribute('aria-label') || node.alt || node.title || (node.textContent.length <= 64 ? node.textContent : ''), node.localName);
    return { kind: 'element', rect, name: name.length <= 64 ? name : node.localName, locator: elementPath(node, body), styles };
  }

  hit.addEventListener('pointerdown', event => {
    if (!fresh || locked || frozen || gesture || !event.isPrimary || event.button !== 0) return;
    gesture = { id: event.pointerId, start: point(event), x: event.clientX, y: event.clientY };
    hit.setPointerCapture(event.pointerId);
  });
  hit.addEventListener('pointermove', event => {
    if (gesture?.id === event.pointerId && rectangle) highlight(region(gesture.start, point(event)));
  });
  hit.addEventListener('lostpointercapture', () => { gesture = null; highlight(selection?.rect); });
  hit.addEventListener('pointerup', event => {
    if (gesture?.id !== event.pointerId || !fresh || locked) return;
    const { start, x, y } = gesture;
    gesture = null;
    try {
      if (rectangle) {
        const rect = region(start, point(event));
        valid(rect.width * scale >= 3 && rect.height * scale >= 3);
        choose({ kind: 'region', rect });
      } else if (Math.hypot(x - event.clientX, y - event.clientY) <= 6) {
        choose(element(event));
        if (!editing) void changeSize();
      }
    } catch {
      choose(null);
      report('无法定位，请重新点选或框选。', 'error');
    }
  });

  function zoomBy(factor) {
    const center = { x: (screen.scrollLeft + screen.clientWidth / 2) / scale,
      y: (screen.scrollTop + screen.clientHeight / 2 - viewport.offsetTop) / scale };
    zoom = Math.max(1, Math.min(4, zoom * factor));
    buttons();
    layout();
    screen.scrollLeft = center.x * scale - screen.clientWidth / 2;
    screen.scrollTop = center.y * scale - screen.clientHeight / 2 + viewport.offsetTop;
  }

  function render(info, bitmap) {
    if (info.waiting) {
      reset();
      report('等待工作台确认当前页面。', 'pending');
      return true;
    }
    if (info.fallback && !bitmap && !(rendered?.bitmap && page.token === info.token && info.unchanged)) {
      fresh = false;
      choose(null, false);
      context.hidden = false;
      context.textContent = info.syncing ? '正在更新 · 旧选区已清除' : '当前为兼容预览 · 静态快照';
      return false;
    }
    try {
      valid(typeof info.token === 'string' && info.token.length <= 64 && /^[a-f0-9]{32}$/.test(info.fingerprint)
        && [info.width, info.height].every(x => Number.isInteger(x) && x >= 64 && x <= 4096)
        && Number.isInteger(info.index) && Number.isInteger(info.count) && info.index >= 0 && info.index < info.count && info.count <= 13);
      const changed = info.token !== page?.token || !!info.fallback !== !!rendered?.bitmap;
      if (changed || bitmap) {
        let nextRender;
        if (bitmap) {
          bitmap.id = 'dock-paper';
          bitmap.alt = '兼容预览，轻触选取位置';
          nextRender = { host: bitmap, bitmap: true, targets: info.targets || [] };
        } else nextRender = buildPage(info);
        get('paper').replaceWith(nextRender.host);
        rendered = nextRender;
        screen.hidden = false;
        screen.scrollTop = screen.scrollLeft = 0;
        zoom = 1;
        incompatible = bitmap ? info.token : undefined;
        if (changed) {
          received = undefined;
          notice = selection ? '页面已更新，请重新选择' : '';
          selection = gesture = null;
        }
      }
      page = info;
      fresh = true;
      const shared = info.shared;
      if (shared?.fingerprint === info.fingerprint && received !== shared.id) {
        received = shared.id;
        const echoed = selection && shared.rect && ['x', 'y', 'width', 'height'].every(key => selection.rect[key] === shared.rect[key]);
        if (!echoed) selection = shared.rect ? { kind: 'region', rect: shared.rect } : null;
      }
      const extra = [label(shared?.ai, ''), label(shared?.reference, '')].filter(Boolean).join(' · ');
      context.hidden = !extra;
      context.textContent = extra;
      buttons();
      layout();
      const mode = rendered.bitmap ? (rendered.targets.length ? '兼容点选' : '兼容选区') : '实时预览';
      report(`${mode} · ${info.index + 1}/${info.count} · ${notice || (editing ? `${Math.round(scale * 100)}%` : '轻触画面选取')}`, 'good');
      notice = '';
    } catch {
      incompatible = info.token;
      fresh = false;
      choose(null, false);
      report('页面不兼容，正在请求静态快照。', 'pending');
    }
    return true;
  }

  function reset() {
    fresh = false;
    page = rendered = selection = gesture = received = incompatible = null;
    const replacement = document.createElement('div');
    replacement.id = 'dock-paper';
    get('paper').replaceWith(replacement);
    screen.hidden = context.hidden = true;
    buttons();
  }

  pick.addEventListener('click', () => { rectangle = false; buttons(); });
  box.addEventListener('click', () => { rectangle = true; buttons(); });
  plus.addEventListener('click', () => zoomBy(1.5));
  minus.addEventListener('click', () => zoomBy(1 / 1.5));
  clear.addEventListener('click', () => choose(null));
  prev.addEventListener('click', () => request('select', { token: page.token, index: page.index - 1 }));
  next.addEventListener('click', () => request('select', { token: page.token, index: page.index + 1 }));
  add.addEventListener('click', () => {
    if (!add.disabled && selection) request('draft', { token: page.token, selection });
  });
  size.addEventListener('click', changeSize);
  async function changeSize() {
    const expand = !editing;
    size.disabled = true;
    try {
      await resize(...dimensions(false, expand));
      editing = expand;
      zoom = 1;
      rectangle = false;
    } catch {
      editing = expand;
      report('窗口尺寸未变，仍可使用选区工具。', 'pending');
    }
    buttons();
    layout();
  }
  function dimensions(ball, full = editing) {
    if (ball) return [56, 56];
    if (!full) return [264, 448];
    return [Math.min(360, Math.max(264, window.screen.availWidth - 16)), Math.min(660, Math.max(448, window.screen.availHeight - 96))];
  }
  new ResizeObserver(layout).observe(screen);
  screen.addEventListener('load', layout, true);
  return {
    render, reset, dimensions,
    query: () => ({ interactive: true, ...(page && rendered ? { token: page.token } : {}), ...(incompatible ? { incompatible } : {}) }),
    lock(value) { locked = value; buttons(); },
    fold(value) { frozen = value; buttons(); },
    stale() { fresh = false; choose(null, false); },
    snapshot() {
      const fallback = incompatible;
      reset();
      incompatible = fallback;
    },
    get showing() { return !screen.hidden; },
  };
};
