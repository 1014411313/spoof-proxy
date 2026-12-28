const MIN_VIEWPORT_SIDE = 64
const MAX_VIEWPORT_WIDTH = 1366
const MAX_VIEWPORT_HEIGHT = 1366
const MAX_SAFE_INSET = 200
const MAX_DEVICES = 20
const MAX_PAGE_STATES = 8
const MAX_STATE_LABEL = 48
const STATE_NAME_RE = /^[A-Za-z0-9_-]{1,32}$/
let mountSequence = 0

export const PAGE_SETTINGS_LIMITS = Object.freeze({
  min: MIN_VIEWPORT_SIDE,
  maxWidth: MAX_VIEWPORT_WIDTH,
  maxHeight: MAX_VIEWPORT_HEIGHT,
  maxSafeInset: MAX_SAFE_INSET,
  maxDevices: MAX_DEVICES,
  maxStates: MAX_PAGE_STATES,
})

export const DESIGN_TYPES = Object.freeze([
  Object.freeze({ id: 'app', label: '手机应用', shortLabel: '手机' }),
  Object.freeze({ id: 'miniprogram', label: '小程序', shortLabel: '小程序' }),
  Object.freeze({ id: 'tablet', label: '平板页面', shortLabel: '平板' }),
  Object.freeze({ id: 'web', label: '移动网页', shortLabel: '网页' }),
])

export const PAGE_STATES = Object.freeze([
  Object.freeze({ id: 'default', label: '默认状态' }),
  Object.freeze({ id: 'empty', label: '空状态' }),
  Object.freeze({ id: 'loading', label: '加载中' }),
  Object.freeze({ id: 'error', label: '错误状态' }),
])

const DEFAULT_PHONE = Object.freeze({ id: 'phone-393x873', name: '常规手机 · 竖屏', kind: 'phone', orientation: 'portrait', width: 393, height: 873, source: 'preset' })

export const DEVICE_PRESETS = Object.freeze([
  DEFAULT_PHONE,
  Object.freeze({ id: 'phone-873x393', name: '常规手机 · 横屏', kind: 'phone', orientation: 'landscape', width: 873, height: 393, source: 'preset' }),
  Object.freeze({ id: 'phone-360x800', name: '窄屏手机 · 竖屏', kind: 'phone', orientation: 'portrait', width: 360, height: 800, source: 'preset' }),
  Object.freeze({ id: 'phone-800x360', name: '窄屏手机 · 横屏', kind: 'phone', orientation: 'landscape', width: 800, height: 360, source: 'preset' }),
  Object.freeze({ id: 'phone-414x896', name: '宽屏手机 · 竖屏', kind: 'phone', orientation: 'portrait', width: 414, height: 896, source: 'preset' }),
  Object.freeze({ id: 'phone-896x414', name: '宽屏手机 · 横屏', kind: 'phone', orientation: 'landscape', width: 896, height: 414, source: 'preset' }),
  Object.freeze({ id: 'phone-390x844', name: '手机 · 竖屏', kind: 'phone', orientation: 'portrait', width: 390, height: 844, source: 'preset' }),
  Object.freeze({ id: 'phone-844x390', name: '手机 · 横屏', kind: 'phone', orientation: 'landscape', width: 844, height: 390, source: 'preset' }),
  Object.freeze({ id: 'tablet-768x1024', name: '平板 · 竖屏', kind: 'tablet', orientation: 'portrait', width: 768, height: 1024, source: 'preset' }),
  Object.freeze({ id: 'tablet-1024x768', name: '平板 · 横屏', kind: 'tablet', orientation: 'landscape', width: 1024, height: 768, source: 'preset' }),
])

const STYLE_TEXT = `
.page-settings-ui,
.page-settings-ui * { box-sizing: border-box; }
.page-settings-ui {
  --psui-bg: var(--bg, #f4f6f8);
  --psui-panel: var(--surface, #fff);
  --psui-panel-soft: var(--surface-muted, #f4f6f8);
  --psui-panel-strong: var(--surface-strong, #e9eef3);
  --psui-line: var(--line, #d6dde5);
  --psui-line-strong: var(--line-strong, #717d8b);
  --psui-ink: var(--text, #17202a);
  --psui-muted: var(--text-muted, #465566);
  --psui-faint: var(--text-subtle, #536273);
  --psui-accent: var(--accent, #2458b8);
  --psui-accent-soft: var(--accent-soft, #e6efff);
  --psui-success: var(--success, #12663f);
  --psui-success-soft: var(--success-soft, #dcf4e9);
  --psui-danger: var(--danger, #ae3047);
  --psui-danger-soft: var(--danger-soft, #ffeaed);
  display: block;
  width: 100%;
  min-width: 0;
  color: var(--psui-ink);
  background: var(--psui-bg);
  font: var(--ds-body, 13px)/1.45 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
.page-settings-ui button,
.page-settings-ui input,
.page-settings-ui select { font: inherit; }
.page-settings-ui button { max-width: 100%; transition: transform 200ms ease; }
.page-settings-ui button:active:not(:disabled) { transform: translateY(1px); }
.page-settings-ui summary:focus-visible,
.page-settings-ui button:focus-visible,
.page-settings-ui input:focus-visible,
.page-settings-ui select:focus-visible {
  outline: 2px solid var(--psui-accent);
  outline-offset: 2px;
}
.page-settings-ui button:disabled,
.page-settings-ui input:disabled,
.page-settings-ui select:disabled { cursor: not-allowed; opacity: .56; }
.page-settings-ui [hidden] { display: none !important; }
.page-settings-ui__shell {
  width: 100%;
  max-width: 1180px;
  min-width: 0;
  margin: 0 auto;
  padding: var(--ds-pad, 12px);
}
.page-settings-ui__topbar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
  margin-bottom: var(--ds-gap, 8px);
}
.page-settings-ui__back,
.page-settings-ui__button,
.page-settings-ui__icon-button,
.page-settings-ui__preset,
.page-settings-ui__device-rotate,
.page-settings-ui__state-chip,
.page-settings-ui__segmented button {
  min-width: 44px;
  min-height: 44px;
  border: 1px solid var(--psui-line);
  border-radius: 10px;
  color: var(--psui-ink);
  background: var(--psui-panel);
  cursor: pointer;
  font-size: 12px;
  font-weight: 680;
  line-height: 1.2;
  touch-action: manipulation;
}
.page-settings-ui__back,
.page-settings-ui__icon-button { display: inline-grid; place-items: center; flex: 0 0 auto; padding: 8px; }
.page-settings-ui__back { font-size: 19px; }
.page-settings-ui__back:hover:not(:disabled),
.page-settings-ui__button:hover:not(:disabled),
.page-settings-ui__icon-button:hover:not(:disabled),
.page-settings-ui__preset:hover:not(:disabled),
.page-settings-ui__device-rotate:hover:not(:disabled),
.page-settings-ui__state-chip:hover:not(:disabled),
.page-settings-ui__segmented button:hover:not(:disabled) { border-color: var(--psui-accent); background: var(--psui-accent-soft); }
.page-settings-ui__button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 7px 10px; }
.page-settings-ui__button--primary, .page-settings-ui__button--primary:hover:not(:disabled) { border-color: var(--psui-accent); color: var(--on-accent, #fff); background: var(--psui-accent); }
.page-settings-ui__button--quiet { color: var(--psui-muted); background: transparent; }
.page-settings-ui__button--danger { border-color: color-mix(in srgb, var(--psui-danger) 48%, var(--psui-line)); color: var(--psui-danger); background: var(--psui-danger-soft); }
.page-settings-ui__button--small,
.page-settings-ui__preset,
.page-settings-ui__device-rotate,
.page-settings-ui__state-chip { min-height: 44px; padding: 8px 10px; font-size: 11px; }
.page-settings-ui__topbar-copy { min-width: 0; flex: 1 1 112px; }
.page-settings-ui__topbar-copy h2 { font-size: 14px; }
.page-settings-ui h2,
.page-settings-ui h3,
.page-settings-ui p { margin: 0; }
.page-settings-ui__topbar-subtitle { margin-top: 3px !important; color: var(--psui-muted); font-size: 11px; overflow-wrap: anywhere; }
.page-settings-ui__topbar-status { display: inline-flex; align-items: center; min-height: 30px; padding: 5px 9px; border: 1px solid var(--psui-line); border-radius: 999px; color: var(--psui-muted); background: var(--psui-panel); font-size: 11px; font-weight: 700; white-space: nowrap; }
.page-settings-ui__topbar-status[data-tone="dirty"] { color: var(--warning, #845000); background: var(--warning-soft, #fff1d5); }
.page-settings-ui__topbar-status[data-tone="success"] { border-color: color-mix(in srgb, var(--psui-success) 42%, var(--psui-line)); color: var(--psui-success); background: var(--psui-success-soft); }
.page-settings-ui__topbar-status[data-tone="error"] { border-color: color-mix(in srgb, var(--psui-danger) 42%, var(--psui-line)); color: var(--psui-danger); background: var(--psui-danger-soft); }
.page-settings-ui__layout { display: grid; grid-template-columns: minmax(0, 1.08fr) minmax(300px, .92fr); align-items: start; gap: var(--ds-gap, 8px); min-width: 0; }
.page-settings-ui__controls { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--ds-gap, 8px); min-width: 0; }
.page-settings-ui__section,
.page-settings-ui__preview-panel { min-width: 0; border: 1px solid var(--psui-line); border-radius: var(--ds-corner, 10px); background: var(--psui-panel); }
.page-settings-ui__section { padding: 10px; }
.page-settings-ui details { min-width: 0; padding-block: 0; }
.page-settings-ui details[open] { padding-bottom: 10px; }
.page-settings-ui details[open] summary { color: var(--psui-accent); }
.page-settings-ui summary { min-height: var(--ds-control, 44px); padding-block: 12px; font-weight: 650; cursor: pointer; }
.page-settings-ui summary span { margin-inline-start: 6px; font-size: 12px; font-weight: 400; color: var(--psui-muted); }
.page-settings-ui details:has([aria-invalid="true"]) summary:after { content: ' · 请修正'; color: var(--psui-danger); }
.page-settings-ui .page-settings-ui__section-head { margin-bottom: 8px; }
.page-settings-ui .page-settings-ui__section-head h2 { font-size: 14px; }
.page-settings-ui__section-head,
.page-settings-ui__preview-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; min-width: 0; margin-bottom: 11px; }
.page-settings-ui__section-head h2,
.page-settings-ui__preview-head h2 { font-size: 14px; line-height: 1.3; }
.page-settings-ui__section-head p,
.page-settings-ui__preview-head p { margin-top: 3px !important; color: var(--psui-muted); font-size: 11px; overflow-wrap: anywhere; }
.page-settings-ui__section-kicker { color: var(--psui-faint); font-size: 10px; font-weight: 700; white-space: nowrap; }
.page-settings-ui__field-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; min-width: 0; }
.page-settings-ui__field { display: grid; gap: 5px; min-width: 0; }
.page-settings-ui__field--wide { grid-column: 1 / -1; }
.page-settings-ui__field > span,
.page-settings-ui__field > label { color: var(--psui-muted); font-size: 11px; font-weight: 680; }
.page-settings-ui__input,
.page-settings-ui__select {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 7px 8px;
  border: 1px solid var(--psui-line-strong);
  border-radius: 9px;
  color: var(--psui-ink);
  background: var(--psui-panel-soft);
  font-variant-numeric: tabular-nums;
}
.page-settings-ui__input[aria-invalid="true"],
.page-settings-ui__select[aria-invalid="true"] { border-color: var(--psui-danger); }
.page-settings-ui__input::placeholder { color: var(--psui-faint); }
.page-settings-ui__size-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; align-items: end; gap: 8px; min-width: 0; }
.page-settings-ui__size-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; min-width: 0; margin-top: 2px; }
.page-settings-ui .page-settings-ui__preset { padding: 6px 3px; font-size: 12px; color: var(--psui-muted); background: var(--psui-panel-soft); font-variant-numeric: tabular-nums; }
.page-settings-ui [aria-pressed="true"]::before { content: '✓ '; font-weight: 750; }
.page-settings-ui__preset[aria-pressed="true"] { border-color: var(--psui-accent); color: var(--psui-accent); background: var(--psui-accent-soft); }
.page-settings-ui__field-hint { color: var(--psui-faint); font-size: 12px; overflow-wrap: anywhere; }
.page-settings-ui__error { min-height: 1.3em; margin-top: 7px !important; color: var(--psui-danger); font-size: 11px; overflow-wrap: anywhere; }
.page-settings-ui__error:empty { display: none; }
.page-settings-ui__segmented { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.25fr); gap: 5px; min-width: 0; }
.page-settings-ui__segmented button { padding: 6px 2px; color: var(--psui-muted); background: var(--psui-panel-soft); }
.page-settings-ui__segmented button[aria-pressed="true"] { border-color: var(--psui-accent); color: var(--psui-accent); background: var(--psui-accent-soft); }
.page-settings-ui__safe-toggle { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 44px; padding: 8px 10px; border: 1px solid var(--psui-line); border-radius: 9px; color: var(--psui-ink); background: var(--psui-panel-soft); cursor: pointer; }
.page-settings-ui__safe-toggle input,
.page-settings-ui__device-card input { display: grid; place-items: center; width: 44px; height: 44px; flex: 0 0 44px; margin: 0; appearance: none; cursor: pointer; }
.page-settings-ui__safe-toggle input::after,
.page-settings-ui__device-card input::after { width: 20px; height: 20px; background: var(--psui-panel); border: 1px solid var(--psui-line-strong); border-radius: 5px; content: ''; display: grid; place-items: center; }
.page-settings-ui__safe-toggle input:checked::after,
.page-settings-ui__device-card input:checked::after { content: '✓'; border-color: var(--psui-accent); background: var(--psui-accent); color: var(--on-accent, #fff); }
.page-settings-ui__safe-toggle span { min-width: 0; font-weight: 680; }
.page-settings-ui__safe-toggle em { margin-left: auto; color: var(--psui-muted); font-size: 10px; font-style: normal; }
.page-settings-ui__safe-presets { display: flex; flex-wrap: wrap; gap: 7px; min-width: 0; margin-top: 9px; }
.page-settings-ui__safe-presets .page-settings-ui__button { min-height: 44px; padding-inline: 10px; font-size: 11px; }
.page-settings-ui__safe-values { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 7px; min-width: 0; margin-top: 9px; }
.page-settings-ui__safe-values .page-settings-ui__field > span { font-size: 10px; }
.page-settings-ui__safe-values .page-settings-ui__input { min-height: 44px; padding: 7px 8px; }
.page-settings-ui__device-summary { color: var(--psui-muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.page-settings-ui__device-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; min-width: 0; }
.page-settings-ui__device-card { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 5px; align-items: center; min-width: 0; padding: 5px; border: 1px solid var(--psui-line); border-radius: 10px; background: var(--psui-panel-soft); }
.page-settings-ui__device-card[data-selected="true"] { border-color: var(--psui-accent); background: var(--psui-accent-soft); }
.page-settings-ui__device-card-body { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 3px 6px; align-items: center; min-width: 0; }
.page-settings-ui__device-card-body strong { min-width: 0; overflow-wrap: anywhere; font-size: 11px; }
.page-settings-ui__device-card-body span { grid-column: 1 / -1; color: var(--psui-muted); font-size: 10px; font-variant-numeric: tabular-nums; }
.page-settings-ui__device-rotate { justify-self: end; min-height: 44px; padding: 6px 8px; color: var(--psui-muted); background: transparent; font-size: 16px; }
.page-settings-ui__device-rotate[aria-label] { white-space: nowrap; }
.page-settings-ui__state-list { display: flex; flex-wrap: wrap; gap: 7px; min-width: 0; }
.page-settings-ui__state-chip { flex: 1 1 112px; padding: 8px 10px; color: var(--psui-muted); background: var(--psui-panel-soft); }
.page-settings-ui__state-chip[aria-pressed="true"] { border-color: var(--psui-accent); color: var(--psui-accent); background: var(--psui-accent-soft); }
.page-settings-ui__custom-state { display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr) auto; align-items: end; gap: 7px; min-width: 0; margin-top: 9px; }
.page-settings-ui__custom-state .page-settings-ui__button { min-height: 44px; padding-inline: 10px; }
.page-settings-ui__status-box { min-width: 0; margin-bottom: 12px; padding: 10px 11px; border: 1px solid var(--psui-line); border-radius: 10px; color: var(--psui-muted); background: var(--psui-panel-soft); font-size: 11px; overflow-wrap: anywhere; }
.page-settings-ui__status-box[data-status="loading"] { color: var(--warning, #845000); background: var(--warning-soft, #fff1d5); }
.page-settings-ui__status-box[data-status="error"] { border-color: color-mix(in srgb, var(--psui-danger) 42%, var(--psui-line)); color: var(--psui-danger); background: var(--psui-danger-soft); }
.page-settings-ui__status-box button { margin-top: 8px; min-height: 44px; }
.page-settings-ui__preview-panel { position: sticky; top: max(12px, env(safe-area-inset-top)); min-width: 0; padding: 10px; }
.page-settings-ui__preview-head { align-items: center; }
.page-settings-ui__preview-head .page-settings-ui__button { flex: 0 0 auto; min-height: 44px; padding: 7px 10px; }
.page-settings-ui__preview-stage { display: grid; place-items: center; grid-template-columns: minmax(0, 1fr); min-width: 0; padding: 12px; border: 1px solid var(--psui-line); border-radius: 12px; background: repeating-linear-gradient(45deg, var(--psui-panel-soft), var(--psui-panel-soft) 8px, var(--psui-panel-strong) 8px, var(--psui-panel-strong) 16px); }
.page-settings-ui__phone {
  position: relative;
  display: grid;
  width: min(100%, 290px, calc(320px * var(--psui-preview-width) / var(--psui-preview-height)));
  min-width: 0;
  min-height: 0;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  aspect-ratio: var(--psui-preview-width) / var(--psui-preview-height);
  border: 3px solid #101827;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 18px 45px rgb(27 52 91 / 18%);
}
.page-settings-ui[data-theme="dark"] .page-settings-ui__phone { border-color: #080d15; }
.page-settings-ui__phone[data-theme="dark"] { background: #141b27; }
.page-settings-ui__preview-content { position: absolute; inset: var(--psui-safe-top) var(--psui-safe-right) var(--psui-safe-bottom) var(--psui-safe-left); container-type: size; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) auto; min-width: 0; min-height: 0; color: #18243a; background: #f7f9fc; }
.page-settings-ui__phone[data-theme="dark"] .page-settings-ui__preview-content { color: #ebf2ff; background: #141b27; }
.page-settings-ui__preview-status { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; padding: 1px 2px 6px; color: currentColor; font-size: 9px; font-weight: 750; }
.page-settings-ui__preview-status span { white-space: nowrap; }
.page-settings-ui__preview-body { display: grid; align-content: center; grid-template-columns: minmax(0, 1fr); justify-items: center; gap: 8px; min-width: 0; padding: 12px 5px; border: 1px dashed currentColor; border-color: color-mix(in srgb, currentColor 22%, transparent); border-radius: 9px; text-align: center; }
.page-settings-ui__preview-body strong { max-width: 100%; overflow-wrap: anywhere; font-size: 13px; }
.page-settings-ui__preview-body span { max-width: 100%; overflow-wrap: anywhere; color: color-mix(in srgb, currentColor 62%, transparent); font-size: 10px; }
.page-settings-ui__preview-footer { display: flex; justify-content: center; min-width: 0; padding: 7px 2px 1px; }
.page-settings-ui__home-indicator { width: 32%; height: 4px; border-radius: 999px; background: currentColor; opacity: .74; }
.page-settings-ui__safe-overlay { position: absolute; inset: 0; pointer-events: none; border: 2px dashed #e18e3b; border-radius: 2px; background: linear-gradient(to right, rgb(225 142 59 / 14%) 0 var(--psui-safe-left), transparent var(--psui-safe-left) calc(100% - var(--psui-safe-right)), rgb(225 142 59 / 14%) calc(100% - var(--psui-safe-right)) 100%), linear-gradient(to bottom, rgb(225 142 59 / 14%) 0 var(--psui-safe-top), transparent var(--psui-safe-top) calc(100% - var(--psui-safe-bottom)), rgb(225 142 59 / 14%) calc(100% - var(--psui-safe-bottom)) 100%); }
.page-settings-ui__safe-overlay[data-enabled="false"] { display: none; }
.page-settings-ui__safe-caption { margin-top: 9px !important; color: var(--psui-muted); font-size: 10px; text-align: center; overflow-wrap: anywhere; }
.page-settings-ui__preview-meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; min-width: 0; margin-top: 10px; }
.page-settings-ui__preview-meta div { min-width: 0; padding: 8px 9px; border: 1px solid var(--psui-line); border-radius: 8px; background: var(--psui-panel-soft); }
.page-settings-ui__preview-meta span { display: block; color: var(--psui-muted); font-size: 10px; }
.page-settings-ui__preview-meta strong { display: block; margin-top: 2px; overflow-wrap: anywhere; font-size: 11px; }
.page-settings-ui__footer { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; min-width: 0; }
.page-settings-ui__footer-note { min-width: 0; color: var(--psui-muted); font-size: 12px; overflow-wrap: anywhere; }
.page-settings-ui__footer-note[data-tone="error"] { color: var(--psui-danger); }
.page-settings-ui__footer-note[data-tone="success"] { color: var(--psui-success); }
.page-settings-ui__footer-actions { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; }
.page-settings-ui__footer-actions .page-settings-ui__button { min-width: 0; }
@container (max-width: 90px) or (max-height: 208px) {
  .page-settings-ui__preview-body span { display: none; }
}
@container (max-width: 76px) or (max-height: 100px) {
  .page-settings-ui__preview-status, .page-settings-ui__preview-body, .page-settings-ui__preview-footer { display: none; }
}
@media (max-width: 820px) {
  .page-settings-ui__layout { grid-template-columns: minmax(0, 1fr); }
  .page-settings-ui__preview-panel { position: static; }
  .page-settings-ui__phone { width: min(100%, 290px, calc(220px * var(--psui-preview-width) / var(--psui-preview-height))); }
}
@media (max-width: 560px) {
  .page-settings-ui__size-row { gap: 5px; }
  .page-settings-ui__input { padding-inline: 6px; }
  .page-settings-ui__safe-values { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .page-settings-ui__device-list { grid-template-columns: minmax(0, 1fr); }
  .page-settings-ui__custom-state { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .page-settings-ui__custom-state > .page-settings-ui__button { grid-column: 1 / -1; width: 100%; }
  .page-settings-ui__preview-stage { padding: 10px; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .page-settings-ui *, .page-settings-ui *::before, .page-settings-ui *::after { scroll-behavior: auto !important; transition: none !important; animation: none !important; }
}
`

const PANEL_TEMPLATE = `
  <div class="page-settings-ui__shell">
    <header class="page-settings-ui__topbar">
      <button type="button" class="page-settings-ui__back" data-action="back" aria-label="返回页面">‹</button>
      <div class="page-settings-ui__topbar-copy">
        <h2 data-role="title">预览设置</h2>
        <p class="page-settings-ui__topbar-subtitle" data-role="subtitle"></p>
      </div>
      <span class="page-settings-ui__topbar-status" data-role="dirty-status" data-tone="" role="status">未修改</span>
    </header>
    <div class="page-settings-ui__status-box" data-role="host-state" hidden></div>
    <div class="page-settings-ui__layout">
      <form class="page-settings-ui__controls" data-role="form" novalidate>
        <section class="page-settings-ui__section" aria-labelledby="psui-design-heading">
          <div class="page-settings-ui__field-grid">
            <label class="page-settings-ui__field"><span id="psui-design-heading">设计类型</span>
              <select class="page-settings-ui__select" data-setting="kind" data-field="design-type" aria-label="设计类型">
                <option value="app">手机应用</option><option value="miniprogram">小程序</option><option value="tablet">平板页面</option><option value="web">移动网页</option>
              </select>
            </label>
            <label class="page-settings-ui__field"><span>页面状态</span><select class="page-settings-ui__select" data-setting="page-state" aria-label="页面状态"></select></label>
            <div class="page-settings-ui__field page-settings-ui__field--wide">
              <div class="page-settings-ui__size-row">
                <label class="page-settings-ui__field"><span>宽度（px）</span><input class="page-settings-ui__input" data-setting="width" data-field="width" type="number" inputmode="numeric" min="64" max="1366" step="1" aria-label="屏幕宽度"></label>
                <label class="page-settings-ui__field"><span>高度（px）</span><input class="page-settings-ui__input" data-setting="height" data-field="height" type="number" inputmode="numeric" min="64" max="1366" step="1" aria-label="屏幕高度"></label>
                <button class="page-settings-ui__button page-settings-ui__button--quiet" type="button" data-action="rotate-screen" aria-label="旋转屏幕方向">↻ 旋转</button>
              </div>
              <div class="page-settings-ui__size-actions" data-role="size-presets" aria-label="常用屏幕尺寸"></div>
              <p class="page-settings-ui__field-hint">可选常用尺寸，或输入 ${MIN_VIEWPORT_SIDE}–${MAX_VIEWPORT_WIDTH} 的整数。</p>
              <p class="page-settings-ui__error" data-role="size-error" role="alert"></p>
            </div>
            <div class="page-settings-ui__field page-settings-ui__field--wide"><span>预览主题</span><div class="page-settings-ui__segmented" data-role="theme-options" role="group" aria-label="页面主题">
              <button type="button" data-setting="theme" data-action="theme" data-theme-value="light" aria-pressed="false">浅色</button><button type="button" data-setting="theme" data-action="theme" data-theme-value="dark" aria-pressed="false">深色</button><button type="button" data-setting="theme" data-action="theme" data-theme-value="system" aria-pressed="false">跟随系统</button>
            </div></div>
          </div>
        </section>
        <footer class="page-settings-ui__footer">
          <div class="page-settings-ui__footer-actions">
            <button type="button" class="page-settings-ui__button page-settings-ui__button--quiet" data-action="restore">恢复设置</button>
            <button type="button" class="page-settings-ui__button page-settings-ui__button--primary" data-action="save">保存设置</button>
          </div>
          <p class="page-settings-ui__footer-note" data-role="footer-note" role="status"></p>
        </footer>
        <details class="page-settings-ui__section" aria-labelledby="psui-safe-heading">
          <summary id="psui-safe-heading">安全区<span data-role="safe-summary">顶部 47 · 底部 34</span></summary>
          <label class="page-settings-ui__safe-toggle"><input type="checkbox" data-setting="safe-area-enabled" aria-label="显示安全区"><span>在预览中显示安全区</span></label>
          <div class="page-settings-ui__safe-presets" data-role="safe-presets">
            <button type="button" class="page-settings-ui__button page-settings-ui__button--quiet" data-action="safe-preset" data-safe-preset="iphone">iPhone</button>
            <button type="button" class="page-settings-ui__button page-settings-ui__button--quiet" data-action="safe-preset" data-safe-preset="android">Android</button>
            <button type="button" class="page-settings-ui__button page-settings-ui__button--quiet" data-action="safe-preset" data-safe-preset="none">无安全区</button>
          </div>
          <div class="page-settings-ui__safe-values">
            <label class="page-settings-ui__field"><span>顶部</span><input class="page-settings-ui__input" data-setting="safe-top" type="number" inputmode="numeric" min="0" max="200" step="1" aria-label="顶部安全区"></label>
            <label class="page-settings-ui__field"><span>底部</span><input class="page-settings-ui__input" data-setting="safe-bottom" type="number" inputmode="numeric" min="0" max="200" step="1" aria-label="底部安全区"></label>
            <label class="page-settings-ui__field"><span>左侧</span><input class="page-settings-ui__input" data-setting="safe-left" type="number" inputmode="numeric" min="0" max="200" step="1" aria-label="左侧安全区"></label>
            <label class="page-settings-ui__field"><span>右侧</span><input class="page-settings-ui__input" data-setting="safe-right" type="number" inputmode="numeric" min="0" max="200" step="1" aria-label="右侧安全区"></label>
          </div>
          <p class="page-settings-ui__error" data-role="safe-error" role="alert"></p>
        </details>
        <details class="page-settings-ui__section" aria-labelledby="psui-devices-heading">
          <summary id="psui-devices-heading">预览设备<span class="page-settings-ui__device-summary" data-role="device-summary">0 台已选</span></summary>
          <div class="page-settings-ui__device-list" data-role="device-list"></div>
          <p class="page-settings-ui__error" data-role="device-error" role="alert"></p>
        </details>
        <details class="page-settings-ui__section" aria-labelledby="psui-display-heading">
          <summary id="psui-display-heading">自定义状态<span>添加或更新</span></summary>
          <p class="page-settings-ui__field-hint">使用相同的 ID 可更新已有名称。</p>
          <div class="page-settings-ui__custom-state">
            <label class="page-settings-ui__field"><span>状态 ID</span><input class="page-settings-ui__input" data-setting="state-id" maxlength="32" placeholder="paid" aria-label="新状态 ID"></label>
            <label class="page-settings-ui__field"><span>状态名称</span><input class="page-settings-ui__input" data-setting="state-label" maxlength="48" placeholder="已付款" aria-label="新状态名称"></label>
            <button type="button" class="page-settings-ui__button page-settings-ui__button--quiet" data-action="add-state">添加状态</button>
          </div>
          <p class="page-settings-ui__error" data-role="state-error" role="alert"></p>
        </details>
      </form>
      <aside class="page-settings-ui__preview-panel" aria-labelledby="psui-preview-heading">
        <div class="page-settings-ui__preview-head"><div><h2 id="psui-preview-heading">尺寸示意</h2><p data-role="preview-subtitle"></p></div><button type="button" class="page-settings-ui__button page-settings-ui__button--quiet" data-action="rotate-screen" aria-label="旋转预览">↻ 旋转</button></div>
        <div class="page-settings-ui__preview-stage"><div class="page-settings-ui__phone" data-role="phone-preview" data-theme="light">
          <div class="page-settings-ui__preview-content" data-role="preview-content"><div class="page-settings-ui__preview-status"><span data-role="preview-time">9:41</span><span data-role="preview-signal">● ● ▰</span></div><div class="page-settings-ui__preview-body"><strong data-role="preview-kind">手机应用</strong><span data-role="preview-state">默认状态</span></div><div class="page-settings-ui__preview-footer"><span class="page-settings-ui__home-indicator"></span></div></div><div class="page-settings-ui__safe-overlay" data-role="safe-overlay" data-enabled="true" aria-hidden="true"></div>
        </div></div>
        <p class="page-settings-ui__safe-caption" data-role="safe-caption">橙色虚线为安全区边界，内容不应放入避让区域。</p>
        <div class="page-settings-ui__preview-meta"><div><span>设备方向</span><strong data-role="preview-orientation">竖屏</strong></div><div><span>当前设备</span><strong data-role="preview-device">手机</strong></div><div><span>安全区</span><strong data-role="preview-safe">47 / 34 px</strong></div><div><span>主题</span><strong data-role="preview-theme">浅色</strong></div></div>
      </aside>
    </div>
  </div>
`

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function text(value, fallback = '') {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback
  const result = String(value).trim()
  return result || fallback
}

function clone(value) {
  if (!isRecord(value) && !Array.isArray(value)) return value
  if (Array.isArray(value)) return value.map(clone)
  const result = {}
  for (const [key, item] of Object.entries(value)) result[key] = clone(item)
  return result
}

function element(doc, tag, className = '', value) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (value !== undefined) node.textContent = String(value)
  return node
}

function safeInvoke(callback, args) {
  if (typeof callback !== 'function') return { ok: true, value: undefined }
  try {
    return { ok: true, value: callback(...args) }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

function errorMessage(error) {
  if (error instanceof Error && error.message) return error.message
  if (isRecord(error) && typeof error.message === 'string' && error.message) return error.message
  return text(error, '操作失败。')
}

function resolveCallback(context, names) {
  const sources = [context?.callbacks, context]
  for (const source of sources) {
    if (!isRecord(source)) continue
    for (const name of names) if (typeof source[name] === 'function') return source[name]
  }
  return null
}

function resolveUnsubscribe(result) {
  if (typeof result === 'function') return result
  if (!result || typeof result !== 'object') return null
  for (const name of ['unsubscribe', 'dispose', 'remove', 'cleanup']) if (typeof result[name] === 'function') return () => result[name]()
  return null
}

function closest(node, selector) {
  if (!node) return null
  if (typeof node.closest === 'function') return node.closest(selector)
  let current = node
  while (current) {
    if (typeof current.matches === 'function' && current.matches(selector)) return current
    current = current.parentNode
  }
  return null
}

function parseDimensionValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  const match = /^\s*(\d{1,5})\s*[x×*,]\s*(\d{1,5})\s*$/i.exec(value)
  if (!match) return null
  return { width: match[1], height: match[2] }
}

export function validateDimensions(widthValue, heightValue) {
  const widthText = typeof widthValue === 'number' ? String(widthValue) : String(widthValue ?? '').trim()
  const heightText = typeof heightValue === 'number' ? String(heightValue) : String(heightValue ?? '').trim()
  if (!/^\d+$/.test(widthText) || !/^\d+$/.test(heightText)) return { valid: false, message: '宽度和高度都必须填写整数。' }
  const width = Number(widthText)
  const height = Number(heightText)
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return { valid: false, message: '屏幕尺寸必须是有效的整数。' }
  if (width < MIN_VIEWPORT_SIDE || height < MIN_VIEWPORT_SIDE) return { valid: false, message: `宽度和高度都不能小于 ${MIN_VIEWPORT_SIDE}px。` }
  if (width > MAX_VIEWPORT_WIDTH) return { valid: false, message: `宽度不能超过 ${MAX_VIEWPORT_WIDTH}px。` }
  if (height > MAX_VIEWPORT_HEIGHT) return { valid: false, message: `高度不能超过 ${MAX_VIEWPORT_HEIGHT}px。` }
  return { valid: true, width, height, size: `${width}x${height}`, orientation: width >= height ? 'landscape' : 'portrait' }
}

export function parseSize(value) {
  const parsed = parseDimensionValue(value)
  if (!parsed || typeof parsed === 'number') return { valid: false, message: `尺寸格式应为“宽度 × 高度”，例如 ${DEFAULT_PHONE.width} × ${DEFAULT_PHONE.height}。` }
  return validateDimensions(parsed.width, parsed.height)
}

export function validateSafeAreaInsets(value) {
  const source = isRecord(value) ? value : {}
  const output = {}
  for (const side of ['top', 'bottom', 'left', 'right']) {
    const raw = source[side]
    const stringValue = typeof raw === 'number' ? String(raw) : String(raw ?? '').trim()
    if (!/^\d+$/.test(stringValue)) return { valid: false, message: '安全区数值必须是非负整数。', field: side }
    const numberValue = Number(stringValue)
    if (!Number.isSafeInteger(numberValue) || numberValue > MAX_SAFE_INSET) return { valid: false, message: `安全区数值不能超过 ${MAX_SAFE_INSET}px。`, field: side }
    output[side] = numberValue
  }
  return { valid: true, ...output }
}

export function validateStateId(value) {
  const id = text(value)
  return STATE_NAME_RE.test(id) ? { valid: true, id } : { valid: false, message: '状态 ID 只能包含英文、数字、下划线和连字符（1–32 位）。' }
}

function typeById(value) {
  const candidate = text(value).toLowerCase()
  if (candidate === 'mobile' || candidate === 'phone' || candidate === 'ios' || candidate === 'android') return 'app'
  if (candidate === 'mini' || candidate === 'miniapp' || candidate === 'weapp') return 'miniprogram'
  if (candidate === 'pad' || candidate === 'ipad') return 'tablet'
  return DESIGN_TYPES.some((item) => item.id === candidate) ? candidate : ''
}

function stateOptions(value) {
  const source = Array.isArray(value) ? value : []
  const output = []
  const ids = new Set()
  for (const item of source) {
    const id = typeof item === 'string' ? text(item) : isRecord(item) ? text(item.id ?? item.name ?? item.key ?? item.value) : ''
    const label = typeof item === 'string' ? item : isRecord(item) ? text(item.label ?? item.title ?? item.name ?? id) : ''
    if (!STATE_NAME_RE.test(id) || ids.has(id)) continue
    ids.add(id)
    output.push({ id, label: label.slice(0, MAX_STATE_LABEL) || id })
    if (output.length >= MAX_PAGE_STATES) break
  }
  for (const item of PAGE_STATES) {
    if (output.length >= MAX_PAGE_STATES || ids.has(item.id)) continue
    output.push({ id: item.id, label: item.label })
    ids.add(item.id)
  }
  return output.slice(0, MAX_PAGE_STATES)
}

function deviceFromValue(value, index = 0) {
  if (typeof value === 'string') {
    const parsed = parseDimensionValue(value)
    if (!parsed || typeof parsed === 'number') return null
    const checked = validateDimensions(parsed.width, parsed.height)
    if (!checked.valid) return null
    value = { width: checked.width, height: checked.height }
  }
  if (!isRecord(value)) return null
  let dimensions = validateDimensions(value.width, value.height)
  if (!dimensions.valid && value.size !== undefined) dimensions = parseSize(value.size)
  if (!dimensions.valid) return null
  const kindValue = text(value.kind).toLowerCase()
  const kind = /tablet|ipad|平板/.test(kindValue) ? 'tablet' : 'phone'
  const orientation = dimensions.orientation === 'landscape' ? 'landscape' : 'portrait'
  const size = `${dimensions.width}x${dimensions.height}`
  const rawId = text(value.id)
  const preset = DEVICE_PRESETS.find((item) => item.width === dimensions.width && item.height === dimensions.height)
  return {
    id: rawId || preset?.id || `custom-${size}-${index + 1}`,
    name: text(value.name ?? value.label, preset?.name || `${kind === 'tablet' ? '平板' : '手机'} · ${orientation === 'portrait' ? '竖屏' : '横屏'}`),
    kind,
    orientation,
    width: dimensions.width,
    height: dimensions.height,
    source: value.source === 'custom' ? 'custom' : preset ? 'preset' : 'external',
  }
}

function normalizeDevices(value) {
  const source = Array.isArray(value) ? value : []
  const output = []
  const ids = new Set()
  const sizes = new Set()
  for (let index = 0; index < source.length && output.length < MAX_DEVICES; index += 1) {
    const device = deviceFromValue(source[index], index)
    if (!device || ids.has(device.id) || sizes.has(`${device.width}x${device.height}`)) continue
    ids.add(device.id)
    sizes.add(`${device.width}x${device.height}`)
    output.push(device)
  }
  return output
}

function sizeFromCandidate(candidate) {
  if (!isRecord(candidate)) return null
  if (candidate.width !== undefined || candidate.height !== undefined) return { width: candidate.width, height: candidate.height }
  if (candidate.size !== undefined) {
    const parsed = parseDimensionValue(candidate.size)
    if (parsed && typeof parsed !== 'number') return parsed
  }
  if (isRecord(candidate.dimensions)) return { width: candidate.dimensions.width, height: candidate.dimensions.height }
  return null
}

function selectPageCandidate(value, context = {}) {
  if (!isRecord(value)) return {}
  let source = value
  if (isRecord(source.settings)) source = { ...source, ...source.settings }
  if (isRecord(source.currentSettings)) source = { ...source, ...source.currentSettings }
  const pageSettings = isRecord(source.pageSettings) ? source.pageSettings : null
  if (pageSettings) {
    if (isRecord(pageSettings.screens)) {
      const requestedKey = text(context.pageKey ?? context.screenKey ?? source.pageKey ?? source.screenKey)
      const key = requestedKey && pageSettings.screens[requestedKey] ? requestedKey : Object.keys(pageSettings.screens)[0]
      const row = key ? pageSettings.screens[key] : null
      const spec = isRecord(row) ? (isRecord(row.current) ? row.current : isRecord(row.original) ? row.original : row) : {}
      source = { ...source, ...spec, devices: pageSettings.devices ?? source.devices, pageSettings: undefined }
    } else {
      source = { ...source, ...pageSettings, pageSettings: undefined }
    }
  } else if (isRecord(source.screens)) {
    const requestedKey = text(context.pageKey ?? context.screenKey ?? source.pageKey ?? source.screenKey)
    const key = requestedKey && source.screens[requestedKey] ? requestedKey : Object.keys(source.screens)[0]
    const row = key ? source.screens[key] : null
    const spec = isRecord(row) ? (isRecord(row.current) ? row.current : isRecord(row.original) ? row.original : row) : {}
    source = { ...source, ...spec, devices: source.devices, screens: undefined }
  }
  return source
}

function findSettingsCandidate(context) {
  let snapshot = null
  try {
    if (typeof context?.getState === 'function') snapshot = context.getState()
  } catch { snapshot = null }
  if (!isRecord(snapshot)) snapshot = isRecord(context?.state) ? context.state : null
  if (!snapshot && isRecord(context?.settings)) snapshot = context.settings
  if (!snapshot && isRecord(context?.initialSettings)) snapshot = context.initialSettings
  if (!snapshot && isRecord(context?.originalSettings)) snapshot = context.originalSettings
  if (!snapshot && isRecord(context?.original)) snapshot = context.original
  if (!snapshot && isRecord(context?.pageSettings)) snapshot = { pageSettings: context.pageSettings }
  if (!snapshot) snapshot = {}
  return { snapshot, candidate: selectPageCandidate(snapshot, context) }
}

function normalizeSettings(value, fallback = null) {
  const source = isRecord(value) ? value : {}
  const base = fallback || {
    kind: 'app', width: DEFAULT_PHONE.width, height: DEFAULT_PHONE.height, safeArea: { enabled: true, top: 47, bottom: 34, left: 0, right: 0 },
    devices: clone(DEVICE_PRESETS), selectedDeviceIds: [DEFAULT_PHONE.id, 'tablet-768x1024'], theme: 'light', states: stateOptions(), pageState: 'default',
  }
  const kind = typeById(source.kind ?? source.designType ?? source.type) || base.kind
  const size = sizeFromCandidate(source)
  const checked = size ? validateDimensions(size.width, size.height) : { valid: false }
  const width = checked.valid ? checked.width : base.width
  const height = checked.valid ? checked.height : base.height
  let safeValue = source.safeArea
  if (safeValue === undefined) safeValue = source.safeAreaInsets
  const safeRecord = safeValue === true ? { enabled: true } : safeValue === false ? { enabled: false } : isRecord(safeValue) ? safeValue : {}
  const insets = validateSafeAreaInsets({
    top: safeRecord.top ?? source.safeAreaTop ?? base.safeArea.top,
    bottom: safeRecord.bottom ?? source.safeAreaBottom ?? base.safeArea.bottom,
    left: safeRecord.left ?? source.safeAreaLeft ?? base.safeArea.left,
    right: safeRecord.right ?? source.safeAreaRight ?? base.safeArea.right,
  })
  const safeArea = insets.valid
    ? { enabled: safeRecord.enabled === undefined ? source.safeAreaEnabled !== false : safeRecord.enabled !== false, top: insets.top, bottom: insets.bottom, left: insets.left, right: insets.right }
    : clone(base.safeArea)
  const rawDevices = source.deviceOptions ?? source.devicePresets ?? source.availableDevices
  let devices
  if (Array.isArray(rawDevices)) {
    devices = normalizeDevices(rawDevices)
  } else {
    devices = normalizeDevices(Array.isArray(source.devices) && source.devices.some((item) => isRecord(item)) ? source.devices : base.devices)
    if (!devices.length) devices = clone(DEVICE_PRESETS)
  }
  const selectedSource = source.selectedDeviceIds ?? source.deviceIds ?? source.multiDeviceIds
  let selectedDeviceIds = Array.isArray(selectedSource) ? selectedSource.filter((id) => typeof id === 'string') : null
  if (!selectedDeviceIds && Array.isArray(source.devices) && source.devices.every((item) => typeof item === 'string')) {
    const sizes = new Set(source.devices)
    selectedDeviceIds = devices.filter((device) => sizes.has(`${device.width}x${device.height}`) || sizes.has(device.id)).map((device) => device.id)
  }
  if (!selectedDeviceIds) selectedDeviceIds = Array.isArray(base.selectedDeviceIds) ? [...base.selectedDeviceIds] : devices.slice(0, 2).map((device) => device.id)
  selectedDeviceIds = [...new Set(selectedDeviceIds.filter((id) => devices.some((device) => device.id === id)))].slice(0, MAX_DEVICES)
  const themeValue = text(source.theme ?? source.colorScheme).toLowerCase()
  const theme = themeValue === 'dark' || themeValue === 'system' ? themeValue : source.dark === true ? 'dark' : themeValue === 'light' ? 'light' : base.theme
  const states = stateOptions(source.states ?? source.pageStates ?? base.states)
  const rawPageState = source.pageState ?? source.activeState ?? (isRecord(source.state) ? source.state.id : source.state)
  const pageState = states.some((item) => item.id === rawPageState) ? rawPageState : states[0].id
  return {
    kind,
    width,
    height,
    size: `${width}x${height}`,
    safeArea,
    devices: devices.map((device) => ({ ...device })),
    selectedDeviceIds,
    theme,
    states: states.map((item) => ({ ...item })),
    pageState,
  }
}

export function normalizePageSettings(value) {
  return normalizeSettings(value)
}

function settingsEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

function settingsValidation(settings) {
  const errors = {}
  const dimensions = validateDimensions(settings.width, settings.height)
  if (!dimensions.valid) errors.size = dimensions.message
  const safeArea = validateSafeAreaInsets(settings.safeArea)
  if (!safeArea.valid) errors.safeArea = safeArea.message
  else if (safeArea.top + safeArea.bottom >= dimensions.height) errors.safeArea = '顶部和底部安全区之和必须小于屏幕高度。'
  const state = validateStateId(settings.pageState)
  if (!state.valid || !settings.states.some((item) => item.id === settings.pageState)) errors.state = '请选择有效的页面状态。'
  if (!['light', 'dark', 'system'].includes(settings.theme)) errors.theme = '请选择有效的主题。'
  if (!Array.isArray(settings.selectedDeviceIds) || settings.selectedDeviceIds.length > MAX_DEVICES) errors.devices = `最多选择 ${MAX_DEVICES} 台设备。`
  return { valid: Object.keys(errors).length === 0, errors }
}

function orientationLabel(width, height) {
  return width >= height ? '横屏' : '竖屏'
}

function kindLabel(kind) {
  return DESIGN_TYPES.find((item) => item.id === kind)?.label || kind
}

function themeLabel(theme) {
  return theme === 'dark' ? '深色' : theme === 'system' ? '跟随系统' : '浅色'
}

function settingsPayload(settings) {
  const selected = settings.devices.filter((device) => settings.selectedDeviceIds.includes(device.id))
  const safeArea = { ...settings.safeArea }
  return {
    kind: settings.kind,
    designType: settings.kind,
    width: settings.width,
    height: settings.height,
    size: `${settings.width}x${settings.height}`,
    orientation: settings.width >= settings.height ? 'landscape' : 'portrait',
    safeArea,
    safeAreaEnabled: safeArea.enabled,
    safeAreaInsets: { top: safeArea.top, bottom: safeArea.bottom, left: safeArea.left, right: safeArea.right },
    theme: settings.theme,
    pageState: settings.pageState,
    states: settings.states.map((item) => ({ ...item })),
    devices: selected.map((device) => `${device.width}x${device.height}`),
    selectedDeviceIds: [...settings.selectedDeviceIds],
    selectedDevices: selected.map((device) => ({ ...device })),
    source: 'page-settings-ui',
  }
}

function defaultCandidate(context, snapshot, candidate) {
  const explicit = context?.originalSettings ?? context?.initialSettings ?? context?.original ?? snapshot?.originalSettings ?? snapshot?.original
  if (isRecord(explicit)) return explicit
  if (isRecord(candidate.original)) return candidate.original
  if (isRecord(candidate.current)) return candidate.current
  const pageSettings = isRecord(snapshot?.pageSettings) ? snapshot.pageSettings
    : isRecord(snapshot?.settings?.pageSettings) ? snapshot.settings.pageSettings
      : isRecord(context?.pageSettings) ? context.pageSettings : null
  if (isRecord(pageSettings?.screens)) {
    const requestedKey = text(context?.pageKey ?? context?.screenKey ?? snapshot?.pageKey ?? snapshot?.screenKey)
    const key = requestedKey && pageSettings.screens[requestedKey] ? requestedKey : Object.keys(pageSettings.screens)[0]
    const row = key ? pageSettings.screens[key] : null
    if (isRecord(row?.original)) return row.original
  }
  return candidate
}

function makeUniqueId(prefix) {
  mountSequence += 1
  return `${prefix}-${mountSequence}`
}

function getMediaTheme(doc) {
  const view = doc?.defaultView
  if (typeof view?.matchMedia !== 'function') return 'light'
  try { return view.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' } catch { return 'light' }
}

export function mount(root, context = {}) {
  if (!root || typeof root.appendChild !== 'function') throw new TypeError('page-settings-ui mount requires a DOM root')
  const doc = root.ownerDocument || globalThis.document
  if (!doc || typeof doc.createElement !== 'function') throw new TypeError('page-settings-ui mount requires a DOM document')
  const hostContext = isRecord(context) ? context : {}
  const { snapshot, candidate } = findSettingsCandidate(hostContext)
  const initial = normalizeSettings(candidate)
  let baseline = normalizeSettings(defaultCandidate(hostContext, snapshot, candidate), initial)
  let draft = normalizeSettings(candidate, initial)
  if (!candidate || !Object.keys(candidate).length) draft = clone(initial)
  if (!baseline) baseline = clone(draft)
  let hostStatus = text(snapshot.status ?? hostContext.status).toLowerCase()
  let hostError = snapshot.error ?? hostContext.error ?? ''
  let disposed = false
  let dirty = !settingsEqual(draft, baseline)
  let saving = false
  let saved = false
  let notice = ''
  let noticeTone = ''
  let unsubscribe = null
  let unregisterBack = null
  let stateInput = { id: '', label: '' }
  let fieldValues = { width: String(draft.width), height: String(draft.height), top: String(draft.safeArea.top), bottom: String(draft.safeArea.bottom), left: String(draft.safeArea.left), right: String(draft.safeArea.right) }
  let errors = {}

  const panel = element(doc, 'section', 'page-settings-ui')
  panel.setAttribute('aria-label', '页面设置')
  panel.dataset.instance = makeUniqueId('page-settings-ui')
  const style = element(doc, 'style')
  style.setAttribute('data-page-settings-ui-style', '')
  style.textContent = STYLE_TEXT
  panel.innerHTML = PANEL_TEMPLATE
  const headings = ['design-heading', 'safe-heading', 'devices-heading', 'display-heading', 'preview-heading']
  for (const name of headings) {
    const heading = panel.querySelector(`#psui-${name}`)
    if (!heading) continue
    heading.id = `${panel.dataset.instance}-${name}`
    heading.closest('section, aside, details')?.setAttribute('aria-labelledby', heading.id)
  }
  root.appendChild(style)
  root.appendChild(panel)

  const query = (selector) => panel.querySelector(selector)
  const queryAll = (selector) => [...panel.querySelectorAll(selector)]
  const form = query('[data-role="form"]')
  query('[data-action="back"]').hidden = Boolean(hostContext.ui && hostContext.panelId)
  const view = doc.defaultView
  const callbackSave = resolveCallback(hostContext, ['onSave', 'save', 'onSaveSettings', 'saveSettings', 'onSavePageSettings'])
  const callbackRestore = resolveCallback(hostContext, ['onRestore', 'restore', 'onRestoreSettings', 'restoreSettings', 'onRestorePageSettings'])
  const callbackChange = resolveCallback(hostContext, ['onChange', 'onSettingsChange', 'settingsChange'])
  const callbackBack = resolveCallback(hostContext, ['onBack', 'onClose', 'close', 'onCancel'])
  const callbackRetry = resolveCallback(hostContext, ['onRetry', 'retry'])
  const callbackSystemBack = resolveCallback(hostContext, ['onSystemBack', 'systemBack'])
  const callbackSaved = resolveCallback(hostContext, ['onSaved', 'afterSave'])
  const listenRemovers = []
  const sizePresets = [
    { width: 393, height: 873, label: '常规手机 · 393 × 873' },
    { width: 873, height: 393, label: '手机横屏 · 873 × 393' },
    { width: 360, height: 800, label: '窄屏手机 · 360 × 800' },
    { width: 414, height: 896, label: '宽屏手机 · 414 × 896' },
    { width: 390, height: 844, label: '手机 · 390 × 844' },
    { width: 844, height: 390, label: '手机横屏 · 844 × 390' },
    { width: 393, height: 852, label: '手机 · 393 × 852' },
    { width: 768, height: 1024, label: '平板 · 768 × 1024' },
  ]
  const listen = (target, type, handler, options) => {
    if (!target || typeof target.addEventListener !== 'function') return
    target.addEventListener(type, handler, options)
    listenRemovers.push(() => target.removeEventListener(type, handler, options))
  }
  let colorSchemeMedia = null
  if (typeof view?.matchMedia === 'function') {
    try { colorSchemeMedia = view.matchMedia('(prefers-color-scheme: dark)') } catch { colorSchemeMedia = null }
  }
  if (colorSchemeMedia?.addEventListener) {
    listen(colorSchemeMedia, 'change', () => { if (draft.theme === 'system') render() })
  } else if (colorSchemeMedia?.addListener) {
    const onSystemThemeChange = () => { if (draft.theme === 'system') render() }
    colorSchemeMedia.addListener(onSystemThemeChange)
    listenRemovers.push(() => colorSchemeMedia.removeListener(onSystemThemeChange))
  }

  function setNotice(message, tone = '') {
    notice = message
    noticeTone = tone
  }

  function isDisabled() {
    return hostContext.disabled === true || hostStatus === 'loading' || saving
  }

  function markDirty() {
    dirty = !settingsEqual(draft, baseline)
    if (dirty) {
      saved = false
      setNotice('')
    }
  }

  function publishChange() {
    if (!callbackChange || disposed) return
    const result = safeInvoke(callbackChange, [settingsPayload(draft), { dirty, source: 'page-settings-ui' }])
    if (!result.ok) setNotice(`状态通知失败：${result.error}`, 'error')
  }

  function setError(field, message) {
    if (message) errors[field] = message
    else delete errors[field]
  }

  function syncFieldInputs() {
    fieldValues.width = String(draft.width)
    fieldValues.height = String(draft.height)
    fieldValues.top = String(draft.safeArea.top)
    fieldValues.bottom = String(draft.safeArea.bottom)
    fieldValues.left = String(draft.safeArea.left)
    fieldValues.right = String(draft.safeArea.right)
  }

  function updateDimensionsFromFields() {
    const result = validateDimensions(fieldValues.width, fieldValues.height)
    setError('size', result.valid ? '' : result.message)
    if (result.valid) {
      draft = normalizeSettings({ ...draft, width: result.width, height: result.height }, draft)
      markDirty()
      publishChange()
    }
  }

  function updateSafeAreaFromFields() {
    const result = validateSafeAreaInsets({ top: fieldValues.top, bottom: fieldValues.bottom, left: fieldValues.left, right: fieldValues.right })
    if (!result.valid) {
      setError('safeArea', result.message)
      render()
      return
    }
    if (result.top + result.bottom >= draft.height) {
      setError('safeArea', '顶部和底部安全区之和必须小于屏幕高度。')
      render()
      return
    }
    setError('safeArea', '')
    draft = normalizeSettings({ ...draft, safeArea: { ...draft.safeArea, top: result.top, bottom: result.bottom, left: result.left, right: result.right } }, draft)
    markDirty()
    publishChange()
    render()
  }

  function rotateScreen() {
    const checked = validateDimensions(fieldValues.width, fieldValues.height)
    if (!checked.valid) {
      setError('size', checked.message)
      render()
      return
    }
    fieldValues.width = String(checked.height)
    fieldValues.height = String(checked.width)
    updateDimensionsFromFields()
    setNotice(`已旋转为${orientationLabel(checked.height, checked.width)}。`, 'success')
    render()
  }

  function applySafePreset(name) {
    const presets = {
      iphone: { enabled: true, top: 47, bottom: 34, left: 0, right: 0 },
      android: { enabled: true, top: 24, bottom: 24, left: 0, right: 0 },
      none: { enabled: false, top: 0, bottom: 0, left: 0, right: 0 },
    }
    const preset = presets[name]
    if (!preset || isDisabled()) return
    draft = normalizeSettings({ ...draft, safeArea: preset }, draft)
    syncFieldInputs()
    setError('safeArea', '')
    markDirty()
    setNotice(name === 'none' ? '已关闭安全区预览。' : `已应用${name === 'iphone' ? ' iPhone' : ' Android'}安全区预设。`, 'success')
    publishChange()
    render()
  }

  function rotateDevice(deviceId) {
    if (isDisabled()) return
    const current = draft.devices.find((device) => device.id === deviceId)
    if (!current) return
    const nextWidth = current.height
    const nextHeight = current.width
    const checked = validateDimensions(nextWidth, nextHeight)
    if (!checked.valid) {
      setError('devices', checked.message)
      render()
      return
    }
    const counterpart = draft.devices.find((device) => device.id !== deviceId && device.width === nextWidth && device.height === nextHeight)
    let devices = draft.devices
    let selectedDeviceIds = [...draft.selectedDeviceIds]
    if (counterpart) {
      selectedDeviceIds = [...new Set([...selectedDeviceIds.filter((id) => id !== deviceId), counterpart.id])]
    } else {
      const rotated = { ...current, width: nextWidth, height: nextHeight, orientation: nextWidth >= nextHeight ? 'landscape' : 'portrait', name: `${current.kind === 'tablet' ? '平板' : '手机'} · ${nextWidth >= nextHeight ? '横屏' : '竖屏'}` }
      devices = draft.devices.map((device) => device.id === deviceId ? rotated : device)
    }
    draft = normalizeSettings({ ...draft, devices, selectedDeviceIds }, draft)
    markDirty()
    publishChange()
    render()
  }

  function addState() {
    if (isDisabled()) return
    const result = validateStateId(stateInput.id)
    if (!result.valid) {
      setError('state', result.message)
      render()
      return
    }
    const label = text(stateInput.label, result.id).slice(0, MAX_STATE_LABEL)
    const existing = draft.states.find((item) => item.id === result.id)
    const states = existing ? draft.states.map((item) => item.id === result.id ? { id: result.id, label } : item) : [...draft.states, { id: result.id, label }].slice(0, MAX_PAGE_STATES)
    if (!existing && draft.states.length >= MAX_PAGE_STATES) {
      setError('state', `页面状态最多支持 ${MAX_PAGE_STATES} 个。`)
      render()
      return
    }
    draft = normalizeSettings({ ...draft, states, pageState: result.id }, draft)
    stateInput = { id: '', label: '' }
    setError('state', '')
    markDirty()
    publishChange()
    setNotice(`已${existing ? '更新' : '添加'}状态“${label}”。`, 'success')
    render()
  }

  function selectedDevice(deviceId, checked) {
    if (isDisabled()) return
    const ids = new Set(draft.selectedDeviceIds)
    if (checked) ids.add(deviceId)
    else ids.delete(deviceId)
    if (ids.size > MAX_DEVICES) {
      setError('devices', `最多选择 ${MAX_DEVICES} 台设备。`)
      render()
      return
    }
    draft = normalizeSettings({ ...draft, selectedDeviceIds: [...ids] }, draft)
    setError('devices', '')
    markDirty()
    publishChange()
    render()
  }

  function firstInvalid(errorsMap) {
    for (const selector of ['[data-setting="width"]', '[data-setting="height"]', '[data-setting="safe-top"]', '[data-setting="safe-bottom"]', '[data-setting="page-state"]']) {
      const field = query(selector)
      if (!field) continue
      const key = selector.includes('safe') ? 'safeArea' : selector.includes('page-state') ? 'state' : 'size'
      if (errorsMap[key]) return field
    }
    return query('[data-role="size-error"]') || query('[data-role="safe-error"]')
  }

  async function save() {
    if (disposed || isDisabled() || !dirty || !callbackSave) return
    const validation = settingsValidation(draft)
    errors = { ...validation.errors }
    const rawDimensions = validateDimensions(fieldValues.width, fieldValues.height)
    if (!rawDimensions.valid) {
      errors.size = rawDimensions.message
    } else {
      draft = normalizeSettings({ ...draft, width: rawDimensions.width, height: rawDimensions.height }, draft)
      fieldValues.width = String(rawDimensions.width)
      fieldValues.height = String(rawDimensions.height)
    }
    const rawInsets = validateSafeAreaInsets({ top: fieldValues.top, bottom: fieldValues.bottom, left: fieldValues.left, right: fieldValues.right })
    if (!rawInsets.valid) {
      errors.safeArea = rawInsets.message
    } else if (rawInsets.top + rawInsets.bottom >= (rawDimensions.valid ? rawDimensions.height : draft.height)) {
      errors.safeArea = '顶部和底部安全区之和必须小于屏幕高度。'
    } else {
      draft = normalizeSettings({ ...draft, safeArea: { ...draft.safeArea, top: rawInsets.top, bottom: rawInsets.bottom, left: rawInsets.left, right: rawInsets.right } }, draft)
    }
    validation.valid = Object.keys(errors).length === 0
    if (!validation.valid) {
      setNotice('请先修正标记出的设置。', 'error')
      render()
      firstInvalid(errors)?.focus?.()
      return
    }
    saving = true
    setNotice('正在保存页面设置…')
    render()
    const payload = settingsPayload(draft)
    try {
      const returned = await callbackSave(payload, { source: 'page-settings-ui', previous: settingsPayload(baseline) })
      if (disposed) return
      if (returned === false || returned?.ok === false) throw new Error(text(returned?.message, '未能保存设置，请稍后重试。'))
      if (isRecord(returned)) {
        const returnedSettings = isRecord(returned.settings) ? returned.settings : returned
        draft = normalizeSettings(returnedSettings, draft)
      }
      baseline = clone(draft)
      dirty = false
      saved = true
      syncFieldInputs()
      setNotice(typeof returned?.path === 'string' && returned.path ? `页面设置已保存到 ${returned.path}` : '页面设置已保存。', 'success')
      const savedResult = safeInvoke(callbackSaved, [settingsPayload(draft), { source: 'page-settings-ui' }])
      if (!savedResult.ok) setNotice(`设置已保存，但完成通知失败：${savedResult.error}`, 'error')
    } catch (error) {
      if (!disposed) setNotice(`保存失败：${errorMessage(error)}`, 'error')
    } finally {
      saving = false
      if (!disposed) render()
    }
  }

  async function restore() {
    if (saving || disposed) return
    saving = true
    setNotice('正在恢复原始设置…')
    render()
    try {
      const restoreCallback = callbackRestore || callbackSave
      if (restoreCallback) {
        const restored = await restoreCallback(settingsPayload(baseline), { source: 'page-settings-ui', restore: true })
        if (restored === false || restored?.ok === false) throw new Error(text(restored?.message, '未能恢复设置，请稍后重试。'))
      }
      if (disposed) return
      draft = clone(baseline)
      syncFieldInputs()
      errors = {}
      dirty = false
      saved = false
      stateInput = { id: '', label: '' }
      setNotice(restoreCallback ? '已恢复上次设置。' : '已恢复初始预览。', 'success')
      publishChange()
    } catch (error) {
      if (!disposed) setNotice(`恢复失败：${errorMessage(error)}`, 'error')
    } finally {
      saving = false
      if (!disposed) render()
    }
  }

  function handleBack(event) {
    if (disposed) return false
    if (event?.type === 'keydown' && event.key !== 'Escape') return false
    event?.preventDefault?.()
    if (saving) return true
    const openGroup = queryAll('details').reverse().find((node) => node.open)
    if (openGroup) {
      openGroup.open = false
      openGroup.querySelector('summary')?.focus?.()
      return true
    }
    const callback = callbackBack || callbackSystemBack
    if (callback) {
      const result = safeInvoke(callback, [{ source: 'page-settings-ui', dirty, settings: settingsPayload(draft) }])
      if (!result.ok) setNotice(`返回失败：${result.error}`, 'error')
      else if (result.value && typeof result.value.then === 'function') result.value.catch((error) => { if (!disposed) { setNotice(`返回失败：${errorMessage(error)}`, 'error'); render() } })
      return true
    }
    dispose()
    return true
  }

  function updateInput(target) {
    const setting = target.dataset.setting
    if (!setting || isDisabled()) return
    const value = target.value
    if (setting === 'width' || setting === 'height') {
      fieldValues[setting] = value
      updateDimensionsFromFields()
      render()
      return
    }
    if (['safe-top', 'safe-bottom', 'safe-left', 'safe-right'].includes(setting)) {
      const side = setting.slice(5)
      fieldValues[side] = value
      updateSafeAreaFromFields()
      return
    }
    if (setting === 'state-id' || setting === 'state-label') {
      stateInput[setting === 'state-id' ? 'id' : 'label'] = value
      setError('state', '')
      render()
    }
  }

  function updateFromChange(target) {
    const setting = target.dataset.setting
    if (!setting || isDisabled()) return
    if (setting === 'kind') {
      const kind = typeById(target.value)
      if (!kind) return
      draft = normalizeSettings({ ...draft, kind }, draft)
      markDirty()
      publishChange()
      render()
    } else if (setting === 'safe-area-enabled') {
      draft = normalizeSettings({ ...draft, safeArea: { ...draft.safeArea, enabled: target.checked } }, draft)
      markDirty()
      publishChange()
      render()
    } else if (setting === 'page-state') {
      if (!draft.states.some((item) => item.id === target.value)) return
      draft = normalizeSettings({ ...draft, pageState: target.value }, draft)
      setError('state', '')
      markDirty()
      publishChange()
      render()
    }
  }

  function onClick(event) {
    const target = event.target
    const actionNode = closest(target, '[data-action]')
    if (!actionNode || isDisabled() && !['back', 'retry'].includes(actionNode.dataset.action)) return
    const action = actionNode.dataset.action
    if (action === 'back') handleBack(event)
    else if (action === 'size-preset') {
      const dimensions = validateDimensions(actionNode.dataset.width, actionNode.dataset.height)
      if (!dimensions.valid) return
      fieldValues.width = String(dimensions.width)
      fieldValues.height = String(dimensions.height)
      setError('size', '')
      draft = normalizeSettings({ ...draft, width: dimensions.width, height: dimensions.height }, draft)
      markDirty()
      publishChange()
      render()
    } else if (action === 'save') void save()
    else if (action === 'restore') void restore()
    else if (action === 'rotate-screen') rotateScreen()
    else if (action === 'safe-preset') applySafePreset(actionNode.dataset.safePreset)
    else if (action === 'rotate-device') rotateDevice(actionNode.dataset.deviceId)
    else if (action === 'add-state') addState()
    else if (action === 'theme') {
      const theme = actionNode.dataset.themeValue
      if (!['light', 'dark', 'system'].includes(theme)) return
      draft = normalizeSettings({ ...draft, theme }, draft)
      markDirty()
      publishChange()
      render()
    } else if (action === 'retry') {
      const result = safeInvoke(callbackRetry, [{ source: 'page-settings-ui' }])
      if (!result.ok) setNotice(`重试失败：${result.error}`, 'error')
      else setNotice('已发送重试请求。', 'success')
      render()
    }
  }

  function onChange(event) {
    const target = closest(event.target, '[data-setting]')
    if (!target) return
    if (target.type === 'checkbox' && target.dataset.setting === 'device') {
      selectedDevice(target.dataset.deviceId, target.checked)
      return
    }
    updateFromChange(target)
  }

  function onInput(event) {
    const target = closest(event.target, '[data-setting]')
    if (target) updateInput(target)
  }

  function onSubmit(event) {
    event.preventDefault()
    void save()
  }

  function onKeydown(event) {
    if (event.key !== 'Escape') return
    const handled = handleBack(event)
    if (handled) event.stopPropagation()
  }

  function syncExternal(nextState) {
    if (disposed || !isRecord(nextState)) return
    const nextCandidate = selectPageCandidate(nextState, hostContext)
    const next = normalizeSettings(nextCandidate, draft)
    hostStatus = text(nextState.status ?? hostContext.status).toLowerCase()
    hostError = nextState.error ?? hostContext.error ?? ''
    if (!dirty && !saving) {
      baseline = clone(next)
      draft = clone(next)
      syncFieldInputs()
    }
    render()
  }

  function renderSizePresets() {
    const list = query('[data-role="size-presets"]')
    if (!list) return
    list.replaceChildren()
    for (const preset of sizePresets) {
      const button = element(doc, 'button', 'page-settings-ui__preset', preset.label)
      button.type = 'button'
      button.dataset.action = 'size-preset'
      button.dataset.width = String(preset.width)
      button.dataset.height = String(preset.height)
      button.disabled = isDisabled()
      button.setAttribute('aria-pressed', String(draft.width === preset.width && draft.height === preset.height))
      button.setAttribute('aria-label', `选择${preset.label}`)
      list.appendChild(button)
    }
  }

  function renderDeviceList() {
    const list = query('[data-role="device-list"]')
    if (!list) return
    list.replaceChildren()
    if (!draft.devices.length) {
      const empty = element(doc, 'p', 'page-settings-ui__device-empty', '暂无可选设备，可在上方手动填写屏幕尺寸。')
      empty.setAttribute('role', 'status')
      list.appendChild(empty)
      return
    }
    for (const device of draft.devices) {
      const card = element(doc, 'div', 'page-settings-ui__device-card')
      const checked = draft.selectedDeviceIds.includes(device.id)
      card.dataset.selected = checked ? 'true' : 'false'
      card.dataset.deviceKind = device.kind
      card.setAttribute('role', 'group')
      card.setAttribute('aria-label', `${device.name}，${device.width} × ${device.height}`)
      const checkbox = element(doc, 'input')
      checkbox.type = 'checkbox'
      checkbox.dataset.setting = 'device'
      checkbox.dataset.deviceId = device.id
      checkbox.checked = checked
      checkbox.disabled = isDisabled()
      checkbox.setAttribute('aria-label', `选择${device.name}，${device.width} × ${device.height}`)
      const body = element(doc, 'span', 'page-settings-ui__device-card-body')
      const name = element(doc, 'strong', '', device.name)
      const rotate = element(doc, 'button', 'page-settings-ui__device-rotate', '↻')
      rotate.type = 'button'
      rotate.dataset.action = 'rotate-device'
      rotate.dataset.deviceId = device.id
      rotate.disabled = isDisabled()
      rotate.setAttribute('aria-label', `切换${device.name}方向`)
      const size = element(doc, 'span', '', `${device.width} × ${device.height}px · ${device.orientation === 'portrait' ? '竖屏' : '横屏'}`)
      body.append(name, rotate, size)
      card.append(checkbox, body)
      list.appendChild(card)
    }
  }

  function renderStates() {
    const select = query('[data-setting="page-state"]')
    if (select) {
      select.replaceChildren()
      for (const state of draft.states) {
        const option = element(doc, 'option', '', state.label)
        option.value = state.id
        select.appendChild(option)
      }
      select.value = draft.pageState
      select.disabled = isDisabled()
    }
  }

  function renderHostState() {
    const box = query('[data-role="host-state"]')
    if (!box) return
    const status = hostStatus === 'loading' || hostStatus === 'error' || hostStatus === 'empty' ? hostStatus : ''
    box.hidden = !status
    box.dataset.status = status
    box.replaceChildren()
    if (!status) return
    box.setAttribute('role', status === 'error' ? 'alert' : 'status')
    const message = status === 'loading' ? '正在加载页面设置，请稍候。'
      : status === 'empty' ? '页面设置当前为空；可选择类型、画幅和预设设备后保存。'
        : `页面设置暂不可用：${text(hostError, '请稍后重试。')}`
    box.appendChild(doc.createTextNode(message))
    if (status === 'error' && callbackRetry) {
      const retry = element(doc, 'button', 'page-settings-ui__button page-settings-ui__button--quiet', '重试')
      retry.type = 'button'
      retry.dataset.action = 'retry'
      box.appendChild(retry)
    }
  }

  function render() {
    if (disposed) return
    const effectiveTheme = draft.theme === 'system' ? getMediaTheme(doc) : draft.theme
    panel.dataset.theme = effectiveTheme
    panel.dataset.orientation = draft.width >= draft.height ? 'landscape' : 'portrait'
    const title = text(hostContext.title, '预览设置')
    const subtitle = text(hostContext.subtitle, `${draft.width} × ${draft.height} · ${orientationLabel(draft.width, draft.height)} · ${themeLabel(draft.theme)}`)
    query('[data-role="title"]').textContent = title
    query('[data-role="subtitle"]').textContent = subtitle
    const dirtyStatus = query('[data-role="dirty-status"]')
    const invalid = Boolean(errors.size || errors.safeArea || errors.devices || errors.state)
    dirtyStatus.textContent = saving ? '处理中…' : invalid ? '请修正' : dirty ? '未保存' : saved ? '已保存' : '未修改'
    dirtyStatus.dataset.tone = saving ? '' : invalid ? 'error' : dirty ? 'dirty' : saved ? 'success' : ''
    query('[data-setting="kind"]').value = draft.kind
    query('[data-setting="kind"]').disabled = isDisabled()
    query('[data-setting="width"]').value = fieldValues.width
    query('[data-setting="height"]').value = fieldValues.height
    query('[data-setting="width"]').disabled = isDisabled()
    query('[data-setting="height"]').disabled = isDisabled()
    query('[data-setting="safe-area-enabled"]').checked = draft.safeArea.enabled
    query('[data-setting="safe-area-enabled"]').disabled = isDisabled()
    for (const side of ['top', 'bottom', 'left', 'right']) {
      const input = query(`[data-setting="safe-${side}"]`)
      input.value = fieldValues[side]
      input.disabled = isDisabled()
    }
    query('[data-role="size-error"]').textContent = errors.size || ''
    query('[data-role="safe-error"]').textContent = errors.safeArea || ''
    query('[data-role="device-error"]').textContent = errors.devices || ''
    query('[data-role="state-error"]').textContent = errors.state || ''
    for (const [key, role] of [['safeArea', 'safe-error'], ['state', 'state-error'], ['devices', 'device-error']]) {
      if (errors[key]) query(`[data-role="${role}"]`).closest('details').open = true
    }
    for (const [field, selector] of [['size', '[data-setting="width"]'], ['size', '[data-setting="height"]'], ['safeArea', '[data-setting="safe-top"]'], ['safeArea', '[data-setting="safe-bottom"]'], ['safeArea', '[data-setting="safe-left"]'], ['safeArea', '[data-setting="safe-right"]'], ['state', '[data-setting="page-state"]']]) {
      const input = query(selector)
      if (input) input.setAttribute('aria-invalid', errors[field] ? 'true' : 'false')
    }
    query('[data-role="safe-summary"]').textContent = draft.safeArea.enabled ? `顶部 ${draft.safeArea.top} · 底部 ${draft.safeArea.bottom}` : '已关闭'
    query('[data-role="device-summary"]').textContent = `${draft.selectedDeviceIds.length} / ${draft.devices.length} 台已选`
    query('[data-setting="state-id"]').value = stateInput.id
    query('[data-setting="state-label"]').value = stateInput.label
    query('[data-setting="state-id"]').disabled = isDisabled()
    query('[data-setting="state-label"]').disabled = isDisabled()
    for (const button of queryAll('[data-theme-value]')) {
      button.setAttribute('aria-pressed', String(button.dataset.themeValue === draft.theme))
      button.disabled = isDisabled()
    }
    renderStates()
    renderSizePresets()
    renderDeviceList()
    renderHostState()

    const orientation = orientationLabel(draft.width, draft.height)
    const kind = kindLabel(draft.kind)
    const state = draft.states.find((item) => item.id === draft.pageState)
    const phone = query('[data-role="phone-preview"]')
    const overlay = query('[data-role="safe-overlay"]')
    phone.dataset.theme = effectiveTheme
    phone.style.setProperty('--psui-preview-width', String(draft.width))
    phone.style.setProperty('--psui-preview-height', String(draft.height))
    for (const [start, end, size] of [['top', 'bottom', draft.height], ['left', 'right', draft.width]]) {
      const span = Math.max(size, draft.safeArea[start] + draft.safeArea[end])
      for (const side of [start, end]) {
        phone.style.setProperty(`--psui-safe-${side}`, `${draft.safeArea.enabled ? 100 * draft.safeArea[side] / span : 0}%`)
      }
    }
    overlay.dataset.enabled = draft.safeArea.enabled ? 'true' : 'false'
    query('[data-role="preview-subtitle"]').textContent = `${draft.width} × ${draft.height} · ${orientation} · ${state?.label || draft.pageState}`
    query('[data-role="preview-kind"]').textContent = kind
    query('[data-role="preview-state"]').textContent = state?.label || draft.pageState
    query('[data-role="preview-orientation"]').textContent = orientation
    const primaryDevice = draft.devices.find((device) => draft.selectedDeviceIds.includes(device.id))
    query('[data-role="preview-device"]').textContent = primaryDevice ? `${primaryDevice.kind === 'tablet' ? '平板' : '手机'} · ${primaryDevice.orientation === 'portrait' ? '竖屏' : '横屏'}` : kind
    query('[data-role="preview-safe"]').textContent = draft.safeArea.enabled ? `${draft.safeArea.top} / ${draft.safeArea.bottom} px` : '关闭'
    query('[data-role="preview-theme"]').textContent = themeLabel(draft.theme)
    query('[data-role="safe-caption"]').textContent = draft.safeArea.enabled ? '橙色虚线为安全区边界，内容不应放入避让区域。' : '安全区预览已关闭，预览仅显示屏幕内容边界。'
    const note = query('[data-role="footer-note"]')
    const help = hostContext.disabled ? '当前处于只读模式。' : !callbackSave ? '仅供预览。请在可写的工作区中打开后再保存。' : '仅保存预览设置，不修改原网页。'
    note.textContent = notice || help
    note.dataset.tone = noticeTone
    note.setAttribute('role', noticeTone === 'error' ? 'alert' : 'status')
    const saveButton = query('[data-action="save"]')
    const restoreButton = query('[data-action="restore"]')
    saveButton.disabled = isDisabled() || !dirty || !callbackSave
    if (!callbackSave) saveButton.title = help
    else saveButton.removeAttribute('title')
    restoreButton.disabled = isDisabled() || (!dirty && !invalid)
    saveButton.textContent = saving ? '处理中…' : '保存设置'
    for (const button of queryAll('[data-action="rotate-screen"], [data-action="safe-preset"], [data-action="add-state"]')) button.disabled = isDisabled()
  }

  listen(panel, 'click', onClick)
  listen(panel, 'change', onChange)
  listen(panel, 'input', onInput)
  listen(form, 'submit', onSubmit)
  listen(panel, 'keydown', onKeydown)
  if (hostContext.listenSystemBack === true && view && typeof view.addEventListener === 'function') listen(view, 'popstate', (event) => handleBack(event))

  const registerBack = hostContext.registerSystemBackHandler || hostContext.registerBackHandler
  if (typeof registerBack === 'function') {
    try {
      unregisterBack = resolveUnsubscribe(registerBack(handleBack))
    } catch (error) {
      setNotice(`系统返回处理器注册失败：${errorMessage(error)}`, 'error')
    }
  }

  if (typeof hostContext.subscribe === 'function') {
    try {
      unsubscribe = resolveUnsubscribe(hostContext.subscribe(syncExternal))
    } catch (error) {
      hostStatus = 'error'
      hostError = `订阅页面设置失败：${errorMessage(error)}`
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    for (const remove of listenRemovers.splice(0)) {
      try { remove() } catch {}
    }
    if (unsubscribe) {
      try { unsubscribe() } catch {}
      unsubscribe = null
    }
    if (unregisterBack) {
      try { unregisterBack() } catch {}
      unregisterBack = null
    }
    panel.remove()
    style.remove()
  }

  render()
  return dispose
}

export default mount
