'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../pages/config.html'), 'utf8');
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1]).filter((script) => script.trim());

test('配置页脚本语法有效，底部保存栏与导航共用容器', () => {
  assert.equal(scripts.length, 1);
  for (const script of scripts) new vm.Script(script);
  assert.match(html, /<div id="bottomBar" class="bottom-bar">[\s\S]*?<footer id="saveBar"[\s\S]*?<nav class="nav"[\s\S]*?<\/nav>\s*<\/div>/);
  assert.match(html, /\.bottom-bar\{position:fixed/);
  assert.match(html, /\.footer,\.nav\{position:static/);
});

test('配置页提供实际保护状态、监听范围和窄屏触控样式', () => {
  assert.match(html, /function renderProtectionSummary\(\)/);
  assert.match(html, /const providerEnabled=global&&provider\?\.compactEnabled!==false/);
  assert.match(html, /const trimmed=providerEnabled&&draft\.toolOutputTrim!==false/);
  assert.match(html, /const hinted=providerEnabled&&draft\.contextHint!==false/);
  assert.match(html, /function renderHostStatus\(\)/);
  assert.match(html, /host==='::1'/);
  assert.match(html, /\.provider-choice\{min-height:44px\}/);
  assert.match(html, /\.provider-actions button,\.segmented button,\.filters button,\.pager button,button\.switch\{min-height:40px/);
  assert.match(html, /#testResult\{max-height:180px;overflow:auto/);
});

test('供应商操作并排、密钥显隐只对当前输入值开放，设置字段对齐', () => {
  assert.match(html, /class="provider-list-actions"><button id="addProvider"[\s\S]*?<button id="deleteProvider"/);
  assert.match(html, /reveal\.disabled=!input\.value/);
  assert.match(html, /reveal\.textContent=input\.value\?'显示':'不可回显'/);
  assert.match(html, /input\.type=show\?'text':'password'/);
  assert.match(html, /class="cols listen-fields"[\s\S]*?<small class="listen-hint">/);
  assert.match(html, /class="access-toggles"><label class="toggle"><input id="autoStart"[\s\S]*?<input id="authEnabled"/);
  assert.match(html, /\.access-toggles\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});
