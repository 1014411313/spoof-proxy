'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'pages/config.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'pages/assets/ui.css'), 'utf8');
const overlay = fs.readFileSync(path.join(root, 'pages/overlay.html'), 'utf8');

test('WebView 顶底安全区同色铺底，并统一清除触摸高亮、保留键盘焦点', () => {
  assert.match(html,/viewport-fit=cover/);
  assert.match(html,/name="theme-color" content="#ffffff"/);
  assert.match(css,/--edge:#fff;--safe-top:env\(safe-area-inset-top/);
  assert.match(css,/\.app-shell::before\{[^}]*position:fixed[^}]*linear-gradient\(var\(--edge\)[^}]*#f4f6f2[^}]*var\(--edge\)/);
  assert.match(css,/body::before\{top:0;height:calc\(var\(--safe-top\) \+ [1-9]\d*px\)/);
  assert.match(css,/body::after\{bottom:0;height:calc\(var\(--safe-bottom\)/);
  for (const source of [css,overlay]) {
    assert.match(source,/\*\{[^}]*-webkit-tap-highlight-color:transparent/);
    assert.match(source,/:focus-visible[^{}]*\{[^}]*outline:2px solid/);
  }
});

test('Android 模型目录只内部横滑且供应商名称始终单行横排', () => {
  assert.match(html, /class="segmented model-provider-rail" id="modelProviderRail"/);
  assert.match(css, /\.model-provider-rail\{[^}]*overflow-x:auto[^}]*overflow-y:hidden/);
  assert.match(css, /\.model-provider-rail button\{[^}]*flex:0 0 auto!important[^}]*white-space:nowrap!important[^}]*word-break:keep-all/);
  assert.match(css, /html,body\{max-width:100%;overflow-x:hidden\}/);
});

test('Android Sheet 固定在视口内，正文滚动而操作区不随正文错位', () => {
  const fixed = css.slice(css.indexOf('/* Keep the sheet anchored'));
  assert.match(fixed, /\.sheet\{display:flex;flex-direction:column;height:88vh;height:88dvh;[^}]*overflow:hidden;[^}]*transform:translateX\(-50%\);transition:none/);
  assert.match(fixed, /\.sheet\.open\{transform:translateX\(-50%\);visibility:visible/);
  assert.match(fixed, /\.sheet-body\{display:block;flex:1 1 0;min-height:0;overflow-y:auto/);
  assert.match(fixed, /\.sheet-footer\{position:static;bottom:auto/);
});

test('请求与用量趋势恢复附件网格、面积、通栏卡片与短日期', () => {
  assert.match(css, /\.telemetry-chart\{margin:0\}/);
  const draw = html.slice(html.indexOf('function telemetryDrawSeriesChart'), html.indexOf('function telemetrySetKpiTone'));
  assert.match(draw, /index<4/);
  assert.match(draw, /class:'chart-area',fill:'#70bd8c'/);
  const render = html.slice(html.indexOf('function telemetryRenderSvg'), html.indexOf('function telemetryTableCell'));
  assert.match(render, /area: true/);
  assert.match(render, /'月'\+Number\(match\[3\]\)\+'日'/);
  assert.doesNotMatch(render, /'至 '/);
});

test('弹层打开不自动弹键盘，主动输入时随可视区域避让', () => {
  const open = html.slice(html.indexOf('function openWorkspaceSheet'), html.indexOf('function closeWorkspaceSheet'));
  assert.match(open, /\$\('sheetClose'\)\.focus/);
  assert.doesNotMatch(open, /input:not/);
  assert.match(css, /body\.keyboard-open \.sheet\{bottom:var\(--keyboard-inset\);height:calc\(var\(--visual-viewport-height,100dvh\) - 16px\);max-height:calc\(var\(--visual-viewport-height,100dvh\) - 16px\)/);
  assert.match(html, /setTimeout\(syncViewport,400\)/);
});

test('模型配置检测弹窗不依赖 Android 合成动画且保留完整滚动正文', () => {
  assert.match(css, /\.probe-overlay\.open\{animation:none\}/);
  assert.match(css, /\.probe-dialog\{height:calc\(100vh - 32px\);height:calc\(100dvh - 32px\);[^}]*animation:none/);
});

test('实时速率连接说明保持单行短文案，完整口径保留在 title', () => {
  assert.match(css, /\.metric-hint\{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis\}/);
  assert.match(html, /'新连接 · ' \+ lat\.connectSamples \+ ' 样本'/);
  assert.match(html, /telemetryConnectCoverage'\)\.title='TCP\/TLS 握手 · 仅新建连接采样'/);
});

test('Android 底栏四个导航按钮与四列布局一一对应，统计不占独立导航位', () => {
  const nav = html.match(/<nav\b[^>]*\bbottom-nav\b[^>]*>([\s\S]*?)<\/nav>/)?.[1];
  assert.ok(nav, '缺少底部导航');
  assert.equal([...nav.matchAll(/<button\b/g)].length, 4);
  assert.deepEqual([...nav.matchAll(/<button\b[^>]*\bdata-page="([^"]+)"/g)].map(match => match[1]),
    ['overview', 'providers', 'diagnostics', 'settings']);
  assert.match(css, /\.nav\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*(?:minmax\(0,\s*1fr\)|1fr)\)/);
  assert.doesNotMatch(css, /\.nav\s*\{[^}]*grid-template-columns:\s*repeat\(5,/);
});

test('仅收起圆球恢复 1.2.61，展开面板保持不变且切换不播放位移动画', () => {
  assert.match(overlay, /<span class="orb-rim"/);
  assert.match(overlay, /<span class="orb-bloom"/);
  assert.match(overlay, /Restored 1\.2\.61 compact orb; the expanded panel above is unchanged/);
  assert.match(overlay, /linear-gradient\(115deg,#192b4b 0%,#203b68 64%,#235278 100%\)/);
  const expand = overlay.match(/async function expand\(\)\{[^\n]+/)[0];
  assert.doesNotMatch(expand, /setTimeout|is-content-out|is-content-in/);
  assert.match(expand, /setSize\(EXPANDED_WIDTH,EXPANDED_HEIGHT\)/);
});
