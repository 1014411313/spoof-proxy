const TYPE_LABELS = Object.freeze({
  all: '全部类型',
  phone: '手机竖屏',
  'phone-landscape': '手机横屏',
  'tablet-portrait': '平板竖屏',
  'tablet-landscape': '平板横屏',
  desktop: '桌面外框',
})

const TYPE_ALIASES = Object.freeze({
  phone: 'phone',
  mobile: 'phone',
  handset: 'phone',
  '手机': 'phone',
  'phone portrait': 'phone',
  'mobile portrait': 'phone',
  phoneportrait: 'phone',
  mobileportrait: 'phone',
  'phone landscape': 'phone-landscape',
  'mobile landscape': 'phone-landscape',
  phonelandscape: 'phone-landscape',
  mobilelandscape: 'phone-landscape',
  'phone-landscape': 'phone-landscape',
  'phone_landscape': 'phone-landscape',
  '手机横屏': 'phone-landscape',
  '手机-横屏': 'phone-landscape',
  'tablet portrait': 'tablet-portrait',
  tabletportrait: 'tablet-portrait',
  'tablet landscape': 'tablet-landscape',
  tabletlandscape: 'tablet-landscape',
  desktop: 'desktop',
  desktopapp: 'unsupported',
  windows: 'unsupported',
  mac: 'unsupported',
  macos: 'unsupported',
  browser: 'unsupported',
  chrome: 'unsupported',
  firefox: 'unsupported',
  'web app': 'unsupported',
  tablet: 'tablet-portrait',
  ipad: 'tablet-portrait',
  '平板': 'tablet-portrait',
  'tablet-portrait': 'tablet-portrait',
  'tablet_portrait': 'tablet-portrait',
  '平板竖屏': 'tablet-portrait',
  '平板-竖屏': 'tablet-portrait',
  'tablet-landscape': 'tablet-landscape',
  'tablet_landscape': 'tablet-landscape',
  '平板横屏': 'tablet-landscape',
  '平板-横屏': 'tablet-landscape',
})

const TYPE_ORDER = Object.freeze(['phone', 'phone-landscape', 'tablet-portrait', 'tablet-landscape', 'desktop'])
const MAX_NAME_LENGTH = 40
const STYLE_ID = 'dsa-frames-ui-style'
let mountSequence = 0

const CSS = `
.frames-ui,
.frames-ui * { box-sizing: border-box; }
.frames-ui {
  --frames-bg: var(--bg, #0d111a);
  --frames-bg-raised: var(--bg-raised, #131a26);
  --frames-surface: var(--surface, #182131);
  --frames-surface-strong: var(--surface-strong, #202c40);
  --frames-surface-muted: var(--surface-muted, #111925);
  --frames-line: var(--line, #2d3b52);
  --frames-line-strong: var(--line-strong, #435571);
  --frames-text: var(--text, #edf3ff);
  --frames-muted: var(--text-muted, #9caac2);
  --frames-subtle: var(--text-subtle, #71809a);
  --frames-accent: var(--accent, #78a9ff);
  --frames-accent-strong: var(--accent-strong, #4d83ed);
  --frames-accent-soft: var(--accent-soft, rgba(120, 169, 255, .14));
  --frames-on-accent: var(--on-accent, #071323);
  --frames-success: var(--success, #63d6a0);
  --frames-success-soft: var(--success-soft, rgba(99, 214, 160, .13));
  --frames-warning: var(--warning, #f0bd69);
  --frames-warning-soft: var(--warning-soft, rgba(240, 189, 105, .13));
  --frames-danger: var(--danger, #ff8293);
  --frames-danger-soft: var(--danger-soft, rgba(255, 130, 147, .13));
  --frames-focus: var(--focus, #b9d3ff);
  width: 100%;
  min-width: 0;
  color: var(--frames-text);
  background: var(--frames-bg);
  font: 400 var(--ds-body, 13px)/1.45 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
  letter-spacing: .002em;
}

.frames-ui button,
.frames-ui input,
.frames-ui select { font: inherit; -webkit-tap-highlight-color: transparent; }
.frames-ui button { min-width: 0; }
.frames-ui summary { display: list-item; min-height: var(--ds-control, 44px); padding: 12px; cursor: pointer; font-weight: 650; }
.frames-ui summary:focus-visible { outline: 2px solid var(--frames-accent); outline-offset: -3px; }
.frames-ui__extra { min-width: 0; border-top: 1px solid var(--frames-line); }
.frames-ui__extra .frames-ui__card-description { margin: 0 12px 8px; }
.frames-ui__card-select:active:not(:disabled) { transform: scale(.99); }
.frames-ui button:disabled { cursor: not-allowed; opacity: .56; }
.frames-ui [hidden] { display: none !important; }
.frames-ui button:focus-visible,
.frames-ui input:focus-visible,
.frames-ui select:focus-visible {
  outline: 3px solid color-mix(in srgb, var(--frames-focus) 38%, transparent);
  outline-offset: 2px;
}
.frames-ui__shell {
  width: min(1360px, 100%);
  min-width: 0;
  margin: 0 auto;
  padding: var(--ds-pad, 12px);
}
.frames-ui__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--ds-gap, 8px);
  min-width: 0;
  margin-bottom: var(--ds-gap, 8px);
}
.frames-ui__heading { flex: 1 1 210px; min-width: 0; }
.frames-ui__title { margin: 0; font-size: 14px; font-weight: 750; }
.frames-ui__intro {
  max-width: 700px;
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--frames-muted);
  overflow-wrap: anywhere;
}
.frames-ui__header-actions {
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 9px;
  max-width: 100%;
  min-width: 0;
}
.frames-ui__source-chip,
.frames-ui__count,
.frames-ui__badge,
.frames-ui__fingerprint,
.frames-ui__lock {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 100%;
  min-height: 25px;
  padding: 3px 9px;
  border: 1px solid var(--frames-line);
  border-radius: 999px;
  color: var(--frames-muted);
  background: var(--frames-surface-muted);
  font-size: 11px;
  font-weight: 650;
}
.frames-ui__source-chip { white-space: nowrap; }
.frames-ui__source-chip[data-state="ready"] { border-color: color-mix(in srgb, var(--frames-success) 34%, var(--frames-line)); color: var(--frames-success); background: var(--frames-success-soft); }
.frames-ui__source-chip[data-state="missing"] { border-color: color-mix(in srgb, var(--frames-warning) 34%, var(--frames-line)); color: var(--frames-warning); background: var(--frames-warning-soft); }
.frames-ui__source-dot,
.frames-ui__status-dot {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: currentColor;
}
.frames-ui__button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: var(--ds-control, 44px);
  max-width: 100%;
  padding: 7px 12px;
  border: 1px solid var(--frames-line-strong);
  border-radius: 8px;
  color: var(--frames-text);
  background: var(--frames-surface);
  cursor: pointer;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.25;
  text-align: center;
  transition: transform 220ms ease, opacity 220ms ease;
}
.frames-ui__button:hover:not(:disabled) { border-color: var(--frames-accent); background: var(--frames-surface-strong); }
.frames-ui__button:active:not(:disabled) { transform: translateY(1px); }
.frames-ui__button--primary { border-color: var(--frames-accent); color: var(--frames-on-accent); background: var(--frames-accent); }
.frames-ui__button--primary:hover:not(:disabled) { border-color: var(--frames-accent); background: var(--frames-accent); }
.frames-ui__button--quiet { border-color: transparent; color: var(--frames-muted); background: transparent; }
.frames-ui__button--quiet:hover:not(:disabled) { border-color: var(--frames-line); background: var(--frames-surface-muted); }
.frames-ui__button--danger { border-color: color-mix(in srgb, var(--frames-danger) 48%, var(--frames-line)); color: var(--frames-danger); background: var(--frames-danger-soft); }
.frames-ui__button--danger:hover:not(:disabled) { border-color: var(--frames-danger); color: var(--frames-on-accent); background: var(--frames-danger); }
.frames-ui__notice {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 9px;
  min-width: 0;
  margin: 0 0 8px;
  padding: 10px 12px;
  border: 1px solid var(--frames-line);
  border-radius: 9px;
  color: var(--frames-muted);
  background: var(--frames-surface-muted);
}
.frames-ui__notice[data-kind="success"] { border-color: color-mix(in srgb, var(--frames-success) 42%, var(--frames-line)); color: var(--frames-success); background: var(--frames-success-soft); }
.frames-ui__notice[data-kind="warning"] { border-color: color-mix(in srgb, var(--frames-warning) 42%, var(--frames-line)); color: var(--frames-warning); background: var(--frames-warning-soft); }
.frames-ui__notice[data-kind="error"] { border-color: color-mix(in srgb, var(--frames-danger) 42%, var(--frames-line)); color: var(--frames-danger); background: var(--frames-danger-soft); }
.frames-ui__notice-icon { font-weight: 800; }
.frames-ui__notice-body { min-width: 0; overflow-wrap: anywhere; }
.frames-ui__notice-body strong { display: block; color: currentColor; font-weight: 760; }
.frames-ui__notice-body span { display: block; margin-top: 2px; color: var(--frames-muted); }
.frames-ui__layout {
  display: grid;
  grid-template-columns: minmax(260px, 360px) minmax(0, 1fr);
  align-items: start;
  gap: var(--ds-gap, 8px);
  min-width: 0;
}
.frames-ui__panel {
  min-width: 0;
  border: 1px solid var(--frames-line);
  border-radius: var(--ds-corner, 10px);
  background: var(--frames-surface);
}
.frames-ui__library { background: transparent; border: 0; }
.frames-ui__panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
  padding: 8px 0;
  border-bottom: 1px solid var(--frames-line);
}
.frames-ui__panel-heading { min-width: 0; }
.frames-ui__panel-heading h2,
.frames-ui__preview-heading h2 {
  margin: 0;
  color: var(--frames-text);
  font-size: 15px;
  font-weight: 760;
  letter-spacing: -.01em;
}
.frames-ui__panel-heading p,
.frames-ui__preview-heading p {
  margin: 4px 0 0;
  color: var(--frames-subtle);
  font-size: 11px;
  overflow-wrap: anywhere;
}
.frames-ui__count { white-space: nowrap; }
.frames-ui__toolbar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(112px, .75fr);
  gap: 8px;
  min-width: 0;
  padding: 8px 0;
}
.frames-ui__field { display: grid; gap: 5px; min-width: 0; }
.frames-ui__field-label { color: var(--frames-muted); font-size: 12px; font-weight: 650; }
.frames-ui__input,
.frames-ui__select {
  width: 100%;
  min-width: 0;
  height: var(--ds-control, 44px);
  padding: 6px 9px;
  border: 1px solid var(--frames-line);
  border-radius: 8px;
  color: var(--frames-text);
  background: var(--frames-surface);
  outline: none;
}
.frames-ui__input::placeholder { color: var(--frames-subtle); }
.frames-ui__input:focus,
.frames-ui__select:focus { border-color: var(--frames-accent); box-shadow: 0 0 0 3px var(--frames-accent-soft); }
.frames-ui__frame-list {
  display: grid;
  gap: 8px;
  min-width: 0;
  max-height: clamp(220px, 62vh, 660px);
  overflow: auto;
  padding: 3px;
}
.frames-ui__card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  border: 1px solid var(--frames-line);
  border-radius: 11px;
  background: var(--frames-surface);
  transition: opacity 220ms ease, transform 220ms ease;
}
.frames-ui__card:hover { border-color: var(--frames-line-strong); background: var(--frames-surface-strong); }
.frames-ui__card[data-selected="true"] { border-color: var(--frames-accent); background: var(--frames-accent-soft); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--frames-accent) 24%, transparent); }
.frames-ui__card-select {
  display: grid;
  grid-template-columns: 60px minmax(0, 1fr);
  gap: 9px;
  align-items: center;
  min-width: 0;
  min-height: 64px;
  padding: 7px;
  text-align: left;
  transition: transform 200ms ease;
  border: 0;
  border-radius: 8px;
  color: inherit;
  background: transparent;
  cursor: pointer;
}
.frames-ui__thumb {
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
  height: 60px;
  overflow: hidden;
  border: 1px solid var(--frames-line);
  border-radius: 8px;
  background: linear-gradient(145deg, var(--frames-surface-muted), var(--frames-surface-strong));
}
.frames-ui__thumb[data-frame-type="phone"],
.frames-ui__thumb[data-frame-type="phone-landscape"],
.frames-ui__thumb[data-frame-type="tablet-portrait"],
.frames-ui__thumb[data-frame-type="tablet-landscape"] { border-radius: 15px; }
.frames-ui__thumb-image { display: block; width: 100%; height: 100%; object-fit: cover; }
.frames-ui__thumb-placeholder {
  display: grid;
  place-items: center;
  gap: 4px;
  width: 90%;
  height: 90%;
  padding: 5px;
  border: 1px solid color-mix(in srgb, var(--frames-accent) 34%, var(--frames-line));
  border-radius: 6px;
  color: var(--frames-accent);
  background: var(--frames-accent-soft);
  text-align: center;
}
.frames-ui__thumb-placeholder span { font-size: 15px; font-weight: 800; letter-spacing: -.04em; }
.frames-ui__thumb-placeholder small { color: var(--frames-muted); font-size: 9px; }
.frames-ui__card-body { display: grid; align-content: start; min-width: 0; }
.frames-ui__card-top,
.frames-ui__preview-top,
.frames-ui__detail-row,
.frames-ui__card-actions {
  display: flex;
  align-items: center;
  min-width: 0;
}
.frames-ui__card-top { justify-content: space-between; flex-wrap: wrap; gap: 4px; }
.frames-ui__badge { min-height: 21px; padding: 2px 7px; color: var(--frames-accent); background: var(--frames-accent-soft); font-size: 10px; white-space: nowrap; }
.frames-ui__lock { min-height: 21px; padding: 2px 7px; color: var(--frames-warning); background: var(--frames-warning-soft); font-size: 10px; white-space: nowrap; }
.frames-ui__lock[data-locked="false"] { color: var(--frames-success); background: var(--frames-success-soft); }
.frames-ui__card-title {
  min-width: 0;
  margin: 3px 0 0;
  color: var(--frames-text);
  font-size: 13px;
  font-weight: 740;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.frames-ui__card-description {
  min-width: 0;
  margin: 4px 0 0;
  color: var(--frames-muted);
  font-size: 11px;
  overflow-wrap: anywhere;
}
.frames-ui__card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 3px 9px;
  min-width: 0;
  margin-top: 3px;
  color: var(--frames-subtle);
  font-size: 11px;
}
.frames-ui__card-meta span { min-width: 0; overflow-wrap: anywhere; }
.frames-ui__fingerprint { min-height: 20px; max-width: 100%; padding: 2px 6px; color: var(--frames-subtle); background: transparent; font-size: 10px; font-weight: 550; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.frames-ui__preview-actions .frames-ui__button { padding-inline: 10px; }
.frames-ui__list-empty,
.frames-ui__state {
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 7px;
  min-height: 92px;
  padding: 14px;
  color: var(--frames-muted);
  text-align: center;
}
.frames-ui__list-empty strong,
.frames-ui__state strong { color: var(--frames-text); font-size: 14px; }
.frames-ui__list-empty span,
.frames-ui__state span { max-width: 39ch; overflow-wrap: anywhere; }
.frames-ui__state[data-kind="error"] { color: var(--frames-danger); background: var(--frames-danger-soft); }
.frames-ui__state[data-kind="error"] span { color: var(--frames-muted); }
.frames-ui__retry { margin-top: 5px; }
.frames-ui__preview-panel { min-width: 0; }
.frames-ui__preview-top { justify-content: space-between; gap: 12px; padding: 14px 16px 12px; border-bottom: 1px solid var(--frames-line); }
.frames-ui__preview-heading { min-width: 0; }
.frames-ui__preview-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 7px; flex: 0 0 auto; }
.frames-ui__preview-canvas {
  display: grid;
  place-items: center;
  min-width: 0;
  min-height: 390px;
  padding: clamp(18px, 4vw, 44px);
  background:
    linear-gradient(45deg, color-mix(in srgb, var(--frames-line) 17%, transparent) 25%, transparent 25%, transparent 75%, color-mix(in srgb, var(--frames-line) 17%, transparent) 75%),
    linear-gradient(45deg, color-mix(in srgb, var(--frames-line) 17%, transparent) 25%, transparent 25%, transparent 75%, color-mix(in srgb, var(--frames-line) 17%, transparent) 75%),
    var(--frames-surface-muted);
  background-position: 0 0, 9px 9px;
  background-size: 18px 18px;
}
.frames-ui__preview-shell {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(100%, 720px);
  min-width: 0;
  min-height: 250px;
  overflow: hidden;
  border: 1px solid var(--frames-line-strong);
  border-radius: 18px;
  background: var(--frames-bg-raised);
  box-shadow: 0 20px 48px rgba(0, 0, 0, .25);
}
.frames-ui__preview-shell[data-frame-type="phone"] { width: min(100%, 330px); border-radius: 28px; }
.frames-ui__preview-shell[data-frame-type="phone-landscape"] { width: min(100%, 560px); border-radius: 20px; }
.frames-ui__preview-shell[data-frame-type="tablet-portrait"] { width: min(100%, 520px); border-radius: 24px; }
.frames-ui__preview-shell[data-frame-type="tablet-landscape"] { width: min(100%, 720px); border-radius: 20px; }
.frames-ui__preview-chrome {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  min-height: 37px;
  padding: 7px 12px;
  border-bottom: 1px solid var(--frames-line);
  color: var(--frames-subtle);
  background: var(--frames-surface);
  font-size: 10px;
}
.frames-ui__preview-chrome::before,
.frames-ui__preview-chrome::after {
  width: 7px;
  height: 7px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--frames-line-strong);
  content: "";
}
.frames-ui__preview-chrome::after { margin-left: auto; }
.frames-ui__preview-screen {
  display: grid;
  place-items: center;
  min-width: 0;
  min-height: 100px;
  padding: 10px;
  background: var(--frames-surface-muted);
}
.frames-ui__screen-image { display: block; max-width: 100%; max-height: 420px; width: auto; height: auto; border-radius: 6px; object-fit: contain; }
.frames-ui__screen-frame { display: block; width: 100%; min-width: 0; min-height: 270px; height: min(48vh, 420px); border: 0; background: #fff; }
.frames-ui__screen-placeholder {
  display: grid;
  justify-items: center;
  gap: 6px;
  width: min(100%, 360px);
  min-height: 92px;
  align-content: center;
  padding: 10px;
  border: 1px dashed var(--frames-line-strong);
  border-radius: 11px;
  color: var(--frames-muted);
  background: color-mix(in srgb, var(--frames-surface) 75%, transparent);
  text-align: center;
}
.frames-ui__screen-placeholder strong { color: var(--frames-text); }
.frames-ui__screen-placeholder span { max-width: 42ch; overflow-wrap: anywhere; }
.frames-ui__slot-note {
  min-width: 0;
  padding: 8px 12px;
  border-top: 1px solid var(--frames-line);
  color: var(--frames-subtle);
  background: var(--frames-surface);
  font-size: 10px;
  overflow-wrap: anywhere;
}
.frames-ui__preview-error { color: var(--frames-warning); }
.frames-ui__preview-details {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  min-width: 0;
  padding: 12px 16px 15px;
  border-top: 1px solid var(--frames-line);
  background: var(--frames-bg-raised);
}
.frames-ui__detail {
  min-width: 0;
  padding: 9px 10px;
  border-radius: 9px;
  background: var(--frames-surface-muted);
}
.frames-ui__detail-label { display: block; color: var(--frames-subtle); font-size: 10px; }
.frames-ui__detail-value { display: block; min-width: 0; margin-top: 3px; color: var(--frames-text); font-size: 11px; font-weight: 650; overflow-wrap: anywhere; }
.frames-ui__detail-value[data-tone="warning"] { color: var(--frames-warning); }
.frames-ui__detail-value[data-tone="success"] { color: var(--frames-success); }
.frames-ui__dialog-backdrop {
  position: fixed;
  z-index: 9999;
  inset: 0;
  top: var(--frames-dialog-viewport-top, 0px);
  bottom: auto;
  height: 100vh;
  height: var(--frames-dialog-viewport-height, 100vh);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  place-items: center;
  padding: 14px;
  background: rgba(4, 8, 15, .62);
}
.frames-ui__dialog {
  width: min(520px, 100%);
  max-height: calc(100vh - 28px);
  max-height: calc(var(--frames-dialog-viewport-height, 100vh) - 28px);
  min-width: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  border: 1px solid var(--frames-line-strong);
  border-radius: 14px;
  background: var(--frames-bg-raised);
  box-shadow: 0 24px 70px rgba(0, 0, 0, .38);
}
.frames-ui__dialog-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
  padding: 15px 16px 12px;
  border-bottom: 1px solid var(--frames-line);
}
.frames-ui__dialog-heading { min-width: 0; }
.frames-ui__dialog-title { margin: 0; color: var(--frames-text); font-size: 17px; font-weight: 760; }
.frames-ui__dialog-subtitle { margin: 4px 0 0; color: var(--frames-muted); font-size: 11px; overflow-wrap: anywhere; }
.frames-ui__close {
  display: inline-grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex: 0 0 auto;
  padding: 0;
  border: 1px solid var(--frames-line);
  border-radius: 8px;
  color: var(--frames-muted);
  background: var(--frames-surface);
  cursor: pointer;
  font-size: 19px;
  line-height: 1;
}
.frames-ui__close:hover { border-color: var(--frames-line-strong); color: var(--frames-text); }
.frames-ui__dialog-body { display: grid; gap: 12px; min-width: 0; padding: 15px 16px 16px; }
.frames-ui__dialog-copy { margin: 0; color: var(--frames-muted); overflow-wrap: anywhere; white-space: pre-wrap; }
.frames-ui__dialog-source {
  display: grid;
  grid-template-columns: 92px minmax(0, 1fr);
  gap: 10px;
  align-items: center;
  min-width: 0;
  padding: 9px;
  border: 1px solid var(--frames-line);
  border-radius: 10px;
  background: var(--frames-surface-muted);
}
.frames-ui__dialog-source-preview { display: grid; place-items: center; width: 92px; height: 62px; overflow: hidden; border: 1px solid var(--frames-line); border-radius: 7px; background: var(--frames-surface); }
.frames-ui__dialog-source-preview img { display: block; max-width: 100%; max-height: 100%; object-fit: contain; }
.frames-ui__dialog-source-copy { min-width: 0; }
.frames-ui__dialog-source-copy strong { display: block; color: var(--frames-text); font-size: 12px; overflow-wrap: anywhere; }
.frames-ui__dialog-source-copy span { display: block; margin-top: 3px; color: var(--frames-subtle); font-size: 10px; overflow-wrap: anywhere; }
.frames-ui__dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 3px; }
.frames-ui__dialog-actions .frames-ui__button { min-width: 82px; }
.frames-ui__dialog-hint { margin: 0; color: var(--frames-subtle); font-size: 11px; overflow-wrap: anywhere; }
.frames-ui__live {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
@media (max-width: 900px) {
  .frames-ui__layout { grid-template-columns: minmax(235px, 310px) minmax(0, 1fr); }
  .frames-ui__preview-canvas { min-height: 340px; padding: 25px; }
}
@media (max-width: 760px) {
  .frames-ui__shell { padding: 12px 12px 20px; }
  .frames-ui__header { gap: 6px; margin-bottom: 4px; }
  .frames-ui__panel-head { padding: 7px 0; }
  .frames-ui__preview-top { gap: 8px; padding: 11px 12px 9px; }
  .frames-ui__preview-canvas { min-height: 0; padding: 10px; }
  .frames-ui__preview-shell { min-height: 0; }
  .frames-ui__preview-details { gap: 6px; padding: 10px 12px 12px; }
  .frames-ui__header-actions { width: 100%; align-items: stretch; justify-content: space-between; }
  .frames-ui__header-actions .frames-ui__button { flex: 1 1 auto; min-height: 44px; }
  .frames-ui__button { min-height: 44px; }
  .frames-ui__input, .frames-ui__select { min-height: 44px; height: 44px; }
  .frames-ui__close { width: 44px; height: 44px; }
  .frames-ui__layout { grid-template-columns: minmax(0, 1fr); }
  .frames-ui__frame-list { max-height: clamp(160px, 30vh, 260px); grid-template-columns: repeat(auto-fit, minmax(min(100%, 238px), 1fr)); }
  .frames-ui__preview-top { flex-wrap: wrap; }
  .frames-ui__preview-actions { flex-wrap: wrap; flex: 0 1 auto; }
}
@media (max-width: 460px) {
  .frames-ui__shell { padding: 10px 10px 16px; }
  .frames-ui__toolbar { grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); padding: 6px 0; }
  .frames-ui__frame-list { gap: 5px; }
  .frames-ui__panel-heading p, .frames-ui__preview-heading p { font-size: 11px; }
  .frames-ui__preview-shell { border-radius: 13px; }
  .frames-ui__slot-note { font-size: 11px; }
  .frames-ui__preview-shell[data-frame-type="phone"],
  .frames-ui__preview-shell[data-frame-type="phone-landscape"],
  .frames-ui__preview-shell[data-frame-type="tablet-portrait"],
  .frames-ui__preview-shell[data-frame-type="tablet-landscape"] { border-radius: 22px; }
  .frames-ui__preview-details { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .frames-ui__dialog-backdrop { padding: 9px; }
  .frames-ui__dialog { max-height: calc(100vh - 18px); max-height: calc(var(--frames-dialog-viewport-height, 100vh) - 18px); }
  .frames-ui__dialog-head { padding: 12px 13px 10px; }
  .frames-ui__dialog-body { padding: 12px 13px 14px; }
  .frames-ui__dialog-source { grid-template-columns: 70px minmax(0, 1fr); }
  .frames-ui__dialog-source-preview { width: 70px; height: 54px; }
  .frames-ui__dialog-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .frames-ui__dialog-actions .frames-ui__button { width: 100%; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .frames-ui *,
  .frames-ui *::before,
  .frames-ui *::after {
    animation: none !important;
    transition: none !important;
    scroll-behavior: auto !important;
  }
}
`

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '')
}

function text(value, fallback = '') {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value).trim()
  return fallback
}

function nestedText(value, keys = ['name', 'title', 'label', 'id']) {
  if (typeof value === 'string' || typeof value === 'number') return text(value)
  if (!isRecord(value)) return ''
  return text(firstDefined(...keys.map((key) => value[key])))
}

function callbackFrom(context, names) {
  if (!isRecord(context)) return null
  const sources = [context.callbacks, context.actions, context.io, context].filter(isRecord)
  for (const source of sources) {
    for (const name of names) if (typeof source[name] === 'function') return source[name].bind(source)
  }
  return null
}

function safeImageSource(value) {
  const source = nestedText(value, ['src', 'url', 'path', 'image', 'preview', 'thumbnail']).trim()
  if (!source || source.length > 20_000_000 || /[\\\u0000-\u001f]/.test(source)) return ''
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z\d+/]+=*$/i.test(source)) return source
  if (/^(?:https?:|blob:)/i.test(source)) return source
  if (source.startsWith('//')) return ''
  const pathPart = source.split(/[?#]/, 1)[0]
  if (pathPart.split('/').some((part) => part === '..' || part === '.')) return ''
  if (/^(?:\.?\/)?[\w.-]+(?:\/[\w.-]+)*\.(?:png|jpe?g|gif|webp|avif|svg)(?:[?#][^\s]*)?$/i.test(source)) return source
  return ''
}

function normalizeType(value) {
  const raw = text(value, 'phone').toLocaleLowerCase()
  return TYPE_ALIASES[raw] || (TYPE_LABELS[raw] ? raw : 'other')
}

function typeLabel(type) {
  return TYPE_LABELS[type] || type || '其他'
}

function sizeOf(raw) {
  const size = raw?.size
  if (Array.isArray(size) && size.length >= 2) {
    const width = Number(size[0])
    const height = Number(size[1])
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) return { width, height }
  }
  if (isRecord(size)) {
    const width = Number(firstDefined(size.width, size.w))
    const height = Number(firstDefined(size.height, size.h))
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) return { width, height }
  }
  const width = Number(firstDefined(raw?.width, raw?.viewportWidth, raw?.frameWidth))
  const height = Number(firstDefined(raw?.height, raw?.viewportHeight, raw?.frameHeight))
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? { width, height } : null
}

function positionLabels(raw) {
  const values = firstDefined(raw?.positions, raw?.frames, raw?.modes, raw?.layouts)
  if (!Array.isArray(values)) return []
  return values.map((value) => nestedText(value, ['name', 'title', 'label', 'id', 'file'])).filter(Boolean).slice(0, 20)
}

function fingerprintOf(raw) {
  const signature = isRecord(raw?.signature) ? raw.signature : isRecord(raw?.verification) ? raw.verification : {}
  return text(firstDefined(
    raw?.fingerprint,
    raw?.versionFingerprint,
    raw?.versionHash,
    raw?.sha256,
    raw?.hash,
    signature.fingerprint,
    signature.sha256,
    signature.hash,
    raw?.revision,
  ))
}

function versionOf(raw) {
  const version = isRecord(raw?.version) ? firstDefined(raw.version.name, raw.version.label, raw.version.value, raw.version.id) : raw?.version
  return text(firstDefined(version, raw?.versionName, raw?.versionLabel, raw?.rev))
}

function lockOf(raw) {
  const lock = isRecord(raw?.lock) ? raw.lock : {}
  const locked = raw?.locked === true || raw?.isLocked === true || raw?.readOnly === true || raw?.readonly === true || raw?.immutable === true || raw?.protected === true || raw?.builtin === true || raw?.builtIn === true || raw?.system === true || raw?.editable === false || raw?.lock === true || lock.locked === true || lock.readOnly === true
  const reason = text(firstDefined(lock.reason, lock.message, raw?.lockReason, raw?.lockedReason, raw?.readOnlyReason, raw?.reason))
  return {
    locked,
    reason: reason || (raw?.builtin === true || raw?.builtIn === true || raw?.system === true ? '系统外框不可修改' : ''),
    canRename: !locked && raw?.canRename !== false && raw?.renameAllowed !== false,
    canDelete: !locked && raw?.canDelete !== false && raw?.deletable !== false,
  }
}

function classifyType(raw, size) {
  const rawType = text(firstDefined(raw.type, raw.category, raw.kind, raw.frameType, raw.device), '').toLocaleLowerCase()
  const type = normalizeType(rawType || 'other')
  const ratio = size ? size.width / size.height : 0
  const orientation = text(raw.orientation).toLocaleLowerCase()
  const landscape = /landscape|横/.test(orientation) || (!orientation && ratio >= 1.05)
  const tabletSignal = /tablet|ipad|平板/.test(rawType)
  const phoneSignal = /phone|mobile|handset|手机|android|ios/.test(rawType)
  if (tabletSignal) return landscape ? 'tablet-landscape' : 'tablet-portrait'
  if (phoneSignal) return landscape ? 'phone-landscape' : 'phone'
  if (['phone', 'phone-landscape', 'tablet-portrait', 'tablet-landscape'].includes(type)) {
    if (type === 'phone-landscape' || type === 'tablet-landscape') return type
    if (size && type === 'phone') return landscape ? 'phone-landscape' : 'phone'
    if (size && type === 'tablet-portrait') return landscape ? 'tablet-landscape' : 'tablet-portrait'
    return type
  }
  if (!rawType && size) {
    if (size.width <= 560 && size.height >= 390 && size.height <= 1300) return ratio >= 1.05 ? 'phone-landscape' : 'phone'
    if (size.width > 560 && size.width <= 950 && size.height >= 280 && size.height < 560) return 'phone-landscape'
    if (size.width >= 560 && size.width <= 1024 && size.height >= 480 && size.height <= 1024) return ratio >= 1.05 ? 'tablet-landscape' : 'tablet-portrait'
  }
  return type === 'other' ? 'unsupported' : type
}

function normalizeFrame(value, index) {
  const raw = isRecord(value) ? value : { name: value }
  const id = text(firstDefined(raw.id, raw.key, raw.slug, raw.uid, raw.name, raw.title), `frame-${index + 1}`)
  const title = text(firstDefined(raw.title, raw.name, raw.label, raw.displayName, raw.id), `未命名外框 ${index + 1}`)
  const description = text(firstDefined(raw.description, raw.desc, raw.summary, raw.subtitle, raw.about))
  const size = sizeOf(raw)
  const type = classifyType(raw, size)
  const positions = positionLabels(raw)
  const lock = lockOf(raw)
  const fingerprint = fingerprintOf(raw)
  const version = versionOf(raw)
  return {
    raw,
    id,
    title,
    description,
    type,
    typeLabel: typeLabel(type),
    preview: safeImageSource(firstDefined(raw.preview, raw.thumbnail, raw.cover, raw.image, raw.previewUrl, raw.thumbnailUrl, raw.screenshot)),
    size,
    positions,
    locked: lock.locked,
    lockReason: lock.reason,
    canRename: lock.canRename,
    canDelete: lock.canDelete,
    fingerprint,
    version,
  }
}

function listValue(value) {
  if (Array.isArray(value)) return value
  if (!isRecord(value)) return []
  for (const key of ['frames', 'frameList', 'items', 'entries', 'results', 'library']) {
    if (Array.isArray(value[key])) return value[key]
  }
  if (isRecord(value.frameLibrary)) return listValue(value.frameLibrary)
  if (isRecord(value.data)) return listValue(value.data)
  return []
}

function normalizeFrames(value) {
  const seen = new Set()
  return listValue(value).map((item, index) => normalizeFrame(item, index)).filter((item) => {
    if (!TYPE_ORDER.includes(item.type) || seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
}

function stateSource(context) {
  if (!isRecord(context)) return {}
  let state = context
  if (typeof context.getState === 'function') {
    try {
      const current = context.getState()
      if (isRecord(current)) state = current
    } catch (error) {
      return { ...context, status: 'error', error: errorText(error, '读取外框状态失败') }
    }
  } else if (isRecord(context.data)) state = context.data
  else if (isRecord(context.state)) state = context.state
  return state === context ? context : { ...context, ...state }
}

function currentScreenValue(context, source = stateSource(context)) {
  return firstDefined(
    source.currentScreen,
    source.screen,
    source.previewSource,
    source.currentPreview,
    source.activeScreen,
    source.selectedScreen,
    context.currentScreen,
    context.screen,
    context.previewSource,
  )
}

function sandboxMarkup(value) {
  const markup = text(value).slice(0, 512 * 1024)
  if (!markup) return ''
  const policy = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; style-src \'unsafe-inline\'; font-src data:;">'
  const doctype = /^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype\b[^>]*>/i.exec(markup)
  if (doctype) return markup.slice(0, doctype[0].length) + policy + markup.slice(doctype[0].length)
  return `<!doctype html>${policy}${markup}`
}

function screenRecord(value) {
  if (value === undefined || value === null || value === '') return null
  const raw = value
  const record = isRecord(value)
    ? value
    : typeof value === 'string' && /^\s*</.test(value)
      ? { html: value }
      : { preview: value }
  const image = safeImageSource(firstDefined(record.preview, record.image, record.screenshot, record.thumbnail, record.src, record.url, record.path))
  const markup = sandboxMarkup(firstDefined(record.srcdoc, record.html, record.markup, record.content))
  const sourceValue = text(firstDefined(record.source, record.file, record.path, record.url, record.route))
  const title = text(firstDefined(record.title, record.name, record.label, record.file, record.path), '当前屏')
  const sourceLabel = sourceValue || 'context.currentScreen'
  const size = sizeOf(record)
  const hasInput = Boolean(image || markup || sourceValue)
  return { raw, image, markup, title, sourceLabel, size, hasInput }
}

function readSnapshot(context) {
  const source = stateSource(context)
  let status = text(firstDefined(source.status, source.frameStatus), 'ready').toLocaleLowerCase()
  if (!['loading', 'error', 'ready'].includes(status)) status = 'ready'
  const error = firstDefined(source.error, source.frameError, source.message)
  return {
    status,
    error: error instanceof Error ? error.message : text(error),
    frames: normalizeFrames(source),
    currentScreen: screenRecord(currentScreenValue(context, source)),
    storageError: text(source.storageError),
    previewError: text(source.previewError),
  }
}

function errorText(error, fallback = '操作失败') {
  if (error instanceof Error && error.message) return error.message
  if (isRecord(error) && error.message) return text(error.message, fallback)
  return text(error, fallback) || fallback
}

function invokeAction(callback, payload) {
  return callback(payload)
}

function resultFailure(result) {
  if (result === false) return '操作被取消。'
  if (!isRecord(result)) return ''
  if (result.ok === false || result.success === false || result.failed === true) return errorText(firstDefined(result.error, result.message, result.reason))
  return ''
}

function resultFrames(result) {
  if (Array.isArray(result)) return normalizeFrames(result)
  if (!isRecord(result)) return null
  for (const key of ['frames', 'frameList', 'items', 'entries']) {
    if (Array.isArray(result[key])) return normalizeFrames(result[key])
  }
  if (isRecord(result.data)) return resultFrames(result.data)
  return null
}

function resultFrame(result) {
  if (!isRecord(result)) return null
  let candidate = null
  for (const key of ['frame', 'item', 'newFrame', 'savedFrame']) {
    if (isRecord(result[key])) { candidate = result[key]; break }
  }
  if (!candidate && (typeof result.id === 'string' || typeof result.name === 'string' || typeof result.title === 'string') && !('ok' in result) && !('success' in result)) candidate = result
  if (!candidate) return null
  const frame = normalizeFrame(candidate, 0)
  return TYPE_ORDER.includes(frame.type) ? frame : null
}

function shortFingerprint(value) {
  if (!value) return ''
  if (value.length <= 24) return value
  return `${value.slice(0, 18)}…${value.slice(-6)}`
}

function formatSize(size) {
  return size ? `${size.width} × ${size.height}` : '尺寸未提供'
}

function formatPositionCount(frame) {
  if (!frame.positions.length) return '位置未提供'
  return `${frame.positions.length} 个位置`
}

function createElement(doc, tag, className = '', content) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (content !== undefined && content !== null) node.textContent = String(content)
  return node
}

function append(parent, ...children) {
  children.filter(Boolean).forEach((child) => parent.append(child))
  return parent
}

function imageNode(doc, source, alt, className = '') {
  if (!source) return null
  const image = createElement(doc, 'img', className)
  image.src = source
  image.alt = alt
  image.loading = 'lazy'
  image.decoding = 'async'
  return image
}

function typeOptions(frames) {
  const found = new Set(frames.map((frame) => frame.type))
  return TYPE_ORDER.filter((type) => found.has(type))
}

function typeFilterValue(value) {
  return value === 'all' || TYPE_ORDER.includes(value) ? value : 'all'
}

function visibleFrames(frames, query, filter) {
  const needle = query.trim().toLocaleLowerCase()
  return frames.filter((frame) => {
    if (filter !== 'all' && frame.type !== filter) return false
    if (!needle) return true
    return [frame.id, frame.title, frame.description, frame.typeLabel, frame.version, frame.fingerprint, ...frame.positions]
      .join(' ')
      .toLocaleLowerCase()
      .includes(needle)
  })
}

function callbackResultPayload(result) {
  const frames = resultFrames(result)
  const frame = resultFrame(result)
  return { frames, frame }
}

export function mount(root, context = {}) {
  if (!root || typeof root.appendChild !== 'function') throw new TypeError('frames-ui mount requires a DOM root')
  const doc = root.ownerDocument || globalThis.document
  if (!doc) throw new TypeError('frames-ui mount requires a DOM document')

  const initialContext = isRecord(context) ? context : {}
  const instanceId = ++mountSequence
  let snapshot = readSnapshot(initialContext)
  let frames = snapshot.frames
  let query = ''
  let typeFilter = 'all'
  let selectedId = frames[0]?.id || ''
  let notice = { title: '', message: '', kind: '' }
  let dialog = null
  let busy = ''
  let disposed = false
  let unsubscribe = null
  let previewImageError = false
  let dialogViewportCleanup = null
  let dialogValue = ''
  let dialogType = 'phone'
  let dialogOpener = ''
  let detailsOpen = false

  const container = createElement(doc, 'section', 'frames-ui')
  container.dataset.instanceId = String(instanceId)
  container.setAttribute('aria-label', '外框库')
  const style = createElement(doc, 'style')
  style.id = `${STYLE_ID}-${instanceId}`
  style.textContent = CSS
  container.append(style)
  root.appendChild(container)

  const getCallback = (names) => callbackFrom(initialContext, names)
  const frameById = (id) => frames.find((frame) => frame.id === id) || null
  const selectedFrame = () => frameById(selectedId)
  const currentScreen = () => snapshot.currentScreen
  const screenCallbacks = ['getCurrentScreen', 'readCurrentScreen', 'loadCurrentScreen', 'onGetCurrentScreen', 'getScreen', 'getPreviewSource']
  const hasScreenGetter = () => Boolean(getCallback(screenCallbacks))
  const saveCallbacks = ['onSaveFrame', 'saveFrame', 'saveCurrentScreen', 'onSaveCurrentScreen', 'onSaveCurrentFrame', 'saveCurrentFrame']
  const renameCallbacks = ['onRenameFrame', 'renameFrame', 'updateFrameName', 'onRename']
  const deleteCallbacks = ['onDeleteFrame', 'deleteFrame', 'removeFrame', 'onDelete', 'remove']
  const loadCallbacks = ['loadFrames', 'listFrames', 'getFrames', 'loadFrameLibrary', 'onLoadFrames', 'getFrameLibrary', 'onListFrames']
  const canReadScreen = () => hasScreenGetter() && !snapshot.previewError
  const canSave = () => Boolean(getCallback(saveCallbacks)) && (Boolean(currentScreen()?.hasInput) || canReadScreen())
  const rememberedFocus = () => doc.activeElement?.dataset?.focusKey || ''

  function setNotice(title, message, kind = '') {
    notice = { title, message, kind }
  }

  function setSnapshot(next) {
    const sourceValue = Array.isArray(next) ? { frames: next } : isRecord(next) ? next : {}
    const nextFrames = normalizeFrames(sourceValue)
    const nextSource = currentScreenValue(initialContext, sourceValue)
    const nextScreen = nextSource === undefined ? snapshot.currentScreen : screenRecord(nextSource)
    const nextStatus = text(sourceValue.status, 'ready').toLocaleLowerCase()
    snapshot = {
      status: ['loading', 'error'].includes(nextStatus) ? nextStatus : 'ready',
      error: errorText(sourceValue.error || sourceValue.message, ''),
      frames: nextFrames,
      currentScreen: nextScreen,
      storageError: text(sourceValue.storageError),
      previewError: text(sourceValue.previewError),
    }
    frames = nextFrames
    if (!frameById(selectedId)) selectedId = frames[0]?.id || ''
    previewImageError = false
    render()
  }

  function renderNotice(shell) {
    const fallbackNotice = snapshot.storageError
      ? { title: '个人外框存储不可用', message: snapshot.storageError, kind: 'warning' }
      : snapshot.previewError
        ? { title: '当前页面预览不可用', message: snapshot.previewError, kind: 'warning' }
        : null
    const current = notice.title || notice.message ? notice : fallbackNotice
    if (!current?.title && !current?.message) return
    const node = createElement(doc, 'div', 'frames-ui__notice')
    node.dataset.kind = current.kind || 'info'
    node.setAttribute('role', current.kind === 'error' ? 'alert' : 'status')
    append(node,
      createElement(doc, 'span', 'frames-ui__notice-icon', current.kind === 'error' ? '!' : current.kind === 'success' ? '✓' : 'i'),
      append(createElement(doc, 'div', 'frames-ui__notice-body'), createElement(doc, 'strong', '', current.title), createElement(doc, 'span', '', current.message)),
    )
    shell.append(node)
  }

  function renderThumb(frame, large = false) {
    const wrapper = createElement(doc, 'div', large ? 'frames-ui__preview-shell' : 'frames-ui__thumb')
    wrapper.dataset.frameType = frame.type
    if (frame.preview && !previewImageError) {
      const image = imageNode(doc, frame.preview, `${frame.title}外框预览`, large ? 'frames-ui__screen-image' : 'frames-ui__thumb-image')
      image?.addEventListener('error', () => {
        previewImageError = true
        render({ focusKey: rememberedFocus() })
      }, { once: true })
      if (image) wrapper.append(image)
      return wrapper
    }
    const placeholder = createElement(doc, 'div', large ? 'frames-ui__screen-placeholder' : 'frames-ui__thumb-placeholder')
    append(placeholder, createElement(doc, 'span', '', frame.type === 'phone' ? '▯' : frame.type === 'phone-landscape' || frame.type === 'tablet-landscape' ? '▭' : '□'), createElement(doc, 'small', '', large ? '暂无缩略图' : '外框'))
    wrapper.append(placeholder)
    return wrapper
  }

  function renderCard(frame) {
    const card = createElement(doc, 'article', 'frames-ui__card')
    card.dataset.frameId = frame.id
    card.dataset.selected = String(frame.id === selectedId)
    const select = createElement(doc, 'button', 'frames-ui__card-select')
    select.type = 'button'
    select.dataset.action = 'select-frame'
    select.dataset.frameId = frame.id
    select.dataset.focusKey = `frame-${frame.id}`
    select.setAttribute('aria-label', `预览外框：${frame.title}`)
    select.setAttribute('aria-pressed', String(frame.id === selectedId))
    select.disabled = Boolean(busy)
    select.append(renderThumb(frame))
    const body = createElement(doc, 'div', 'frames-ui__card-body')
    const top = createElement(doc, 'div', 'frames-ui__card-top')
    const badge = createElement(doc, 'span', 'frames-ui__badge', frame.typeLabel)
    badge.title = `类型：${frame.typeLabel}`
    const editable = !frame.locked && Boolean((frame.canRename && getCallback(renameCallbacks)) || (frame.canDelete && getCallback(deleteCallbacks)))
    const lock = createElement(doc, 'span', 'frames-ui__lock', frame.locked ? '已锁定' : editable ? '可管理' : '仅查看')
    lock.dataset.locked = String(!editable)
    lock.title = frame.lockReason || (editable ? '选中后可管理画框' : '此画框仅供预览')
    top.append(badge, lock)
    body.append(top)
    body.append(createElement(doc, 'span', 'frames-ui__card-title', frame.title))
    const meta = createElement(doc, 'div', 'frames-ui__card-meta')
    meta.append(createElement(doc, 'span', '', formatSize(frame.size)), createElement(doc, 'span', '', frame.id === selectedId ? '已选中' : '查看预览'))
    body.append(meta)
    select.append(body)
    card.append(select)
    return card
  }

  function renderFrameActions(frame) {
    const actions = createElement(doc, 'div', 'frames-ui__preview-actions')
    const rename = createElement(doc, 'button', 'frames-ui__button frames-ui__button--quiet', '重命名')
    rename.type = 'button'
    rename.dataset.action = 'rename-frame'
    rename.dataset.frameId = frame.id
    rename.dataset.focusKey = `rename-${frame.id}`
    rename.disabled = !frame.canRename || !getCallback(renameCallbacks) || Boolean(busy)
    rename.setAttribute('aria-label', frame.locked ? `${frame.title}已锁定，不能重命名` : !frame.canRename ? `${frame.title}不允许重命名` : `重命名${frame.title}`)
    const remove = createElement(doc, 'button', 'frames-ui__button frames-ui__button--danger', '删除')
    remove.type = 'button'
    remove.dataset.action = 'delete-frame'
    remove.dataset.frameId = frame.id
    remove.dataset.focusKey = `delete-${frame.id}`
    remove.disabled = !frame.canDelete || !getCallback(deleteCallbacks) || Boolean(busy)
    remove.setAttribute('aria-label', frame.locked ? `${frame.title}已锁定，不能删除` : !frame.canDelete ? `${frame.title}不允许删除` : `删除${frame.title}`)
    if (rename.disabled && remove.disabled && !busy) actions.append(createElement(doc, 'span', 'frames-ui__lock', frame.locked ? '已锁定，不能修改' : '仅供预览'))
    else actions.append(rename, remove)
    return actions
  }

  function renderList(library) {
    if (snapshot.status === 'loading') {
      const state = createElement(doc, 'div', 'frames-ui__state')
      state.setAttribute('role', 'status')
      state.append(createElement(doc, 'strong', '', '正在读取画框…'))
      library.append(state)
      return
    }
    if (snapshot.status === 'error') {
      const state = createElement(doc, 'div', 'frames-ui__state')
      state.dataset.kind = 'error'
      state.setAttribute('role', 'alert')
      const retry = createElement(doc, 'button', 'frames-ui__button frames-ui__button--quiet frames-ui__retry', '重试')
      retry.type = 'button'
      retry.dataset.action = 'retry-load'
      retry.dataset.focusKey = 'retry-load'
      retry.disabled = !getCallback(loadCallbacks) || Boolean(busy)
      append(state, createElement(doc, 'strong', '', '外框库暂不可用'), createElement(doc, 'span', '', snapshot.error || '请稍后重试或重新打开画框。'), retry)
      library.append(state)
      return
    }
    const shown = visibleFrames(frames, query, typeFilter)
    if (!shown.length) {
      const empty = createElement(doc, 'div', 'frames-ui__list-empty')
      const filtered = Boolean(query.trim()) || typeFilter !== 'all'
      append(empty, createElement(doc, 'strong', '', filtered ? '没有匹配的外框' : '还没有外框'), createElement(doc, 'span', '', filtered ? '试试清除搜索词或切换类型筛选。' : canSave() ? '保存当前屏后，就可以在这里查看。' : '请先打开项目中的网页。'))
      if (filtered) {
        const clear = createElement(doc, 'button', 'frames-ui__button frames-ui__button--quiet', '清除筛选')
        clear.type = 'button'
        clear.dataset.action = 'clear-filter'
        clear.dataset.focusKey = 'frame-search'
        empty.append(clear)
      }
      library.append(empty)
      return
    }
    const list = createElement(doc, 'div', 'frames-ui__frame-list')
    list.setAttribute('role', 'list')
    shown.forEach((frame) => {
      const card = renderCard(frame)
      card.setAttribute('role', 'listitem')
      list.append(card)
    })
    library.append(list)
  }

  function renderDetails(panel, frame) {
    if (!frame) return
    const details = createElement(doc, 'div', 'frames-ui__preview-details')
    const size = createElement(doc, 'div', 'frames-ui__detail')
    append(size, createElement(doc, 'span', 'frames-ui__detail-label', '画布尺寸'), createElement(doc, 'span', 'frames-ui__detail-value', formatSize(frame.size)))
    const position = createElement(doc, 'div', 'frames-ui__detail')
    append(position, createElement(doc, 'span', 'frames-ui__detail-label', '外框位置'), createElement(doc, 'span', 'frames-ui__detail-value', frame.positions.length ? `${formatPositionCount(frame)} · ${frame.positions.join('、')}` : '暂无位置'))
    const lock = createElement(doc, 'div', 'frames-ui__detail')
    const lockValue = createElement(doc, 'span', 'frames-ui__detail-value', frame.locked ? `已锁定${frame.lockReason ? `：${frame.lockReason}` : ''}` : '未锁定')
    lockValue.dataset.tone = frame.locked ? 'warning' : 'success'
    append(lock, createElement(doc, 'span', 'frames-ui__detail-label', '编辑状态'), lockValue)
    const fingerprint = createElement(doc, 'div', 'frames-ui__detail')
    const fingerprintValue = createElement(doc, 'span', 'frames-ui__detail-value', frame.fingerprint ? `版本指纹：${shortFingerprint(frame.fingerprint)}` : '未提供版本指纹')
    if (frame.fingerprint) {
      fingerprintValue.title = frame.fingerprint
      fingerprintValue.dataset.fingerprint = frame.fingerprint
    }
    append(fingerprint, createElement(doc, 'span', 'frames-ui__detail-label', '版本'), fingerprintValue)
    details.append(size, position, lock, fingerprint)
    const extra = createElement(doc, 'details', 'frames-ui__extra')
    extra.open = detailsOpen
    extra.addEventListener('toggle', () => { if (container.contains(extra)) detailsOpen = extra.open })
    extra.append(createElement(doc, 'summary', '', '画框说明与版本信息'))
    if (frame.description) extra.append(createElement(doc, 'p', 'frames-ui__card-description', frame.description))
    extra.append(details)
    panel.append(extra)
  }

  function renderPreview(panel, frame) {
    const top = createElement(doc, 'div', 'frames-ui__preview-top')
    const heading = createElement(doc, 'div', 'frames-ui__preview-heading')
    const title = frame ? frame.title : '选择一个外框'
    const subtitle = frame ? `${frame.typeLabel} · ${formatSize(frame.size)}${frame.version ? ` · 版本 ${frame.version}` : ''}` : '选择画框后查看预览。'
    append(heading, createElement(doc, 'h2', '', title), createElement(doc, 'p', '', subtitle))
    top.append(heading)
    if (frame) top.append(renderFrameActions(frame))
    panel.append(top)

    const canvas = createElement(doc, 'div', 'frames-ui__preview-canvas')
    if (!frame) {
      const empty = createElement(doc, 'div', 'frames-ui__screen-placeholder')
      append(empty, createElement(doc, 'strong', '', '暂无外框预览'), createElement(doc, 'span', '', frames.length ? '点击左侧卡片，查看外框尺寸、类型与版本指纹。' : '外框列表为空，无法展示预览。'))
      canvas.append(empty)
    } else {
      const shell = createElement(doc, 'div', 'frames-ui__preview-shell')
      shell.dataset.frameType = frame.type
      const chrome = createElement(doc, 'div', 'frames-ui__preview-chrome', frame.title)
      const screen = createElement(doc, 'div', 'frames-ui__preview-screen')
      const source = currentScreen()
      if (source?.markup) {
        const framePreview = createElement(doc, 'iframe', 'frames-ui__screen-frame')
        framePreview.title = `${source.title}沙盒预览`
        framePreview.setAttribute('sandbox', '')
        framePreview.setAttribute('referrerpolicy', 'no-referrer')
        framePreview.srcdoc = source.markup
        screen.append(framePreview)
      } else if (source?.image) {
        const image = imageNode(doc, source.image, `${source.title}当前屏预览`, 'frames-ui__screen-image')
        image?.addEventListener('error', () => {
          snapshot.currentScreen = { ...source, image: '', hasInput: source.hasInput }
          render({ focusKey: rememberedFocus() })
        }, { once: true })
        if (image) screen.append(image)
      } else if (frame.preview && !previewImageError) {
        const image = imageNode(doc, frame.preview, `${frame.title}外框预览`, 'frames-ui__screen-image')
        image?.addEventListener('error', () => {
          previewImageError = true
          render({ focusKey: rememberedFocus() })
        }, { once: true })
        if (image) screen.append(image)
      } else {
        const placeholder = createElement(doc, 'div', 'frames-ui__screen-placeholder')
        append(placeholder, createElement(doc, 'strong', '', source?.hasInput ? '暂无页面截图' : '还没打开画面'), createElement(doc, 'span', '', source?.hasInput ? '可查看画框尺寸和说明。' : '从项目打开网页后可查看套框效果。'))
        screen.append(placeholder)
      }
      const slotNote = createElement(doc, 'div', 'frames-ui__slot-note')
      const sourceText = source?.image || source?.markup ? `当前屏：${source.title}` : frame.preview && !previewImageError ? '画框示例' : '画框示意'
      slotNote.textContent = `${sourceText} · 仅预览，不改网页`
      shell.append(chrome, screen, slotNote)
      canvas.append(shell)
    }
    panel.append(canvas)
    if (frame) renderDetails(panel, frame)
  }

  function renderDialog() {
    if (!dialog) return null
    const backdrop = createElement(doc, 'div', 'frames-ui__dialog-backdrop')
    dialogViewportCleanup = bindDialogViewport(backdrop, doc)
    backdrop.dataset.action = 'cancel-dialog'
    const box = createElement(doc, 'section', 'frames-ui__dialog')
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-modal', 'true')
    box.setAttribute('aria-labelledby', `frames-ui-dialog-title-${instanceId}`)
    box.setAttribute('aria-describedby', `frames-ui-dialog-description-${instanceId}`)
    const head = createElement(doc, 'header', 'frames-ui__dialog-head')
    const heading = createElement(doc, 'div', 'frames-ui__dialog-heading')
    const title = dialog.action === 'save' ? '保存当前屏为外框' : dialog.action === 'rename' ? '重命名外框' : '确认删除外框'
    const subtitle = dialog.action === 'save' ? '选择类型和名称，保存为个人画框。' : dialog.action === 'rename' ? '输入新名称后确认。' : '此操作不能撤销。'
    const titleNode = createElement(doc, 'h2', 'frames-ui__dialog-title', title)
    titleNode.id = `frames-ui-dialog-title-${instanceId}`
    append(heading, titleNode, createElement(doc, 'p', 'frames-ui__dialog-subtitle', subtitle))
    const close = createElement(doc, 'button', 'frames-ui__close', '×')
    close.type = 'button'
    close.dataset.action = 'cancel-dialog'
    close.dataset.focusKey = 'dialog-close'
    close.disabled = Boolean(busy)
    close.setAttribute('aria-label', '关闭对话框')
    head.append(heading, close)
    box.append(head)

    const body = createElement(doc, 'div', 'frames-ui__dialog-body')
    if (dialog.action === 'delete') {
      const frame = dialog.frame
      const message = `确定要删除“${frame.title}”吗？不会删除原网页。`
      const copy = createElement(doc, 'p', 'frames-ui__dialog-copy', message)
      copy.id = `frames-ui-dialog-description-${instanceId}`
      body.append(copy)
      if (frame.fingerprint) {
        const hint = createElement(doc, 'p', 'frames-ui__dialog-hint', `版本指纹：${shortFingerprint(frame.fingerprint)}`)
        hint.title = frame.fingerprint
        body.append(hint)
      }
    } else {
      const frame = dialog.action === 'rename' ? dialog.frame : null
      const source = dialog.action === 'save' ? currentScreen() : null
      const message = dialog.action === 'rename' ? `将“${frame.title}”改名为下方输入的名称。` : '将使用当前画面的尺寸和可用截图，不改动原网页。'
      const copy = createElement(doc, 'p', 'frames-ui__dialog-copy', message)
      copy.id = `frames-ui-dialog-description-${instanceId}`
      body.append(copy)
      if (source) {
        const sourceBox = createElement(doc, 'div', 'frames-ui__dialog-source')
        const preview = createElement(doc, 'div', 'frames-ui__dialog-source-preview')
        if (source.image) preview.append(imageNode(doc, source.image, `${source.title}当前屏预览`))
        else preview.textContent = '无截图'
        const sourceCopy = createElement(doc, 'div', 'frames-ui__dialog-source-copy')
        append(sourceCopy, createElement(doc, 'strong', '', source.title), createElement(doc, 'span', '', `${source.sourceLabel} · ${source.size ? formatSize(source.size) : '尺寸未提供'}`))
        sourceBox.append(preview, sourceCopy)
        body.append(sourceBox)
      }
      const field = createElement(doc, 'label', 'frames-ui__field')
      field.append(createElement(doc, 'span', 'frames-ui__field-label', '外框名称'))
      const input = createElement(doc, 'input', 'frames-ui__input')
      input.type = 'text'
      input.maxLength = MAX_NAME_LENGTH
      input.value = dialogValue
      input.autocomplete = 'off'
      input.spellcheck = false
      input.dataset.action = 'dialog-name'
      input.dataset.focusKey = 'dialog-input'
      input.setAttribute('aria-label', '外框名称')
      input.placeholder = '例如：产品侧栏外框'
      field.append(input)
      body.append(field)
      if (dialog.action === 'save') {
        const typeField = createElement(doc, 'label', 'frames-ui__field')
        typeField.append(createElement(doc, 'span', 'frames-ui__field-label', '外框类型'))
        const select = createElement(doc, 'select', 'frames-ui__select')
        select.dataset.action = 'dialog-type'
        select.dataset.focusKey = 'dialog-type'
        select.setAttribute('aria-label', '外框类型')
        for (const type of TYPE_ORDER) {
          const option = createElement(doc, 'option', '', typeLabel(type))
          option.value = type
          option.selected = dialogType === type
          select.append(option)
        }
        typeField.append(select)
        body.append(typeField)
      }
      const hint = createElement(doc, 'p', 'frames-ui__dialog-hint', `名称最多 ${MAX_NAME_LENGTH} 个字符。`)
      body.append(hint)
    }

    const actions = createElement(doc, 'div', 'frames-ui__dialog-actions')
    const cancel = createElement(doc, 'button', 'frames-ui__button frames-ui__button--quiet', '取消')
    cancel.type = 'button'
    cancel.dataset.action = 'cancel-dialog'
    cancel.dataset.focusKey = 'dialog-cancel'
    cancel.disabled = Boolean(busy)
    const confirmLabel = dialog.action === 'save' ? (busy === 'save' ? '保存中…' : '确认保存') : dialog.action === 'rename' ? (busy === 'rename' ? '保存中…' : '确认重命名') : (busy === 'delete' ? '删除中…' : '确认删除')
    const confirm = createElement(doc, 'button', `frames-ui__button ${dialog.action === 'delete' ? 'frames-ui__button--danger' : 'frames-ui__button--primary'}`, confirmLabel)
    confirm.type = 'button'
    confirm.dataset.action = 'confirm-dialog'
    confirm.dataset.focusKey = 'dialog-confirm'
    const invalidName = dialog.action !== 'delete' && !dialogValue.trim()
    const callbackAvailable = dialog.action === 'save'
      ? Boolean(getCallback(saveCallbacks))
      : dialog.action === 'rename'
        ? Boolean(getCallback(renameCallbacks))
        : Boolean(getCallback(deleteCallbacks))
    confirm.disabled = Boolean(busy) || invalidName || !callbackAvailable
    confirm.setAttribute('aria-label', !callbackAvailable ? '宿主回调未连接，当前不可用' : confirmLabel)
    actions.append(cancel, confirm)
    if (notice.kind === 'error') renderNotice(body)
    body.append(actions)
    box.append(body)
    backdrop.append(box)
    return backdrop
  }

  function bindDialogViewport(backdrop, document) {
    const view = document.defaultView
    const viewport = view?.visualViewport
    const update = () => {
      const height = Number(viewport?.height || view?.innerHeight)
      if (!Number.isFinite(height) || height <= 0) return
      const offsetTop = Number(viewport?.offsetTop || 0)
      backdrop.style.setProperty('--frames-dialog-viewport-height', `${height}px`)
      backdrop.style.setProperty('--frames-dialog-viewport-top', `${Number.isFinite(offsetTop) ? offsetTop : 0}px`)
    }
    update()
    viewport?.addEventListener?.('resize', update)
    viewport?.addEventListener?.('scroll', update)
    view?.addEventListener?.('resize', update)
    view?.addEventListener?.('orientationchange', update)
    return () => {
      viewport?.removeEventListener?.('resize', update)
      viewport?.removeEventListener?.('scroll', update)
      view?.removeEventListener?.('resize', update)
      view?.removeEventListener?.('orientationchange', update)
    }
  }

  function focusKey(key) {
    if (!key || disposed) return
    const node = [...container.querySelectorAll('[data-focus-key]')].find((candidate) => candidate.dataset.focusKey === key)
    if (node && typeof node.focus === 'function') node.focus()
  }

  function render(options = {}) {
    if (disposed) return
    dialogViewportCleanup?.()
    dialogViewportCleanup = null
    const focus = options.focusKey ?? rememberedFocus()
    const searchSelection = options.selection || (focus === 'frame-search' ? { start: doc.activeElement?.selectionStart, end: doc.activeElement?.selectionEnd } : null)
    const shown = visibleFrames(frames, query, typeFilter)
    if (shown.length && !shown.some((frame) => frame.id === selectedId)) selectedId = shown[0].id
    const previousScroll = container.querySelector('.frames-ui__frame-list')?.scrollTop || 0
    container.replaceChildren(style)
    const shell = createElement(doc, 'div', 'frames-ui__shell')
    const header = createElement(doc, 'header', 'frames-ui__header')
    const heading = createElement(doc, 'div', 'frames-ui__heading')
    const source = currentScreen()
    const title = source?.hasInput ? `当前屏 · ${source.title}` : canReadScreen() ? '保存时读取当前屏' : '还没打开画面'
    const help = !source?.hasInput && !canReadScreen() ? '先打开网页，或浏览下方画框。' : canSave() ? '选画框只预览；保存会新建个人画框。' : '仅可预览，当前无法保存个人画框。'
    append(heading, createElement(doc, 'h2', 'frames-ui__title', title), createElement(doc, 'p', 'frames-ui__intro', help))
    const actions = createElement(doc, 'div', 'frames-ui__header-actions')
    const canOpen = typeof initialContext.workspace === 'string' && initialContext.workspace.trim() && typeof initialContext.contextKey === 'string' && initialContext.contextKey.trim()
    if (typeof initialContext.navigate === 'function' && (source?.hasInput || canOpen)) {
      const change = createElement(doc, 'button', 'frames-ui__button', source?.hasInput ? '切换画面' : '打开项目')
      change.type = 'button'
      change.disabled = Boolean(busy)
      change.addEventListener('click', () => { if (!dialog) void initialContext.navigate(source?.hasInput ? 'canvas' : 'project') })
      actions.append(change)
    }
    const save = createElement(doc, 'button', 'frames-ui__button frames-ui__button--primary', '保存当前屏为画框')
    save.type = 'button'
    save.dataset.action = 'save-current'
    save.dataset.focusKey = 'save-current'
    save.disabled = !canSave() || Boolean(busy)
    save.setAttribute('aria-label', save.disabled && !canSave() ? help : '保存当前屏为外框')
    actions.append(save)
    header.append(heading, actions)
    shell.append(header)
    if (!dialog) renderNotice(shell)

    const layout = createElement(doc, 'div', 'frames-ui__layout')
    const library = createElement(doc, 'section', 'frames-ui__panel frames-ui__library')
    library.setAttribute('aria-labelledby', 'frames-ui-library-heading')
    const libraryHead = createElement(doc, 'div', 'frames-ui__panel-head')
    const libraryHeading = createElement(doc, 'div', 'frames-ui__panel-heading')
    libraryHeading.append(createElement(doc, 'h2', '', '选择画框'))
    const count = createElement(doc, 'span', 'frames-ui__count', `${shown.length} / ${frames.length} 项`)
    libraryHeading.querySelector('h2').id = 'frames-ui-library-heading'
    libraryHead.append(libraryHeading, count)
    library.append(libraryHead)
    const toolbar = createElement(doc, 'div', 'frames-ui__toolbar')
    const searchField = createElement(doc, 'label', 'frames-ui__field')
    searchField.append(createElement(doc, 'span', 'frames-ui__field-label', '搜索'))
    const search = createElement(doc, 'input', 'frames-ui__input')
    search.type = 'search'
    search.value = query
    search.placeholder = '名称或类型'
    search.dataset.action = 'search'
    search.dataset.focusKey = 'frame-search'
    search.setAttribute('aria-label', '搜索外框')
    searchField.append(search)
    const typeField = createElement(doc, 'label', 'frames-ui__field')
    typeField.append(createElement(doc, 'span', 'frames-ui__field-label', '类型筛选'))
    const typeSelect = createElement(doc, 'select', 'frames-ui__select')
    typeSelect.dataset.action = 'type-filter'
    typeSelect.dataset.focusKey = 'type-filter'
    typeSelect.setAttribute('aria-label', '外框类型筛选')
    const allOption = createElement(doc, 'option', '', `${TYPE_LABELS.all}（${frames.length}）`)
    allOption.value = 'all'
    allOption.selected = typeFilter === 'all'
    typeSelect.append(allOption)
    for (const type of typeOptions(frames)) {
      const option = createElement(doc, 'option', '', `${typeLabel(type)}（${frames.filter((frame) => frame.type === type).length}）`)
      option.value = type
      option.selected = typeFilter === type
      typeSelect.append(option)
    }
    typeField.append(typeSelect)
    toolbar.append(searchField, typeField)
    library.append(toolbar)
    renderList(library)
    layout.append(library)

    const previewPanel = createElement(doc, 'section', 'frames-ui__panel frames-ui__preview-panel')
    previewPanel.setAttribute('aria-labelledby', 'frames-ui-preview-heading')
    if (shown.length && snapshot.status === 'ready') renderPreview(previewPanel, selectedFrame())
    else previewPanel.hidden = true
    const previewHeading = previewPanel.querySelector('.frames-ui__preview-heading h2')
    if (previewHeading) previewHeading.id = 'frames-ui-preview-heading'
    layout.append(previewPanel)
    shell.append(layout)
    const live = createElement(doc, 'p', 'frames-ui__live', notice.message || `${frames.length} 个外框`)
    live.setAttribute('aria-live', 'polite')
    shell.append(live)
    const modal = renderDialog()
    if (modal) shell.append(modal)
    container.append(shell)
    const frameList = container.querySelector('.frames-ui__frame-list')
    if (frameList && focus !== 'frame-search' && focus !== 'type-filter') frameList.scrollTop = previousScroll
    if (dialog) focusKey(options.dialogFocusKey || (dialog.action === 'delete' ? 'dialog-cancel' : 'dialog-input'))
    else if (dialogOpener) {
      focusKey([...container.querySelectorAll('[data-focus-key]')].some((node) => node.dataset.focusKey === dialogOpener) ? dialogOpener : selectedId ? `frame-${selectedId}` : 'save-current')
      dialogOpener = ''
    } else focusKey(focus)
    if (searchSelection && focus === 'frame-search') {
      const searchInput = container.querySelector('[data-action="search"]')
      try { searchInput?.setSelectionRange(searchSelection.start, searchSelection.end) } catch {}
    }
  }

  async function loadFrames() {
    const callback = getCallback(loadCallbacks)
    if (!callback) return
    busy = 'load'
    snapshot = { ...snapshot, status: 'loading', error: '' }
    setNotice('', '', '')
    render()
    try {
      const result = await callback()
      if (disposed) return
      const failure = resultFailure(result)
      if (failure) throw new Error(failure)
      const nextFrames = resultFrames(result) || normalizeFrames(result)
      frames = nextFrames
      snapshot = { ...snapshot, status: 'ready', error: '' }
      if (!frameById(selectedId)) selectedId = frames[0]?.id || ''
      setNotice('', '', '')
    } catch (error) {
      if (disposed) return
      snapshot = { ...snapshot, status: 'error', error: errorText(error, '读取外框库失败') }
      setNotice('外框库读取失败', snapshot.error, 'error')
    } finally {
      busy = ''
      render()
    }
  }

  async function resolveCurrentScreen() {
    if (snapshot.currentScreen?.hasInput) return snapshot.currentScreen
    const callback = getCallback(screenCallbacks)
    if (!callback) return null
    try {
      const result = await callback()
      const next = screenRecord(result)
      if (next?.hasInput) {
        snapshot = { ...snapshot, currentScreen: next }
        return next
      }
    } catch (error) {
      throw new Error(errorText(error, '读取当前屏失败'))
    }
    return null
  }

  async function runSave() {
    const callback = getCallback(saveCallbacks)
    if (!callback) {
      setNotice('无法保存', '未注入保存外框回调；当前界面不会直接写文件。', 'error')
      dialog = null
      render()
      return
    }
    busy = 'save'
    render({ dialogFocusKey: 'dialog-confirm' })
    try {
      const source = await resolveCurrentScreen()
      if (!source?.hasInput) throw new Error('请先在项目中打开要保存的网页。')
      const name = dialogValue.trim()
      if (!name) throw new Error('请填写外框名称。')
      const payload = {
        action: 'save-current-frame',
        name,
        type: dialogType,
        currentScreen: source.raw,
        source: source.raw,
        preview: source.image,
        size: source.size,
      }
      const result = await invokeAction(callback, payload)
      if (disposed) return
      if (resultFailure(result)) throw new Error(resultFailure(result))
      const returned = callbackResultPayload(result)
      if (returned.frames) frames = returned.frames
      else if (returned.frame) {
        frames = [...frames.filter((frame) => frame.id !== returned.frame.id), returned.frame]
        selectedId = returned.frame.id
      }
      dialog = null
      if (returned.frame || returned.frames) {
        query = ''
        typeFilter = 'all'
        setNotice('画框已保存', `“${name}”已加入画框库。${snapshot.previewError || ''}`, 'success')
      } else setNotice('已提交保存请求', `请在画框库中确认“${name}”。`, 'success')
    } catch (error) {
      if (!disposed) setNotice('保存失败', errorText(error, '无法保存当前屏为外框。'), 'error')
    } finally {
      busy = ''
      render()
    }
  }

  async function runRename(frame) {
    const callback = getCallback(renameCallbacks)
    if (!callback || !frame || frame.locked || !frame.canRename) return
    const name = dialogValue.trim()
    if (!name) {
      setNotice('无法重命名', '请填写外框名称。', 'error')
      render({ dialogFocusKey: 'dialog-input' })
      return
    }
    busy = 'rename'
    render({ dialogFocusKey: 'dialog-confirm' })
    try {
      const result = await invokeAction(callback, { action: 'rename-frame', id: frame.id, name, frame: frame.raw })
      if (disposed) return
      if (resultFailure(result)) throw new Error(resultFailure(result))
      const returned = callbackResultPayload(result)
      if (returned.frames) frames = returned.frames
      else if (returned.frame) {
        frames = frames.map((item) => item.id === returned.frame.id ? returned.frame : item)
      } else {
        const renamed = normalizeFrame({ ...frame.raw, name, title: name }, 0)
        frames = frames.map((item) => item.id === frame.id ? { ...renamed, raw: { ...frame.raw, name, title: name } } : item)
      }
      dialog = null
      setNotice('外框已重命名', `名称已提交为“${name}”。`, 'success')
    } catch (error) {
      if (!disposed) setNotice('重命名失败', errorText(error, '无法重命名外框。'), 'error')
    } finally {
      busy = ''
      render()
    }
  }

  async function runDelete(frame) {
    const callback = getCallback(deleteCallbacks)
    if (!callback || !frame || frame.locked || !frame.canDelete) return
    busy = 'delete'
    render({ dialogFocusKey: 'dialog-confirm' })
    try {
      const result = await invokeAction(callback, { action: 'delete-frame', id: frame.id, frame: frame.raw })
      if (disposed) return
      if (resultFailure(result)) throw new Error(resultFailure(result))
      const returned = callbackResultPayload(result)
      if (returned.frames) frames = returned.frames
      else frames = frames.filter((item) => item.id !== frame.id)
      if (selectedId === frame.id) selectedId = frames[0]?.id || ''
      dialog = null
      setNotice('外框已删除', `已提交删除“${frame.title}”的请求。`, 'success')
    } catch (error) {
      if (!disposed) setNotice('删除失败', errorText(error, '无法删除外框。'), 'error')
    } finally {
      busy = ''
      render()
    }
  }

  function openSave() {
    if (!canSave()) {
      setNotice('无法保存', '请先打开项目中的网页，并确认个人画框可用。', 'error')
      render({ focusKey: 'save-current' })
      return
    }
    const source = currentScreen()
    dialogValue = text(firstDefined(source?.title, source?.raw?.name, source?.raw?.title), '当前屏外框').slice(0, MAX_NAME_LENGTH)
    dialogType = normalizeType(firstDefined(source?.raw?.type, source?.raw?.category, source?.raw?.kind, 'phone'))
    dialog = { action: 'save' }
    setNotice('', '', '')
    render({ dialogFocusKey: 'dialog-input' })
  }

  function openRename(frame) {
    if (!frame) return
    if (frame.locked || !frame.canRename) {
      setNotice(frame.locked ? '外框已锁定' : '外框不可重命名', frame.lockReason || (frame.locked ? '锁定的外框不能重命名。' : '该外框不允许重命名。'), 'warning')
      render({ focusKey: `frame-${frame.id}` })
      return
    }
    if (!getCallback(renameCallbacks)) {
      setNotice('无法重命名', '未注入重命名回调；当前界面不会直接写文件。', 'error')
      render({ focusKey: `frame-${frame.id}` })
      return
    }
    dialogValue = frame.title
    dialog = { action: 'rename', frame }
    setNotice('', '', '')
    render({ dialogFocusKey: 'dialog-input' })
  }

  function openDelete(frame) {
    if (!frame) return
    if (frame.locked || !frame.canDelete) {
      setNotice(frame.locked ? '外框已锁定' : '外框不可删除', frame.lockReason || (frame.locked ? '锁定的外框不能删除。' : '该外框不允许删除。'), 'warning')
      render({ focusKey: `frame-${frame.id}` })
      return
    }
    if (!getCallback(deleteCallbacks)) {
      setNotice('无法删除', '未注入删除回调；当前界面不会直接写文件。', 'error')
      render({ focusKey: `frame-${frame.id}` })
      return
    }
    dialog = { action: 'delete', frame }
    setNotice('', '', '')
    render({ dialogFocusKey: 'dialog-cancel' })
  }

  function cancelDialog(focus = '') {
    if (busy) return
    dialog = null
    render({ focusKey: focus || (selectedId ? `frame-${selectedId}` : 'save-current') })
  }

  function handleKeydown(event) {
    if (!dialog) return
    if (event.key === 'Escape') {
      event.preventDefault()
      if (!busy) cancelDialog()
      return
    }
    if (event.key === 'Enter' && event.target?.dataset?.action === 'dialog-name' && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault()
      if (!busy && dialog.action !== 'delete' && dialogValue.trim()) void confirmDialog()
      return
    }
    if (event.key !== 'Tab') return
    const box = container.querySelector('.frames-ui__dialog')
    if (!box) return
    const focusable = [...box.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), [href], [tabindex]:not([tabindex="-1"])')]
      .filter((node) => !node.hidden)
    if (!focusable.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && doc.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && doc.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  async function confirmDialog() {
    if (!dialog || busy) return
    if (dialog.action === 'save') return runSave()
    if (dialog.action === 'rename') return runRename(dialog.frame)
    if (dialog.action === 'delete') return runDelete(dialog.frame)
  }

  function handleClick(event) {
    const target = event.target
    if (!target || typeof target.closest !== 'function') return
    const control = target.closest('[data-action]')
    if (!control || !container.contains(control)) return
    const action = control.dataset.action
    if (dialog && !control.closest('.frames-ui__dialog-backdrop')) return
    if (!dialog && ['save-current', 'rename-frame', 'delete-frame'].includes(action) && !control.disabled) dialogOpener = control.dataset.focusKey
    if (busy && action !== 'cancel-dialog' && action !== 'dialog-name' && action !== 'dialog-type') return
    if (action === 'select-frame') {
      const frame = frameById(control.dataset.frameId)
      if (frame) {
        selectedId = frame.id
        previewImageError = false
        setNotice('', '', '')
        render({ focusKey: `frame-${frame.id}` })
      }
    } else if (action === 'save-current') openSave()
    else if (action === 'rename-frame' && !control.disabled) openRename(frameById(control.dataset.frameId))
    else if (action === 'delete-frame' && !control.disabled) openDelete(frameById(control.dataset.frameId))
    else if (action === 'retry-load') void loadFrames()
    else if (action === 'clear-filter') {
      query = ''
      typeFilter = 'all'
      render({ focusKey: 'frame-search' })
    } else if (action === 'cancel-dialog') {
      if (control === target || control.classList.contains('frames-ui__close') || control.classList.contains('frames-ui__button')) cancelDialog()
    } else if (action === 'confirm-dialog') void confirmDialog()
  }

  function handleInput(event) {
    const target = event.target
    if (!target?.dataset) return
    if (target.dataset.action === 'search') {
      query = target.value
      if (event.isComposing) return
      render({ focusKey: 'frame-search', selection: { start: target.selectionStart, end: target.selectionEnd } })
    } else if (target.dataset.action === 'dialog-name') {
      dialogValue = target.value.slice(0, MAX_NAME_LENGTH)
      if (target.value !== dialogValue) target.value = dialogValue
      const confirm = container.querySelector('[data-action="confirm-dialog"]')
      if (confirm) confirm.disabled = Boolean(busy) || !dialogValue.trim() || !getCallback(dialog?.action === 'save' ? saveCallbacks : renameCallbacks)
    }
  }

  function handleCompositionEnd(event) {
    const target = event.target
    if (target?.dataset?.action !== 'search') return
    query = target.value
    render({ focusKey: 'frame-search', selection: { start: target.selectionStart, end: target.selectionEnd } })
  }

  function handleChange(event) {
    const target = event.target
    if (!target?.dataset) return
    if (target.dataset.action === 'type-filter') {
      typeFilter = typeFilterValue(target.value)
      render({ focusKey: 'type-filter' })
    } else if (target.dataset.action === 'dialog-type') {
      dialogType = normalizeType(target.value)
    }
  }

  container.addEventListener('click', handleClick)
  container.addEventListener('input', handleInput)
  container.addEventListener('compositionend', handleCompositionEnd)
  container.addEventListener('change', handleChange)
  container.addEventListener('keydown', handleKeydown)
  render()

  const registerBack = getCallback(['registerSystemBackHandler'])
  const unregisterBack = registerBack?.(() => {
    if (disposed || !dialog) return false
    if (!busy) cancelDialog()
    return true
  })
  const subscribe = getCallback(['subscribe', 'onSubscribe', 'onFramesChange', 'watchFrames'])
  if (subscribe) {
    try {
      const result = subscribe((next) => {
        if (disposed) return
        setSnapshot(next)
      })
      if (typeof result === 'function') unsubscribe = result
      else if (result && typeof result.unsubscribe === 'function') unsubscribe = () => result.unsubscribe()
    } catch (error) {
      snapshot = { ...snapshot, status: 'error', error: errorText(error, '订阅外框库失败') }
      setNotice('外框库订阅失败', snapshot.error, 'error')
      render()
    }
  }
  if (getCallback(loadCallbacks)) void loadFrames()

  return () => {
    if (disposed) return
    disposed = true
    if (typeof unregisterBack === 'function') unregisterBack()
    try { unsubscribe?.() } catch {}
    dialogViewportCleanup?.()
    dialogViewportCleanup = null
    container.removeEventListener('click', handleClick)
    container.removeEventListener('input', handleInput)
    container.removeEventListener('compositionend', handleCompositionEnd)
    container.removeEventListener('change', handleChange)
    container.removeEventListener('keydown', handleKeydown)
    container.remove()
  }
}

export default mount
