export const PAGES_STYLES = `
.dsp {
  --pg-main:var(--accent,#2459bf); --pg-on:var(--on-accent,#fff);
  --pg-ink:var(--text,#182331); --pg-muted:var(--text-muted,#576579); --pg-edge:var(--line,#d9e0ea);
  --pg-card:var(--surface,#fff); --pg-wash:var(--surface-muted,#f3f6fa);
  color:var(--pg-ink); font:400 14px/1.5 var(--font,system-ui,sans-serif); text-align:start;
  container-type:inline-size; overflow-wrap:anywhere; width:100%;
}
.dsp, .dsp * { box-sizing:border-box; min-width:0; max-width:100%; }
.dsp .dsp-stack { display:grid; grid-template-columns:minmax(0,1fr); gap:12px; align-items:start; }
.dsp .dsp-note, .dsp .dsp-error { margin:0; font-size:13px; line-height:1.55; color:var(--pg-muted); }
.dsp .dsp-error { color:var(--danger,#aa2828); }
.dsp .dsp-row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.dsp .dsp-row > * { flex:1 1 auto; }
.dsp button, .dsp input, .dsp select {
  background:var(--pg-card); color:inherit; border:1px solid var(--pg-edge); border-radius:10px;
  padding:8px 10px; min-height:44px; margin:0; font:inherit; white-space:normal; overflow-wrap:anywhere;
}
.dsp button { cursor:pointer; font-weight:550; }
.dsp button:disabled { cursor:default; opacity:.55; }
.dsp :is(button,input,select):focus-visible { outline:2px solid var(--pg-main); outline-offset:1px; }
.dsp button.dsp-action { color:var(--pg-on); background:var(--pg-main); border-color:var(--pg-main); }
.dsp .dsp-grid { display:grid; gap:10px; grid-template-columns:repeat(auto-fit,minmax(min(100%,138px),1fr)); }
.dsp .dsp-box { padding:12px; border-radius:14px; background:var(--pg-card); border:1px solid var(--pg-edge); gap:8px; }
.dsp .dsp-card { display:flex; flex-direction:column; padding:7px; }
.dsp .dsp-card[data-checked=true] { border-color:var(--pg-main); }
.dsp .dsp-card .dsp-row { margin-top:auto; gap:4px; }
.dsp .dsp-card .dsp-row button { flex-basis:44px; padding-inline:6px; }
.dsp .dsp-check { display:flex; min-height:44px; align-items:center; gap:6px; cursor:pointer; }
.dsp .dsp-check input { accent-color:var(--pg-main); flex:none; width:18px; height:18px; min-height:0; padding:0; }
.dsp .dsp-shot { display:grid; justify-items:center; gap:4px; width:100%; padding:0; border:none; text-align:center; }
.dsp .dsp-well { display:grid; place-items:center; width:100%; height:172px; background:var(--pg-wash); border-radius:9px; }
.dsp .dsp-frame {
  width:min(100%,var(--pg-width)); display:grid; justify-items:center; padding:5px 3px;
  background:#242b37; border:1px solid #464e60; border-radius:12px; gap:4px;
}
.dsp .dsp-frame::before,.dsp .dsp-frame::after { content:''; height:3px; width:22%; border-radius:2px; background:#717b8c; }
.dsp .dsp-land { border-radius:7px; }
.dsp .dsp-land::before { justify-self:start; width:4px; height:4px; margin-left:3px; box-shadow:7px 0 #717b8c,14px 0 #717b8c; }
.dsp .dsp-land::after { display:none; }
.dsp .dsp-pixels { position:relative; display:grid; place-items:center; width:100%; background:var(--pg-card); border-radius:5px; }
.dsp .dsp-pixels img { position:absolute; inset:0; display:block; width:100%; height:100%; object-fit:contain; border-radius:5px; }
.dsp .dsp-pixels span { font-size:12px; font-weight:400; color:var(--pg-muted); }
.dsp .dsp-field { display:grid; gap:4px; font-weight:550; }
.dsp .dsp-field input, .dsp .dsp-field select { width:100%; font-weight:400; }
.dsp .dsp-current { color:var(--pg-main); }
@container (max-width:315px) {
  .dsp .dsp-grid { grid-template-columns:repeat(auto-fit,minmax(min(100%,118px),1fr)); gap:6px; }
  .dsp .dsp-card { padding:5px; }
  .dsp .dsp-card .dsp-row button { padding-inline:4px; }
}
`
