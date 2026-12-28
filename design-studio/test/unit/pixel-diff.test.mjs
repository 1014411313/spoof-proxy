import test from 'node:test'
import assert from 'node:assert/strict'
import { comparePixelFrames, formatPixelDiffResult } from '../../src/pixel-diff/index.mjs'

const gray = (width, height, pixels) => ({ width, height, channels: 1, data: Uint8Array.from(pixels) })

test('pixel diff uses strict channel thresholds and retains a known zero result', () => {
  const exact = comparePixelFrames(gray(2, 1, [12, 24]), gray(2, 1, [12, 24]), { maxMismatchRatio: 0 })
  assert.equal(exact.result.status, 'compared')
  assert.equal(exact.result.differingPixels, 0)
  assert.equal(exact.result.mismatchRatio, 0)
  assert.equal(exact.result.passed, true)

  const threshold = comparePixelFrames(gray(3, 1, [100, 100, 100]), gray(3, 1, [110, 111, 90]), {
    pixelThreshold: 10,
    maxMismatchRatio: 0.5,
  })
  assert.equal(threshold.result.differingPixels, 1)
  assert.equal(threshold.result.mismatchRatio, 1 / 3)
  assert.equal(threshold.result.passed, true)
  assert.equal(threshold.result.maxChannelDelta, 11)
})

test('pixel diff distinguishes four-neighbor diagonal regions and caps details, not counts', () => {
  const reference = gray(3, 3, Array(9).fill(0))
  const actual = gray(3, 3, [1, 0, 0, 0, 1, 0, 0, 0, 1])
  const four = comparePixelFrames(reference, actual, { connectivity: 4, maxRegions: 2 })
  const eight = comparePixelFrames(reference, actual, { connectivity: 8 })
  assert.equal(four.result.regionCount, 3)
  assert.equal(four.result.regions.length, 2)
  assert.equal(four.result.regionsTruncated, true)
  assert.equal(eight.result.regionCount, 1)
  assert.deepEqual(eight.result.regions[0], { bounds: { x: 0, y: 0, width: 3, height: 3 }, differingPixels: 3 })
})

test('pixel diff returns unknown statistics for incompatible or over-limit images', () => {
  const mismatch = comparePixelFrames(gray(1, 1, [0]), gray(2, 1, [0, 0]))
  assert.equal(mismatch.result.status, 'incompatible')
  assert.deepEqual(mismatch.result.reasons, ['size-mismatch'])
  assert.equal(mismatch.result.totalPixels, null)
  assert.match(formatPixelDiffResult(mismatch), /无法比较/)

  const tooLarge = comparePixelFrames(gray(3, 2, Array(6).fill(0)), gray(3, 2, Array(6).fill(1)), { maxPixels: 5 })
  assert.equal(tooLarge.result.status, 'too-large')
  assert.equal(tooLarge.result.requestedPixels, 6)
  assert.equal(tooLarge.result.differingPixels, null)
  assert.match(formatPixelDiffResult(tooLarge), /未生成差异统计/)
})

test('pixel diff rejects malformed frame buffers and invalid thresholds', () => {
  const badLength = comparePixelFrames({ width: 2, height: 1, channels: 3, data: new Uint8Array(3) }, gray(2, 1, [0, 0]))
  const badThreshold = comparePixelFrames(gray(1, 1, [0]), gray(1, 1, [0]), { pixelThreshold: -1 })
  assert.equal(badLength.valid, false)
  assert.equal(badLength.errors[0].code, 'pixel-buffer-length-mismatch')
  assert.equal(badThreshold.valid, false)
  assert.equal(badThreshold.errors[0].code, 'invalid-threshold')
})
