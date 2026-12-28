export const SCREENSHOT_ROLES = Object.freeze(['design', 'implementation', 'difference'])
export const COMPARISON_STATUSES = Object.freeze(['invalid-input', 'incompatible', 'pending', 'compared'])

const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const nonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0
const validSize = (value) => plainObject(value)
  && Number.isInteger(value.width) && Number.isInteger(value.height)
  && value.width > 0 && value.height > 0 && value.width <= 20000 && value.height <= 20000
const safeRelativePath = (value) => nonEmptyString(value)
  && !/^[\\/]/.test(value)
  && !/^[a-z]:[\\/]/i.test(value)
  && !value.split(/[\\/]/).some((part) => part === '..')

export function validateScreenshotRecord(record) {
  const errors = []
  if (!plainObject(record)) return { valid: false, errors: [{ path: '$', code: 'expected-object' }] }
  if (!nonEmptyString(record.screenId) || record.screenId.length > 200) errors.push({ path: 'screenId', code: 'invalid-string' })
  if (!SCREENSHOT_ROLES.includes(record.role)) errors.push({ path: 'role', code: 'invalid-role' })
  if (!safeRelativePath(record.path)) errors.push({ path: 'path', code: 'unsafe-relative-path' })
  if (!validSize(record.size)) errors.push({ path: 'size', code: 'invalid-size' })
  if (record.scope !== 'viewport' && record.scope !== 'whole' && record.scope !== 'slot') errors.push({ path: 'scope', code: 'invalid-scope' })
  if (record.format !== undefined && !['png', 'jpeg', 'bmp'].includes(record.format)) errors.push({ path: 'format', code: 'unsupported-format' })
  if (typeof record.state !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(record.state)) errors.push({ path: 'state', code: 'invalid-state' })
  if (record.scroll !== 'top' && record.scroll !== 'bottom' && (!Number.isFinite(record.scroll) || record.scroll < 0)) errors.push({ path: 'scroll', code: 'invalid-scroll' })
  if (typeof record.dark !== 'boolean') errors.push({ path: 'dark', code: 'invalid-boolean' })
  if (record.capturedAt !== undefined && (!nonEmptyString(record.capturedAt) || !Number.isFinite(Date.parse(record.capturedAt)))) errors.push({ path: 'capturedAt', code: 'invalid-date' })
  if (record.checksum !== undefined && (typeof record.checksum !== 'string' || !/^(?:sha256:)?[a-f0-9]{64}$/i.test(record.checksum))) errors.push({ path: 'checksum', code: 'invalid-checksum' })
  return { valid: errors.length === 0, errors }
}

function validateMetrics(metrics, size) {
  const errors = []
  if (!plainObject(metrics)) return { valid: false, errors: [{ path: 'metrics', code: 'expected-object' }], normalized: null }
  if (!nonEmptyString(metrics.engine) || metrics.engine.length > 100) errors.push({ path: 'metrics.engine', code: 'invalid-string' })
  if (!Number.isInteger(metrics.totalPixels) || metrics.totalPixels < 1 || metrics.totalPixels !== size.width * size.height) {
    errors.push({ path: 'metrics.totalPixels', code: 'pixel-count-mismatch' })
  }
  if (!Number.isInteger(metrics.differingPixels) || metrics.differingPixels < 0
    || (Number.isInteger(metrics.totalPixels) && metrics.differingPixels > metrics.totalPixels)) {
    errors.push({ path: 'metrics.differingPixels', code: 'invalid-pixel-count' })
  }
  if (metrics.measuredAt !== undefined && (!nonEmptyString(metrics.measuredAt) || !Number.isFinite(Date.parse(metrics.measuredAt)))) {
    errors.push({ path: 'metrics.measuredAt', code: 'invalid-date' })
  }
  if (metrics.differenceImage !== undefined && !safeRelativePath(metrics.differenceImage)) {
    errors.push({ path: 'metrics.differenceImage', code: 'unsafe-relative-path' })
  }
  const regions = metrics.regions === undefined ? [] : metrics.regions
  if (!Array.isArray(regions)) errors.push({ path: 'metrics.regions', code: 'expected-array' })
  else regions.forEach((region, index) => {
    const at = `metrics.regions[${index}]`
    if (!plainObject(region)) {
      errors.push({ path: at, code: 'expected-object' })
      return
    }
    if (!plainObject(region.bounds) || !['x', 'y', 'width', 'height'].every((key) => Number.isInteger(region.bounds[key]))) {
      errors.push({ path: `${at}.bounds`, code: 'invalid-bounds' })
    } else if (region.bounds.x < 0 || region.bounds.y < 0 || region.bounds.width < 1 || region.bounds.height < 1
      || region.bounds.x + region.bounds.width > size.width || region.bounds.y + region.bounds.height > size.height) {
      errors.push({ path: `${at}.bounds`, code: 'bounds-out-of-range' })
    }
    if (region.severity !== 'low' && region.severity !== 'medium' && region.severity !== 'high') errors.push({ path: `${at}.severity`, code: 'invalid-severity' })
    if (region.differingPixels !== undefined && (!Number.isInteger(region.differingPixels) || region.differingPixels < 0
      || (plainObject(region.bounds) && Number.isInteger(region.bounds.width) && Number.isInteger(region.bounds.height)
        && region.differingPixels > region.bounds.width * region.bounds.height))) {
      errors.push({ path: `${at}.differingPixels`, code: 'invalid-pixel-count' })
    }
    if (region.label !== undefined && (typeof region.label !== 'string' || region.label.length > 300)) errors.push({ path: `${at}.label`, code: 'invalid-string' })
  })
  const normalized = errors.length ? null : {
    engine: metrics.engine,
    totalPixels: metrics.totalPixels,
    differingPixels: metrics.differingPixels,
    ratio: metrics.differingPixels / metrics.totalPixels,
    measuredAt: metrics.measuredAt || null,
    differenceImage: metrics.differenceImage || null,
    regions: regions.map((region) => ({
      bounds: { ...region.bounds },
      severity: region.severity,
      differingPixels: region.differingPixels ?? null,
      label: region.label || null,
    })),
  }
  return { valid: errors.length === 0, errors, normalized }
}

function sameValue(left, right) {
  return left === right
}

function compatibleFields(design, implementation) {
  const mismatches = []
  if (design.screenId !== implementation.screenId) mismatches.push({ field: 'screenId', design: design.screenId, implementation: implementation.screenId })
  if (design.size.width !== implementation.size.width || design.size.height !== implementation.size.height) {
    mismatches.push({ field: 'size', design: design.size, implementation: implementation.size })
  }
  if (design.scope !== implementation.scope) mismatches.push({ field: 'scope', design: design.scope, implementation: implementation.scope })
  for (const field of ['state', 'scroll', 'dark']) {
    if (!sameValue(design[field], implementation[field])) mismatches.push({ field, design: design[field], implementation: implementation[field] })
  }
  return mismatches
}

export function createScreenshotComparison(input = {}) {
  const source = plainObject(input) ? input : {}
  const { design, implementation, metrics } = source
  const designCheck = validateScreenshotRecord(design)
  const implementationCheck = validateScreenshotRecord(implementation)
  const errors = [
    ...designCheck.errors.map((error) => ({ ...error, path: `design.${error.path}` })),
    ...implementationCheck.errors.map((error) => ({ ...error, path: `implementation.${error.path}` })),
  ]
  if (designCheck.valid && design.role !== 'design') errors.push({ path: 'design.role', code: 'expected-design-role' })
  if (implementationCheck.valid && implementation.role !== 'implementation') errors.push({ path: 'implementation.role', code: 'expected-implementation-role' })
  if (errors.length) return { status: 'invalid-input', valid: false, errors, result: null }

  const mismatches = compatibleFields(design, implementation)
  if (mismatches.length) return {
    status: 'incompatible',
    valid: true,
    errors: [],
    result: {
      screenId: design.screenId,
      status: 'incompatible',
      mismatchRatio: null,
      differingPixels: null,
      totalPixels: null,
      differenceImage: null,
      regions: [],
      mismatches,
      warnings: ['截图的屏幕、尺寸、状态、滚动位置或深色模式不一致，差异指标未生成。'],
    },
  }

  if (metrics === undefined || metrics === null) return {
    status: 'pending',
    valid: true,
    errors: [],
    result: {
      screenId: design.screenId,
      status: 'pending',
      mismatchRatio: null,
      differingPixels: null,
      totalPixels: null,
      differenceImage: null,
      regions: [],
      mismatches: [],
      warnings: ['只校验了截图元数据；未执行截图或像素分析。'],
    },
  }

  const checked = validateMetrics(metrics, design.size)
  if (!checked.valid) return { status: 'invalid-input', valid: false, errors: checked.errors, result: null }
  const measured = checked.normalized
  return {
    status: 'compared',
    valid: true,
    errors: [],
    result: {
      screenId: design.screenId,
      status: 'compared',
      mismatchRatio: measured.ratio,
      differingPixels: measured.differingPixels,
      totalPixels: measured.totalPixels,
      differenceImage: measured.differenceImage,
      regions: measured.regions,
      mismatches: [],
      warnings: [],
      engine: measured.engine,
      measuredAt: measured.measuredAt,
    },
  }
}

export function createScreenComparisonReport(comparisons) {
  if (!Array.isArray(comparisons)) return { valid: false, errors: [{ path: '$', code: 'expected-array' }], report: null }
  const results = []
  const errors = []
  const seen = new Set()
  comparisons.forEach((comparison, index) => {
    const output = createScreenshotComparison(comparison)
    if (!output.valid) errors.push(...output.errors.map((error) => ({ ...error, path: `[${index}].${error.path}` })))
    else {
      const id = output.result.screenId
      if (seen.has(id)) errors.push({ path: `[${index}].design.screenId`, code: 'duplicate-screen-comparison' })
      seen.add(id)
      results.push(output.result)
    }
  })
  if (errors.length) return { valid: false, errors, report: null }
  const compared = results.filter((result) => result.status === 'compared')
  const pendingCount = results.filter((result) => result.status === 'pending').length
  const incompatibleCount = results.filter((result) => result.status === 'incompatible').length
  const totalPixels = compared.reduce((total, result) => total + result.totalPixels, 0)
  const differingPixels = compared.reduce((total, result) => total + result.differingPixels, 0)
  return {
    valid: true,
    errors: [],
    report: {
      screens: results,
      summary: {
        screenCount: results.length,
        comparedCount: compared.length,
        pendingCount,
        incompatibleCount,
        totalPixels: compared.length ? totalPixels : null,
        differingPixels: compared.length ? differingPixels : null,
        mismatchRatio: totalPixels > 0 ? differingPixels / totalPixels : null,
      },
    },
  }
}
