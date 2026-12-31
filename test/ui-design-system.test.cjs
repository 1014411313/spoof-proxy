'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '../pages/assets/ui.css'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../pages/config.html'), 'utf8');

function hasSelector(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[,}\\s])${escaped}(?=[\\s,.:#>{])`).test(css);
}

test('薄荷森林画布、冷白表面、服务渐变和语义色 token 与唯一附件一致', () => {
  for (const token of [
    '--paper:#fff',
    '--forest:#17382d',
    '--mint:#b4f378',
    '--mint-strong:#67c89a',
    '--blue:#7ab5dd',
    '--amber:#f0b75b',
    '--coral:#e88470',
  ]) assert.ok(css.includes(token), `缺少附件设计 token ${token}`);
  assert.match(css, /linear-gradient\(135deg,#173a2e 0%,#1d4537 55%,#244b3c 100%\)/);
  assert.match(css, /--radius:22px/);
  assert.match(css, /\.metric-card,\.card\{[^}]*box-shadow:0 4px 15px/);
});

test('真实语义结构覆盖运行、遥测、供应商、模型探针与设置页面', () => {
  for (const selector of [
    '.app-shell', '.topbar', '.hero-actions', '.metric-grid', '.hero-chart', '.request-list',
    '.telemetry-panel', '.telemetry-hourly-panel', '.telemetry-hourly-table', '.telemetry-hourly-chart',
    '.providers-screen', '.provider-list', '.provider-row', '.provider-editor-screen', '.key-list', '.provider-section',
    '.model-choice', '.model-item', '.probe-overlay', '.probe-dialog', '.probe-plan', '.probe-checks',
    '.settings-screen', '.settings-stack', '.settings-section',
  ]) assert.ok(hasSelector(selector), `缺少真实语义布局选择器 ${selector}`);

  for (const className of ['page-heading', 'bottom-nav', 'run-screen', 'status-hero', 'telemetry-screen', 'provider-list-screen', 'model-lab-screen', 'settings-screen']) {
    assert.ok(html.includes(className), `DOM 缺少附件语义类 ${className}`);
  }
  assert.match(css, /\.page\.motion-enter\s*\{\s*animation:\s*screenIn 420ms/);
});

test('设置仅保留服务与高级分区，页面、脚本及样式均不再提供旧签到入口', () => {
  const settings = html.slice(html.indexOf('id="settingsPage"'), html.indexOf('</main>'));
  for (const key of ['target', 'section', 'anchor']) {
    const values = [...settings.matchAll(new RegExp(`data-settings-${key}="([^"]+)"`, 'g'))].map(match => match[1]);
    assert.deepEqual(values, ['service', 'advanced'], `设置 ${key} 与实际分区不一致`);
  }
  assert.doesNotMatch(html, /签到|\bcheckin\b|ui\.site\.|siteAuto|siteBrowser|siteAccounts/i);
  assert.doesNotMatch(css, /\.(?:site-|checkin-)|#(?:siteAuto|settingsSiteAuto|screen-checkin)/i);
});

test('附件三列指标与 SVG 仪表保留，加载/错误/禁用/选中/dirty 有明确样式', () => {
  assert.match(css, /\.metric-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css, /\.gauge\s+\.gauge-value\s*\{[^}]*stroke-dasharray:201/);
  assert.match(css, /\.provider-choice\[aria-selected="true"\]/);
  assert.match(css, /\.model-choice\[aria-pressed="true"\]/);
  assert.match(css, /\[aria-busy="true"\]/);
  assert.match(css, /\[aria-invalid="true"\]/);
  assert.match(css, /button:disabled\s*\{/);
  assert.match(css, /\.dirty,\s*\[data-dirty="true"\]/);
});

test('交互保留44px触控，手机导航安全区、键盘 inset 与320/360/440响应式', () => {
  assert.match(css, /button\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /input,\s*select,\s*textarea\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /\.nav button,\s*\.nav-item\s*\{[^}]*min-height:\s*54px/);
  assert.match(css, /@media\s*\(max-width:\s*360px\)/);
  assert.match(css, /@media\s*\(max-width:\s*440px\)/);
  assert.doesNotMatch(css, /@media\s*\(min-width:\s*(?:600|900)px\)/);
  assert.match(css, /env\(safe-area-inset-bottom(?:,[^)]+)?\)/);
  assert.match(css, /--keyboard-inset/);
  const settings = html.slice(html.indexOf('id="settingsPage"'), html.indexOf('</main>'));
  assert.doesNotMatch(settings, /class="stepper|data-stepper=/);
  assert.equal((settings.match(/<input type="range"/g) || []).length, 1);
});

test('附件动效使用 transform/opacity，运行呼吸、图表点、页面和 sheet 均有样式', () => {
  for (const name of ['screenIn', 'heroGlow', 'livePulse', 'ping', 'numberTick', 'dotBlink', 'detailIn', 'fadeIn', 'dialogIn', 'reveal']) {
    assert.match(css, new RegExp(`@keyframes\\s+${name}\\s*\\{`), `缺少 ${name} 动画`);
  }
  for (const match of css.matchAll(/@keyframes\s+[\w-]+\s*\{([^{}]*)\}/g)) {
    for (const declaration of match[1].split(';').map(part => part.trim()).filter(Boolean)) {
      const property = declaration.split(':', 1)[0].trim();
      assert.ok(['from', 'to', '0%', '40%', '50%', '65%', '80%', '100%'].includes(property) || ['opacity', 'transform'].includes(property), `keyframe 使用了非合规动画属性 ${property}`);
    }
  }
  assert.match(css, /\.page\.motion-enter\s*\{\s*animation:\s*screenIn 420ms/);
  assert.match(css, /\.hero-main strong\.bump\s*\{\s*animation:\s*numberTick/);
});

test('完整动效默认启用，只在标准 prefers-reduced-motion 媒体查询中降级', () => {
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.doesNotMatch(css, /@media\s*\(update:\s*slow\)/);
  assert.doesNotMatch(css, /@media[^{}]*update:\s*slow[^{}]*\{[^}]*animation\s*:\s*none/i);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)\{[^}]*animation-duration:\.01ms!important/);
  assert.match(css, /\.gauge \.gauge-value,\.compact-summary \.progress-track i\s*\{\s*transition:\s*none/);
  assert.match(css, /\.page\.motion-enter\s*\{[^}]*opacity:\s*1;\s*transform:\s*none/);
});

test('未发明示例指标或请求数据，真实 SVG/表格保留未知与断线', () => {
  for (const fabricated of ['97.8%', '1,284', 'nova-pro', 'HTTP 200', '642 ms']) {
    assert.ok(!css.includes(fabricated), `CSS 不应引入虚构指标 ${fabricated}`);
  }
  assert.match(css, /\.telemetry-minute-bar/);
  assert.match(css, /\.chart-series\.trend-request-line/);
  assert.match(css, /\.chart-series\.trend-token-line/);
  assert.match(css, /\.telemetry-minute-bar\[data-state="unobserved"\]\s*\{[^}]*repeating-linear-gradient/);
  assert.match(html, /id="hourChart"[^>]*role="img"/);
  assert.match(html, /id="telemetryHourlyRows"/);
  assert.match(html, /id="telemetryTrend"[^>]*role="img"/);
  for (const className of ['page screen run-screen', 'page screen providers-screen', 'page screen model-lab-screen', 'page screen telemetry-screen', 'page screen settings-screen']) {
    assert.ok(html.includes(className), `缺少真实页面结构 ${className}`);
  }
  assert.ok(html.includes('telemetry-hourly-panel') && html.includes('telemetryPanel'), '应保留实际本地遥测数据宿主');
});
