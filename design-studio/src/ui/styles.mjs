export const UI_STYLES = `
.ui-shell {
  --ui-bg: var(--bg, var(--background, #121416));
  --ui-raised: var(--surface-muted, var(--bg-raised, #181a1d));
  --ui-surface: var(--surface, var(--surface-container-low, #202326));
  --ui-line: var(--line, var(--outline-variant, #39424a));
  --ui-line-strong: var(--line-strong, var(--outline, #7c899a));
  --ui-text: var(--text, var(--foreground, #eff2f5));
  --ui-muted: var(--text-muted, var(--muted-foreground, #bbc4d0));
  --ui-accent: var(--accent, var(--primary, #8cb8ff));
  --ui-accent-soft: var(--accent-soft, #233953);
  --ui-on-accent: var(--on-accent, #101820);
  --ui-danger: var(--danger, #ff939d);
  --ui-danger-soft: var(--danger-soft, #43252c);
  --ui-success: var(--success, #72d6a0);
  --ui-warning: var(--warning, #f6c66f);
  --ui-radius: var(--ds-corner, 10px);
  --ui-title: var(--ds-title, 16px);
  --ui-body: var(--ds-body, 13px);
  --ui-caption: var(--ds-caption, 12px);
  --ui-gap: var(--ds-gap, 8px);
  --ui-pad: var(--ds-pad, 12px);
  --ui-control: var(--ds-control, 44px);
  --ui-bottom-space: calc(64px + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 100vh;
  min-height: 100dvh;
  -webkit-text-size-adjust: 100%;
  text-size-adjust: 100%;
  color: var(--ui-text);
  background: var(--ui-bg);
  font: 400 var(--ui-body)/1.45 var(--font, ui-sans-serif, system-ui, "PingFang SC", "Microsoft YaHei", sans-serif);
}
.ui-shell *, .ui-shell *::before, .ui-shell *::after { box-sizing: border-box; }
:where(.ui-shell) button { color: inherit; font: inherit; }
.ui-shell button:focus-visible, .ui-shell a:focus-visible {
  outline: 2px solid var(--ui-accent);
  outline-offset: 2px;
}
.ui-shell button:disabled { cursor: not-allowed; opacity: .58; }
.ui-header {
  position: sticky;
  z-index: 20;
  top: 0;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--ui-gap);
  min-width: 0;
  padding: max(4px, env(safe-area-inset-top)) max(var(--ui-pad), env(safe-area-inset-right)) 4px max(var(--ui-pad), env(safe-area-inset-left));
  border-bottom: 1px solid var(--ui-line);
  background: var(--ui-surface);
}
.ui-shell[data-view="home"] .ui-header { grid-template-columns: minmax(0, 1fr) auto; }
.ui-shell[data-view="home"] .ui-page-info,
.ui-shell[data-view="workspace"] .ui-brand { display: none; }
.ui-brand { display: flex; align-items: center; gap: var(--ui-gap); min-width: 0; }
.ui-brand-mark {
  display: grid;
  width: 30px;
  height: 30px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 8px;
  color: var(--ui-on-accent);
  background: var(--ui-accent);
  font-size: var(--ui-title);
  font-weight: 750;
}
.ui-brand-copy { min-width: 0; }
.ui-brand-copy strong, .ui-page-title { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--ui-title); }
.ui-page-info { display: flex; align-items: center; justify-content: center; gap: var(--ui-gap); min-width: 0; }
.ui-header-end { display: flex; align-items: center; gap: 4px; }
.ui-icon-button, .ui-tool-button, .ui-back-button, .ui-home-all-tools, .ui-drawer-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: var(--ui-control);
  min-height: var(--ui-control);
  padding: 4px 8px;
  border: 0;
  border-radius: var(--ui-radius);
  color: var(--ui-text);
  background: transparent;
  white-space: nowrap;
  cursor: pointer;
}
.ui-icon-button:hover, .ui-tool-button:hover:not(:disabled), .ui-back-button:hover:not(:disabled), .ui-home-all-tools:hover { background: var(--ui-accent-soft); }
.ui-back-button { padding-left: 0; }
.ui-workbench-close { color: var(--ui-muted); }
.ui-menu-button, .ui-home-all-tools, .ui-drawer-clear { color: var(--ui-accent); font-weight: 650; }
.ui-tool-button { color: var(--ui-accent); background: var(--ui-surface); }
.ui-nav-icon { display: inline-grid; width: 20px; height: 20px; flex: 0 0 auto; place-items: center; }
.ui-nav-icon svg { display: block; width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linejoin: round; stroke-linecap: round; }
.ui-bottom-nav {
  position: fixed;
  z-index: 30;
  right: 0;
  bottom: 0;
  left: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  min-width: 0;
  padding: 4px max(var(--ui-gap), env(safe-area-inset-right)) calc(4px + env(safe-area-inset-bottom)) max(var(--ui-gap), env(safe-area-inset-left));
  border-top: 1px solid var(--ui-line);
  background: var(--ui-surface);
}
.ui-bottom-nav-button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 0;
  min-height: var(--ui-control);
  padding: 4px;
  border: 0;
  border-radius: var(--ui-radius);
  color: var(--ui-muted);
  background: transparent;
  cursor: pointer;
}
.ui-bottom-nav-button:hover:not(:disabled) { color: var(--ui-accent); }
.ui-bottom-nav-button[aria-current="page"] { color: var(--ui-accent); background: var(--ui-accent-soft); font-weight: 750; }
.ui-bottom-nav-button[aria-current="page"] svg { stroke-width: 2.3; }
.ui-home {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--ui-pad);
  margin: 0 auto;
  width: min(900px, 100%);
  padding: clamp(12px, 3vh, 28px) var(--ui-pad);
}
.ui-home-actions { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--ui-gap); min-width: 0; }
.ui-home-action {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--ui-pad);
  min-width: 0;
  min-height: 84px;
  padding: 10px var(--ui-pad);
  border: 1px solid var(--ui-line);
  border-radius: var(--ui-radius);
  color: var(--ui-text);
  background: var(--ui-surface);
  cursor: pointer;
  text-align: left;
  transition: transform 200ms ease, opacity 200ms ease;
}
.ui-home-action:hover:not(:disabled), .ui-home-tool:hover:not(:disabled) { border-color: var(--ui-accent); }
.ui-home-action:active:not(:disabled) { transform: scale(.985); }
.ui-home-action .ui-nav-icon:first-child { width: 36px; height: 36px; padding: 7px; color: var(--ui-accent); border-radius: var(--ui-radius); background: var(--ui-accent-soft); }
.ui-home-action .ui-nav-icon:last-child { width: 16px; height: 16px; color: var(--ui-muted); }
.ui-home-action-copy { min-width: 0; overflow-wrap: anywhere; }
.ui-home-action-copy strong { display: block; font-size: var(--ui-title); }
.ui-home-action-copy small { display: block; margin-top: 2px; color: var(--ui-muted); font-size: var(--ui-caption); }
.ui-home-action[data-home-action="new-design"]:not(:disabled) { background: var(--ui-accent-soft); border-color: var(--ui-accent); }
.ui-home-action[data-home-action="new-design"]:not(:disabled) .ui-nav-icon:first-child { background: var(--ui-accent); color: var(--ui-on-accent); }
.ui-shell .ui-home-action:disabled, .ui-shell .ui-drawer-button:disabled { opacity: 1; color: var(--ui-muted); background: var(--ui-raised); }
.ui-home-action:disabled .ui-nav-icon, .ui-drawer-button:disabled .ui-nav-icon { opacity: .55; }
.ui-home-tools { min-width: 0; }
.ui-home-tools-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px; }
.ui-home-tools-head h2 { margin: 0; font-size: var(--ui-title); }
.ui-home-all-tools { padding-right: 0; }
.ui-home-all-tools .ui-nav-icon { width: 16px; height: 16px; }
.ui-home-shortcuts { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: var(--ui-gap); }
.ui-home-tool {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 72px;
  padding: 8px 4px;
  border: 1px solid var(--ui-line);
  border-radius: var(--ui-radius);
  background: var(--ui-surface);
  color: var(--ui-text);
  font-weight: 550;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.ui-home-tool .ui-nav-icon { color: var(--ui-accent); }
.ui-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 35%;
  color: var(--ui-muted);
  font-size: var(--ui-caption);
  white-space: nowrap;
}
.ui-status > span:last-child { overflow: hidden; text-overflow: ellipsis; }
.ui-status-dot { width: 7px; height: 7px; flex: 0 0 auto; border-radius: 50%; background: var(--ui-muted); }
.ui-status[data-status="ready"] .ui-status-dot { background: var(--ui-success); }
.ui-status[data-status="loading"] .ui-status-dot { background: var(--ui-accent); }
.ui-status[data-status="error"] .ui-status-dot { background: var(--ui-danger); }
.ui-workspace { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; width: 100%; max-width: 1560px; margin: 0 auto; padding: 0 env(safe-area-inset-right) var(--ui-bottom-space) env(safe-area-inset-left); }
.ui-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 4px var(--ui-pad);
  border-bottom: 1px solid var(--ui-line);
}
.ui-toolbar-heading { min-width: 0; flex: 1 1 auto; }
.ui-toolbar-tools { display: flex; align-items: center; gap: 5px; flex: 0 0 auto; }
.ui-zoom-value { min-width: 42px; color: var(--ui-muted); font-size: var(--ui-caption); font-variant-numeric: tabular-nums; text-align: center; }
.ui-stage { position: relative; min-width: 0; flex: 1 1 auto; }
.ui-panel-host { min-width: 0; width: 100%; }
.ui-toolbar[hidden], .ui-back-button[hidden], .ui-drawer-clear[hidden], .ui-drawer-empty[hidden], .ui-panel-host[hidden] { display: none; }
.ui-loading, .ui-empty, .ui-panel-error {
  display: grid;
  min-height: 180px;
  place-content: center;
  justify-items: center;
  gap: var(--ui-gap);
  padding: var(--ui-pad);
  overflow-wrap: anywhere;
  color: var(--ui-muted);
  text-align: center;
}
.ui-loading[hidden], .ui-empty[hidden], .ui-panel-error[hidden], .ui-home[hidden], .ui-drawer-layer[hidden], .ui-toast[hidden], .ui-error-slot[hidden] { display: none !important; }
.ui-loading strong, .ui-empty strong, .ui-panel-error strong { color: var(--ui-text); font-size: var(--ui-title); }
.ui-empty p, .ui-panel-error p { min-width: 0; margin: 0; max-width: 460px; }
.ui-loading-mark { width: 26px; height: 26px; border: 2px solid var(--ui-line-strong); border-top-color: var(--ui-accent); border-radius: 50%; }
.ui-panel-error { background: var(--ui-danger-soft); }
.ui-panel-error strong { color: var(--ui-danger); }
.ui-error-slot {
  position: fixed;
  z-index: 50;
  right: 16px;
  bottom: var(--ui-bottom-space);
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: min(460px, calc(100vw - 32px));
  padding: 13px 14px;
  border: 1px solid color-mix(in srgb, var(--ui-danger) 48%, var(--ui-line));
  border-radius: 12px;
  color: var(--ui-text);
  background: var(--ui-raised);
  box-shadow: var(--shadow, 0 18px 50px rgba(0, 0, 0, .26));
}
.ui-shell[data-has-error="true"] .ui-toast-stack { bottom: calc(90px + var(--ui-bottom-space)); }
.ui-error-symbol { color: var(--ui-danger); font-weight: 800; }
.ui-error-copy { min-width: 0; flex: 1 1 auto; overflow-wrap: anywhere; max-height: 35vh; overflow: auto; }
.ui-error-copy strong { display: block; font-size: 12px; }
.ui-error-copy span { display: block; margin-top: 2px; color: var(--ui-muted); overflow-wrap: anywhere; font-size: 12px; }
.ui-error-dismiss { width: var(--ui-control); height: var(--ui-control); flex: 0 0 auto; border: 1px solid var(--ui-line); border-radius: 8px; background: var(--ui-surface); cursor: pointer; }
.ui-toast-stack {
  position: fixed;
  z-index: 55;
  right: 16px;
  bottom: var(--ui-bottom-space);
  display: grid;
  gap: 8px;
  width: min(380px, calc(100vw - 32px));
  pointer-events: none;
}
.ui-toast {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 11px 13px;
  border: 1px solid var(--ui-line-strong);
  border-radius: 11px;
  color: var(--ui-text);
  background: var(--ui-raised);
  box-shadow: var(--shadow, 0 18px 50px rgba(0, 0, 0, .26));
  overflow-wrap: anywhere;
  pointer-events: auto;
}
.ui-toast[data-kind="error"] { border-color: color-mix(in srgb, var(--ui-danger) 50%, var(--ui-line)); }
.ui-toast[data-kind="success"] { border-color: color-mix(in srgb, var(--ui-success) 45%, var(--ui-line)); }
.ui-toast-symbol { color: var(--ui-accent); font-weight: 800; }
.ui-toast[data-kind="warning"] .ui-toast-symbol { color: var(--ui-warning); }
.ui-toast[data-kind="error"] .ui-toast-symbol { color: var(--ui-danger); }
.ui-toast[data-kind="success"] .ui-toast-symbol { color: var(--ui-success); }
.ui-drawer-layer {
  position: fixed;
  z-index: 60;
  inset: 0;
  display: flex;
  justify-content: flex-end;
  background: rgba(5, 9, 16, .48);
  opacity: 1;
  transition: opacity 240ms ease;
}
.ui-drawer-layer[data-open="false"] { opacity: 0; pointer-events: none; }
.ui-drawer {
  display: flex;
  flex-direction: column;
  width: min(380px, calc(100% - 24px));
  min-width: 0;
  height: 100%;
  padding: max(4px, env(safe-area-inset-top)) max(var(--ui-pad), env(safe-area-inset-right)) max(4px, env(safe-area-inset-bottom)) var(--ui-pad);
  border-left: 1px solid var(--ui-line);
  color: var(--ui-text);
  background: var(--ui-surface);
  box-shadow: var(--shadow, 0 18px 50px rgba(0, 0, 0, .26));
  transform: translateX(0);
  transition: transform 240ms ease;
}
.ui-drawer-layer[data-open="false"] .ui-drawer { transform: translateX(100%); }
.ui-drawer-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px; }
.ui-drawer-head strong { font-size: var(--ui-title); }
.ui-drawer-search-bar {
  display: flex;
  align-items: center;
  gap: var(--ui-gap);
  min-width: 0;
  flex: 0 0 auto;
  padding-inline: 10px 2px;
  border: 1px solid var(--ui-line);
  border-radius: var(--ui-radius);
  color: var(--ui-muted);
  background: var(--ui-raised);
}
.ui-drawer-search-bar:focus-within { border-color: var(--ui-accent); }
.ui-drawer-search { flex: 1 1 auto; min-width: 0; min-height: var(--ui-control); padding: 0; border: 0; border-radius: 0; background: transparent; color: var(--ui-text); font: inherit; }
.ui-drawer-search::placeholder { color: var(--ui-muted); }
.ui-drawer-search::-webkit-search-cancel-button { display: none; }
.ui-drawer-search:focus-visible { outline: none; }
.ui-drawer-list { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: var(--ui-gap); min-height: 0; margin: 8px 0 0; padding: 4px; list-style: none; overflow: auto; overscroll-behavior: contain; }
.ui-drawer-group { min-width: 0; }
.ui-drawer-group + .ui-drawer-group { border-top: 1px solid var(--ui-line); padding-top: var(--ui-gap); }
.ui-drawer-group-title { margin: 0 0 4px; color: var(--ui-muted); font-size: var(--ui-caption); font-weight: 650; }
.ui-drawer-group-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; margin: 0; padding: 0; list-style: none; }
.ui-drawer-group-list li { min-width: 0; }
.ui-drawer-button { display: flex; align-items: center; gap: var(--ui-gap); width: 100%; min-width: 0; min-height: var(--ui-control); height: 100%; padding: 4px 6px; border: 0; border-radius: var(--ui-radius); color: var(--ui-text); background: transparent; text-align: left; overflow-wrap: anywhere; cursor: pointer; }
.ui-drawer-button .ui-nav-icon { color: var(--ui-accent); width: 18px; height: 18px; }
.ui-drawer-button:hover:not(:disabled), .ui-drawer-button[aria-current="page"] { background: var(--ui-accent-soft); }
.ui-drawer-button[aria-current="page"] { color: var(--ui-accent); font-weight: 750; box-shadow: inset 3px 0 var(--ui-accent); }
.ui-drawer-button span:last-child { min-width: 0; }
.ui-drawer-button small { display: block; color: var(--ui-muted); font-size: var(--ui-caption); }
.ui-drawer-empty { margin: 14px 2px; color: var(--ui-muted); font-size: var(--ui-body); }
.ui-shell[data-browser] .ui-brand-copy, .ui-shell[data-browser] .ui-page-info {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  text-align: left;
}
.ui-shell[data-browser][data-view="home"] .ui-page-info { display: none; }
.ui-browser-connection {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  color: var(--ui-warning);
  font-size: var(--ui-caption);
  line-height: 1.4;
  white-space: nowrap;
}
.ui-browser-connection::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.ui-browser-connection[data-connected="true"] { color: var(--ui-success); }
.ui-browser-connection[data-connected="false"] { color: var(--ui-danger); }
.ui-browser-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 0;
  min-height: var(--ui-control);
  padding: 4px 8px;
  border: 0;
  border-radius: var(--ui-radius);
  color: var(--ui-accent);
  background: transparent;
  cursor: pointer;
  font-weight: 650;
  transition: transform 200ms ease, opacity 200ms ease;
}
.ui-browser-button:hover:not(:disabled) { background: var(--ui-accent-soft); }
.ui-browser-button:active:not(:disabled) { transform: scale(.965); }
.ui-browser-dock { font-size: var(--ui-caption); white-space: nowrap; }
.ui-browser-dock[aria-pressed="true"] { background: var(--ui-accent-soft); }
.ui-browser-home {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--ui-pad);
  min-width: 0;
  padding: var(--ui-pad);
  border: 1px solid var(--ui-line);
  border-radius: var(--radius-xl, 14px);
  background: var(--ui-surface);
}
.ui-browser-home [hidden] { display: none; }
.ui-browser-summary {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--ui-pad);
}
.ui-browser-summary > .ui-nav-icon {
  width: 72px;
  height: 72px;
  padding: 6px;
  color: var(--ui-accent);
  background: radial-gradient(var(--ui-line) .9px, transparent 1px) 0 0 / 8px 8px;
}
.ui-browser-summary > .ui-nav-icon svg { stroke-width: .8; }
.ui-browser-copy { display: grid; min-width: 0; gap: 2px; }
.ui-browser-mode { font-size: var(--ui-caption); color: var(--ui-accent); font-weight: 650; }
.ui-browser-title, .ui-browser-path { margin: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ui-browser-title { font-size: 20px; line-height: 1.4; }
.ui-browser-path, .ui-browser-hint { color: var(--ui-muted); font-size: var(--ui-caption); }
.ui-browser-hint { margin: 0; line-height: 1.6; overflow-wrap: anywhere; }
.ui-browser-button[data-browser-action="open"] { background: var(--ui-accent); color: var(--ui-on-accent); }
.ui-browser-quick {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 4px;
  padding-block: 6px;
  border-block: 1px solid var(--ui-line);
}
.ui-browser-quick .ui-browser-button {
  flex-direction: column;
  gap: 3px;
  min-height: 54px;
  padding: 4px 0;
  font-weight: 550;
  color: var(--ui-text);
  font-size: var(--ui-caption);
}
.ui-browser-quick .ui-nav-icon { color: var(--ui-accent); }
.ui-browser-quick [data-browser-action="preview"] { background: var(--ui-accent-soft); }
@media (max-width: 860px) {
  .ui-bottom-nav-button { flex-direction: column; gap: 1px; min-height: 48px; font-size: var(--ui-caption); }
  .ui-home-action { gap: var(--ui-gap); }
}
@media (max-width: 700px) {
  .ui-toolbar { display: none; }
  .ui-home { width: min(520px, 100%); padding-block: var(--ui-pad); }
  .ui-home-actions { grid-template-columns: 1fr; }
  .ui-home-action { min-height: 76px; gap: var(--ui-pad); }
  .ui-home-shortcuts { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .ui-header { gap: 4px; padding-inline: max(var(--ui-gap), env(safe-area-inset-left)) max(var(--ui-gap), env(safe-area-inset-right)); }
  .ui-header-end { gap: 0; }
  .ui-back-button, .ui-menu-button, .ui-workbench-close { padding-inline: 4px; }
  .ui-status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .ui-shell .ui-panel-host .canvas-ui__button[data-canvas-focus-control="zoom-out"],
  .ui-shell .ui-panel-host .canvas-ui__button[data-canvas-focus-control="zoom-in"] {
    width: 44px;
    min-width: 44px;
    height: 44px;
    min-height: 44px;
    flex: 0 0 44px;
    padding-inline: 0;
  }
  .ui-shell .ui-panel-host .device-ui__button,
  .ui-shell .ui-panel-host .device-ui__button--small { min-height: 44px; }
  .ui-shell .ui-panel-host .annotation-ui__tool-button,
  .ui-shell .ui-panel-host .annotation-ui__action { min-height: 44px; }
  .ui-shell .ui-panel-host .annotation-ui__color-button {
    width: 44px;
    min-width: 44px;
    height: 44px;
    min-height: 44px;
    flex: 0 0 44px;
  }
  .ui-shell .ui-panel-host .annotation-ui__color-input {
    width: 44px;
    min-width: 44px;
    height: 44px;
    min-height: 44px;
  }
  .ui-shell .ui-panel-host .annotation-ui__range { min-height: 44px; }
  .ui-shell .ui-panel-host .annotation-ui__text-input { min-height: 44px; }
  .ui-shell .ui-panel-host .annotation-ui__screen-select { min-height: 44px; }
  .ui-shell .ui-panel-host .dsm-color-input {
    width: 44px;
    min-width: 44px;
    height: 44px;
    min-height: 44px;
  }
  .ui-shell .ui-panel-host .dsm-token-input { height: 44px; min-height: 44px; }
  .ui-shell .ui-panel-host .dsm-preview-button { min-height: 44px; }
  .ui-shell .ui-panel-host .prototype-ui__button { min-height: 44px; }
  .ui-shell .ui-panel-host .frames-ui__input,
  .ui-shell .ui-panel-host .frames-ui__select { height: 44px; min-height: 44px; }
  .ui-shell .ui-panel-host .frames-ui__button { min-height: 44px; }
  .ui-shell .ui-panel-host .prototype-links__tool { min-width: 44px; min-height: 44px; }
}
@media (max-width: 360px) {
  .ui-page-title, .ui-brand-copy strong { font-size: 15px; }
  .ui-shell[data-browser] .ui-brand { gap: 6px; }
  .ui-shell[data-browser] .ui-home-action { min-height: 66px; gap: var(--ui-gap); }
  .ui-browser-dock { padding-inline: 4px; gap: 4px; }
  .ui-browser-dock .ui-nav-icon { width: 18px; height: 18px; }
  .ui-browser-home { gap: var(--ui-gap); }
  .ui-browser-summary > .ui-nav-icon { width: 60px; height: 60px; }
  .ui-browser-title { font-size: 18px; }
  .ui-workbench-close { font-size: var(--ui-caption); }
  .ui-back-button, .ui-menu-button { gap: 2px; }
  .ui-back-button .ui-nav-icon, .ui-menu-button .ui-nav-icon { width: 17px; height: 17px; }
  .ui-drawer-button { gap: 6px; padding-inline: 4px; }
  .ui-shell .ui-panel-host .annotation-ui__text-field {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
    width: 100%;
  }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .ui-drawer-layer, .ui-drawer, .ui-home-action, .ui-browser-button { transition: none; }
}
`
