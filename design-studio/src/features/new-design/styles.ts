export const PANEL_CSS = `
.new-design-panel,
.new-design-panel * { box-sizing: border-box; }
.new-design-panel {
  --nd-background: var(--bg, #f4f6f8);
  --nd-surface: var(--surface, #fff);
  --nd-surface-muted: var(--surface-muted, #f4f6f8);
  --nd-text: var(--text, #17202a);
  --nd-muted: var(--text-muted, #465566);
  --nd-subtle: var(--text-subtle, #536273);
  --nd-border: var(--line, #d6dde5);
  --nd-border-strong: var(--line-strong, #717d8b);
  --nd-accent: var(--accent, #2458b8);
  --nd-accent-strong: var(--accent-strong, #19499f);
  --nd-accent-soft: var(--accent-soft, #e6efff);
  --nd-on-accent: var(--on-accent, #fff);
  --nd-danger: var(--danger, #ae3047);
  --nd-danger-soft: var(--danger-soft, #ffeaed);
  --nd-success: var(--success, #12663f);
  --nd-focus: var(--focus, #2458b8);
  --nd-radius: var(--ds-corner, 10px);
  --nd-gap: var(--ds-gap, 8px);
  --nd-pad: var(--ds-pad, 12px);
  color: var(--nd-text);
  color-scheme: inherit;
  background: var(--nd-background);
  font: var(--ds-body, 13px)/1.45 var(--font, system-ui, sans-serif);
  width: 100%;
  max-width: 100%;
  min-width: 0;
  overflow-wrap: anywhere;
}
.new-design-panel [hidden] { display: none !important; }
.new-design-panel :is(button, input, textarea, select) { font: inherit; color: inherit; }
.new-design-panel :is(button, summary) { cursor: pointer; touch-action: manipulation; }
.new-design-panel button:disabled { opacity: .58; cursor: not-allowed; }
.new-design-panel button:active:not(:disabled), .new-design-panel summary:active { opacity: .76; }
.new-design-panel :focus-visible { outline: 2px solid var(--nd-focus); outline-offset: 2px; }
.new-design-panel :is(input, textarea, select, summary) { scroll-margin-block: 80px; }
.new-design-panel .nd-shell { margin: auto; max-width: 960px; min-width: 0; padding: var(--nd-pad); }
.new-design-panel .nd-back { margin-bottom: var(--nd-gap); }
.new-design-panel .nd-form, .new-design-panel .nd-section-grid, .new-design-panel .nd-section,
.new-design-panel .nd-control, .new-design-panel .nd-reference-box {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--nd-gap);
  min-width: 0;
  margin: 0;
}
.new-design-panel .nd-section-grid { align-items: start; }
.new-design-panel .nd-section-grid > .nd-section, .new-design-panel .nd-options {
  min-width: 0;
  border: 1px solid var(--nd-border);
  border-radius: var(--nd-radius);
  background: var(--nd-surface);
}
.new-design-panel .nd-section, .new-design-panel .nd-reference-box { padding: var(--nd-pad); gap: 10px; }
.new-design-panel .nd-control { gap: 4px; }
.new-design-panel .nd-control h2 { margin: 0; font-size: 14px; line-height: 1.4; }
.new-design-panel .nd-fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
.new-design-panel .nd-control-label, .new-design-panel .nd-legend { font-weight: 650; padding: 0; }
.new-design-panel .nd-legend { margin-bottom: 5px; }
.new-design-panel .nd-required { color: var(--nd-danger); margin-left: 3px; }
.new-design-panel .nd-control-grid,
.new-design-panel .nd-choice-grid,
.new-design-panel .nd-mode-grid,
.new-design-panel .nd-size-presets {
  min-width: 0;
  display: grid;
  gap: 6px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.new-design-panel .nd-reference-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.new-design-panel .nd-reference-fields .nd-input { min-width: 0; }
.new-design-panel .nd-input, .new-design-panel .nd-select {
  display: block;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  min-height: var(--ds-control, 44px);
  padding: 8px 9px;
  background: var(--nd-surface-muted);
  color: var(--nd-text);
  border: 1px solid var(--nd-border-strong);
  border-radius: 8px;
}
.new-design-panel textarea.nd-input { min-height: 76px; resize: vertical; }
.new-design-panel .nd-input::placeholder { color: var(--nd-subtle); }
.new-design-panel :is(.nd-input, .nd-select)[aria-invalid="true"] { border-color: var(--nd-danger); }
.new-design-panel .nd-error, .new-design-panel .nd-help, .new-design-panel .nd-reference-summary {
  display: block;
  margin: 0;
  min-width: 0;
  color: var(--nd-muted);
  font-size: var(--ds-caption, 12px);
}
.new-design-panel .nd-error { color: var(--nd-danger); }
.new-design-panel .nd-error-summary {
  display: grid;
  gap: 3px;
  color: var(--nd-danger);
  background: var(--nd-danger-soft);
  border-radius: 8px;
  padding: 8px 10px;
  margin-bottom: var(--nd-gap);
  font-size: 12px;
}
.new-design-panel .nd-fold + .nd-fold { border-top: 1px solid var(--nd-border); }
.new-design-panel .nd-fold > summary,
.new-design-panel .nd-reference-details summary {
  min-height: 44px;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  list-style: none;
  font-weight: 650;
  padding: 7px var(--nd-pad);
}
.new-design-panel summary::-webkit-details-marker { display: none; }
.new-design-panel summary::after {
  content: '';
  width: 7px;
  height: 7px;
  border: solid var(--nd-muted);
  border-width: 0 1.5px 1.5px 0;
  transform: rotate(45deg);
  flex: none;
  margin: 0 3px 3px 0;
}
.new-design-panel details[open] > summary::after { transform: rotate(225deg); margin-block: 3px 0; }
.new-design-panel .nd-fold > summary > span:first-child { flex: none; }
.new-design-panel .nd-fold[open] > summary { color: var(--nd-accent); }
.new-design-panel .nd-fold > summary:hover { background: var(--nd-surface-muted); border-radius: 8px; }
.new-design-panel .nd-fold .nd-section, .new-design-panel .nd-reference-box { padding-top: 4px; }
.new-design-panel .nd-value { min-width: 0; margin-left: auto; color: var(--nd-muted); text-align: right; font-size: 12px; font-weight: 450; }
.new-design-panel .nd-reference-details summary { padding-inline: 0; justify-content: space-between; color: var(--nd-accent); }
.new-design-panel .nd-reference-header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.new-design-panel .nd-reference-header > div:first-child { min-width: 0; flex: 1 1 180px; }
.new-design-panel .nd-reference-title { margin: 0 0 3px; font-weight: 650; }
.new-design-panel .nd-reference-actions, .new-design-panel .nd-actions { min-width: 0; display: flex; gap: 6px; flex-wrap: wrap; }
.new-design-panel .nd-choice, .new-design-panel .nd-mode-card { position: relative; min-width: 0; }
.new-design-panel .nd-choice input, .new-design-panel .nd-mode-card input {
  position: absolute;
  top: 14px;
  left: 8px;
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--nd-accent);
}
.new-design-panel .nd-choice-content, .new-design-panel .nd-mode-card label {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: center;
  gap: 3px;
  padding: 6px 6px 6px 30px;
  cursor: pointer;
  min-height: 44px;
  height: 100%;
  border: 1px solid var(--nd-border);
  border-radius: 8px;
  font-size: 12px;
}
.new-design-panel .nd-choice-hint, .new-design-panel .nd-mode-hint { color: var(--nd-muted); font-size: 11px; }
.new-design-panel .nd-choice-title, .new-design-panel .nd-mode-title { font-weight: 650; }
.new-design-panel .nd-primary-button,
.new-design-panel .nd-secondary-button,
.new-design-panel .nd-preset {
  min-height: 44px;
  min-width: 44px;
  max-width: 100%;
  padding: 6px 10px;
  border: 1px solid var(--nd-border);
  border-radius: 8px;
  color: var(--nd-text);
  background: var(--nd-surface);
  font-size: 13px;
  font-weight: 650;
}
.new-design-panel .nd-preset { font-size: 12px; padding: 6px 3px; }
.new-design-panel .nd-secondary-button { min-height: 44px; }
.new-design-panel .nd-primary-button { background: var(--nd-accent); color: var(--nd-on-accent); border-color: var(--nd-accent); }
.new-design-panel .nd-primary-button:hover:not(:disabled) { background: var(--nd-accent-strong); }
.new-design-panel .nd-preset[aria-pressed="true"], .new-design-panel input:checked + label {
  background: var(--nd-accent-soft);
  border-color: var(--nd-accent);
  color: var(--nd-accent);
}
.new-design-panel :is(.nd-choice, .nd-mode-card):focus-within label,
.new-design-panel button:hover:not(:disabled) { border-color: var(--nd-accent); }
.new-design-panel .nd-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.new-design-panel .nd-status { min-width: 0; flex: 1 1 180px; color: var(--nd-muted); font-size: 12px; }
.new-design-panel .nd-status[data-status-kind="success"] { color: var(--nd-success); }
.new-design-panel .nd-status[data-status-kind="error"] { color: var(--nd-danger); }
.new-design-panel .nd-actions > button { flex: 1 1 auto; }
@media (min-width: 720px) {
  .new-design-panel .nd-section-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); }
}
@media (max-width: 520px) {
  .new-design-panel .nd-reference-fields { grid-template-columns: minmax(0, 1fr); }
  .new-design-panel .nd-reference-actions { width: 100%; }
  .new-design-panel .nd-reference-actions .nd-secondary-button { flex: 1 1 auto; }
  .new-design-panel .nd-actions { width: 100%; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .new-design-panel * { scroll-behavior: auto; transition: none; }
}
`
