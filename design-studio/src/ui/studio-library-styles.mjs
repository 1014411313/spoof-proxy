export const LIBRARY_STYLES = `
.dsl {
  --lib-bg: #fff;
  --lib-wash: #f4f6fa;
  --lib-line: #dbe1ea;
  --lib-fg: #182130;
  --lib-muted: #576579;
  --lib-blue: #2864d7;
  --lib-tint: #e9f0ff;
  --lib-fill: #2864d7;
  --lib-gap: 10px;
  box-sizing: border-box;
  width: 100%; min-width: 0; max-width: 100%;
  background: var(--lib-bg); color: var(--lib-fg); color-scheme: light;
  font: 400 14px/1.5 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
[data-theme="dark"] .dsl {
  --lib-bg: #191e27; --lib-wash: #232c38; --lib-line: #3a4555;
  --lib-fg: #eef2f8; --lib-muted: #b1bdcf; --lib-blue: #98bbff; --lib-tint: #223858;
  color-scheme: dark;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .dsl {
    --lib-bg: #191e27; --lib-wash: #232c38; --lib-line: #3a4555;
    --lib-fg: #eef2f8; --lib-muted: #b1bdcf; --lib-blue: #98bbff; --lib-tint: #223858;
    color-scheme: dark;
  }
}
.dsl *, .dsl *::before, .dsl *::after { box-sizing: border-box; min-width: 0; }
.dsl [hidden], .dsl .dsl-strip:empty, .dsl .dsl-colors:empty { display: none; }
.dsl p, .dsl h3 { margin: 0; }
.dsl h3 { font: 650 16px/1.45 var(--font, system-ui, sans-serif); }
.dsl button, .dsl select, .dsl input, .dsl textarea {
  max-width: 100%; min-height: 44px; margin: 0; padding: 8px 10px;
  border: 1px solid var(--lib-line); border-radius: 10px;
  background: var(--lib-bg); color: var(--lib-fg); font: inherit; letter-spacing: inherit;
}
.dsl button { min-width: 44px; font-weight: 550; cursor: pointer; touch-action: manipulation; white-space: normal; }
.dsl button:disabled, .dsl select:disabled { opacity: .72; cursor: default; }
.dsl button:active:not(:disabled) { filter: brightness(.94); }
.dsl button:focus-visible, .dsl select:focus-visible, .dsl textarea:focus-visible, .dsl input:focus-visible, .dsl summary:focus-visible {
  outline: 2px solid var(--lib-blue); outline-offset: -2px;
}
.dsl .dsl-primary { color: #fff; background: var(--lib-fill); border-color: var(--lib-fill); }
.dsl .dsl-plain, .dsl .dsl-tab, .dsl .dsl-star { padding: 6px 8px; border: 0; background: transparent; color: var(--lib-blue); }
.dsl .dsl-tabs, .dsl .dsl-actions, .dsl .dsl-search, .dsl .dsl-grid, .dsl .dsl-options { display: grid; gap: var(--lib-gap); }
.dsl .dsl-tabs { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 2px; padding: 3px; background: var(--lib-wash); border-radius: 13px; }
.dsl .dsl-tab { padding: 4px; color: var(--lib-muted); }
.dsl .dsl-tab[aria-pressed="true"] { background: var(--lib-bg); color: var(--lib-blue); box-shadow: 0 1px 4px #0c1f3914; font-weight: 700; }
.dsl .dsl-body, .dsl .dsl-result, .dsl .dsl-info { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--lib-gap); }
.dsl .dsl-body { padding: var(--lib-gap) 0; }
.dsl .dsl-search { grid-template-columns: minmax(0, 1fr) minmax(100px, 31%); }
.dsl .dsl-search input { width: 100%; background: var(--lib-wash); }
.dsl input::placeholder, .dsl textarea::placeholder { color: var(--lib-muted); opacity: 1; }
.dsl textarea { resize: vertical; }
.dsl .dsl-modes, .dsl .dsl-row, .dsl .dsl-entry, .dsl .dsl-pager { display: flex; align-items: center; gap: 6px; }
.dsl .dsl-modes { gap: 4px; }
.dsl .dsl-modes .dsl-plain { color: var(--lib-muted); padding: 6px 12px; border-radius: 20px; }
.dsl .dsl-modes [aria-pressed="true"] { color: var(--lib-blue); font-weight: 650; background: var(--lib-tint); }
.dsl .dsl-pager { justify-content: space-between; color: var(--lib-muted); }
.dsl .dsl-hint, .dsl .dsl-status, .dsl .dsl-caption { font-size: 13px; line-height: 1.5; color: var(--lib-muted); }
.dsl .dsl-grid { grid-template-columns: repeat(auto-fill, minmax(min(145px, 46%), 1fr)); align-items: stretch; }
.dsl .dsl-card { display: grid; position: relative; border: 1px solid var(--lib-line); border-radius: 13px; }
.dsl .dsl-pick { display: flex; flex-direction: column; justify-content: flex-start; text-align: left; width: 100%; padding: 0; border: 0; border-radius: inherit; }
.dsl .dsl-preview { display: grid; width: 100%; aspect-ratio: 4 / 3; place-items: center; border-radius: 12px 12px 0 0; background: var(--lib-wash); color: var(--lib-muted); }
.dsl .dsl-preview img { display: block; width: 100%; height: 100%; max-width: 100%; min-height: 0; object-fit: contain; border-radius: inherit; }
.dsl .dsl-preview[data-kind="photo"] img, .dsl .dsl-preview[data-kind="texture"] img { object-fit: cover; }
.dsl .dsl-preview[data-kind="icon"] { background: #f0f3f8; color: #29354a; color-scheme: light; }
.dsl .dsl-preview[data-kind="icon"] img { width: 38%; height: 60%; max-height: 76px; }
.dsl .dsl-preview.dsl-large { aspect-ratio: auto; height: clamp(122px, 23vh, 220px); border-radius: 12px; }
.dsl .dsl-preview.dsl-large img { object-fit: contain; }
.dsl .dsl-strip, .dsl .dsl-colors, .dsl .dsl-sample { display: flex; align-items: center; }
.dsl .dsl-strip { width: 100%; }
.dsl .dsl-strip > span { flex: 1; height: 5px; box-shadow: inset 0 0 0 1px #1821300d; }
.dsl .dsl-colors { gap: 5px 10px; flex-wrap: wrap; color: var(--lib-muted); font: 12px/1.5 ui-monospace, monospace; }
.dsl .dsl-sample { gap: 5px; }
.dsl .dsl-sample > span:first-child { flex: 0 0 15px; height: 15px; border-radius: 5px; border: 1px solid #52657942; }
.dsl .dsl-name { display: block; margin: auto 0 0; padding: 9px 44px 9px 9px; width: 100%; min-height: 44px; }
.dsl .dsl-caption { width: 100%; padding: 0 44px 9px 9px; font-size: 12px; }
.dsl .dsl-star { width: 44px; height: 44px; flex: none; font: 24px/1 system-ui, sans-serif; color: var(--lib-muted); }
.dsl .dsl-card .dsl-star { position: absolute; right: 0; bottom: 0; }
.dsl .dsl-star[aria-pressed="true"] { color: var(--lib-blue); }
.dsl .dsl-title { flex: 1; }
.dsl .dsl-actions { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.dsl .dsl-actions button { padding: 8px 5px; }
.dsl .dsl-options { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.dsl .dsl-actions > :first-child:nth-last-child(3), .dsl .dsl-field:first-child { grid-column: 1 / -1; }
.dsl .dsl-scene { display:grid; place-items:center; min-height:156px; background:var(--lib-wash); border-radius:14px; overflow:hidden; user-select:none; }
.dsl .dsl-scene[data-track] { touch-action:pan-y; }
.dsl .dsl-scene .dsl-large { height:180px; width:100%; }
.dsl .dsl-demo .dsl-row { justify-content:space-between; margin-top:6px; }
.dsl .dsl-replay { flex:none; color:var(--lib-blue); }
.dsl .dsl-tray { display:flex; gap:9px; padding:10px; align-items:end; background:var(--lib-bg); border-radius:18px; box-shadow:0 6px 24px #1f466618; }
.dsl .dsl-tray span { display:grid; place-items:center; width:clamp(28px,9vw,42px); aspect-ratio:1; font-size:22px; background:#315ed3; color:white; border-radius:27%; }
.dsl .dsl-tray span:nth-child(2) { background:#14796d; }
.dsl .dsl-tray span:nth-child(3) { background:#7952bb; }
.dsl .dsl-tray span:nth-child(4) { background:#c03c65; }
.dsl .dsl-tray span:nth-child(5) { background:#996020; }
.dsl .dsl-knob { width:82px; height:82px; border-radius:50%; border:6px solid var(--lib-bg); background:linear-gradient(var(--lib-fill) 0 0) center 6px / 4px 20px no-repeat,var(--lib-tint); box-shadow:0 4px 14px #20406030; }
.dsl .dsl-heart { display:grid; place-items:center; width:72px; height:72px; border-radius:50%; color:#c43054; background:#ffe0e8; font-size:40px; }
.dsl .dsl-stream { font-weight:650; border-right:2px solid var(--lib-fill); }
.dsl .dsl-card [data-kind="motion"] { position:relative; }
.dsl .dsl-card [data-kind="motion"]::after { content:'播放'; position:absolute; bottom:6px; right:6px; padding:3px 8px; background:#132342cc; color:white; border-radius:8px; font-size:12px; }
.dsl .dsl-field { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
.dsl .dsl-field > span { font-size: 13px; font-weight: 550; color: var(--lib-muted); }
.dsl .dsl-field select { padding-inline: 6px; width: 100%; }
@media (max-width: 339px) { .dsl .dsl-options { grid-template-columns: minmax(0, 1fr); } }
.dsl .dsl-info { gap: 4px; }
.dsl .dsl-subtitle { padding-top: 12px; border-top: 1px solid var(--lib-line); }
.dsl .dsl-entry { padding: 3px; border: 1px solid var(--lib-line); border-radius: 12px; }
.dsl .dsl-edit { display: flex; align-items: center; flex: 1; gap: 8px; min-width: 0; padding: 5px; border: 0; text-align: left; }
.dsl .dsl-edit .dsl-preview { flex: 0 0 54px; height: 54px; border-radius: 8px; font-size: 12px; }
.dsl .dsl-edit .dsl-hint { display: block; font-weight: 400; }
.dsl .dsl-entry .dsl-plain { flex: none; }
.dsl summary { padding: 11px 0; min-height: 44px; font-weight: 600; cursor: pointer; }
.dsl .dsl-copy { white-space: pre-wrap; color: var(--lib-muted); }
@media (max-width: 360px) {
  .dsl { --lib-gap: 8px; }
  .dsl .dsl-tab, .dsl .dsl-search input, .dsl .dsl-search select { padding-inline: 5px; }
  .dsl .dsl-actions button { font-size: 13px; }
}
`
