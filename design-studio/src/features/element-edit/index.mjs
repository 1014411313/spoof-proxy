const STYLE = `
.element-edit,
.element-edit * { box-sizing: border-box; }
.element-edit {
  --ee-bg: var(--bg, #121416);
  --ee-panel: var(--surface, #202326);
  --ee-line: var(--line, #2d3b52);
  --ee-line-strong: var(--line-strong, #435571);
  --ee-text: var(--text, #edf3ff);
  --ee-muted: var(--text-muted, #9caac2);
  --ee-subtle: var(--text-subtle, #71809a);
  --ee-accent: var(--accent, #78a9ff);
  --ee-field: var(--surface-muted, #181a1d);
  --ee-danger: var(--danger, #ff8293);
  width: 100%;
  min-width: 0;
  color: var(--ee-text);
  background: var(--ee-bg);
  font: var(--ds-body, 13px)/1.45 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
.element-edit button,
.element-edit input,
.element-edit select,
.element-edit textarea { font: inherit; }
.element-edit [hidden] { display: none !important; }
.element-edit__shell { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--ds-gap, 8px); width: min(100%, 850px); min-width: 0; margin: 0 auto; padding: var(--ds-pad, 12px); }
.element-edit__header { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.element-edit__header .element-edit__button { flex: 0 0 auto; }
.element-edit__heading { min-width: 0; }
.element-edit__heading h2 { font-size: 14px; }
.element-edit h2,
.element-edit h3,
.element-edit p { margin: 0; }
.element-edit .element-edit__intro { margin-top: 2px; color: var(--ee-muted); font-size: 12px; }
.element-edit__notice { min-width: 0; padding: 8px 10px; border: 1px solid var(--ee-line); border-radius: 9px; color: var(--ee-muted); background: rgba(255,255,255,.035); overflow-wrap: anywhere; }
.element-edit__notice[data-tone="error"],
.element-edit__notice[data-tone="conflict"] { border-color: var(--ee-danger); color: var(--ee-danger); background: var(--danger-soft, #43252c); }
.element-edit__notice[data-tone="success"] { color: var(--success, #72d6a0); background: var(--success-soft, #18382d); }
.element-edit__empty { display: grid; place-items: center; padding: 14px; border: 1px dashed var(--ee-line-strong); border-radius: 12px; color: var(--ee-muted); background: var(--ee-panel); text-align: center; }
.element-edit__empty strong { display: block; margin-bottom: 4px; color: var(--ee-text); }
.element-edit__content { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--ds-gap, 8px); min-width: 0; }
.element-edit__picker { min-width: 0; }
.element-edit__picker select { max-width: 100%; text-overflow: ellipsis; }
.element-edit__picker option { color: var(--ee-text); background: var(--ee-panel); }
.element-edit__fold > summary { min-height: var(--ds-control, 44px); padding: 12px 10px; font-weight: 650; cursor: pointer; }
.element-edit__fold > summary:focus-visible { outline: 2px solid var(--ee-accent); outline-offset: -2px; }
.element-edit__fold[open] > summary { color: var(--ee-accent); margin-bottom: 7px; border-bottom: 1px solid var(--ee-line); }
.element-edit__fold[open] > :not(summary) { padding: 0 10px 10px; }
.element-edit__fold:has([aria-invalid="true"]) > summary::after { content: ' · 请修正'; color: var(--ee-danger); }
.element-edit__draft-status { color: var(--ee-muted); font-size: 12px; }
.element-edit__saved { display: block; min-width: 0; color: var(--ee-text); user-select: text; }
.element-edit__changes { margin-top: 8px !important; color: var(--ee-muted); font-size: 12px; white-space: pre-wrap; }
.element-edit__card { min-width: 0; padding: 10px; border: 1px solid var(--ee-line); border-radius: var(--ds-corner, 10px); background: var(--ee-panel); }
.element-edit__card.element-edit__fold { padding: 0; }
.element-edit__summary-tag { margin-inline-start: 6px; color: var(--ee-subtle); font-weight: 400; font-size: 12px; }
.element-edit__chat { display: flex; align-items: center; justify-content: space-between; gap: 8px; border-top: 1px solid var(--ee-line); padding-top: 8px; }
.element-edit__chat .element-edit__button { flex-shrink: 0; }
.element-edit__card-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; min-width: 0; margin-bottom: 10px; }
.element-edit__card-heading h2 { min-width: 0; font-size: 14px; font-weight: 700; }
.element-edit__card-heading span { color: var(--ee-subtle); font-size: 12px; }
.element-edit__element-title { min-width: 0; color: var(--ee-text); font-size: 15px; font-weight: 760; overflow-wrap: anywhere; }
.element-edit__chips { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; margin-top: 7px; }
.element-edit__chip { display: inline-flex; align-items: center; min-height: 22px; max-width: 100%; padding: 2px 7px; border: 1px solid var(--ee-line); border-radius: 999px; color: var(--ee-muted); background: rgba(255,255,255,.03); font-size: 12px; overflow-wrap: anywhere; }
.element-edit__facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; min-width: 0; margin-top: 12px; }
.element-edit__fact { min-width: 0; padding: 8px 9px; border-radius: 8px; background: var(--ee-field); }
.element-edit__fact-label { display: block; color: var(--ee-subtle); font-size: 10px; font-weight: 700; }
.element-edit__fact-value { display: block; min-width: 0; margin-top: 2px; color: var(--ee-muted); overflow-wrap: anywhere; white-space: pre-wrap; }
.element-edit__code { color: var(--ee-accent); font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; word-break: break-word; }
.element-edit__text-preview { max-height: 130px; overflow: auto; }
.element-edit__style-groups { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; min-width: 0; }
.element-edit__group { min-width: 0; }
.element-edit__group h3 { margin-bottom: 8px; color: var(--ee-text); font-size: 11px; font-weight: 740; }
.element-edit__field-list { display: grid; gap: 7px; min-width: 0; }
.element-edit__field { display: grid; grid-template-columns: minmax(0, 1fr) minmax(90px, 1.1fr); align-items: center; gap: 8px; min-width: 0; }
.element-edit__field label { min-width: 0; color: var(--ee-muted); font-size: 12px; overflow-wrap: anywhere; }
.element-edit__input,
.element-edit__textarea { width: 100%; min-width: 0; border: 1px solid var(--ee-line-strong); border-radius: 7px; color: var(--ee-text); background: var(--ee-field); }
.element-edit__input { min-height: var(--ds-control, 44px); padding: 6px 8px; }
.element-edit__input::placeholder,
.element-edit__textarea::placeholder { color: var(--ee-subtle); }
.element-edit__input[aria-invalid="true"],
.element-edit__textarea[aria-invalid="true"] { border-color: var(--ee-danger); }
.element-edit__input:focus-visible,
.element-edit__textarea:focus-visible,
.element-edit__button:focus-visible { outline: 2px solid var(--ee-accent); outline-offset: 2px; }
.element-edit__text-field { display: grid; gap: 6px; min-width: 0; }
.element-edit__text-field label { color: var(--ee-text); font-size: 13px; font-weight: 650; }
.element-edit__textarea { min-height: 74px; resize: vertical; padding: 8px 9px; line-height: 1.45; }
.element-edit__helper { color: var(--ee-subtle); font-size: 12px; }
.element-edit__actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; min-width: 0; }
.element-edit__button { display: inline-flex; align-items: center; justify-content: center; min-width: 0; min-height: var(--ds-control, 44px); padding: 6px 8px; border: 1px solid var(--ee-line-strong); border-radius: 8px; color: var(--ee-text); background: var(--ee-panel); cursor: pointer; transition: transform 200ms ease; }
.element-edit__button:hover:not(:disabled) { border-color: var(--ee-accent); }
.element-edit__button:active:not(:disabled) { transform: translateY(1px); }
.element-edit__button:disabled { cursor: not-allowed; opacity: .52; }
.element-edit__button--primary { border-color: var(--ee-accent); color: var(--on-accent, #101820); background: var(--ee-accent); }
.element-edit__button--quiet { color: var(--ee-muted); background: transparent; }
.element-edit__sr-only { position: absolute !important; width: 1px !important; height: 1px !important; padding: 0 !important; margin: -1px !important; overflow: hidden !important; clip: rect(0,0,0,0) !important; white-space: nowrap !important; border: 0 !important; }
@media (min-width: 621px) {
  .element-edit__actions { grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); }
}
@media (max-width: 620px) {
  .element-edit__style-groups { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 380px) {
  .element-edit__shell { padding: 9px; }
  .element-edit__facts { grid-template-columns: minmax(0, 1fr); }
  .element-edit__field { grid-template-columns: minmax(0, 1fr) minmax(0, 1.45fr); gap: 6px; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .element-edit__button { transition: none; }
  .element-edit__button:active:not(:disabled) { transform: none; }
}
`;

const ELEMENT_KEYS = ['tag', 'selector', 'text', 'role', 'ariaLabel', 'id', 'classes'];
const RECT_KEYS = ['x', 'y', 'width', 'height'];
const HTML_ATTRIBUTE_ALLOWLIST = new Set(['aria-label', 'title', 'alt', 'placeholder']);
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const LENGTH_UNIT = '(?:px|rem|em|%|vw|vh|vmin|vmax|ch|ex)';
const LENGTH_PATTERN = new RegExp(`^-?(?:0|(?:\\d+(?:\\.\\d+)?|\\.\\d+)${LENGTH_UNIT})$`, 'i');
const NON_NEGATIVE_LENGTH_PATTERN = new RegExp(`^(?:0|(?:\\d+(?:\\.\\d+)?|\\.\\d+)${LENGTH_UNIT})$`, 'i');
const COLOR_NAMES = new Set([
  'black', 'white', 'transparent', 'currentcolor', 'red', 'blue', 'green', 'yellow', 'orange',
  'purple', 'pink', 'gray', 'grey', 'silver', 'navy', 'teal', 'olive', 'maroon', 'lime', 'aqua',
  'fuchsia', 'rebeccapurple', 'inherit', 'initial', 'unset'
]);

let mountInstance = 0;

const STYLE_GROUPS = [
  {
    title: '布局',
    fields: [
      ['display', '显示方式', 'flex'],
      ['position', '定位方式', 'relative'],
      ['width', '宽度', '320px'],
      ['height', '高度', 'auto'],
      ['gap', '间距', '12px'],
      ['flex-direction', '主轴方向', 'row'],
      ['justify-content', '主轴对齐', 'center'],
      ['align-items', '交叉轴对齐', 'center']
    ]
  },
  {
    title: '间距',
    fields: [
      ['padding', '内边距', '12px 16px'],
      ['margin', '外边距', '0']
    ]
  },
  {
    title: '文字',
    fields: [
      ['font-size', '字号', '14px'],
      ['font-weight', '字重', '600'],
      ['line-height', '行高', '1.5'],
      ['letter-spacing', '字距', '0'],
      ['text-align', '对齐', 'left'],
      ['color', '文字颜色', '#edf3ff']
    ]
  },
  {
    title: '表面与边框',
    fields: [
      ['background-color', '背景颜色', '#182131'],
      ['border-radius', '圆角', '8px'],
      ['border-width', '边框宽度', '1px'],
      ['border-style', '边框样式', 'solid'],
      ['border-color', '边框颜色', '#435571'],
      ['opacity', '不透明度', '1']
    ]
  }
];

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasOnlyKeys(value, allowed, required = []) {
  const keys = Object.keys(value);
  return keys.every((key) => allowed.includes(key) && key !== '__proto__' && key !== 'prototype' && key !== 'constructor')
    && required.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function isBoundedString(value, min, max) {
  return typeof value === 'string' && value.length >= min && value.length <= max && !CONTROL_CHARACTERS.test(value);
}

function isRect(value) {
  return isPlainObject(value)
    && hasOnlyKeys(value, RECT_KEYS, RECT_KEYS)
    && RECT_KEYS.every((key) => typeof value[key] === 'number' && Number.isFinite(value[key]) && Math.abs(value[key]) <= 100000)
    && value.width >= 0 && value.height >= 0;
}

export function validateElementSelectPayload(value) {
  try {
    if (!isPlainObject(value) || !hasOnlyKeys(value, ['element', 'rect', 'point'], ['element', 'rect'])) return false;
    const selected = value.element;
    if (!isPlainObject(selected) || !hasOnlyKeys(selected, ELEMENT_KEYS, ['tag', 'selector'])) return false;
    if (!isBoundedString(selected.tag, 1, 64) || !/^[a-z][a-z0-9-]*$/i.test(selected.tag)) return false;
    if (!isBoundedString(selected.selector, 1, 1024)) return false;
    for (const key of ['text', 'role', 'ariaLabel', 'id']) {
      if (selected[key] !== undefined && !isBoundedString(selected[key], 0, key === 'text' ? 2048 : 256)) return false;
    }
    if (selected.classes !== undefined && (!Array.isArray(selected.classes) || selected.classes.length > 32
      || selected.classes.some((item) => !isBoundedString(item, 1, 128)))) return false;
    if (!isRect(value.rect)) return false;
    if (value.point !== undefined) {
      if (!isPlainObject(value.point) || !hasOnlyKeys(value.point, ['x', 'y'], ['x', 'y'])
        || !['x', 'y'].every((key) => typeof value.point[key] === 'number' && Number.isFinite(value.point[key]) && Math.abs(value.point[key]) <= 100000)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isLength(value, nonNegative = false, allowPercent = true) {
  if (typeof value !== 'string') return false;
  const pattern = allowPercent ? (nonNegative ? NON_NEGATIVE_LENGTH_PATTERN : LENGTH_PATTERN) : new RegExp(`^(?:0|(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:px|rem|em|vw|vh|vmin|vmax|ch|ex))$`, 'i');
  return pattern.test(value);
}

function isLengthList(value, maxTokens, nonNegative = false, allowAuto = false) {
  const tokens = value.trim().split(/\s+/);
  return tokens.length > 0 && tokens.length <= maxTokens && tokens.every((token) => (allowAuto && token.toLowerCase() === 'auto') || isLength(token, nonNegative));
}

function isColor(value) {
  const normalized = value.toLowerCase();
  return COLOR_NAMES.has(normalized)
    || /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(value);
}

function validateByProperty(property, value) {
  const normalized = value.trim();
  if (!normalized || normalized.length > 128 || CONTROL_CHARACTERS.test(normalized) || /[;{}<>]/.test(normalized)) return false;
  const lower = normalized.toLowerCase();
  if (['display'].includes(property)) return ['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'none'].includes(lower);
  if (property === 'position') return ['static', 'relative', 'absolute', 'sticky'].includes(lower);
  if (property === 'flex-direction') return ['row', 'row-reverse', 'column', 'column-reverse'].includes(lower);
  if (property === 'justify-content') return ['normal', 'start', 'end', 'center', 'left', 'right', 'flex-start', 'flex-end', 'space-between', 'space-around', 'space-evenly'].includes(lower);
  if (property === 'align-items') return ['normal', 'start', 'end', 'center', 'flex-start', 'flex-end', 'stretch', 'baseline'].includes(lower);
  if (property === 'width' || property === 'height' || property === 'min-width' || property === 'min-height') {
    return ['auto', 'min-content', 'max-content', 'fit-content'].includes(lower) || isLength(normalized, true);
  }
  if (property === 'max-width' || property === 'max-height') {
    return ['none', 'auto', 'min-content', 'max-content', 'fit-content'].includes(lower) || isLength(normalized, true);
  }
  if (property === 'gap') return isLengthList(normalized, 2, true);
  if (property === 'padding') return isLengthList(normalized, 4, true);
  if (property === 'margin') return isLengthList(normalized, 4, false, true);
  if (property === 'font-size') return isLength(normalized, true, false);
  if (property === 'font-weight') return ['normal', 'bold', 'bolder', 'lighter'].includes(lower) || /^(?:[1-9]00|1000)$/.test(lower);
  if (property === 'line-height') return lower === 'normal' || (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(lower) && Number(lower) <= 10) || isLength(normalized, true, false);
  if (property === 'letter-spacing') return lower === 'normal' || isLength(normalized, false, false);
  if (property === 'text-align') return ['left', 'right', 'center', 'justify', 'start', 'end'].includes(lower);
  if (property === 'color' || property === 'background-color' || property === 'border-color') return isColor(normalized);
  if (property === 'border-radius') return isLengthList(normalized, 4, true);
  if (property === 'border-width') return isLengthList(normalized, 4, true, false) && normalized.split(/\s+/).every((token) => isLength(token, true, false));
  if (property === 'border-style') return ['none', 'solid', 'dashed', 'dotted', 'double'].includes(lower);
  if (property === 'opacity') {
    const number = Number(normalized);
    return normalized !== '' && Number.isFinite(number) && number >= 0 && number <= 1;
  }
  return false;
}

export function validateStyleValue(property, value) {
  return typeof property === 'string' && typeof value === 'string'
    && STYLE_GROUPS.some((group) => group.fields.some(([allowedProperty]) => allowedProperty === property))
    && validateByProperty(property, value);
}

export function validateStyleChanges(value) {
  try {
    if (!isPlainObject(value)) return false;
    return Object.keys(value).every((property) => validateStyleValue(property, value[property]));
  } catch {
    return false;
  }
}

export function validateTextDraft(value) {
  return isBoundedString(value, 0, 2048) && !/[<>]/.test(value);
}

export function validateHtmlAttributeValue(attribute, value) {
  return typeof attribute === 'string' && HTML_ATTRIBUTE_ALLOWLIST.has(attribute)
    && isBoundedString(value, 0, attribute === 'alt' ? 512 : 256) && !/[<>]/.test(value);
}

function callbackSource(context) {
  if (context && context.callbacks && typeof context.callbacks === 'object') return context.callbacks;
  if (context && context.actions && typeof context.actions === 'object') return context.actions;
  return context || {};
}

function callbackFrom(context, names) {
  const source = callbackSource(context);
  for (const name of names) {
    if (typeof source[name] === 'function') return source[name].bind(source);
    if (source !== context && context && typeof context[name] === 'function') return context[name].bind(context);
  }
  return null;
}

function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function button(doc, label, action, className = '') {
  const control = element(doc, 'button', `element-edit__button${className ? ` ${className}` : ''}`, label);
  control.type = 'button';
  control.dataset.action = action;
  return control;
}

function selectedIdentity(payload) {
  return `${payload.element.tag}\n${payload.element.selector}`;
}

function safeSelection(payload) {
  return {
    element: {
      tag: payload.element.tag,
      selector: payload.element.selector,
      text: payload.element.text || '',
      role: payload.element.role || '',
      ariaLabel: payload.element.ariaLabel || '',
      id: payload.element.id || '',
      classes: Array.isArray(payload.element.classes) ? [...payload.element.classes] : []
    },
    rect: { x: payload.rect.x, y: payload.rect.y, width: payload.rect.width, height: payload.rect.height },
    ...(payload.point ? { point: { x: payload.point.x, y: payload.point.y } } : {})
  };
}

function formatSize(value) {
  return `${Number(value).toFixed(1).replace(/\.0$/, '')} px`;
}

function conflictMessage(result) {
  if (!result || typeof result !== 'object') return '';
  if (result.conflict === true || result.status === 'conflict' || result.status === 409 || result.code === 'CONFLICT' || result.code === 409) {
    return typeof result.message === 'string' && result.message.trim()
      ? result.message.trim().slice(0, 512)
      : '保存冲突：元素在编辑期间已发生变化，草稿仍保留。';
  }
  return '';
}

function resultError(result) {
  if (result === false) return '操作未被接受。';
  return result && typeof result === 'object' && result.ok === false
    ? (typeof result.message === 'string' && result.message.trim() ? result.message.trim().slice(0, 512) : '操作未被接受。')
    : '';
}

function normalizeRevision(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.length <= 256 && !CONTROL_CHARACTERS.test(value)) return value;
  return null;
}

export function mount(root, context = {}) {
  const host = typeof root === 'string' ? globalThis.document?.querySelector(root) : root;
  const doc = host?.ownerDocument || globalThis.document;
  if (!host || !doc || typeof host.append !== 'function') throw new TypeError('element-edit mount 需要一个可挂载的 DOM 元素');

  const initialContext = context && typeof context === 'object' ? context : {};
  const instanceId = ++mountInstance;
  const copy = initialContext.elementEditDraft;
  const callbacks = {
    save: callbackFrom(initialContext, ['onSaveElement', 'onSave', 'saveElement', 'save', 'saveChanges']),
    cancel: callbackFrom(initialContext, ['onCancelElement', 'onCancel', 'cancelElement', 'cancel', 'cancelEdit']),
    chat: callbackFrom(initialContext, ['onAddToConversation', 'addToConversation', 'onAddToChat', 'addToChat', 'addToChatDraft']),
    undo: callbackFrom(initialContext, ['onUndoElement', 'onUndo', 'undoElement', 'undo', 'undoLastEdit']),
    validateMessage: callbackFrom(initialContext, ['validateElementSelectMessage', 'validatePreviewMessage', 'isTrustedPreviewMessage']),
    subscribe: callbackFrom(initialContext, ['subscribePreviewMessages', 'subscribeMessages', 'subscribeElementSelect', 'onSubscribeElementSelect', 'subscribeSelection', 'onPreviewMessage'])
  };
  const state = {
    selection: null,
    target: null,
    pendingSelection: null,
    styleDraft: Object.create(null),
    attributeDraft: Object.create(null),
    styleErrors: Object.create(null),
    originalText: '',
    textDraft: '',
    revision: normalizeRevision(initialContext.selectionRevision ?? initialContext.revision),
    busy: '',
    notice: '',
    noticeTone: '',
    conflict: false,
    disposed: false
  };

  const style = element(doc, 'style');
  style.dataset.elementEdit = 'true';
  style.textContent = STYLE;
  const app = element(doc, 'section', 'element-edit');
  app.setAttribute('aria-label', '元素编辑');
  if (copy) app.dataset.copy = 'true';
  const shell = element(doc, 'div', 'element-edit__shell');
  const header = element(doc, 'header', 'element-edit__header');
  const heading = element(doc, 'div', 'element-edit__heading');
  heading.append(element(doc, 'h2', '', copy ? '修改页面文字' : '选择要修改的内容'));
  heading.append(element(doc, 'p', 'element-edit__intro', copy
    ? '只改草稿，离开前请另存副本。'
    : '在画面中点选内容，再调整文字和样式。'));
  header.append(heading);
  const hasScreens = Boolean(copy || initialContext.screens?.length);
  const canOpen = typeof initialContext.workspace === 'string' && initialContext.workspace.trim()
    && typeof initialContext.contextKey === 'string' && initialContext.contextKey.trim();
  const changeScreen = button(doc, hasScreens ? '切换画面' : '打开项目', 'switch');
  if (typeof initialContext.navigate === 'function' && (hasScreens || canOpen)) {
    header.append(changeScreen);
    changeScreen.addEventListener('click', () => {
      if (!state.disposed && !changeScreen.disabled) void initialContext.navigate(hasScreens ? 'canvas' : 'project');
    });
  }
  const notice = element(doc, 'div', 'element-edit__notice');
  notice.hidden = true;
  notice.setAttribute('role', 'status');
  notice.setAttribute('aria-live', 'polite');
  const empty = element(doc, 'div', 'element-edit__empty');
  const emptyCopy = element(doc, 'div');
  emptyCopy.append(element(doc, 'strong', '', initialContext.elementEditUnavailable ? '暂时无法编辑副本' : '等待选择元素'));
  emptyCopy.append(element(doc, 'span', '', initialContext.elementEditUnavailable || (copy
    ? '请在支持点选的预览中选择元素，或切换到有文字的画面。'
    : hasScreens ? '请先在支持点选的预览中选择元素。' : '请先打开项目中的网页。')));
  empty.append(emptyCopy);
  const picker = element(doc, 'div', 'element-edit__text-field element-edit__picker');
  const pickerLabel = element(doc, 'label', '', '从页面文本中选择');
  const pickerInput = element(doc, 'select', 'element-edit__input');
  pickerInput.id = `element-edit-${instanceId}-local`;
  pickerInput.dataset.localSelection = 'true';
  pickerLabel.htmlFor = pickerInput.id;
  const pickerHint = element(doc, 'p', 'element-edit__helper');
  picker.append(pickerLabel, pickerInput, pickerHint);
  const content = element(doc, 'div', 'element-edit__content');
  content.hidden = true;

  const summaryCard = element(doc, 'details', 'element-edit__card element-edit__fold');
  const summaryHead = element(doc, 'summary', '', '所选内容详情');
  const summaryTag = element(doc, 'span', 'element-edit__summary-tag', '预览点选');
  summaryHead.append(summaryTag);
  const title = element(doc, 'div', 'element-edit__element-title');
  const chips = element(doc, 'div', 'element-edit__chips');
  const facts = element(doc, 'div', 'element-edit__facts');
  const pathFact = createFact(doc, 'DOM 路径', true);
  const sizeFact = createFact(doc, '尺寸 / 坐标', false);
  const roleFact = createFact(doc, '语义角色', false);
  const textFact = createFact(doc, '当前文本', false);
  textFact.value.classList.add('element-edit__text-preview');
  const changes = element(doc, 'p', 'element-edit__changes');
  summaryCard.append(summaryHead, title, chips, facts, changes);
  facts.append(pathFact.node, sizeFact.node, roleFact.node, textFact.node);

  const styleCard = element(doc, 'details', 'element-edit__card element-edit__fold');
  const styleHead = element(doc, 'summary', '', '调整样式 · 留空不变');
  styleCard.append(styleHead);
  const styleGroups = element(doc, 'div', 'element-edit__style-groups');
  const inputByProperty = new Map();
  STYLE_GROUPS.forEach((group) => {
    const groupNode = element(doc, 'section', 'element-edit__group');
    groupNode.append(element(doc, 'h3', '', group.title));
    const fieldList = element(doc, 'div', 'element-edit__field-list');
    group.fields.forEach(([property, label, placeholder]) => {
      const field = element(doc, 'div', 'element-edit__field');
      const inputId = `element-edit-${instanceId}-${property.replace(/[^a-z0-9]+/gi, '-')}`;
      const labelNode = element(doc, 'label', '', label);
      labelNode.htmlFor = inputId;
      const input = element(doc, 'input', 'element-edit__input');
      input.id = inputId;
      input.type = 'text';
      input.maxLength = 128;
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = placeholder;
      input.dataset.styleProperty = property;
      input.setAttribute('aria-describedby', `${inputId}-hint`);
      input.setAttribute('aria-invalid', 'false');
      const hint = element(doc, 'span', 'element-edit__sr-only', `CSS 属性 ${property}，必须使用允许的值格式。`);
      hint.id = `${inputId}-hint`;
      field.append(labelNode, input);
      fieldList.append(field, hint);
      inputByProperty.set(property, input);
    });
    groupNode.append(fieldList);
    styleGroups.append(groupNode);
  });
  styleCard.append(styleGroups);

  const attributeCard = element(doc, 'details', 'element-edit__card element-edit__fold');
  const attributeHead = element(doc, 'summary', '', '调整文本属性 · 留空不变');
  const attributeFields = element(doc, 'div', 'element-edit__style-groups');
  const attributeInputs = new Map();
  [
    ['aria-label', '无障碍名称', '最多 256 字符'],
    ['title', '提示文本', '最多 256 字符'],
    ['alt', '图片替代文本', '最多 512 字符'],
    ['placeholder', '输入提示', '最多 256 字符']
  ].forEach(([attribute, label, placeholder]) => {
    const field = element(doc, 'div', 'element-edit__group');
    const fieldBody = element(doc, 'div', 'element-edit__text-field');
    const inputId = `element-edit-${instanceId}-attr-${attribute}`;
    const labelNode = element(doc, 'label', '', label);
    labelNode.htmlFor = inputId;
    const input = element(doc, 'input', 'element-edit__input');
    input.id = inputId;
    input.type = 'text';
    input.maxLength = attribute === 'alt' ? 512 : 256;
    input.autocomplete = 'off';
    input.placeholder = placeholder;
    input.dataset.htmlAttribute = attribute;
    input.setAttribute('aria-invalid', 'false');
    fieldBody.append(labelNode, input);
    field.append(fieldBody);
    attributeFields.append(field);
    attributeInputs.set(attribute, input);
  });
  attributeCard.append(attributeHead, attributeFields);

  const textCard = element(doc, 'section', 'element-edit__card');
  const textField = element(doc, 'div', 'element-edit__text-field');
  const textId = `element-edit-${instanceId}-text-draft`;
  const textLabel = element(doc, 'label', '', '编辑文字');
  textLabel.htmlFor = textId;
  const textInput = element(doc, 'textarea', 'element-edit__textarea');
  textInput.id = textId;
  textInput.maxLength = 2048;
  textInput.dataset.textDraft = 'true';
  textInput.setAttribute('aria-describedby', 'element-edit-text-hint');
  const textHint = element(doc, 'p', 'element-edit__helper', '只支持纯文字，最多 2048 个字符。');
  textHint.id = 'element-edit-text-hint';
  textField.append(textLabel, textInput, textHint);
  textCard.append(textField);
  const styleOnly = element(doc, 'p', 'element-edit__helper', '此处含有其他元素，只能调整样式和属性。可从上方列表另选文字。');
  styleOnly.hidden = true;

  const actions = element(doc, 'div', 'element-edit__actions');
  const undoButton = button(doc, copy ? '撤销草稿' : '撤销最近编辑', 'undo', 'element-edit__button--quiet');
  undoButton.setAttribute('aria-label', copy ? '撤销最近一次草稿修改，不删除已保存的文件' : '通过宿主回调撤销最近一次元素编辑');
  const cancelButton = button(doc, copy ? '放弃输入' : '取消草稿', 'cancel', 'element-edit__button--quiet');
  const chatButton = button(doc, '发给助手', 'chat');
  const chatRow = element(doc, 'div', 'element-edit__chat');
  const chatNote = element(doc, 'p', 'element-edit__helper', '仅发送所选内容与当前输入，不会自动保存。');
  chatRow.append(chatNote, chatButton);
  chatRow.hidden = !callbacks.chat;
  const saveButton = button(doc, copy ? '应用到草稿' : '保存草稿', 'save', 'element-edit__button--primary');
  const saveCopy = button(doc, '另存 HTML 副本', 'save-copy', 'element-edit__button--primary');
  const draftStatus = element(doc, 'p', 'element-edit__draft-status');
  const savedPath = element(doc, 'output', 'element-edit__saved');
  savedPath.hidden = true;
  if (copy) {
    refreshOptions();
    actions.append(cancelButton, saveButton, undoButton, saveCopy);
    shell.append(header, picker);
  } else {
    actions.append(cancelButton, saveButton, undoButton);
    shell.append(header);
  }
  content.append(textCard, styleOnly, styleCard, attributeCard, draftStatus, actions, savedPath, chatRow, summaryCard);
  shell.append(notice, empty, content);
  app.append(shell);
  host.append(style, app);

  function createFact(documentNode, label, code) {
    const node = element(documentNode, 'div', 'element-edit__fact');
    node.append(element(documentNode, 'span', 'element-edit__fact-label', label));
    const value = element(documentNode, 'span', `element-edit__fact-value${code ? ' element-edit__code' : ''}`);
    node.append(value);
    return { node, value };
  }

  function refreshOptions() {
    const options = copy.options();
    const prompt = element(doc, 'option', '', options.length ? '选择一个文本元素' : '没有可选的普通文本');
    prompt.value = '';
    prompt.disabled = true;
    pickerInput.replaceChildren(prompt, ...options.map((label, index) => {
      const item = element(doc, 'option', '', label);
      item.value = String(index);
      return item;
    }));
    pickerInput.value = String(state.target?.localIndex ?? '');
    pickerHint.textContent = options.length ? `可选 ${options.length} 项，最多显示前 200 项。` : '此页没有可单独修改的普通文字。';
    empty.hidden = Boolean(options.length || state.selection);
    pickerInput.disabled = !options.length;
  }

  function isDirty() {
    return Object.keys(state.styleDraft).length > 0 || Object.keys(state.attributeDraft).length > 0 || state.textDraft !== state.originalText;
  }

  function hasInvalidDraft() {
    return Object.keys(state.styleErrors).length > 0
      || Object.entries(state.attributeDraft).some(([attribute, value]) => !validateHtmlAttributeValue(attribute, value))
      || (state.textDraft !== state.originalText && !validateTextDraft(state.textDraft));
  }

  function setNotice(message, tone = '') {
    state.notice = String(message || '').slice(0, 512);
    state.noticeTone = tone;
    syncStatus();
  }

  function syncStatus() {
    const message = state.conflict ? state.notice || '存在冲突；草稿已保留，请先取消或处理当前草稿。' : state.notice;
    notice.textContent = message;
    notice.hidden = !message;
    notice.dataset.tone = state.conflict ? 'conflict' : state.noticeTone;
    notice.setAttribute('role', state.conflict || state.noticeTone === 'error' ? 'alert' : 'status');
  }

  function syncActions() {
    const hasSelection = Boolean(state.selection);
    const invalid = hasInvalidDraft();
    const busy = Boolean(state.busy);
    const dirty = isDirty();
    changeScreen.disabled = busy || dirty || Boolean(copy?.count && !copy.saved);
    saveButton.disabled = !hasSelection || busy || !dirty || invalid || !(copy || callbacks.save);
    cancelButton.disabled = !hasSelection || busy || !dirty || !(copy || callbacks.cancel);
    chatButton.disabled = !hasSelection || busy || invalid || !callbacks.chat;
    undoButton.disabled = !hasSelection || busy || (copy ? dirty || !copy.count : !callbacks.undo);
    textInput.disabled = !hasSelection || busy || (copy && !state.target?.canEditText);
    if (copy) {
      pickerInput.disabled = busy || pickerInput.children.length <= 1;
      chatButton.hidden = !callbacks.chat;
      saveCopy.disabled = busy || dirty || !copy.canSave || !copy.count || copy.saved;
      draftStatus.textContent = [
        dirty ? '输入尚未应用。请先应用或放弃输入。' : copy.saved ? '已另存副本。撤销不会删除已保存的文件。'
          : copy.count ? `已应用 ${copy.count} 次修改，尚未另存。` : '修改后先应用到草稿，再另存副本。',
        copy.canSave ? '' : '当前无法另存，请检查项目和写入权限。'
      ].join('');
      chatNote.textContent = dirty ? '只发这次输入与所选内容，不会自动保存。' : '只发所选内容，不包含其他草稿修改。';
    } else {
      draftStatus.textContent = callbacks.save ? '保存草稿不会直接改动预览。' : callbacks.chat ? '本页仅支持发给助手，不会自动保存。' : '当前只能查看所选内容，请从项目打开可编辑的网页。';
    }
    inputByProperty.forEach((input) => { input.disabled = !hasSelection || busy; });
    attributeInputs.forEach((input) => { input.disabled = !hasSelection || busy; });
  }

  function renderSummary(payload) {
    const selected = payload.element;
    title.textContent = `<${selected.tag.toLowerCase()}>${selected.id ? `#${selected.id}` : ''}`;
    chips.replaceChildren();
    chips.append(element(doc, 'span', 'element-edit__chip', selected.tag.toLowerCase()));
    if (selected.id) chips.append(element(doc, 'span', 'element-edit__chip', `#${selected.id}`));
    if (selected.role) chips.append(element(doc, 'span', 'element-edit__chip', `role: ${selected.role}`));
    if (selected.ariaLabel) chips.append(element(doc, 'span', 'element-edit__chip', `aria-label: ${selected.ariaLabel}`));
    (selected.classes || []).forEach((className) => chips.append(element(doc, 'span', 'element-edit__chip', `.${className}`)));
    pathFact.value.textContent = selected.selector;
    sizeFact.value.textContent = `x ${formatSize(payload.rect.x)} · y ${formatSize(payload.rect.y)}\n宽 ${formatSize(payload.rect.width)} · 高 ${formatSize(payload.rect.height)}`;
    roleFact.value.textContent = selected.role || selected.ariaLabel || '未提供';
    textFact.value.textContent = selected.text || '（无文本）';
    if (copy) {
      const local = state.target.localIndex !== null;
      summaryTag.textContent = local ? '本地文本' : '预览点选';
      sizeFact.node.hidden = local;
      textCard.hidden = !state.target.canEditText;
      styleOnly.hidden = state.target.canEditText;
      pickerInput.value = String(state.target.localIndex ?? '');
      const description = state.target.summary();
      changes.textContent = description ? `已应用到副本：${description}` : '';
      changes.hidden = !description;
    }
  }

  function resetDraft() {
    state.styleDraft = Object.create(null);
    state.attributeDraft = Object.create(null);
    state.styleErrors = Object.create(null);
    state.originalText = state.selection?.element?.text || '';
    state.textDraft = state.originalText;
    inputByProperty.forEach((input) => {
      input.value = '';
      input.setAttribute('aria-invalid', 'false');
    });
    attributeInputs.forEach((input) => {
      input.value = '';
      input.setAttribute('aria-invalid', 'false');
    });
    textInput.value = state.textDraft;
    textInput.setAttribute('aria-invalid', 'false');
  }

  function loadSelection(payload, revision = undefined, target = null) {
    state.target = target;
    state.selection = safeSelection(payload);
    payload = state.selection;
    state.pendingSelection = null;
    state.conflict = false;
    state.notice = '';
    state.noticeTone = '';
    state.revision = copy ? copy.revision : (revision === undefined
      ? normalizeRevision(initialContext.selectionRevision ?? initialContext.revision)
      : revision);
    resetDraft();
    renderSummary(payload);
    empty.hidden = true;
    content.hidden = false;
    syncStatus();
    syncActions();
  }

  function acceptSelection(payload, target = null) {
    if (state.disposed || state.busy) return false;
    if (!validateElementSelectPayload(payload)) {
      state.conflict = false;
      setNotice('已拒绝无效的 element:select payload；没有读取或访问预览 DOM。', 'error');
      return false;
    }
    if (state.selection && isDirty()) {
      const nextSelection = safeSelection(payload);
      if (selectedIdentity(nextSelection) !== selectedIdentity(state.selection)) {
        state.pendingSelection = { payload: nextSelection, target };
        state.conflict = true;
        setNotice(copy ? '选择冲突：请先应用或放弃当前输入，再切换到已选内容。' : `选择冲突：当前草稿属于 ${state.selection.element.selector}，新的选择 ${nextSelection.element.selector} 已暂存。先保存或取消草稿。`, 'conflict');
        syncActions();
        return false;
      }
      if (JSON.stringify(nextSelection.element) !== JSON.stringify(state.selection.element)) {
        state.pendingSelection = { payload: nextSelection, target };
        state.conflict = true;
        setNotice(`元素冲突：${state.selection.element.selector} 的摘要已变化，草稿仍保留。先保存或取消草稿。`, 'conflict');
        syncActions();
        return false;
      }
      state.selection.rect = nextSelection.rect;
      if (nextSelection.point) state.selection.point = nextSelection.point;
      else delete state.selection.point;
      renderSummary(state.selection);
      syncActions();
      return true;
    }
    loadSelection(payload, undefined, target);
    return true;
  }

  function acceptMessage(raw) {
    if (state.disposed) return false;
    if (!callbacks.validateMessage) {
      setNotice('缺少 element:select 消息来源校验器，已拒绝选择。', 'error');
      return false;
    }
    try {
      const validation = callbacks.validateMessage(raw);
      if (validation !== true && !(validation && typeof validation === 'object' && validation.ok === true)) {
        setNotice('消息来源或协议校验失败，已拒绝 element:select。', 'error');
        return false;
      }
      if (!isPlainObject(raw) || raw.channel !== 'aicode-design-studio' || raw.version !== 1 || raw.type !== 'element:select'
        || !hasOnlyKeys(raw, ['channel', 'version', 'type', 'requestId', 'payload'], ['channel', 'version', 'type', 'payload'])
        || (raw.requestId !== undefined && (!isBoundedString(raw.requestId, 1, 128) || /\\s/.test(raw.requestId)))) {
        setNotice('已拒绝无效的 element:select 消息封套。', 'error');
        return false;
      }
      if (copy) {
        try {
          const target = copy.selectTrusted(raw);
          return acceptSelection(target.selection(), target);
        } catch (error) {
          setNotice(error.message, 'error');
          return false;
        }
      }
      return acceptSelection(raw.payload);
    } catch {
      setNotice('消息来源校验器异常，已拒绝 element:select。', 'error');
      return false;
    }
  }

  function currentDraft() {
    const styles = Object.create(null);
    Object.keys(state.styleDraft).forEach((property) => {
      if (validateStyleValue(property, state.styleDraft[property])) styles[property] = state.styleDraft[property].trim();
    });
    return {
      selection: state.selection,
      element: state.selection?.element || null,
      styleChanges: styles,
      attributes: Object.fromEntries(Object.entries(state.attributeDraft).filter(([attribute, value]) => validateHtmlAttributeValue(attribute, value))),
      ...(state.textDraft !== state.originalText && validateTextDraft(state.textDraft) ? { text: state.textDraft } : {}),
      expectedRevision: state.revision
    };
  }

  function applyPendingSelection() {
    if (!state.pendingSelection) return;
    const pending = state.pendingSelection;
    loadSelection(pending.target?.selection() ?? pending.payload, state.revision, pending.target);
  }

  function updateRevision(result) {
    if (result && typeof result === 'object') {
      const revision = normalizeRevision(result.revision ?? result.version);
      if (revision !== null) state.revision = revision;
    }
  }

  async function runAction(action) {
    if (state.disposed || state.busy) return;
    if (!state.selection) return;
    const definitions = {
      save: { callback: copy ? state.target.apply : callbacks.save, label: copy ? '应用' : '保存', payload: currentDraft() },
      cancel: { callback: copy ? () => true : callbacks.cancel, label: '取消', payload: currentDraft() },
      chat: { callback: callbacks.chat, label: '发给助手', payload: currentDraft() },
      undo: { callback: copy ? () => copy.undo() : callbacks.undo, label: '撤销', payload: { selection: state.selection, element: state.selection.element, expectedRevision: state.revision } },
      'save-copy': { callback: copy ? () => copy.save() : null, label: '另存 HTML 副本' }
    };
    const operation = definitions[action];
    if (!operation) return;
    if (!operation.callback) {
      setNotice(`未连接“${operation.label}”callback；本面板不会直接改写预览 DOM。`, 'error');
      return;
    }
    if (action === 'save' && !isDirty()) {
      setNotice('没有可提交的草稿。', 'error');
      return;
    }
    if ((action === 'save' || action === 'chat') && hasInvalidDraft()) {
      setNotice('草稿含有无效值；请修正白名单校验失败的字段。', 'error');
      return;
    }
    if (action === 'cancel' && !isDirty()) {
      setNotice('当前没有待取消的草稿。');
      return;
    }
    if (copy && isDirty() && (action === 'save-copy' || action === 'undo')) {
      setNotice('请先应用或放弃当前输入。', 'error');
      return;
    }
    const submitted = operation.payload;
    state.busy = action;
    setNotice(`正在${operation.label}…`);
    syncActions();
    try {
      const result = await operation.callback(submitted);
      if (state.disposed) return;
      const conflict = conflictMessage(result);
      if (conflict) {
        state.conflict = true;
        setNotice(conflict, 'conflict');
        return;
      }
      const failure = resultError(result);
      if (failure) throw new Error(failure);
      updateRevision(result);
      if (copy && action === 'save-copy') {
        savedPath.textContent = `最近保存的副本：${result.path}`;
        savedPath.hidden = false;
        setNotice('HTML 安全副本已保存，原网页未修改。', 'success');
      } else if (copy && action === 'undo') {
        loadSelection(result.selection(), copy.revision, result);
        refreshOptions();
        setNotice('已撤销最近一次草稿修改，未删除或更改已保存的文件。', 'success');
      } else if (copy && (action === 'save' || action === 'cancel')) {
        if (state.pendingSelection) applyPendingSelection();
        else loadSelection(state.target.selection(), copy.revision, state.target);
        refreshOptions();
        setNotice(action === 'save' ? '修改已应用到草稿。另存 HTML 副本后才会写入文件。' : '已放弃本次输入。', 'success');
      } else if (action === 'save' || action === 'cancel') {
        state.conflict = false;
        resetDraft();
        if (action === 'cancel') setNotice('草稿已取消。', 'success');
        else setNotice('草稿已提交保存，原网页未直接改动。', 'success');
        applyPendingSelection();
      } else if (action === 'chat') {
        setNotice('已提交给助手，草稿仍保留。请在对话中确认处理结果。', 'success');
      } else {
        setNotice('已向宿主请求撤销最近一次元素编辑。', 'success');
      }
    } catch (error) {
      if (state.disposed) return;
      const conflict = conflictMessage(error) || (error && typeof error === 'object' && (error.status === 409 || error.code === 409 || error.code === 'CONFLICT')
        ? (typeof error.message === 'string' && error.message.trim() ? error.message.trim().slice(0, 512) : '保存冲突：元素在编辑期间已发生变化，草稿仍保留。')
        : '');
      if (conflict) {
        state.conflict = true;
        setNotice(conflict, 'conflict');
      } else {
        const message = error && typeof error === 'object' && typeof error.message === 'string' ? error.message : 'callback 返回错误';
        setNotice(`${operation.label}失败：${message.slice(0, 460)}`, 'error');
      }
    } finally {
      if (!state.disposed) {
        state.busy = '';
        syncActions();
      }
    }
  }

  const handleInput = (event) => {
    const target = event.target;
    if (!target || !state.selection || state.busy) return;
    if (target.dataset && target.dataset.styleProperty) {
      const property = target.dataset.styleProperty;
      const value = target.value;
      if (!value.trim()) delete state.styleDraft[property];
      else state.styleDraft[property] = value;
      if (!value.trim() || validateStyleValue(property, value)) {
        delete state.styleErrors[property];
        target.setAttribute('aria-invalid', 'false');
      } else {
        state.styleErrors[property] = true;
        target.setAttribute('aria-invalid', 'true');
      }
      setNotice(Object.keys(state.styleErrors).length ? '有 CSS 字段未通过白名单校验；修正后才能提交。' : state.conflict ? state.notice : '', Object.keys(state.styleErrors).length ? 'error' : state.conflict ? 'conflict' : '');
      syncActions();
      return;
    }
    if (target.dataset && target.dataset.htmlAttribute) {
      const attribute = target.dataset.htmlAttribute;
      const value = target.value;
      if (!value.trim()) delete state.attributeDraft[attribute];
      else state.attributeDraft[attribute] = value;
      const valid = !value.trim() || validateHtmlAttributeValue(attribute, value);
      target.setAttribute('aria-invalid', String(!valid));
      if (!valid) state.styleErrors[`attribute:${attribute}`] = true;
      else delete state.styleErrors[`attribute:${attribute}`];
      setNotice(Object.keys(state.styleErrors).length ? 'HTML/CSS 草稿有未通过白名单校验的值；修正后才能提交。' : state.conflict ? state.notice : '', Object.keys(state.styleErrors).length ? 'error' : state.conflict ? 'conflict' : '');
      syncActions();
      return;
    }
    if (target.dataset && target.dataset.textDraft) {
      state.textDraft = target.value;
      const valid = validateTextDraft(state.textDraft);
      target.setAttribute('aria-invalid', String(!valid && state.textDraft !== state.originalText));
      setNotice(valid ? (state.conflict ? state.notice : '') : '文本超出长度或包含控制字符；只能提交纯文本。', valid ? (state.conflict ? 'conflict' : '') : 'error');
      syncActions();
    }
  };

  const handleLocalSelection = () => {
    if (!copy || state.disposed || state.busy || !/^\d+$/.test(pickerInput.value)) return;
    try {
      const target = copy.selectLocal(Number(pickerInput.value));
      acceptSelection(target.selection(), target);
    } catch (error) {
      setNotice(error.message, 'error');
    }
    pickerInput.value = String(state.target?.localIndex ?? '');
  };

  const releaseBack = initialContext.registerSystemBackHandler?.(() => {
    if (state.disposed) return false;
    if (state.busy) return true;
    const fold = [summaryCard, attributeCard, styleCard].find((item) => item.open);
    if (!fold) return false;
    fold.open = false;
    fold.firstElementChild?.focus();
    return true;
  });

  const handleClick = (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const control = target.closest('[data-action]');
    if (!control || control.disabled || !app.contains(control)) return;
    void runAction(control.dataset.action);
  };
  if (copy) pickerInput.addEventListener('change', handleLocalSelection);
  app.addEventListener('input', handleInput);
  app.addEventListener('click', handleClick);

  let unsubscribe = null;
  const source = callbackSource(initialContext);
  const subscriptionOwner = source && typeof source.subscribe === 'function' ? source : initialContext;
  const eventSubscribe = !callbacks.subscribe && typeof subscriptionOwner.subscribePreviewMessages === 'function'
    ? subscriptionOwner.subscribePreviewMessages.bind(subscriptionOwner)
    : !callbacks.subscribe && typeof subscriptionOwner.subscribeMessages === 'function'
      ? subscriptionOwner.subscribeMessages.bind(subscriptionOwner)
      : null;
  const busSubscribe = !callbacks.subscribe && !eventSubscribe && typeof subscriptionOwner.subscribe === 'function' ? subscriptionOwner.subscribe.bind(subscriptionOwner) : null;
  const busOn = !callbacks.subscribe && !eventSubscribe && !busSubscribe && typeof subscriptionOwner.on === 'function' ? subscriptionOwner.on.bind(subscriptionOwner) : null;
  if (callbacks.subscribe || eventSubscribe || busSubscribe || busOn) {
    try {
      let result;
      if (callbacks.subscribe) result = callbacks.subscribe(acceptMessage);
      else if (eventSubscribe) result = eventSubscribe(acceptMessage);
      else if ((busSubscribe || busOn).length >= 2) result = (busSubscribe || busOn)('element:select', acceptMessage);
      else result = (busSubscribe || busOn)(acceptMessage);
      if (typeof result === 'function') unsubscribe = result;
      else if (result && typeof result.unsubscribe === 'function') unsubscribe = () => result.unsubscribe();
    } catch (error) {
      const message = error && typeof error === 'object' && typeof error.message === 'string' ? error.message : '订阅失败';
      setNotice(`element:select 订阅失败：${message.slice(0, 450)}`, 'error');
    }
  }
  const initialSelection = initialContext.selectionPayload ?? initialContext.initialSelectionPayload ?? initialContext.selection;
  if (initialSelection !== undefined && initialSelection !== null) acceptMessage(initialSelection);
  syncActions();

  const dispose = () => {
    if (state.disposed) return;
    state.disposed = true;
    if (typeof unsubscribe === 'function') {
      try { unsubscribe(); } catch {}
    }
    if (typeof releaseBack === 'function') releaseBack();
    if (copy) pickerInput.removeEventListener('change', handleLocalSelection);
    app.removeEventListener('input', handleInput);
    app.removeEventListener('click', handleClick);
    style.remove();
    app.remove();
  };
  dispose.handleMessage = acceptMessage;
  return dispose;
}

export default mount;
