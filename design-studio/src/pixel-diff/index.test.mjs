import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_MAX_PIXELS, MAX_IMAGE_DIMENSION, comparePixelFrames, formatPixelDiffResult } from './index.mjs'

function grayFrame(width, height, values) {
  return { width, height, channels: 1, data: Uint8Array.from(values) }
}

test('compares identical pixels and treats measured zero difference as known zero', () => {
  const frame = grayFrame(2, 2, [10, 20, 30, 40])
  const output = comparePixelFrames(frame, frame, { maxMismatchRatio: 0 })

  assert.equal(output.valid, true)
  assert.equal(output.result.status, 'compared')
  assert.equal(output.result.totalPixels, 4)
  assert.equal(output.result.differingPixels, 0)
  assert.equal(output.result.mismatchRatio, 0)
  assert.equal(output.result.passed, true)
  assert.equal(output.result.regionCount, 0)
})

test('uses strict per-pixel channel threshold and computes overall gate', () => {
  const reference = grayFrame(3, 1, [100, 100, 100])
  const actual = grayFrame(3, 1, [110, 111, 90])
  const output = comparePixelFrames(reference, actual, { pixelThreshold: 10, maxMismatchRatio: 0.3 })

  assert.equal(output.valid, true)
  assert.equal(output.result.differingPixels, 1)
  assert.equal(output.result.mismatchRatio, 1 / 3)
  assert.equal(output.result.passed, false)
  assert.equal(output.result.maxChannelDelta, 11)
})

test('clusters with configurable four- and eight-neighbor connectivity', () => {
  const reference = grayFrame(3, 3, Array(9).fill(0))
  const actual = grayFrame(3, 3, [1, 0, 0, 0, 1, 0, 0, 0, 0])
  const fourNeighbor = comparePixelFrames(reference, actual, { connectivity: 4 })
  const eightNeighbor = comparePixelFrames(reference, actual, { connectivity: 8 })

  assert.equal(fourNeighbor.result.regionCount, 2)
  assert.equal(eightNeighbor.result.regionCount, 1)
  assert.deepEqual(eightNeighbor.result.regions[0], {
    bounds: { x: 0, y: 0, width: 2, height: 2 },
    differingPixels: 2,
  })
})

test('reports region count even when region details are capped', () => {
  const reference = grayFrame(5, 1, [0, 0, 0, 0, 0])
  const actual = grayFrame(5, 1, [1, 0, 1, 0, 1])
  const output = comparePixelFrames(reference, actual, { connectivity: 4, maxRegions: 2 })

  assert.equal(output.result.regionCount, 3)
  assert.equal(output.result.regions.length, 2)
  assert.equal(output.result.regionsTruncated, true)
})

test('returns an incompatible result with unknown statistics for mismatched dimensions', () => {
  const reference = grayFrame(1, 1, [0])
  const actual = grayFrame(2, 1, [0, 0])
  const output = comparePixelFrames(reference, actual)

  assert.equal(output.valid, true)
  assert.equal(output.result.status, 'incompatible')
  assert.deepEqual(output.result.reasons, ['size-mismatch'])
  assert.equal(output.result.totalPixels, null)
  assert.equal(output.result.differingPixels, null)
  assert.match(formatPixelDiffResult(output), /无法比较/)
})

test('uses strict mobile-oriented dimension and pixel allocation caps', () => {
  assert.equal(DEFAULT_MAX_PIXELS, 4_194_304)
  assert.equal(MAX_IMAGE_DIMENSION, 8_192)
  const oversizedDimension = comparePixelFrames(
    { width: MAX_IMAGE_DIMENSION + 1, height: 1, channels: 1, data: new Uint8Array(1) },
    grayFrame(1, 1, [0]),
  )
  const tooHighPixelLimit = comparePixelFrames(grayFrame(1, 1, [0]), grayFrame(1, 1, [0]), {
    maxPixels: DEFAULT_MAX_PIXELS + 1,
  })

  assert.equal(oversizedDimension.valid, false)
  assert.equal(oversizedDimension.errors[0].code, 'invalid-dimension')
  assert.equal(tooHighPixelLimit.valid, false)
  assert.equal(tooHighPixelLimit.errors[0].code, 'invalid-pixel-limit')
})

test('rejects comparisons above the configurable pixel limit without claiming zero differences', () => {
  const reference = grayFrame(3, 2, [0, 0, 0, 0, 0, 0])
  const actual = grayFrame(3, 2, [1, 1, 1, 1, 1, 1])
  const output = comparePixelFrames(reference, actual, { maxPixels: 5 })

  assert.equal(output.valid, true)
  assert.equal(output.result.status, 'too-large')
  assert.equal(output.result.requestedPixels, 6)
  assert.equal(output.result.totalPixels, null)
  assert.equal(output.result.differingPixels, null)
  assert.match(formatPixelDiffResult(output), /未生成差异统计/)
})

test('validates adapter frames and options at the boundary', () => {
  const badLength = comparePixelFrames({ width: 2, height: 1, channels: 3, data: new Uint8Array(3) }, grayFrame(2, 1, [0, 0]))
  const badThreshold = comparePixelFrames(grayFrame(1, 1, [0]), grayFrame(1, 1, [0]), { pixelThreshold: -1 })

  assert.equal(badLength.valid, false)
  assert.equal(badLength.errors[0].code, 'pixel-buffer-length-mismatch')
  assert.equal(badThreshold.valid, false)
  assert.equal(badThreshold.errors[0].code, 'invalid-threshold')
})

test('formats valid results in Chinese and distinguishes no threshold from a failed threshold', () => {
  const reference = grayFrame(2, 1, [0, 0])
  const actual = grayFrame(2, 1, [1, 0])
  const output = comparePixelFrames(reference, actual, { maxMismatchRatio: 0 })
  const formatted = formatPixelDiffResult(output)

  assert.match(formatted, /像素差异：1\/2（50\.00%）/)
  assert.match(formatted, /整体阈值：未通过/)
  assert.match(formatted, /差异块：1 个/)
})
