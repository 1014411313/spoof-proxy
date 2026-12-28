import test from 'node:test'
import assert from 'node:assert/strict'
import {
  COMPARISON_STATUSES,
  SCREENSHOT_ROLES,
  createScreenshotComparison,
  createScreenComparisonReport,
  validateScreenshotRecord,
} from '../../src/handoff/comparison.mjs'

const screenshot = (role, overrides = {}) => ({
  screenId: 'home',
  role,
  path: `screens/${role}.png`,
  size: { width: 2, height: 2 },
  scope: 'viewport',
  state: 'initial',
  scroll: 'top',
  dark: false,
  ...overrides,
})

const pair = (overrides = {}) => ({
  design: screenshot('design', overrides.design),
  implementation: screenshot('implementation', overrides.implementation),
  ...('metrics' in overrides ? { metrics: overrides.metrics } : {}),
})

test('screenshot roles and comparison statuses expose their supported values', () => {
  assert.deepEqual(SCREENSHOT_ROLES, ['design', 'implementation', 'difference'])
  assert.deepEqual(COMPARISON_STATUSES, ['invalid-input', 'incompatible', 'pending', 'compared'])
})

test('screenshot record validation accepts valid metadata and rejects unsafe boundaries', () => {
  assert.deepEqual(validateScreenshotRecord(screenshot('design', {
    state: 'signed_in-2',
    scroll: 'bottom',
    dark: false,
    capturedAt: '2026-12-24T12:30:00.000Z',
    checksum: `sha256:${'a'.repeat(64)}`,
    format: 'png',
  })), { valid: true, errors: [] })

  const missingMetadata = validateScreenshotRecord({
    screenId: 'home',
    role: 'design',
    path: 'screens/design.png',
    size: { width: 2, height: 2 },
  })
  assert.deepEqual(missingMetadata.errors.map(({ path, code }) => [path, code]), [
    ['scope', 'invalid-scope'],
    ['state', 'invalid-state'],
    ['scroll', 'invalid-scroll'],
    ['dark', 'invalid-boolean'],
  ])

  const invalid = validateScreenshotRecord(screenshot('design', {
    path: '../outside.png',
    size: { width: 0, height: 20001 },
    state: 'bad state',
    scroll: -1,
    dark: 'false',
    capturedAt: 'not-a-date',
    checksum: 'abc',
    format: 'gif',
  }))
  assert.equal(invalid.valid, false)
  assert.deepEqual(invalid.errors.map(({ path, code }) => [path, code]), [
    ['path', 'unsafe-relative-path'],
    ['size', 'invalid-size'],
    ['format', 'unsupported-format'],
    ['state', 'invalid-state'],
    ['scroll', 'invalid-scroll'],
    ['dark', 'invalid-boolean'],
    ['capturedAt', 'invalid-date'],
    ['checksum', 'invalid-checksum'],
  ])
})

test('comparison distinguishes malformed records, wrong roles, incompatible captures and pending pixel work', () => {
  const malformed = createScreenshotComparison({ design: null, implementation: screenshot('implementation') })
  assert.equal(malformed.status, 'invalid-input')
  assert.equal(malformed.valid, false)
  assert.equal(malformed.result, null)

  const wrongRole = createScreenshotComparison({
    design: screenshot('implementation'),
    implementation: screenshot('implementation'),
  })
  assert.equal(wrongRole.status, 'invalid-input')
  assert.ok(wrongRole.errors.some(({ path, code }) => path === 'design.role' && code === 'expected-design-role'))

  const incompatible = createScreenshotComparison(pair({
    design: screenshot('design', { state: 'logged-in' }),
    implementation: screenshot('implementation', { state: 'logged-out' }),
  }))
  assert.equal(incompatible.status, 'incompatible')
  assert.equal(incompatible.valid, true)
  assert.deepEqual(incompatible.result.mismatches, [{
    field: 'state', design: 'logged-in', implementation: 'logged-out',
  }])
  assert.equal(incompatible.result.mismatchRatio, null)

  const pending = createScreenshotComparison(pair())
  assert.equal(pending.status, 'pending')
  assert.equal(pending.result.screenId, 'home')
  assert.match(pending.result.warnings[0], /未执行截图或像素分析/)
})

test('pixel metrics are validated against capture size and normalized into comparison results', () => {
  const compared = createScreenshotComparison(pair({
    metrics: {
      engine: 'pixelmatch',
      totalPixels: 4,
      differingPixels: 1,
      differenceImage: 'diff/home.png',
      regions: [{
        bounds: { x: 1, y: 0, width: 1, height: 2 },
        severity: 'medium',
        differingPixels: 1,
        label: 'button',
      }],
    },
  }))
  assert.equal(compared.status, 'compared')
  assert.equal(compared.result.mismatchRatio, 0.25)
  assert.equal(compared.result.totalPixels, 4)
  assert.equal(compared.result.differingPixels, 1)
  assert.deepEqual(compared.result.regions, [{
    bounds: { x: 1, y: 0, width: 1, height: 2 },
    severity: 'medium',
    differingPixels: 1,
    label: 'button',
  }])

  const invalidMetrics = createScreenshotComparison(pair({
    metrics: {
      engine: 'pixelmatch',
      totalPixels: 3,
      differingPixels: 4,
      regions: [{ bounds: { x: 1, y: 1, width: 2, height: 2 }, severity: 'critical' }],
    },
  }))
  assert.equal(invalidMetrics.status, 'invalid-input')
  assert.equal(invalidMetrics.valid, false)
  assert.ok(invalidMetrics.errors.some(({ path, code }) => path === 'metrics.totalPixels' && code === 'pixel-count-mismatch'))
  assert.ok(invalidMetrics.errors.some(({ path, code }) => path === 'metrics.differingPixels' && code === 'invalid-pixel-count'))
  assert.ok(invalidMetrics.errors.some(({ path, code }) => path === 'metrics.regions[0].bounds' && code === 'bounds-out-of-range'))
  assert.ok(invalidMetrics.errors.some(({ path, code }) => path === 'metrics.regions[0].severity' && code === 'invalid-severity'))
})

test('comparison report aggregates valid states and rejects duplicates or malformed input', () => {
  const report = createScreenComparisonReport([
    pair({ metrics: { engine: 'pixelmatch', totalPixels: 4, differingPixels: 1 } }),
    {
      design: screenshot('design', { screenId: 'detail', size: { width: 1, height: 1 } }),
      implementation: screenshot('implementation', { screenId: 'detail', size: { width: 1, height: 1 } }),
    },
  ])
  assert.equal(report.valid, true)
  assert.deepEqual(report.report.summary, {
    screenCount: 2,
    comparedCount: 1,
    pendingCount: 1,
    incompatibleCount: 0,
    totalPixels: 4,
    differingPixels: 1,
    mismatchRatio: 0.25,
  })

  const duplicate = createScreenComparisonReport([pair(), pair()])
  assert.equal(duplicate.valid, false)
  assert.equal(duplicate.report, null)
  assert.deepEqual(duplicate.errors, [{ path: '[1].design.screenId', code: 'duplicate-screen-comparison' }])

  const invalid = createScreenComparisonReport('not-an-array')
  assert.equal(invalid.valid, false)
  assert.deepEqual(invalid.errors, [{ path: '$', code: 'expected-array' }])
})
