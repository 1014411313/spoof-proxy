export const AI_STYLE = `
.ds-ai-feedback { display:flex; align-items:center; flex:1; gap:4px 8px; flex-wrap:wrap; }
.ds-ai-feedback > [role="status"] { flex:1 1 8em; display:flex; align-items:center; gap:7px; }
.ds-ai-time { flex:none; font-size:12px; font-variant-numeric:tabular-nums; white-space:nowrap; }
.ds-ai-feedback [data-tone="working"]::before { content:""; flex:none; width:12px; height:12px; border-radius:50%; border:2px solid currentColor; border-right-color:transparent; background:transparent; animation:ds-ai-spin .9s linear infinite; }
.ds-ai-feedback [data-tone="approval"] { padding:6px 8px; color:#783800; background:#fff1ce; border-left:4px solid #cc7200; border-radius:8px; font-weight:700; }
@keyframes ds-ai-spin { to { transform:rotate(1turn) } }
@media (prefers-reduced-motion:reduce) { .ds-ai-feedback [data-tone="working"]::before { animation:none; } }
`

export const CHAT_STYLE = `
.ds-chat, .ds-chat * { box-sizing:border-box; min-width:0; }
.ds-chat [hidden] { display:none !important; }
.ds-chat { --chat-primary:#235acc; --chat-mute:#55657c; --chat-pale:#eef3ff; display:flex; flex-direction:column; width:100%; min-height:0; max-height:100vh; max-height:100dvh; color:#182841; background:#fff; border-top:1px solid #d8e0eb; padding:2px 10px max(7px,env(safe-area-inset-bottom)); font:500 14px/1.45 system-ui,sans-serif; overflow-wrap:anywhere; text-align:left; }
.ds-chat:not([data-level="0"]) { position:fixed; z-index:30; inset:auto 0 0; height:54vh; height:54dvh; border-radius:18px 18px 0 0; box-shadow:0 -12px 36px #12294c1f; }
.ds-chat[data-level="2"] { height:100vh; height:100dvh; border-radius:0; padding-top:max(4px,env(safe-area-inset-top)); }
.ds-chat .dsc-row { display:flex; align-items:center; gap:6px; flex:none; }
.ds-chat button { min-width:44px; min-height:44px; padding:3px 10px; border:0; border-radius:12px; font:600 14px/1.3 system-ui,sans-serif; color:var(--chat-primary); background:var(--chat-pale); cursor:pointer; white-space:normal; text-align:center; }
.ds-chat button:disabled { cursor:default; color:#667792; background:#f0f3f7; }
.ds-chat button:focus-visible,.ds-chat textarea:focus-visible { outline:2px solid var(--chat-primary); outline-offset:-2px; }
.ds-chat button:active:not(:disabled) { background:#dae6ff; }
.ds-chat .dsc-top button { padding:3px 6px; background:transparent; }
.ds-chat .dsc-status { color:var(--chat-mute); font-size:13px; }
.ds-chat .dsc-status::before { content:""; flex:none; width:8px; height:8px; background:currentColor; border-radius:50%; }
.ds-chat [data-tone="working"] { color:var(--chat-primary); }
.ds-chat [data-tone="done"] { color:#067354; }
.ds-chat [data-tone="error"] { color:#b32a36; }
.ds-chat [data-tone="waiting"] { color:#965308; }
.ds-chat .dsc-clip { display:block; text-overflow:ellipsis; white-space:nowrap; overflow:hidden; }
.ds-chat .dsc-compose { display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:6px; flex:none; align-items:end; }
.ds-chat .dsc-chip { max-width:min(32vw,154px); font-size:13px; }
.ds-chat textarea { display:block; margin:0; padding:9px; min-height:44px; height:44px; width:100%; border:1px solid #d1daea; border-radius:12px; background:#f7f9fc; color:#182841; font:400 16px/24px system-ui,sans-serif; resize:none; overflow-y:auto; }
.ds-chat textarea::placeholder { color:#61728b; }
.ds-chat:not([data-level="0"]) textarea { height:clamp(44px,10vh,92px); }
.ds-chat .dsc-send:not(:disabled) { color:white; background:var(--chat-primary); }
.ds-chat .dsc-send:active:not(:disabled) { color:white; background:#17459f; }
.ds-chat .dsc-body { min-height:0; flex:1; overflow-y:auto; overscroll-behavior:contain; padding:4px 0 10px; }
.ds-chat .dsc-tools { display:flex; flex-wrap:wrap; gap:6px; margin-bottom:8px; }
.ds-chat .dsc-tools button { max-width:100%; text-align:left; }
.ds-chat .dsc-text { margin:0 0 8px; color:var(--chat-mute); font-size:13px; white-space:pre-wrap; }
.ds-chat .dsc-request, .ds-chat .dsc-reply { margin:6px 0; padding:10px 12px; background:#f4f6fa; border-radius:12px; white-space:pre-wrap; }
.ds-chat .dsc-request { margin-left:10%; background:var(--chat-pale); }
.ds-chat .dsc-actions { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:4px; margin-bottom:5px; }
.ds-chat .dsc-actions button { min-width:0; padding-inline:2px; font-size:13px; }
${AI_STYLE}
.ds-studio[data-fullscreen=true] > .dsh-chat[data-ai=true] { display:block; }
.ds-studio[data-fullscreen=true] .ds-chat[data-level="0"] :is(.dsc-compose,.dsc-actions) { display:none; }
.ds-studio:has(> .dsh-layer:not([hidden])) .dsh-chat[data-ai=true] .ds-ai-feedback { position:fixed; z-index:41; top:max(4px,env(safe-area-inset-top)); left:6px; max-width:calc(100% - 64px); padding:5px 10px; border-radius:12px; background:#fff; box-shadow:0 2px 10px #1023412b; pointer-events:none; }
.ds-studio:has(.dsh-layer .ds-new[data-tracking=true]) .dsh-chat[data-ai=true] .ds-ai-feedback { visibility:hidden; }
@media (min-width:640px) { .ds-chat { padding-inline:max(16px,calc((100% - 880px) / 2)); } .ds-chat button { padding-inline:16px; } }
@media (max-width:360px) { .ds-chat { padding-inline:6px; } .ds-chat .dsc-chip { max-width:28vw; padding-inline:6px; } .ds-chat .dsc-compose { gap:4px; } }
@media (max-height:460px) { .ds-chat:not([data-level="0"]) { height:100vh; height:100dvh; } .ds-chat:not([data-level="0"]) textarea { height:44px; } }
.workbench-view[data-chat-keyboard="open"] .ds-chat { position:absolute; inset:auto 0 0; z-index:30; max-height:100%; padding-bottom:calc(8px + var(--chat-reserve)); box-shadow:0 -5px 18px #12294c14; }
.workbench-view[data-chat-keyboard="open"] .ds-chat[data-level="1"] { height:calc(max(240px,54%) + var(--chat-reserve)); }
.workbench-view[data-chat-keyboard="open"] .ds-chat[data-level="2"] { height:100%; }
.workbench-view[data-chat-keyboard="open"] .ds-chat textarea { height:44px; }
.workbench-view[data-chat-keyboard="open"] .ds-chat .dsc-top { flex:0 1 auto; min-height:0; overflow-y:auto; }
`
