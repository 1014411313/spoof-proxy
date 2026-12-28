export type CanvasScreenStatus = 'loading' | 'ready' | 'error' | 'empty'
export type CanvasDevice = 'none' | 'phone' | 'tablet' | 'desktop'
export type CanvasViewMode = 'overview' | 'focus'

export interface CanvasPreviewDocument {
  readonly kind: 'aicode-preview'
  readonly sanitized: true
  readonly srcdoc: string
}

export interface CanvasScreen {
  readonly id: string
  readonly title: string
  readonly width: number
  readonly height: number
  readonly preview?: CanvasPreviewDocument
  readonly thumbnailUrl?: string
  readonly status?: CanvasScreenStatus
  readonly error?: string
  readonly device?: CanvasDevice
  readonly orientation?: 'portrait' | 'landscape'
}

export interface CanvasScreenPatch {
  readonly id: string
  readonly width?: number
  readonly height?: number
  readonly device?: CanvasDevice
}

export interface CanvasChange {
  readonly screens: readonly CanvasScreen[]
  readonly focusedId: string | null
  readonly zoom: number
  readonly pan: Readonly<{ x: number; y: number }>
  readonly view: CanvasViewMode
}

export interface CanvasPreviewMessage {
  readonly type: string
  readonly screenId: string
  readonly payload?: Readonly<Record<string, unknown>>
}

export interface CanvasSnapshot {
  readonly screens: readonly CanvasScreen[]
  readonly focusedId?: string | null
  readonly status?: string
}

export interface CanvasContext {
  readonly screens?: readonly CanvasScreen[]
  readonly initialScreens?: readonly CanvasScreen[]
  readonly workspace?: string
  readonly contextKey?: string
  readonly navigate?: (id: string) => unknown
  readonly registerSystemBackHandler?: (handler: () => boolean) => void | (() => void)
  readonly getPreviewSnapshot?: (screenId: string) => string
  readonly renderPreviewPng?: (screenId: string, signal?: AbortSignal) => string | Promise<string>
  readonly focusedId?: string | null
  readonly status?: string
  readonly disabled?: boolean
  readonly zoom?: number
  readonly deviceOptions?: readonly CanvasDevice[]
  readonly callbacks?: {
    readonly onChange?: (change: CanvasChange) => void
    readonly onScreenSelect?: (screen: CanvasScreen) => void
    readonly onSelectPreviewScreen?: (screenId: string) => void
    readonly onScreenReorder?: (orderedIds: readonly string[]) => void
    readonly onScreenUpdate?: (patch: CanvasScreenPatch) => void
    readonly onZoomChange?: (zoom: number) => void
    readonly onPreviewMessage?: (message: CanvasPreviewMessage) => void
    readonly subscribePreviewMessages?: (listener: (message: CanvasPreviewMessage) => void) => void | (() => void)
    readonly onRetry?: (screen: CanvasScreen) => CanvasScreen | void | Promise<CanvasScreen | void>
    readonly subscribe?: (listener: (snapshot: CanvasSnapshot) => void) => void | (() => void)
  }
  readonly onChange?: (change: CanvasChange) => void
  readonly onScreenSelect?: (screen: CanvasScreen) => void
  readonly onSelectPreviewScreen?: (screenId: string) => void
  readonly onScreenReorder?: (orderedIds: readonly string[]) => void
  readonly onScreenUpdate?: (patch: CanvasScreenPatch) => void
  readonly onZoomChange?: (zoom: number) => void
  readonly onPreviewMessage?: (message: CanvasPreviewMessage) => void
  readonly subscribePreviewMessages?: (listener: (message: CanvasPreviewMessage) => void) => void | (() => void)
  readonly onRetry?: (screen: CanvasScreen) => CanvasScreen | void | Promise<CanvasScreen | void>
  readonly subscribe?: (listener: (snapshot: CanvasSnapshot) => void) => void | (() => void)
}

const CSS = `
.canvas-ui,
.canvas-ui * { box-sizing: border-box; }
.canvas-ui {
  --canvas-bg: var(--bg, #121416);
  --canvas-panel: var(--surface, #202326);
  --canvas-surface: var(--surface, #202326);
  --canvas-surface-soft: var(--surface-muted, #181a1d);
  --canvas-line: var(--line, #39424a);
  --canvas-line-strong: var(--line-strong, #7c899a);
  --canvas-text: var(--text, #eff2f5);
  --canvas-muted: var(--text-muted, #bbc4d0);
  --canvas-subtle: var(--text-subtle, #a0acba);
  --canvas-accent: var(--accent, #8cb8ff);
  --canvas-accent-soft: var(--accent-soft, #233953);
  --canvas-success: var(--success, #72d6a0);
  --canvas-warning: var(--warning, #f6c66f);
  --canvas-danger: var(--danger, #ff939d);
  width: 100%;
  min-width: 0;
  color: var(--canvas-text);
  background: var(--canvas-bg);
  font: 400 var(--ds-body, 13px)/1.45 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
.canvas-ui button,
.canvas-ui input,
.canvas-ui select { font: inherit; -webkit-tap-highlight-color: transparent; }
.canvas-ui button { max-width: 100%; }
.canvas-ui button:disabled,
.canvas-ui select:disabled,
.canvas-ui input:disabled { cursor: not-allowed; opacity: .56; }
.canvas-ui [hidden] { display: none !important; }
.canvas-ui button:focus-visible,
.canvas-ui input:focus-visible,
.canvas-ui select:focus-visible,
.canvas-ui [tabindex="0"]:focus-visible {
  outline: 3px solid color-mix(in srgb, var(--canvas-accent) 72%, white);
  outline-offset: 3px;
}
.canvas-ui__shell { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--ds-gap, 8px); padding: var(--ds-pad, 12px); }
.canvas-ui__header, .canvas-ui__heading { display: flex; align-items: center; gap: 8px; min-width: 0; }
.canvas-ui__heading { flex: 1; font-size: 14px; font-weight: 700; }
.canvas-ui__heading .canvas-ui__select { flex: 1; max-width: 420px; }
.canvas-ui__shortcuts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; max-width: 520px; }
.canvas-ui__shortcuts .canvas-ui__button { padding-inline: 3px; }
.canvas-ui__properties { display: grid; gap: 8px; padding: 10px; border: 1px solid var(--canvas-line); border-radius: var(--ds-corner, 10px); background: var(--canvas-panel); }
.canvas-ui__properties h2 { margin: 0; font-size: 14px; }
.canvas-ui__properties .canvas-ui__tools-left { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.canvas-ui__properties label { display: grid; gap: 4px; min-width: 0; color: var(--canvas-muted); font-size: 12px; }
.canvas-ui__properties .canvas-ui__select { width: 100%; max-width: none; }
.canvas-ui__properties .canvas-ui__button { align-self: end; }
.canvas-ui__properties .canvas-ui__tools-right:empty, .canvas-ui__notice:empty { display: none; }
@media (min-width: 761px) { .canvas-ui__properties .canvas-ui__tools-left { grid-template-columns: repeat(3, minmax(0, 1fr)) auto; } }
.canvas-ui__status { flex: 0 1 auto; max-width: 55%; padding: 5px 9px; border: 1px solid var(--canvas-line); border-radius: 999px; color: var(--canvas-muted); background: var(--canvas-panel); font-size: 11px; font-weight: 680; overflow-wrap: anywhere; text-align: center; }
.canvas-ui__status[data-kind="ready"] { border-color: color-mix(in srgb, var(--canvas-success) 45%, var(--canvas-line)); color: var(--canvas-success); }
.canvas-ui__status[data-kind="loading"] { border-color: color-mix(in srgb, var(--canvas-accent) 42%, var(--canvas-line)); color: var(--canvas-accent); }
.canvas-ui__status[data-kind="error"] { border-color: color-mix(in srgb, var(--canvas-danger) 52%, var(--canvas-line)); color: var(--canvas-danger); }
.canvas-ui__toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; }
.canvas-ui__toolbar .canvas-ui__button--quiet { min-width: var(--ds-control, 44px); }
.canvas-ui__toolbar .canvas-ui__tools-left { padding: 3px; border-radius: 10px; background: var(--canvas-surface-soft); }
.canvas-ui__toolbar .canvas-ui__tools-left .canvas-ui__button { flex: 1 1 0; padding-inline: 3px; border-color: transparent; white-space: nowrap; }
.canvas-ui__tools-left,
.canvas-ui__tools-right { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; min-width: 0; }
.canvas-ui__tools-right { justify-content: flex-end; }
.canvas-ui__group-label { min-width: 0; max-width: 100%; color: var(--canvas-subtle); font-size: 10px; font-weight: 700; overflow-wrap: anywhere; }
.canvas-ui__button,
.canvas-ui__select,
.canvas-ui__zoom-value {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--ds-control, 44px);
  padding: 6px 9px;
  border: 1px solid var(--canvas-line-strong);
  border-radius: 8px;
  color: var(--canvas-text);
  background: var(--canvas-surface);
  font-size: 11px;
  font-weight: 680;
  line-height: 1.2;
}
.canvas-ui__button { gap: 5px; cursor: pointer; }
.canvas-ui button { transition: transform 200ms ease; }
.canvas-ui button:hover:not(:disabled) { border-color: var(--canvas-accent); }
.canvas-ui button:active:not(:disabled) { transform: translateY(1px); }
.canvas-ui .canvas-ui__button[aria-pressed="true"] { border-color: var(--canvas-accent); color: var(--canvas-accent); background: var(--canvas-accent-soft); }
.canvas-ui__button--primary { border-color: var(--canvas-accent); color: var(--on-accent, #101820); background: var(--canvas-accent); font-weight: 700; }
.canvas-ui__button--quiet { border-color: transparent; color: var(--canvas-muted); background: transparent; }
.canvas-ui__button--quiet:hover:not(:disabled) { border-color: var(--canvas-line); color: var(--canvas-text); }
.canvas-ui__zoom-value { min-width: 48px; font-variant-numeric: tabular-nums; }
.canvas-ui__select { min-width: 0; max-width: 152px; padding-right: 25px; }
.canvas-ui__workspace { display: grid; grid-template-columns: minmax(0, 1fr) minmax(240px, 28%); gap: 10px; align-items: stretch; min-width: 0; }
.canvas-ui__stage {
  position: relative;
  display: grid;
  place-items: center;
  min-width: 0;
  min-height: 350px;
  overflow: auto;
  border: 1px solid var(--canvas-line);
  border-radius: 12px;
  background-color: var(--canvas-surface-soft);
  background-image: linear-gradient(45deg, rgba(151, 179, 191, .055) 25%, transparent 25%, transparent 75%, rgba(151, 179, 191, .055) 75%), linear-gradient(45deg, rgba(151, 179, 191, .055) 25%, transparent 25%, transparent 75%, rgba(151, 179, 191, .055) 75%);
  background-position: 0 0, 9px 9px;
  background-size: 18px 18px;
  touch-action: none;
  user-select: none;
}
.canvas-ui__stage[data-view="overview"] { align-items: start; padding: 10px; max-height: max(300px, 64vh); }
.canvas-ui__stage[data-view="overview"][data-pan-mode="false"] { touch-action: pan-y; }
.canvas-ui__stage[data-view="focus"] { height: min(72vh, 620px); min-height: 300px; padding: 22px; overflow: hidden; }
.canvas-ui__stage[data-panning="true"] { cursor: grabbing; }
.canvas-ui__stage[data-pan-mode="true"] .canvas-ui__screen-iframe { pointer-events: none; }
.canvas-ui__stage[data-view="focus"]:not([data-panning="true"]) { cursor: grab; }
.canvas-ui__stage-content { width: 100%; height: 100%; min-width: 0; min-height: 0; display: flex; align-items: center; justify-content: center; }
.canvas-ui__stage[data-view="overview"] .canvas-ui__stage-content { height: auto; min-height: 100%; align-content: start; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr)); justify-items: center; gap: 10px; }
.canvas-ui__stage[data-view="focus"] .canvas-ui__stage-content { width: max-content; height: max-content; }
.canvas-ui__screen {
  position: relative;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 5px;
  width: min(100%, 264px);
  min-width: 0;
  aspect-ratio: 10 / 12;
  padding: 8px;
  border: 1px solid var(--canvas-line-strong);
  border-radius: 11px;
  background: var(--canvas-panel);
  user-select: none;
}
.canvas-ui__stage[data-view="focus"] .canvas-ui__screen { display: block; flex: 0 0 auto; width: calc(var(--screen-width, 390px) + 20px); aspect-ratio: auto; height: calc(var(--screen-height, 844px) + 48px); max-height: none; }
.canvas-ui__stage[data-view="focus"] .canvas-ui__screen-header { position: absolute; z-index: 3; top: 2px; right: 9px; left: 9px; height: 18px; }
.canvas-ui__stage[data-view="focus"] .canvas-ui__screen-body { position: absolute; top: 23px; left: 50%; width: var(--screen-width, 390px); height: var(--screen-height, 844px); max-width: none; border-radius: 2px; transform: translateX(-50%); }
.canvas-ui__stage[data-view="focus"] .canvas-ui__screen-footer { position: absolute; right: 9px; bottom: 3px; left: 9px; height: 18px; }
.canvas-ui__screen[data-device="phone"] { border-width: 6px; border-color: #445260; border-radius: 23px; padding: 8px 5px 6px; }
.canvas-ui__screen[data-device="tablet"] { border-width: 7px; border-color: #445260; border-radius: 19px; padding: 9px 6px 7px; }
.canvas-ui__screen[data-device="desktop"] { border-width: 5px; border-color: #445260; border-radius: 12px 12px 7px 7px; padding: 7px 5px 5px; }
.canvas-ui__screen[data-device="none"] { border-radius: 8px; }
.canvas-ui__screen[data-selected="true"] { border-color: var(--canvas-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--canvas-accent) 42%, transparent), 0 10px 28px rgba(0,0,0,.28); }
.canvas-ui__screen-header { display: flex; align-items: center; justify-content: space-between; gap: 5px; min-width: 0; color: var(--canvas-subtle); font-size: 9px; }
.canvas-ui__screen-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.canvas-ui__screen-size { flex: 0 0 auto; color: var(--canvas-muted); font-size: 9px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.canvas-ui__screen-body { position: relative; min-width: 0; min-height: 0; overflow: hidden; border-radius: 5px; background: #f9fbfd; }
.canvas-ui__screen[data-device="phone"] .canvas-ui__screen-body { border-radius: 15px; }
.canvas-ui__screen[data-device="tablet"] .canvas-ui__screen-body { border-radius: 11px; }
.canvas-ui__screen[data-device="desktop"] .canvas-ui__screen-body { border-radius: 6px; }
.canvas-ui__screen-iframe { display: block; width: 100%; height: 100%; min-width: 0; border: 0; background: #fff; }
.canvas-ui__screen-iframe[hidden] { display: none; }
.canvas-ui__snapshot { display: block; width: 100%; height: 100%; object-fit: contain; object-position: top center; pointer-events: none; }
.canvas-ui__screen-message { position: absolute; inset: 0; display: grid; place-content: safe center; gap: 5px; padding: 8px; overflow: auto; color: var(--canvas-muted); background: var(--canvas-surface-soft); font-size: 11px; text-align: center; }
.canvas-ui__screen-message strong { color: var(--canvas-text); font-size: 12px; }
.canvas-ui__screen-message span { overflow-wrap: anywhere; }
.canvas-ui__screen-footer { display: flex; align-items: center; justify-content: space-between; gap: 5px; min-width: 0; }
.canvas-ui__screen-state { min-width: 0; color: var(--canvas-subtle); font-size: 9px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.canvas-ui__screen-state[data-status="ready"] { color: var(--canvas-success); }
.canvas-ui__screen-state[data-status="error"] { color: var(--canvas-danger); }
.canvas-ui__screen-state[data-status="loading"] { color: var(--canvas-warning); }
.canvas-ui__screen-focus { flex: 0 0 auto; min-height: 24px; padding: 3px 7px; border: 1px solid var(--canvas-line-strong); border-radius: 6px; color: var(--canvas-text); background: var(--canvas-surface); font-size: 9px; font-weight: 700; cursor: pointer; }
.canvas-ui__screen-focus:hover:not(:disabled) { border-color: var(--canvas-accent); }
.canvas-ui__device-speaker { display: none; }
.canvas-ui__screen[data-device="phone"] .canvas-ui__device-speaker { display: block; position: absolute; z-index: 2; top: 9px; left: 50%; width: 31px; height: 3px; border-radius: 99px; background: #26333d; transform: translateX(-50%); pointer-events: none; }
.canvas-ui__screen[data-device="tablet"] .canvas-ui__device-speaker { display: block; position: absolute; z-index: 2; top: 50%; left: 7px; width: 3px; height: 25px; border-radius: 99px; background: #26333d; transform: translateY(-50%); pointer-events: none; }
.canvas-ui__screen[data-device="desktop"] .canvas-ui__device-speaker { display: block; position: absolute; z-index: 2; top: 3px; left: 50%; width: 34px; height: 2px; border-radius: 99px; background: #26333d; transform: translateX(-50%); pointer-events: none; }
.canvas-ui__sidebar { display: grid; grid-template-rows: auto minmax(0, 1fr); min-width: 0; max-height: 100%; overflow: hidden; border: 1px solid var(--canvas-line); border-radius: 12px; background: var(--canvas-panel); }
.canvas-ui__sidebar-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; padding: 10px 11px; border-bottom: 1px solid var(--canvas-line); }
.canvas-ui__sidebar-heading h2 { min-width: 0; margin: 0; font-size: 12px; font-weight: 740; }
.canvas-ui__count { flex: 0 0 auto; padding: 2px 7px; border: 1px solid var(--canvas-line); border-radius: 999px; color: var(--canvas-muted); font-size: 10px; font-variant-numeric: tabular-nums; }
.canvas-ui__screen-list { display: grid; align-content: start; gap: 6px; min-width: 0; overflow: auto; padding: 8px; }
.canvas-ui__list-item { display: grid; grid-template-columns: 42px minmax(0, 1fr) auto; align-items: center; gap: 7px; min-width: 0; padding: 5px; border: 1px solid transparent; border-radius: 8px; background: var(--canvas-surface-soft); cursor: grab; transition: opacity 200ms ease; }
.canvas-ui__list-item:hover { border-color: var(--canvas-line-strong); background: var(--canvas-surface); }
.canvas-ui__list-item[data-selected="true"] { border-color: var(--canvas-accent); background: var(--canvas-accent-soft); }
.canvas-ui__list-item[data-dragging="true"] { opacity: .48; }
.canvas-ui__list-item[data-drop-target="true"] { border-color: var(--canvas-accent); background: var(--canvas-accent-soft); }
.canvas-ui__list-thumb { display: grid; place-items: center; width: 42px; height: 36px; overflow: hidden; border: 1px solid var(--canvas-line); border-radius: 5px; color: var(--canvas-accent); background: var(--canvas-surface); font-size: 10px; font-weight: 800; }
.canvas-ui__list-thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
.canvas-ui__list-copy { min-width: 0; }
.canvas-ui__list-title { display: block; min-width: 0; color: var(--canvas-text); font-size: 13px; font-weight: 700; }
.canvas-ui__list-meta { display: block; margin-top: 2px; color: var(--canvas-subtle); font-size: 11px; font-variant-numeric: tabular-nums; }
.canvas-ui__list-actions { display: inline-flex; align-items: center; gap: 2px; }
.canvas-ui__drag-handle { width: 44px; height: 44px; padding: 0; border: 1px solid var(--canvas-line); border-radius: 8px; color: var(--canvas-subtle); background: transparent; cursor: pointer; font-size: 15px; line-height: 1; }
.canvas-ui__empty { display: grid; place-content: center; justify-items: center; gap: 8px; padding: 16px; border: 1px dashed var(--canvas-line-strong); border-radius: 11px; color: var(--canvas-muted); background: var(--canvas-panel); text-align: center; }
.canvas-ui__empty strong { color: var(--canvas-text); font-size: 14px; }
.canvas-ui__empty span { max-width: 38ch; font-size: 12px; overflow-wrap: anywhere; }
.canvas-ui__notice { margin: 0; color: var(--canvas-muted); font-size: 12px; overflow-wrap: anywhere; }
.canvas-ui__notice[data-kind="error"] { color: var(--canvas-danger); }
.canvas-ui__notice[data-kind="success"] { color: var(--canvas-success); }
.canvas-ui__live { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
.canvas-ui__stage[data-view="overview"] .canvas-ui__screen { min-height: 228px; }
.canvas-ui__stage[data-view="overview"] .canvas-ui__screen-header, .canvas-ui__stage[data-view="overview"] .canvas-ui__screen-footer { flex-wrap: wrap; }
.canvas-ui__stage[data-view="overview"] .canvas-ui__screen-title, .canvas-ui__stage[data-view="overview"] .canvas-ui__screen-state { font-size: 11px; white-space: normal; }
.canvas-ui__stage[data-view="overview"] .canvas-ui__screen-focus { min-width: 44px; min-height: 44px; font-size: 12px; }
.canvas-ui__stage[data-view="overview"] .canvas-ui__screen-size { font-size: 11px; }
.canvas-ui__stage[data-view="overview"] .canvas-ui__screen-body { min-height: 100px; }
.canvas-ui__stage[data-view="overview"] .canvas-ui__screen { grid-template-rows: auto minmax(100px, 1fr) auto; aspect-ratio: auto; }
.canvas-ui__stage[data-view="overview"] .canvas-ui__screen:only-child { min-height: 308px; }
@media (max-width: 760px) {
  .canvas-ui__workspace { grid-template-columns: minmax(0, 1fr); }
  .canvas-ui__sidebar { max-height: 172px; }
  .canvas-ui__screen-list { grid-template-columns: repeat(auto-fill, minmax(min(100%, 245px), 1fr)); overflow: auto; }
  .canvas-ui__stage { min-height: 0; }
  .canvas-ui__stage[data-view="overview"] { padding: 7px; }
  .canvas-ui__stage[data-view="overview"] .canvas-ui__stage-content { grid-template-columns: repeat(auto-fit, minmax(min(100%, 128px), 1fr)); gap: 7px; }
  .canvas-ui__stage[data-view="focus"] { height: min(72vh, 620px); touch-action: none; }
  .canvas-ui__screen { width: min(100%, 260px); }
  .canvas-ui__screen-focus,
  .canvas-ui__drag-handle { min-width: 44px; min-height: 44px; }
  .canvas-ui__list-item { min-height: 44px; }
  .canvas-ui__button,
  .canvas-ui__select { min-height: 44px; }
  .canvas-ui__toolbar { align-items: flex-start; flex-direction: column; }
  .canvas-ui__tools-left,
  .canvas-ui__tools-right { width: 100%; }
  .canvas-ui__tools-right { justify-content: space-between; }
}
@media (max-width: 430px) {
  .canvas-ui__shell { padding: 10px; }
  .canvas-ui__status { max-width: 35%; padding: 4px; border: 0; background: transparent; }
  .canvas-ui__stage[data-view="focus"] { height: min(68vh, 620px); padding: 12px; }
  .canvas-ui__tools-left,
  .canvas-ui__tools-right { gap: 5px; }
  .canvas-ui__button,
  .canvas-ui__select { min-height: 44px; max-width: 100%; padding-inline: 6px; font-size: 13px; }
  .canvas-ui__toolbar .canvas-ui__tools-right { gap: 3px; }
  .canvas-ui__toolbar .canvas-ui__button--quiet { padding-inline: 3px; }
  .canvas-ui__zoom-value { min-width: 45px; padding-inline: 2px; }
  .canvas-ui__screen { padding: 6px; }
}
@media (max-width: 360px) {
  .canvas-ui .canvas-ui__shortcuts { grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(66px, 1.2fr); }
  .canvas-ui__shortcuts .canvas-ui__button { padding-inline: 3px; font-size: 12px; }
  .canvas-ui__list-item { grid-template-columns: minmax(0, 1fr) auto; }
  .canvas-ui__list-thumb { display: none; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .canvas-ui *, .canvas-ui *::before, .canvas-ui *::after {
    scroll-behavior: auto !important;
    transition: none !important;
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
  }
}
`

const DEFAULT_DEVICE_OPTIONS: readonly CanvasDevice[] = ['none', 'phone', 'tablet', 'desktop']
const DEVICE_LABELS: Readonly<Record<CanvasDevice, string>> = Object.freeze({
  none: '无设备壳',
  phone: '手机',
  tablet: '平板',
  desktop: '桌面',
})

interface CanvasState {
  screens: CanvasScreen[]
  focusedId: string | null
  view: CanvasViewMode
  zoom: number
  fitScale: number
  centerOnRender: boolean
  pan: { x: number; y: number }
  status: string
  notice: string
  noticeKind: 'info' | 'success' | 'error'
  panMode: boolean
  dragId: string | null
  dropId: string | null
  retrying: Set<string>
}

const MAX_PREVIEW_SRCDOC_BYTES = 2 * 1024 * 1024
const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' data:",
  "style-src 'unsafe-inline' data:",
  'img-src data:',
  'font-src data:',
  'media-src data:',
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')
const PREVIEW_CSP_META = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))
const defaultStatus = (screens: readonly CanvasScreen[]): string => {
  if (!screens.length) return '没有可预览的画面'
  if (screens.some((screen) => screen.status === 'loading')) return `正在加载 ${screens.length} 个画面`
  if (screens.some((screen) => screen.status === 'error')) return '部分画面加载失败'
  if (screens.every((screen) => screen.status === 'ready')) return `${screens.length} 个画面已就绪`
  return `${screens.length} 个画面`
}

export function isSafeCanvasPreview(value: unknown): value is CanvasPreviewDocument {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const candidate = value as Partial<CanvasPreviewDocument>
  if (candidate.kind !== 'aicode-preview' || candidate.sanitized !== true) return false
  if (typeof candidate.srcdoc !== 'string' || !candidate.srcdoc.trim() || candidate.srcdoc.length > MAX_PREVIEW_SRCDOC_BYTES) return false
  if (new TextEncoder().encode(candidate.srcdoc).byteLength > MAX_PREVIEW_SRCDOC_BYTES) return false
  const policyMetaCount = candidate.srcdoc.split(PREVIEW_CSP_META).length - 1
  if (policyMetaCount !== 1) return false
  const head = /<head[^>]*>/i.exec(candidate.srcdoc)
  return !!head && candidate.srcdoc.indexOf(PREVIEW_CSP_META) === head.index + head[0].length
}

function safeThumbnailSource(value: unknown): string {
  if (typeof value !== 'string' || value.length > 3 * 1024 * 1024 || !value.startsWith('data:image/')) return ''
  if (!/^(?:png|jpeg|webp);base64,/i.test(value.slice('data:image/'.length))) return ''
  const payload = value.slice(value.indexOf(',') + 1)
  return payload.length % 4 === 0 && /^[a-zA-Z0-9+/]*={0,2}$/.test(payload) ? value : ''
}

function safePngSource(value: unknown): string {
  if (typeof value !== 'string' || value.length > 16 * 1024 * 1024 || !value.startsWith('data:image/png;base64,')) return ''
  const payload = value.slice('data:image/png;base64,'.length)
  if (!payload || payload.length % 4 !== 0 || !/^(?:[a-zA-Z0-9+/]{4})*(?:[a-zA-Z0-9+/]{2}==|[a-zA-Z0-9+/]{3}=)?$/.test(payload)) return ''
  return payload.startsWith('iVBORw0KGgo') ? value : ''
}

function safeScreen(input: CanvasScreen, index: number): CanvasScreen {
  const id = typeof input?.id === 'string' && input.id.trim() ? input.id.trim().slice(0, 160) : `screen-${index + 1}`
  const title = typeof input?.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 240) : `画面 ${index + 1}`
  const width = Number.isInteger(input?.width) ? clamp(input.width, 64, 8000) : 390
  const height = Number.isInteger(input?.height) ? clamp(input.height, 64, 8000) : 844
  const previewInput = input?.preview
  const preview = isSafeCanvasPreview(previewInput) ? {
    kind: 'aicode-preview' as const,
    sanitized: true as const,
    srcdoc: previewInput.srcdoc,
  } : undefined
  const thumbnailUrl = safeThumbnailSource(input?.thumbnailUrl)
  const suppliedStatus = input?.status === 'loading' || input?.status === 'ready' || input?.status === 'error' || input?.status === 'empty' ? input.status : undefined
  const status: CanvasScreenStatus = suppliedStatus === 'ready' && !preview ? 'empty' : suppliedStatus || (preview ? 'ready' : 'empty')
  const device: CanvasDevice = input?.device === 'phone' || input?.device === 'tablet' || input?.device === 'desktop' ? input.device : 'none'
  const error = typeof input?.error === 'string' ? input.error.slice(0, 800) : ''
  return { id, title, width, height, status, error, device, orientation: input?.orientation === 'landscape' ? 'landscape' : 'portrait', ...(preview ? { preview } : {}), ...(thumbnailUrl ? { thumbnailUrl } : {}) }
}

function makeElement<T extends keyof HTMLElementTagNameMap>(doc: Document, tag: T, className = '', text?: string): HTMLElementTagNameMap[T] {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function callbackFrom<K extends keyof NonNullable<CanvasContext['callbacks']>>(context: CanvasContext, name: K): NonNullable<CanvasContext['callbacks']>[K] | undefined {
  return context.callbacks?.[name] ?? context[name] as NonNullable<CanvasContext['callbacks']>[K] | undefined
}

type PreviewKey = string

export function mount(root: HTMLElement, context: CanvasContext = {}): () => void {
  if (!root || typeof root.appendChild !== 'function') throw new TypeError('canvas mount requires a DOM root')
  const doc = root.ownerDocument
  const screensInput = Array.isArray(context.screens) ? context.screens : Array.isArray(context.initialScreens) ? context.initialScreens : []
  const seen = new Set<string>()
  const screens = screensInput.map(safeScreen).filter((screen) => {
    if (seen.has(screen.id)) return false
    seen.add(screen.id)
    return true
  })
  const initialFocus = context.focusedId && screens.some((screen) => screen.id === context.focusedId) ? context.focusedId : screens[0]?.id ?? null
  const state: CanvasState = {
    screens,
    focusedId: initialFocus,
    view: 'overview',
    zoom: Number.isFinite(context.zoom) ? clamp(context.zoom as number, 0.35, 2.5) : 1,
    fitScale: 1,
    centerOnRender: false,
    pan: { x: 0, y: 0 },
    panMode: false,
    status: typeof context.status === 'string' ? context.status.slice(0, 240) : defaultStatus(screens),
    notice: '',
    noticeKind: 'info',
    dragId: null,
    dropId: null,
    retrying: new Set(),
  }
  const configuredDevices = (Array.isArray(context.deviceOptions) ? context.deviceOptions : DEFAULT_DEVICE_OPTIONS)
    .filter((device): device is CanvasDevice => device === 'none' || device === 'phone' || device === 'tablet' || device === 'desktop')
  const deviceOptions = configuredDevices.length ? [...new Set(configuredDevices)] : [...DEFAULT_DEVICE_OPTIONS]
  const container = makeElement(doc, 'section', 'canvas-ui')
  container.setAttribute('aria-label', '多屏设计画布')
  const style = makeElement(doc, 'style')
  style.textContent = CSS
  let disposed = false
  let activePointer: { id: number; x: number; y: number; panX: number; panY: number; moved: boolean } | null = null
  let unsubscribe: (() => void) | null = null
  let unsubscribePreview: (() => void) | null = null
  let suppressClick = false
  const staticPreviews = new Map<string, { key: PreviewKey; source: string }>()
  const previewRequests = new Map<string, { key: PreviewKey; controller: AbortController | null }>()
  const staticPreviewFailures = new Map<string, { key: PreviewKey; message: string }>()
  const pointers = new Map<number, { x: number; y: number }>()
  let pinch: { distance: number; zoom: number; panX: number; panY: number; centerX: number; centerY: number } | null = null
  const iframes = new Map<string, { element: HTMLIFrameElement; srcdoc: string; load: () => void; error: () => void }>()
  const callback = <K extends keyof NonNullable<CanvasContext['callbacks']>>(name: K) => callbackFrom(context, name)

  function routeButton(id: string, label: string, primary = false): HTMLButtonElement {
    const button = makeElement(doc, 'button', `canvas-ui__button${primary ? ' canvas-ui__button--primary' : ''}`, label)
    button.type = 'button'
    button.dataset.canvasFocusControl = `open-${id}`
    button.disabled = context.disabled === true
    button.addEventListener('click', () => { if (!context.disabled) void context.navigate?.(id) })
    return button
  }

  function currentScreen(): CanvasScreen | null {
    return state.screens.find((screen) => screen.id === state.focusedId) ?? null
  }

  function previewKey(screen: CanvasScreen): PreviewKey {
    return `${screen.width}x${screen.height}:${screen.preview?.srcdoc || ''}`
  }

  function cancelPreviewRequest(id: string): void {
    const request = previewRequests.get(id)
    if (!request) return
    try { request.controller?.abort() } catch {}
    previewRequests.delete(id)
  }

  function staticPreviewFor(screen: CanvasScreen): string {
    const key = previewKey(screen)
    let snapshot = ''
    try { snapshot = safePngSource(context.getPreviewSnapshot?.(screen.id)) } catch {}
    if (snapshot) {
      const current = staticPreviews.get(screen.id)
      if (!current || current.key !== key || current.source !== snapshot) staticPreviews.set(screen.id, { key, source: snapshot })
      staticPreviewFailures.delete(screen.id)
      const request = previewRequests.get(screen.id)
      if (request?.key === key) cancelPreviewRequest(screen.id)
      return snapshot
    }
    const cached = staticPreviews.get(screen.id)
    if (cached?.key === key) return cached.source
    if (cached) staticPreviews.delete(screen.id)
    if (staticPreviewFailures.get(screen.id)?.key === key) return ''
    if (typeof context.renderPreviewPng !== 'function' || screen.status === 'error') return ''
    const existing = previewRequests.get(screen.id)
    if (existing?.key === key) return ''
    if (existing) cancelPreviewRequest(screen.id)
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    const request = { key, controller }
    previewRequests.set(screen.id, request)
    Promise.resolve().then(() => {
      if (disposed || controller?.signal.aborted || previewRequests.get(screen.id) !== request) return undefined
      return context.renderPreviewPng?.call(context, screen.id, controller?.signal)
    }).then((value) => {
      if (disposed || controller?.signal.aborted || previewRequests.get(screen.id) !== request) return
      previewRequests.delete(screen.id)
      const source = safePngSource(value)
      const current = state.screens.find((entry) => entry.id === screen.id)
      if (!current || previewKey(current) !== key) return
      if (!source) staticPreviewFailures.set(screen.id, { key, message: '宿主未返回有效 PNG 静态图' })
      else {
        staticPreviews.set(screen.id, { key, source })
        staticPreviewFailures.delete(screen.id)
      }
      render()
    }).catch((error) => {
      if (disposed || controller?.signal.aborted || previewRequests.get(screen.id) !== request) return
      previewRequests.delete(screen.id)
      const current = state.screens.find((entry) => entry.id === screen.id)
      if (!current || previewKey(current) !== key) return
      const message = error instanceof Error ? error.message : String(error || '静态图渲染失败')
      staticPreviewFailures.set(screen.id, { key, message: message.slice(0, 240) })
      render()
    })
    return ''
  }

  function stageTransform(): string {
    return `translate(${state.pan.x}px, ${state.pan.y}px) scale(${state.zoom * state.fitScale})`
  }

  function applySnapshot(snapshot: CanvasSnapshot): void {
    if (!Array.isArray(snapshot?.screens)) return
    const nextIds = new Set<string>()
    const next = snapshot.screens.map(safeScreen).filter((screen) => {
      if (nextIds.has(screen.id)) return false
      nextIds.add(screen.id)
      return true
    })
    state.screens = next
    if (!next.some((screen) => screen.id === state.focusedId)) state.focusedId = next[0]?.id ?? null
    if (!next.length) { state.view = 'overview'; state.panMode = false; state.notice = '' }
    if (snapshot.focusedId && next.some((screen) => screen.id === snapshot.focusedId)) state.focusedId = snapshot.focusedId
    state.status = typeof snapshot.status === 'string' ? snapshot.status.slice(0, 240) : defaultStatus(next)
    render()
  }

  function invoke<T>(handler: ((value: T) => void) | undefined, value: T): void {
    if (!handler) return
    try { handler(value) } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      setNotice(`宿主回调失败：${detail}`, 'error')
      render()
    }
  }

  function notifyChange(): void {
    const payload: CanvasChange = {
      screens: state.screens.map((screen) => ({ ...screen })),
      focusedId: state.focusedId,
      zoom: state.zoom,
      pan: { ...state.pan },
      view: state.view,
    }
    invoke(callback('onChange'), payload)
  }

  function setNotice(message: string, kind: CanvasState['noticeKind'] = 'info'): void {
    state.notice = message
    state.noticeKind = kind
  }

  function handlePreviewMessage(screenId: string, type: string, payload?: Readonly<Record<string, unknown>>): void {
    emitPreviewMessage({ type, screenId, ...(payload ? { payload } : {}) })
    if (type === 'preview:ready') frameStatus(screenId, 'ready')
    else if (type === 'preview:runtime-error' || type === 'preview:resource-error') {
      const message = typeof payload?.message === 'string' ? payload.message.slice(0, 800) : '预览发生错误'
      frameStatus(screenId, 'error', message)
    } else if (type === 'preview:state-change' && typeof payload?.label === 'string') {
      state.status = payload.label.slice(0, 240)
      setNotice(`${state.screens.find((screen) => screen.id === screenId)?.title || '预览'}：${state.status}`)
      render()
    }
  }

  function setFocus(id: string, announce = true): void {
    if (context.disabled) return
    const screen = state.screens.find((entry) => entry.id === id)
    if (!screen) return
    state.focusedId = id
    state.view = 'focus'
    state.centerOnRender = true
    state.pan = { x: 0, y: 0 }
    setNotice(`已选 ${screen.title} · ${screen.width} × ${screen.height}`, 'success')
    if (announce) {
      invoke(callback('onScreenSelect'), screen)
      invoke(context.onSelectPreviewScreen || callback('onSelectPreviewScreen'), id)
    }
    render()
    notifyChange()
  }

  function frameStatus(id: string, nextStatus: CanvasScreenStatus, error = ''): void {
    const index = state.screens.findIndex((screen) => screen.id === id)
    if (index < 0) return
    const screen = state.screens[index]
    if (screen.status === nextStatus && screen.error === error) return
    state.screens[index] = { ...screen, status: nextStatus, error }
    state.status = defaultStatus(state.screens)
    if (nextStatus === 'error') setNotice(`${screen.title} 加载失败${error ? `：${error}` : ''}`, 'error')
    else if (nextStatus === 'ready') setNotice(`${screen.title} 已就绪`, 'success')
    render()
    notifyChange()
  }

  function emitPreviewMessage(message: CanvasPreviewMessage): void {
    invoke(callback('onPreviewMessage'), message)
  }

  function updateScreen(id: string, patch: Partial<Pick<CanvasScreen, 'width' | 'height' | 'device'>>): void {
    if (context.disabled) return
    const index = state.screens.findIndex((screen) => screen.id === id)
    if (index < 0) return
    const current = state.screens[index]
    const width = patch.width === undefined ? current.width : clamp(Math.round(patch.width), 64, 8000)
    const height = patch.height === undefined ? current.height : clamp(Math.round(patch.height), 64, 8000)
    const device = patch.device === undefined ? (current.device || 'none') : patch.device
    state.screens[index] = { ...current, width, height, device }
    if (state.view === 'focus' && id === state.focusedId) state.centerOnRender = true
    invoke(callback('onScreenUpdate'), { id, width, height, device })
    setNotice(`已调整画布：${width} × ${height} · ${DEVICE_LABELS[device]}，不改原网页。`, 'success')
    render()
    notifyChange()
  }

  function zoomTo(value: number): void {
    if (context.disabled) return
    const next = clamp(Math.round(value * 100) / 100, 0.35, 2.5)
    if (Math.abs(next - state.zoom) < 0.001) return
    state.zoom = next
    invoke(callback('onZoomChange'), next)
    render()
    notifyChange()
  }

  function resetView(): void {
    if (context.disabled) return
    const changedZoom = state.zoom !== 1
    state.zoom = 1
    state.pan = { x: 0, y: 0 }
    state.centerOnRender = state.view === 'focus'
    if (changedZoom) invoke(callback('onZoomChange'), 1)
    render()
    notifyChange()
  }

  function reorder(fromId: string, toId: string): void {
    if (context.disabled) return
    const from = state.screens.findIndex((screen) => screen.id === fromId)
    const to = state.screens.findIndex((screen) => screen.id === toId)
    if (from < 0 || to < 0 || from === to) return
    const [screen] = state.screens.splice(from, 1)
    state.screens.splice(to, 0, screen)
    const orderedIds = state.screens.map((entry) => entry.id)
    invoke(callback('onScreenReorder'), orderedIds)
    setNotice(`画面顺序已更新：${orderedIds.length} 个画面`, 'success')
    render()
    notifyChange()
  }

  function setView(view: CanvasViewMode): void {
    if (context.disabled) return
    if (view === 'focus' && !state.focusedId && state.screens[0]) state.focusedId = state.screens[0].id
    state.view = view
    state.centerOnRender = view === 'focus'
    state.pan = { x: 0, y: 0 }
    setNotice(view === 'focus' ? `单屏聚焦：${currentScreen()?.title ?? ''}` : `多屏总览：${state.screens.length} 个画面`)
    render()
    notifyChange()
  }

  function screenShell(screen: CanvasScreen, focused: boolean, livePreview: boolean): HTMLElement {
    const frame = makeElement(doc, 'article', 'canvas-ui__screen')
    frame.dataset.screenId = screen.id
    frame.dataset.device = screen.device || 'none'
    frame.dataset.selected = String(focused)
    frame.setAttribute('aria-label', `${screen.title}，${screen.width} × ${screen.height}，${screen.status || 'empty'}`)
    frame.style.setProperty('--screen-width', `${screen.width}px`)
    frame.style.setProperty('--screen-height', `${screen.height}px`)
    const header = makeElement(doc, 'div', 'canvas-ui__screen-header')
    header.append(makeElement(doc, 'span', 'canvas-ui__screen-title', screen.title), makeElement(doc, 'span', 'canvas-ui__screen-size', `${screen.width} × ${screen.height}`))
    const body = makeElement(doc, 'div', 'canvas-ui__screen-body')
    const speaker = makeElement(doc, 'span', 'canvas-ui__device-speaker')
    speaker.setAttribute('aria-hidden', 'true')
    body.append(speaker)
    const staticImage = livePreview ? staticPreviewFor(screen) : ''
    const showPreview = livePreview && screen.preview && screen.status !== 'error' && screen.status !== 'empty'
    if (staticImage) {
      const image = makeElement(doc, 'img', 'canvas-ui__snapshot')
      image.alt = `${screen.title} 静态预览，不可交互`
      image.draggable = false
      image.src = staticImage
      body.append(image)
    } else if (showPreview && screen.preview) {
      let record = iframes.get(screen.id)
      if (!record || record.srcdoc !== screen.preview.srcdoc) {
        if (record) {
          record.element.removeEventListener('load', record.load)
          record.element.removeEventListener('error', record.error)
          record.element.removeAttribute('srcdoc')
        }
        const frameElement = doc.createElement('iframe')
        frameElement.className = 'canvas-ui__screen-iframe'
        frameElement.title = `${screen.title} 安全预览`
        frameElement.loading = focused ? 'eager' : 'lazy'
        frameElement.referrerPolicy = 'no-referrer'
        frameElement.setAttribute('sandbox', 'allow-scripts')
        frameElement.srcdoc = screen.preview.srcdoc
        const handleLoad = () => {
          if (disposed) return
          handlePreviewMessage(screen.id, 'preview:ready')
        }
        const handleError = () => {
          if (disposed) return
          handlePreviewMessage(screen.id, 'preview:resource-error', { message: '预览页面无法加载' })
        }
        frameElement.addEventListener('load', handleLoad)
        frameElement.addEventListener('error', handleError)
        record = { element: frameElement, srcdoc: screen.preview.srcdoc, load: handleLoad, error: handleError }
        iframes.set(screen.id, record)
      }
      record.element.title = `${screen.title} 安全预览`
      record.element.loading = focused ? 'eager' : 'lazy'
      body.append(record.element)
    } else {
      const message = makeElement(doc, 'div', 'canvas-ui__screen-message')
      const title = screen.status === 'loading' ? '正在加载画面' : screen.status === 'error' ? '画面加载失败' : screen.preview && !livePreview ? '聚焦后加载实时预览' : '等待预览内容'
      const detail = screen.error || (screen.status === 'loading' ? '正在准备页面…' : screen.status === 'error' ? '请重试或重新打开页面。' : screen.preview && !livePreview ? '点下方按钮查看。' : '请在项目中打开网页。')
      message.append(makeElement(doc, 'strong', '', title), makeElement(doc, 'span', '', detail))
      message.setAttribute('role', screen.status === 'error' ? 'alert' : 'status')
      body.append(message)
    }
    const footer = makeElement(doc, 'div', 'canvas-ui__screen-footer')
    const status = screen.status || 'empty'
    const statusLabel = staticImage ? '静态图 · 仅查看' : status === 'ready' ? '已就绪' : status === 'loading' ? '加载中' : status === 'error' ? '加载失败' : '等待预览'
    const stateNode = makeElement(doc, 'span', 'canvas-ui__screen-state', statusLabel)
    stateNode.dataset.status = status
    stateNode.setAttribute('aria-label', `${screen.title}状态：${statusLabel}`)
    const focusButton = makeElement(doc, 'button', 'canvas-ui__screen-focus', '查看')
    focusButton.type = 'button'
    focusButton.dataset.canvasFocusControl = `screen-focus:${screen.id}`
    focusButton.disabled = context.disabled === true
    focusButton.setAttribute('aria-pressed', String(focused))
    focusButton.setAttribute('aria-label', `${focused ? '当前聚焦' : '聚焦'}${screen.title}`)
    focusButton.addEventListener('click', (event) => { event.stopPropagation(); setFocus(screen.id) })
    footer.append(stateNode)
    if (state.view === 'overview') footer.append(focusButton)
    frame.append(header, body, footer)
    frame.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('button, iframe')) return
      setFocus(screen.id)
    })
    return frame
  }

  function listItem(screen: CanvasScreen, index: number): HTMLElement {
    const item = makeElement(doc, 'div', 'canvas-ui__list-item')
    item.dataset.screenId = screen.id
    item.dataset.canvasFocusScreen = screen.id
    item.dataset.selected = String(screen.id === state.focusedId)
    item.setAttribute('draggable', context.disabled === true ? 'false' : 'true')
    item.setAttribute('role', 'listitem')
    item.setAttribute('aria-current', String(screen.id === state.focusedId))
    item.setAttribute('tabindex', '0')
    item.setAttribute('aria-label', `${screen.title}，第 ${index + 1} 个画面，按 Enter 聚焦，使用 Alt 加方向键排序`)
    const thumb = makeElement(doc, 'div', 'canvas-ui__list-thumb')
    thumb.setAttribute('aria-hidden', 'true')
    const thumbSource = safeThumbnailSource(screen.thumbnailUrl) || staticPreviewFor(screen)
    if (thumbSource) {
      const image = doc.createElement('img')
      image.src = thumbSource
      image.alt = ''
      image.loading = 'lazy'
      image.addEventListener('error', () => {
        image.remove()
        thumb.textContent = `${screen.width}×${screen.height}`
      }, { once: true })
      thumb.append(image)
    } else thumb.textContent = `${screen.width}×${screen.height}`
    const copy = makeElement(doc, 'span', 'canvas-ui__list-copy')
    copy.append(makeElement(doc, 'span', 'canvas-ui__list-title', screen.title), makeElement(doc, 'span', 'canvas-ui__list-meta', `${screen.width} × ${screen.height} · ${DEVICE_LABELS[screen.device || 'none']}`))
    const actions = makeElement(doc, 'span', 'canvas-ui__list-actions')
    const moveUp = makeElement(doc, 'button', 'canvas-ui__drag-handle', '↑')
    moveUp.type = 'button'
    moveUp.dataset.canvasFocusControl = `move-up:${screen.id}`
    moveUp.disabled = context.disabled === true || index === 0
    moveUp.setAttribute('aria-label', `将${screen.title}上移`)
    moveUp.addEventListener('click', (event) => { event.stopPropagation(); reorder(screen.id, state.screens[index - 1]?.id || screen.id) })
    const moveDown = makeElement(doc, 'button', 'canvas-ui__drag-handle', '↓')
    moveDown.type = 'button'
    moveDown.dataset.canvasFocusControl = `move-down:${screen.id}`
    moveDown.disabled = context.disabled === true || index === state.screens.length - 1
    moveDown.setAttribute('aria-label', `将${screen.title}下移`)
    moveDown.addEventListener('click', (event) => { event.stopPropagation(); reorder(screen.id, state.screens[index + 1]?.id || screen.id) })
    actions.append(moveUp, moveDown)
    item.append(thumb, copy, actions)
    item.addEventListener('click', () => setFocus(screen.id))
    item.addEventListener('keydown', (event) => {
      if (event.target !== item) return
      const keyEvent = event as KeyboardEvent
      if (keyEvent.key === 'Enter' || keyEvent.key === ' ') {
        keyEvent.preventDefault()
        setFocus(screen.id)
      } else if (keyEvent.altKey && (keyEvent.key === 'ArrowUp' || keyEvent.key === 'ArrowDown')) {
        keyEvent.preventDefault()
        const targetIndex = clamp(index + (keyEvent.key === 'ArrowUp' ? -1 : 1), 0, state.screens.length - 1)
        reorder(screen.id, state.screens[targetIndex]?.id || screen.id)
        const target = Array.from(container.querySelectorAll<HTMLElement>('.canvas-ui__list-item')).find((node) => node.dataset.screenId === screen.id)
        target?.focus()
      }
    })
    item.addEventListener('dragstart', (event) => {
      if (context.disabled) { event.preventDefault(); return }
      state.dragId = screen.id
      item.dataset.dragging = 'true'
      event.dataTransfer?.setData('text/plain', screen.id)
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
    })
    item.addEventListener('dragover', (event) => {
      if (!state.dragId || state.dragId === screen.id) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
      state.dropId = screen.id
      item.dataset.dropTarget = 'true'
    })
    item.addEventListener('dragleave', () => {
      if (state.dropId === screen.id) state.dropId = null
      delete item.dataset.dropTarget
    })
    item.addEventListener('drop', (event) => {
      event.preventDefault()
      const from = state.dragId || event.dataTransfer?.getData('text/plain') || ''
      state.dragId = null
      state.dropId = null
      if (from) {
        reorder(from, screen.id)
        const target = Array.from(container.querySelectorAll<HTMLElement>('.canvas-ui__list-item')).find((node) => node.dataset.screenId === from)
        target?.focus()
      }
    })
    item.addEventListener('dragend', () => {
      state.dragId = null
      state.dropId = null
      delete item.dataset.dragging
      delete item.dataset.dropTarget
    })
    return item
  }

  function render(): void {
    if (disposed) return
    const activeElement = doc.activeElement as HTMLElement | null
    const focusedScreenId = activeElement?.dataset?.canvasFocusScreen || ''
    const focusedControl = activeElement?.dataset?.canvasFocusControl || ''
    const activePreviewIds = new Set(state.view === 'focus' ? (state.focusedId ? [state.focusedId] : []) : state.screens.slice(0, 3).map((screen) => screen.id))
    for (const [id, request] of previewRequests) {
      const current = state.screens.find((screen) => screen.id === id)
      if (!current || previewKey(current) !== request.key) cancelPreviewRequest(id)
    }
    for (const [id, cached] of staticPreviews) {
      const current = state.screens.find((screen) => screen.id === id)
      if (!current || previewKey(current) !== cached.key) staticPreviews.delete(id)
    }
    for (const [id, failure] of staticPreviewFailures) {
      const current = state.screens.find((screen) => screen.id === id)
      if (!current || previewKey(current) !== failure.key) staticPreviewFailures.delete(id)
    }
    for (const [id, record] of iframes) {
      const current = state.screens.find((screen) => screen.id === id)
      if (activePreviewIds.has(id) && current?.preview?.srcdoc === record.srcdoc && current.status !== 'error' && current.status !== 'empty') continue
      record.element.removeEventListener('load', record.load)
      record.element.removeEventListener('error', record.error)
      record.element.removeAttribute('srcdoc')
      iframes.delete(id)
    }
    const shell = makeElement(doc, 'div', 'canvas-ui__shell')
    const header = makeElement(doc, 'header', 'canvas-ui__header')
    const heading = makeElement(doc, 'label', 'canvas-ui__heading', '选屏')
    const picker = makeElement(doc, 'select', 'canvas-ui__select')
    picker.dataset.canvasFocusControl = 'select-screen'
    picker.setAttribute('aria-label', '选择要编辑的画面')
    picker.disabled = context.disabled === true
    state.screens.forEach((screen, index) => {
      const option = makeElement(doc, 'option', '', `${index + 1}. ${screen.title}`)
      option.value = screen.id
      option.selected = screen.id === state.focusedId
      picker.append(option)
    })
    picker.addEventListener('change', () => setFocus(picker.value))
    heading.append(picker)
    const status = makeElement(doc, 'span', 'canvas-ui__status', state.status || defaultStatus(state.screens))
    status.dataset.kind = state.screens.some((screen) => screen.status === 'error') ? 'error' : state.screens.some((screen) => screen.status === 'loading') ? 'loading' : state.screens.length && state.screens.every((screen) => screen.status === 'ready') ? 'ready' : 'idle'
    status.setAttribute('role', 'status')
    status.setAttribute('aria-live', 'polite')
    header.append(heading, status)

    const toolbar = makeElement(doc, 'div', 'canvas-ui__toolbar')
    const leftTools = makeElement(doc, 'div', 'canvas-ui__tools-left')
    leftTools.setAttribute('role', 'group')
    leftTools.setAttribute('aria-label', '视图')
    const overviewButton = makeElement(doc, 'button', 'canvas-ui__button', '多屏总览')
    overviewButton.type = 'button'
    overviewButton.dataset.canvasFocusControl = 'overview'
    overviewButton.disabled = context.disabled === true || !state.screens.length
    overviewButton.setAttribute('aria-pressed', String(state.view === 'overview'))
    overviewButton.addEventListener('click', () => setView('overview'))
    const focusButton = makeElement(doc, 'button', 'canvas-ui__button', '单屏聚焦')
    focusButton.type = 'button'
    focusButton.dataset.canvasFocusControl = 'focus-view'
    focusButton.disabled = context.disabled === true || !state.screens.length
    focusButton.setAttribute('aria-pressed', String(state.view === 'focus'))
    focusButton.addEventListener('click', () => setView('focus'))
    leftTools.append(overviewButton, focusButton)

    const rightTools = makeElement(doc, 'div', 'canvas-ui__tools-right')
    const panMode = makeElement(doc, 'button', 'canvas-ui__button canvas-ui__button--quiet', state.panMode ? '退出平移' : '平移画布')
    panMode.type = 'button'
    panMode.dataset.canvasFocusControl = 'pan-mode'
    panMode.disabled = context.disabled === true || !state.screens.length
    panMode.setAttribute('aria-pressed', String(state.panMode))
    panMode.setAttribute('aria-label', state.panMode ? '退出平移模式' : '进入平移模式，拖动画面改变位置')
    panMode.addEventListener('click', () => { state.panMode = !state.panMode; state.notice = ''; render() })
    rightTools.setAttribute('role', 'group')
    rightTools.setAttribute('aria-label', '缩放与平移')
    const zoomOut = makeElement(doc, 'button', 'canvas-ui__button canvas-ui__button--quiet', '−')
    zoomOut.type = 'button'
    zoomOut.dataset.canvasFocusControl = 'zoom-out'
    zoomOut.disabled = context.disabled === true || state.zoom <= 0.35
    zoomOut.setAttribute('aria-label', '缩小画布')
    zoomOut.addEventListener('click', () => zoomTo(state.zoom - 0.1))
    const zoomValue = makeElement(doc, 'span', 'canvas-ui__zoom-value', `${Math.round(state.zoom * 100)}%`)
    zoomValue.setAttribute('aria-label', `当前缩放 ${Math.round(state.zoom * 100)}%`)
    const zoomIn = makeElement(doc, 'button', 'canvas-ui__button canvas-ui__button--quiet', '+')
    zoomIn.type = 'button'
    zoomIn.dataset.canvasFocusControl = 'zoom-in'
    zoomIn.disabled = context.disabled === true || state.zoom >= 2.5
    zoomIn.setAttribute('aria-label', '放大画布')
    zoomIn.addEventListener('click', () => zoomTo(state.zoom + 0.1))
    const reset = makeElement(doc, 'button', 'canvas-ui__button canvas-ui__button--quiet', '重置')
    reset.setAttribute('aria-label', '重置视图')
    reset.type = 'button'
    reset.dataset.canvasFocusControl = 'reset-view'
    reset.disabled = context.disabled === true || (state.zoom === 1 && state.pan.x === 0 && state.pan.y === 0)
    reset.addEventListener('click', resetView)
    rightTools.append(zoomOut, zoomValue, zoomIn, panMode, reset)
    toolbar.append(leftTools, rightTools)

    const workspace = makeElement(doc, 'div', 'canvas-ui__workspace')
    const stage = makeElement(doc, 'div', 'canvas-ui__stage')
    stage.dataset.view = state.view
    stage.dataset.panning = 'false'
    stage.dataset.panMode = String(state.panMode)
    stage.setAttribute('role', 'region')
    stage.setAttribute('aria-label', state.view === 'focus' ? `单屏聚焦预览：${currentScreen()?.title || '未选择画面'}` : `多屏画布总览：${state.screens.length} 个画面`)
    stage.tabIndex = 0
    const stageContent = makeElement(doc, 'div', 'canvas-ui__stage-content')
    stageContent.style.transform = stageTransform()
    stageContent.style.transformOrigin = 'center center'
    stageContent.style.setProperty('--canvas-zoom', String(state.zoom))
    const visibleScreens = state.view === 'focus' ? state.screens.filter((screen) => screen.id === state.focusedId) : state.screens
    if (!visibleScreens.length) {
      const empty = makeElement(doc, 'div', 'canvas-ui__empty')
      empty.setAttribute('role', 'status')
      const canOpen = typeof context.navigate === 'function' && typeof context.workspace === 'string' && context.workspace.trim() && typeof context.contextKey === 'string' && context.contextKey.trim()
      empty.append(makeElement(doc, 'strong', '', '还没有可编辑的画面'), makeElement(doc, 'span', '', canOpen ? '打开一个网页，再选择画面改字或调色。' : '请先进入项目，打开要编辑的网页。'))
      if (canOpen) empty.append(routeButton('project', '打开项目', true))
      if (state.status && state.status !== defaultStatus([])) empty.append(makeElement(doc, 'span', '', state.status))
      if (state.notice) empty.append(makeElement(doc, 'span', '', state.notice))
      shell.append(empty)
      container.replaceChildren(style, shell)
      container.dataset.view = state.view
      return
    }
    visibleScreens.forEach((screen) => stageContent.append(screenShell(screen, screen.id === state.focusedId, activePreviewIds.has(screen.id))))
    stage.append(stageContent)
    stage.addEventListener('pointerdown', (event) => {
      if (context.disabled || event.button !== 0 || (event.target as HTMLElement).closest('button') || (!state.panMode && (event.target as HTMLElement).closest('iframe, .canvas-ui__screen'))) return
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      stage.setPointerCapture(event.pointerId)
      stage.dataset.panning = 'true'
      if (pointers.size >= 2) {
        const [first, second] = Array.from(pointers.values()).slice(0, 2)
        const dx = second.x - first.x
        const dy = second.y - first.y
        pinch = {
          distance: Math.max(1, Math.hypot(dx, dy)),
          zoom: state.zoom,
          panX: state.pan.x,
          panY: state.pan.y,
          centerX: (first.x + second.x) / 2,
          centerY: (first.y + second.y) / 2,
        }
        activePointer = null
      } else {
        activePointer = { id: event.pointerId, x: event.clientX, y: event.clientY, panX: state.pan.x, panY: state.pan.y, moved: false }
      }
    })
    stage.addEventListener('pointermove', (event) => {
      const tracked = pointers.get(event.pointerId)
      if (!tracked) return
      tracked.x = event.clientX
      tracked.y = event.clientY
      if (pinch && pointers.size >= 2) {
        const [first, second] = Array.from(pointers.values()).slice(0, 2)
        const dx = second.x - first.x
        const dy = second.y - first.y
        const centerX = (first.x + second.x) / 2
        const centerY = (first.y + second.y) / 2
        state.zoom = clamp(Math.round(pinch.zoom * Math.hypot(dx, dy) / pinch.distance * 100) / 100, 0.35, 2.5)
        state.pan = { x: pinch.panX + centerX - pinch.centerX, y: pinch.panY + centerY - pinch.centerY }
        stageContent.style.transform = stageTransform()
        return
      }
      if (!activePointer || activePointer.id !== event.pointerId) return
      const offsetX = event.clientX - activePointer.x
      const offsetY = event.clientY - activePointer.y
      if (Math.abs(offsetX) + Math.abs(offsetY) > 2) activePointer.moved = true
      state.pan = { x: activePointer.panX + offsetX, y: activePointer.panY + offsetY }
      stageContent.style.transform = stageTransform()
    })
    const finishPan = (event: PointerEvent) => {
      if (!pointers.has(event.pointerId)) return
      pointers.delete(event.pointerId)
      if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
      if (pinch) {
        if (pointers.size < 2) {
          pinch = null
          activePointer = null
          stage.dataset.panning = 'false'
          invoke(callback('onZoomChange'), state.zoom)
          render()
          notifyChange()
        }
        return
      }
      if (!activePointer || activePointer.id !== event.pointerId) return
      stage.dataset.panning = 'false'
      if (activePointer.moved) {
        suppressClick = true
        notifyChange()
      }
      activePointer = null
    }
    stage.addEventListener('pointerup', finishPan)
    stage.addEventListener('pointercancel', finishPan)
    stage.addEventListener('click', (event) => {
      if (!suppressClick) return
      event.preventDefault()
      event.stopPropagation()
      suppressClick = false
    }, true)
    stage.addEventListener('wheel', (event) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      zoomTo(state.zoom + (event.deltaY < 0 ? 0.08 : -0.08))
    }, { passive: false })
    stage.addEventListener('keydown', (event) => {
      if (context.disabled) return
      if (event.key === 'Escape') {
        event.preventDefault()
        setView('overview')
        return
      }
      if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomTo(state.zoom + 0.1); return }
      if (event.key === '-') { event.preventDefault(); zoomTo(state.zoom - 0.1); return }
      if (event.key === '0') { event.preventDefault(); resetView(); return }
      if (!event.key.startsWith('Arrow')) return
      if (event.altKey && state.view === 'overview' && state.focusedId) {
        event.preventDefault()
        const at = state.screens.findIndex((screen) => screen.id === state.focusedId)
        const next = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? at + 1 : at - 1
        if (state.screens[next]) reorder(state.focusedId, state.screens[next].id)
        return
      }
      if (state.view === 'focus') {
        event.preventDefault()
        const order = state.screens.map((screen) => screen.id)
        const at = order.indexOf(state.focusedId || '')
        const next = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? at + 1 : at - 1
        if (order[next]) setFocus(order[next])
      }
    })

    const sidebar = makeElement(doc, 'aside', 'canvas-ui__sidebar')
    sidebar.setAttribute('aria-label', '画面列表与排序')
    const sidebarHeading = makeElement(doc, 'div', 'canvas-ui__sidebar-heading')
    sidebarHeading.append(makeElement(doc, 'h2', '', '画面顺序'), makeElement(doc, 'span', 'canvas-ui__count', `${state.screens.length} 屏`))
    const screenList = makeElement(doc, 'div', 'canvas-ui__screen-list')
    screenList.setAttribute('role', 'list')
    state.screens.forEach((screen, index) => screenList.append(listItem(screen, index)))
    sidebar.append(sidebarHeading, screenList)
    workspace.append(stage, sidebar)

    const controls = makeElement(doc, 'section', 'canvas-ui__properties')
    controls.setAttribute('aria-label', '当前画面属性')
    const controlsLeft = makeElement(doc, 'div', 'canvas-ui__tools-left')
    const active = currentScreen()
    if (active) {
      controls.append(makeElement(doc, 'h2', '', `调整画幅 · ${active.title}`))
      const sizePresets = makeElement(doc, 'select', 'canvas-ui__select')
      sizePresets.setAttribute('aria-label', '画幅预设')
      sizePresets.dataset.canvasFocusControl = 'size-preset'
      sizePresets.disabled = context.disabled === true
      const presets = [`${active.width}x${active.height}`, '390x844', '375x812', '820x1180', '1280x800', '1920x1080']
      for (const preset of [...new Set(presets)]) {
        const option = makeElement(doc, 'option', '', preset.replace('x', ' × '))
        option.value = preset
        option.selected = preset === `${active.width}x${active.height}`
        sizePresets.append(option)
      }
      sizePresets.addEventListener('change', () => {
        const [width, height] = sizePresets.value.split('x').map(Number)
        if (Number.isFinite(width) && Number.isFinite(height)) updateScreen(active.id, { width, height })
      })
      const sizeInput = makeElement(doc, 'input', 'canvas-ui__select')
      sizeInput.type = 'text'
      sizeInput.inputMode = 'text'
      sizeInput.value = `${active.width} × ${active.height}`
      sizeInput.setAttribute('aria-label', '自定义画幅宽度和高度，格式为宽 × 高')
      sizeInput.dataset.canvasFocusControl = 'custom-size'
      sizeInput.setAttribute('placeholder', '宽 × 高')
      sizeInput.disabled = context.disabled === true
      const applySize = () => {
        const match = /^(\d{2,5})\s*[x×,]\s*(\d{2,5})$/i.exec(sizeInput.value.trim())
        if (!match) {
          sizeInput.value = `${active.width} × ${active.height}`
          setNotice('画幅格式无效，请输入例如 390 × 844', 'error')
          render()
          return
        }
        updateScreen(active.id, { width: Number(match[1]), height: Number(match[2]) })
      }
      sizeInput.addEventListener('change', applySize)
      sizeInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); applySize() } })
      const sizeApply = makeElement(doc, 'button', 'canvas-ui__button canvas-ui__button--primary', '应用画幅')
      sizeApply.type = 'button'
      sizeApply.dataset.canvasFocusControl = 'apply-size'
      sizeApply.disabled = context.disabled === true
      sizeApply.addEventListener('click', applySize)
      const deviceSelect = makeElement(doc, 'select', 'canvas-ui__select')
      deviceSelect.setAttribute('aria-label', '设备外壳')
      deviceSelect.dataset.canvasFocusControl = 'device-shell'
      deviceSelect.disabled = context.disabled === true
      deviceOptions.forEach((device) => {
        const option = makeElement(doc, 'option', '', DEVICE_LABELS[device])
        option.value = device
        option.selected = (active.device || 'none') === device
        deviceSelect.append(option)
      })
      deviceSelect.addEventListener('change', () => updateScreen(active.id, { device: deviceSelect.value as CanvasDevice }))
      for (const [label, field] of [['常用尺寸', sizePresets], ['设备外框', deviceSelect], ['自定义宽 × 高', sizeInput]] as const) {
        const fieldLabel = makeElement(doc, 'label', '', label)
        fieldLabel.append(field)
        controlsLeft.append(fieldLabel)
      }
      controlsLeft.append(sizeApply)
    } else {
      controlsLeft.append(makeElement(doc, 'span', 'canvas-ui__group-label', '等待选择可调整的画面'))
    }
    const controlsRight = makeElement(doc, 'div', 'canvas-ui__tools-right')
    if (active?.status === 'error') {
      const retry = makeElement(doc, 'button', 'canvas-ui__button canvas-ui__button--primary', state.retrying.has(active.id) ? '重试中…' : '重试当前画面')
      retry.type = 'button'
      retry.dataset.canvasFocusControl = 'retry-screen'
      retry.disabled = context.disabled === true || state.retrying.has(active.id) || !callback('onRetry')
      retry.setAttribute('aria-label', `重试${active.title}`)
      retry.addEventListener('click', async () => {
        const retryCallback = callback('onRetry')
        if (!retryCallback || state.retrying.has(active.id)) return
        state.retrying.add(active.id)
        setNotice(`正在重试 ${active.title}`, 'info')
        render()
        try {
          const response = await retryCallback(active)
          if (disposed) return
          if (response) {
            const index = state.screens.findIndex((screen) => screen.id === active.id)
            if (index >= 0) state.screens[index] = safeScreen({ ...state.screens[index], ...response, id: active.id }, index)
          } else frameStatus(active.id, 'loading')
          state.status = defaultStatus(state.screens)
          setNotice(`${active.title} 重试请求已发送`, 'success')
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          frameStatus(active.id, 'error', message)
          setNotice(`重试失败：${message}`, 'error')
        } finally {
          state.retrying.delete(active.id)
          render()
        }
      })
      controlsRight.append(retry)
      if (!callback('onRetry')) controlsRight.append(makeElement(doc, 'span', 'canvas-ui__notice', '请在项目中重新打开此页。'))
    }
    controls.append(controlsLeft, controlsRight)
    const notice = makeElement(doc, 'p', 'canvas-ui__notice', state.notice)
    notice.dataset.kind = state.noticeKind
    notice.setAttribute('role', state.noticeKind === 'error' ? 'alert' : 'status')
    const live = makeElement(doc, 'span', 'canvas-ui__live', state.notice || state.status)
    live.setAttribute('aria-live', state.noticeKind === 'error' ? 'assertive' : 'polite')
    shell.append(header)
    if (typeof context.navigate === 'function') {
      const shortcuts = makeElement(doc, 'div', 'canvas-ui__shortcuts')
      shortcuts.setAttribute('role', 'group')
      shortcuts.setAttribute('aria-label', '编辑当前画面')
      shortcuts.append(routeButton('element-edit', '改文字', true), routeButton('design-system', '调配色'), routeButton('frames', '选画框'), routeButton('page-settings', '页面设置'))
      shell.append(shortcuts)
    }
    if (!state.notice) notice.textContent = context.disabled ? '当前只能查看，不能调整画布。' : state.panMode ? '拖动或双指缩放，退出平移后可操作预览。' : '点画面查看单屏；开启平移后可双指缩放。'
    shell.append(toolbar, notice, workspace, controls, live)
    container.replaceChildren(style, shell)
    container.dataset.view = state.view
    const activeScreen = state.view === 'focus' ? currentScreen() : null
    if (activeScreen) {
      const frameWidth = activeScreen.width + 20
      const frameHeight = activeScreen.height + 48
      const stageBoxWidth = Math.max(120, stage.clientWidth - 52)
      const stageBoxHeight = Math.max(120, stage.clientHeight - 52)
      state.fitScale = Math.min(1, stageBoxWidth / frameWidth, stageBoxHeight / frameHeight)
      stageContent.style.width = `${frameWidth}px`
      stageContent.style.height = `${frameHeight}px`
    } else {
      state.fitScale = 1
      stageContent.style.width = ''
      stageContent.style.height = ''
    }
    stageContent.style.transform = stageTransform()
    if (activeScreen && state.centerOnRender) {
      const stageRect = stage.getBoundingClientRect()
      const contentRect = stageContent.getBoundingClientRect()
      state.pan = {
        x: state.pan.x + stageRect.left + stageRect.width / 2 - contentRect.left - contentRect.width / 2,
        y: state.pan.y + stageRect.top + stageRect.height / 2 - contentRect.top - contentRect.height / 2,
      }
      state.centerOnRender = false
      stageContent.style.transform = stageTransform()
    }
    if (focusedScreenId) {
      const focusTarget = Array.from(container.querySelectorAll<HTMLElement>('[data-canvas-focus-screen]')).find((node) => node.dataset.canvasFocusScreen === focusedScreenId)
      focusTarget?.focus()
    } else if (focusedControl) {
      const focusTarget = Array.from(container.querySelectorAll<HTMLElement>('[data-canvas-focus-control]')).find((node) => node.dataset.canvasFocusControl === focusedControl)
      focusTarget?.focus()
    }
  }

  container.addEventListener('keydown', (event) => {
    const keyEvent = event as KeyboardEvent
    if (keyEvent.key === 'Escape' && state.view === 'focus') setView('overview')
  })
  root.append(container)
  render()
  const releaseBack = context.registerSystemBackHandler?.(() => {
    if (disposed || context.disabled) return false
    if (state.panMode) { state.panMode = false; render(); return true }
    if (state.view !== 'focus') return false
    setView('overview')
    return true
  })
  const subscribePreview = callback('subscribePreviewMessages')
  if (subscribePreview) {
    try {
      const stop = subscribePreview((message) => {
        if (disposed || !message || typeof message.screenId !== 'string' || typeof message.type !== 'string') return
        handlePreviewMessage(message.screenId, message.type, message.payload)
      })
      if (typeof stop === 'function') unsubscribePreview = stop
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      setNotice(`订阅预览消息失败：${detail}`, 'error')
      render()
    }
  }
  const subscribe = callback('subscribe')
  if (subscribe) {
    try {
      const stop = subscribe(applySnapshot)
      if (typeof stop === 'function') unsubscribe = stop
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      setNotice(`订阅画面更新失败：${detail}`, 'error')
      render()
    }
  }

  return () => {
    if (disposed) return
    disposed = true
    if (typeof releaseBack === 'function') releaseBack()
    try { unsubscribe?.() } catch {}
    try { unsubscribePreview?.() } catch {}
    for (const id of previewRequests.keys()) cancelPreviewRequest(id)
    staticPreviews.clear()
    staticPreviewFailures.clear()
    for (const record of iframes.values()) {
      record.element.removeEventListener('load', record.load)
      record.element.removeEventListener('error', record.error)
      record.element.removeAttribute('srcdoc')
    }
    iframes.clear()
    container.remove()
  }
}

export default mount
