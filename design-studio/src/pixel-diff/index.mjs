export const DEFAULT_MAX_PIXELS = 4_194_304
export const DEFAULT_MAX_REGIONS = 1_000
export const MAX_IMAGE_DIMENSION = 8_192
export const MAX_REGION_LIMIT = 10_000

const supportedChannels = new Set([1, 3, 4])
const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const uint8Data = (value) => value instanceof Uint8Array || value instanceof Uint8ClampedArray
const validDimension = (value) => Number.isSafeInteger(value) && value > 0 && value <= MAX_IMAGE_DIMENSION

function validateFrame(frame, path) {
  const errors = []
  if (!plainObject(frame)) return { errors: [{ path, code: 'expected-object' }], value: null }

  if (!validDimension(frame.width)) errors.push({ path: `${path}.width`, code: 'invalid-dimension' })
  if (!validDimension(frame.height)) errors.push({ path: `${path}.height`, code: 'invalid-dimension' })
  if (!uint8Data(frame.data)) errors.push({ path: `${path}.data`, code: 'expected-uint8-array' })

  if (errors.length) return { errors, value: null }

  const totalPixels = frame.width * frame.height
  if (!Number.isSafeInteger(totalPixels)) {
    return { errors: [{ path, code: 'invalid-pixel-count' }], value: null }
  }

  let channels = frame.channels
  if (channels !== undefined && (!Number.isInteger(channels) || !supportedChannels.has(channels))) {
    return { errors: [{ path: `${path}.channels`, code: 'unsupported-channel-count' }], value: null }
  }
  if (channels === undefined) {
    channels = [...supportedChannels].find((candidate) => frame.data.length === totalPixels * candidate)
    if (channels === undefined) {
      return { errors: [{ path: `${path}.data`, code: 'cannot-infer-channel-count' }], value: null }
    }
  }

  const expectedLength = totalPixels * channels
  if (!Number.isSafeInteger(expectedLength) || frame.data.length !== expectedLength) {
    return { errors: [{ path: `${path}.data`, code: 'pixel-buffer-length-mismatch' }], value: null }
  }

  return {
    errors,
    value: {
      width: frame.width,
      height: frame.height,
      channels,
      data: frame.data,
      totalPixels,
    },
  }
}

function validateOptions(options) {
  const errors = []
  if (!plainObject(options)) return { errors: [{ path: 'options', code: 'expected-object' }], value: null }

  const pixelThreshold = options.pixelThreshold === undefined ? 0 : options.pixelThreshold
  if (!Number.isInteger(pixelThreshold) || pixelThreshold < 0 || pixelThreshold > 255) {
    errors.push({ path: 'options.pixelThreshold', code: 'invalid-threshold' })
  }

  const maxMismatchRatio = options.maxMismatchRatio
  if (maxMismatchRatio !== undefined && (!Number.isFinite(maxMismatchRatio) || maxMismatchRatio < 0 || maxMismatchRatio > 1)) {
    errors.push({ path: 'options.maxMismatchRatio', code: 'invalid-ratio-threshold' })
  }

  const maxPixels = options.maxPixels === undefined ? DEFAULT_MAX_PIXELS : options.maxPixels
  if (!Number.isSafeInteger(maxPixels) || maxPixels < 1 || maxPixels > DEFAULT_MAX_PIXELS) {
    errors.push({ path: 'options.maxPixels', code: 'invalid-pixel-limit' })
  }

  const maxRegions = options.maxRegions === undefined ? DEFAULT_MAX_REGIONS : options.maxRegions
  if (!Number.isSafeInteger(maxRegions) || maxRegions < 1 || maxRegions > MAX_REGION_LIMIT) {
    errors.push({ path: 'options.maxRegions', code: 'invalid-region-limit' })
  }

  const connectivity = options.connectivity === undefined ? 8 : options.connectivity
  if (connectivity !== 4 && connectivity !== 8) {
    errors.push({ path: 'options.connectivity', code: 'invalid-connectivity' })
  }

  if (errors.length) return { errors, value: null }
  return { errors, value: { pixelThreshold, maxMismatchRatio, maxPixels, maxRegions, connectivity } }
}

function frameSize(frame) {
  return { width: frame.width, height: frame.height }
}

function incompatibleResult(reference, actual, reasons) {
  return {
    status: 'incompatible',
    referenceSize: frameSize(reference),
    actualSize: frameSize(actual),
    referenceChannels: reference.channels,
    actualChannels: actual.channels,
    reasons,
    totalPixels: null,
    differingPixels: null,
    unchangedPixels: null,
    mismatchRatio: null,
    mismatchPercent: null,
    regions: [],
    regionCount: 0,
    regionsTruncated: false,
  }
}

function tooLargeResult(reference, actual, maxPixels) {
  return {
    status: 'too-large',
    referenceSize: frameSize(reference),
    actualSize: frameSize(actual),
    totalPixels: null,
    differingPixels: null,
    unchangedPixels: null,
    mismatchRatio: null,
    mismatchPercent: null,
    regions: [],
    regionCount: null,
    regionsTruncated: false,
    maxPixels,
    requestedPixels: reference.totalPixels,
  }
}

function collectRegions(differenceBits, width, height, totalPixels, maxRegions, connectivity) {
  let queue = new Uint32Array(Math.min(totalPixels, 1_024))
  let regionCount = 0
  const regions = []
  const hasDifference = (index) => (differenceBits[index >>> 3] & (1 << (index & 7))) !== 0
  const clearDifference = (index) => {
    differenceBits[index >>> 3] &= ~(1 << (index & 7))
  }
  let head = 0
  let tail = 0

  const enqueue = (index) => {
    if (tail === queue.length) {
      if (head > 0) {
        queue.copyWithin(0, head, tail)
        tail -= head
        head = 0
      }
      if (tail === queue.length) {
        const nextLength = Math.min(totalPixels, Math.max(queue.length + 1, queue.length * 2))
        const next = new Uint32Array(nextLength)
        next.set(queue.subarray(head, tail))
        tail -= head
        head = 0
        queue = next
      }
    }
    queue[tail] = index
    tail += 1
  }

  for (let start = 0; start < totalPixels; start += 1) {
    if (!hasDifference(start)) continue
    regionCount += 1
    clearDifference(start)
    head = 0
    tail = 0
    enqueue(start)

    let minX = width
    let minY = height
    let maxX = -1
    let maxY = -1
    let differingPixels = 0

    while (head < tail) {
      const index = queue[head]
      head += 1
      const x = index % width
      const y = Math.floor(index / width)
      differingPixels += 1
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y

      const yStart = Math.max(0, y - 1)
      const yEnd = Math.min(height - 1, y + 1)
      const xStart = Math.max(0, x - 1)
      const xEnd = Math.min(width - 1, x + 1)
      for (let nextY = yStart; nextY <= yEnd; nextY += 1) {
        for (let nextX = xStart; nextX <= xEnd; nextX += 1) {
          const dx = Math.abs(nextX - x)
          const dy = Math.abs(nextY - y)
          if (dx === 0 && dy === 0) continue
          if (connectivity === 4 && dx + dy !== 1) continue
          const nextIndex = nextY * width + nextX
          if (!hasDifference(nextIndex)) continue
          clearDifference(nextIndex)
          enqueue(nextIndex)
        }
      }
    }

    if (regions.length < maxRegions) {
      regions.push({
        bounds: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
        differingPixels,
      })
    }
  }

  return { regions, regionCount, regionsTruncated: regionCount > regions.length }
}

export function comparePixelFrames(referenceFrame, actualFrame, options = {}) {
  const referenceCheck = validateFrame(referenceFrame, 'reference')
  const actualCheck = validateFrame(actualFrame, 'actual')
  const optionsCheck = validateOptions(options)
  const errors = [...referenceCheck.errors, ...actualCheck.errors, ...optionsCheck.errors]
  if (errors.length) return { valid: false, errors, result: null }

  const reference = referenceCheck.value
  const actual = actualCheck.value
  const settings = optionsCheck.value
  const reasons = []
  if (reference.width !== actual.width || reference.height !== actual.height) reasons.push('size-mismatch')
  if (reference.channels !== actual.channels) reasons.push('channel-mismatch')
  if (reasons.length) return { valid: true, errors: [], result: incompatibleResult(reference, actual, reasons) }

  if (reference.totalPixels > settings.maxPixels) {
    return { valid: true, errors: [], result: tooLargeResult(reference, actual, settings.maxPixels) }
  }

  const differenceBits = new Uint8Array(Math.ceil(reference.totalPixels / 8))
  let differingPixels = 0
  let sumChannelDelta = 0
  let maximumChannelDelta = 0
  for (let index = 0; index < reference.totalPixels; index += 1) {
    const offset = index * reference.channels
    let maximum = 0
    for (let channel = 0; channel < reference.channels; channel += 1) {
      const delta = Math.abs(reference.data[offset + channel] - actual.data[offset + channel])
      if (delta > maximum) maximum = delta
      sumChannelDelta += delta
    }
    if (maximum > maximumChannelDelta) maximumChannelDelta = maximum
    if (maximum > settings.pixelThreshold) {
      differenceBits[index >>> 3] |= 1 << (index & 7)
      differingPixels += 1
    }
  }

  const mismatchRatio = differingPixels / reference.totalPixels
  const regionOutput = collectRegions(
    differenceBits,
    reference.width,
    reference.height,
    reference.totalPixels,
    settings.maxRegions,
    settings.connectivity,
  )
  const passed = settings.maxMismatchRatio === undefined ? null : mismatchRatio <= settings.maxMismatchRatio
  const result = {
    status: 'compared',
    referenceSize: frameSize(reference),
    actualSize: frameSize(actual),
    size: frameSize(reference),
    channels: reference.channels,
    totalPixels: reference.totalPixels,
    differingPixels,
    unchangedPixels: reference.totalPixels - differingPixels,
    mismatchRatio,
    mismatchPercent: mismatchRatio * 100,
    maxChannelDelta: maximumChannelDelta,
    meanChannelDelta: sumChannelDelta / (reference.totalPixels * reference.channels),
    pixelThreshold: settings.pixelThreshold,
    maxMismatchRatio: settings.maxMismatchRatio ?? null,
    passed,
    connectivity: settings.connectivity,
    ...regionOutput,
  }
  return { valid: true, errors: [], result }
}

function formatPercent(value) {
  return `${(value * 100).toFixed(2)}%`
}

function formatSize(size) {
  return `${size.width} × ${size.height}`
}

export function formatPixelDiffResult(output, { maxRegions = 5 } = {}) {
  if (!plainObject(output)) return '像素差异结果不可用：输入不是结果对象。'
  if (!Number.isSafeInteger(maxRegions) || maxRegions < 0 || maxRegions > MAX_REGION_LIMIT) {
    return '像素差异结果不可用：区域展示数量无效。'
  }
  if (output.valid === false) {
    const codes = Array.isArray(output.errors) ? output.errors.map((error) => error?.code).filter((code) => typeof code === 'string') : []
    return codes.length ? `像素差异输入无效：${[...new Set(codes)].join('、')}。` : '像素差异输入无效。'
  }

  const result = output.result ?? output
  if (!plainObject(result) || typeof result.status !== 'string') return '像素差异结果不可用：缺少有效状态。'
  if (result.status === 'incompatible') {
    const reasons = Array.isArray(result.reasons) ? result.reasons.join('、') : 'unknown'
    return `图片无法比较（${reasons}）：参考图 ${formatSize(result.referenceSize)}，目标图 ${formatSize(result.actualSize)}。`
  }
  if (result.status === 'too-large') {
    return `图片超过处理上限：${result.requestedPixels} 像素（上限 ${result.maxPixels}）；未生成差异统计。`
  }
  if (result.status !== 'compared'
    || !Number.isSafeInteger(result.totalPixels)
    || !Number.isSafeInteger(result.differingPixels)
    || !Number.isFinite(result.mismatchRatio)) {
    return '像素差异结果不可用：统计数据不完整。'
  }

  const lines = [
    `像素差异：${result.differingPixels}/${result.totalPixels}（${formatPercent(result.mismatchRatio)}）`,
    `图片尺寸：${formatSize(result.size)}；单像素通道阈值：${result.pixelThreshold}`,
  ]
  if (result.passed !== null) {
    lines.push(`整体阈值：${result.passed ? '通过' : '未通过'}（允许差异率 ${formatPercent(result.maxMismatchRatio)}）`)
  }
  lines.push(`差异块：${result.regionCount} 个（连通方式 ${result.connectivity} 邻接）`)
  const shownRegions = Array.isArray(result.regions) ? result.regions.slice(0, maxRegions) : []
  shownRegions.forEach((region, index) => {
    lines.push(`  ${index + 1}. x=${region.bounds.x}, y=${region.bounds.y}, ${region.bounds.width}×${region.bounds.height}，差异像素 ${region.differingPixels}`)
  })
  if (result.regionCount > shownRegions.length || result.regionsTruncated) {
    lines.push(`  其余区域未展示；结果最多保留 ${result.regions?.length ?? 0} 个区域详情。`)
  }
  return lines.join('\n')
}
