import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createRunProgressState,
  getRunProgressView,
  reduceRunProgress,
} from './state.mjs'

test('Agent 真实事件映射为阶段，不生成百分比', () => {
  const start = createRunProgressState({}, { now: 1000 })
  const writing = reduceRunProgress(start, { type: 'run-start', runId: 'run-1', startedAt: 1000 }, { now: 1000 })
  assert.equal(writing.phase, 'thinking')
  assert.equal(writing.progressText, 'Agent 已开始运行。')
  assert.equal('progress' in writing, false)

  const page = reduceRunProgress(writing, { type: 'tool-start', toolCallId: 't-1', name: 'write_page', activeScreen: { id: 'home', name: '首页' } }, { now: 1500 })
  assert.equal(page.phase, 'writing')
  assert.equal(page.activeScreen.name, '首页')
  assert.equal(page.lastProgressAt, 1500)

  const check = reduceRunProgress(page, { type: 'tool-start', toolCallId: 't-2', name: 'validate_screenshot' }, { now: 1700 })
  assert.equal(check.phase, 'checking')
  const exported = reduceRunProgress(check, { type: 'tool-start', toolCallId: 't-3', name: 'export_bundle' }, { now: 1800 })
  assert.equal(exported.phase, 'exporting')
})

test('审批等待用户、错误和取消保持可理解文本', () => {
  let state = createRunProgressState({}, { now: 1000 })
  state = reduceRunProgress(state, { type: 'run-start', runId: 'run-1', startedAt: 1000 }, { now: 1000 })
  state = reduceRunProgress(state, { type: 'approval-pending', approval: { id: 'approval-1' } }, { now: 1200 })
  assert.equal(state.phase, 'waiting-user')
  assert.match(state.progressText, /确认/)
  state = reduceRunProgress(state, { type: 'run-error', code: 'MODEL_ERROR', message: '上游失败' }, { now: 1400 })
  assert.equal(state.phase, 'failed')
  assert.equal(state.error, '上游失败')
  state = reduceRunProgress(state, { type: 'run-start', runId: 'run-2', startedAt: 2000 }, { now: 2000 })
  state = reduceRunProgress(state, { type: 'cancelled' }, { now: 2300 })
  assert.equal(state.phase, 'cancelled')
  assert.match(state.progressText, /取消/)
})

test('重复快照不刷新无新进展时间，等待用户不误报无进展', () => {
  let state = createRunProgressState({}, { now: 1000 })
  state = reduceRunProgress(state, { type: 'run-start', runId: 'run-1', startedAt: 1000, eventId: 1 }, { now: 1000 })
  state = reduceRunProgress(state, { type: 'tool-start', name: 'write_page', toolCallId: 't-1', eventId: 2 }, { now: 2000 })
  const repeated = reduceRunProgress(state, { type: 'tool-start', name: 'write_page', toolCallId: 't-1', eventId: 2 }, { now: 90000 })
  assert.equal(repeated.lastProgressAt, 2000)
  const waiting = reduceRunProgress(state, { type: 'approval-pending', eventId: 3 }, { now: 3000 })
  const view = getRunProgressView(waiting, { now: 90000, staleAfterMs: 1000 })
  assert.equal(view.stale, false)
  assert.match(view.activityText, /等待你确认/)
})

test('手机生命周期与通知权限由宿主显式值驱动，后台保活默认不保证', () => {
  let state = createRunProgressState({ appState: 'foreground', notificationPermission: 'granted' }, { now: 1000 })
  assert.equal(state.appState, 'foreground')
  assert.equal(state.notificationPermission, 'granted')
  assert.equal(state.backgroundPolicy, 'not-guaranteed')
  state = reduceRunProgress(state, { type: 'app-state', appState: 'background' }, { now: 2000 })
  assert.equal(state.appState, 'background')
  assert.equal(state.lastProgressAt, null)
  state = reduceRunProgress(state, { type: 'background-policy', backgroundPolicy: 'foreground-only' }, { now: 2200 })
  assert.equal(state.backgroundPolicy, 'foreground-only')
  state = reduceRunProgress(state, { type: 'run-start', runId: 'run-mobile', startedAt: 3000 }, { now: 3000 })
  state = reduceRunProgress(state, { type: 'run-complete', status: 'success' }, { now: 4000 })
  state = reduceRunProgress(state, { type: 'app-state', appState: 'background' }, { now: 4500 })
  assert.equal(state.phase, 'completed')
  assert.equal(state.appState, 'background')
})
