import { CODE_TARGET_IDS, detectFramework, getCodeTarget, isCodeTarget } from './targets.mjs'
import { createHandoffDocument, renderHandoffMarkdown } from './document.mjs'
import { createScreenComparisonReport, createScreenshotComparison } from './comparison.mjs'

export const STRATEGY_EXECUTION_MODE = 'pure'

export function createTargetStrategy(target) {
  if (!isCodeTarget(target)) throw new TypeError(`Unsupported code target: ${String(target)}`)
  const descriptor = getCodeTarget(target)
  return Object.freeze({
    target,
    descriptor,
    executionMode: STRATEGY_EXECUTION_MODE,
    detectProject(input) {
      return detectFramework(input)
    },
    createDocument(input) {
      if (input?.project?.target !== target) return {
        document: null,
        errors: [{ path: 'project.target', code: 'strategy-target-mismatch' }],
      }
      return createHandoffDocument(input)
    },
    renderMarkdown(document) {
      if (document?.project?.target !== target) return {
        markdown: null,
        errors: [{ path: 'project.target', code: 'strategy-target-mismatch' }],
      }
      return renderHandoffMarkdown(document)
    },
    compareScreenshot(input) {
      return createScreenshotComparison(input)
    },
    reportComparisons(input) {
      return createScreenComparisonReport(input)
    },
  })
}

export function createTargetStrategyRegistry(strategies = CODE_TARGET_IDS.map(createTargetStrategy)) {
  if (!Array.isArray(strategies)) throw new TypeError('Strategies must be an array')
  const entries = new Map()
  for (const strategy of strategies) {
    if (!strategy || !isCodeTarget(strategy.target)) throw new TypeError('Each strategy must declare a supported target')
    if (entries.has(strategy.target)) throw new TypeError(`Duplicate strategy for target: ${strategy.target}`)
    for (const method of ['detectProject', 'createDocument', 'renderMarkdown', 'compareScreenshot', 'reportComparisons']) {
      if (typeof strategy[method] !== 'function') throw new TypeError(`Strategy ${strategy.target} must implement ${method}`)
    }
    entries.set(strategy.target, strategy)
  }
  return Object.freeze({
    targets: Object.freeze([...entries.keys()]),
    has(target) {
      return entries.has(target)
    },
    get(target) {
      return entries.get(target) || null
    },
    createDocument(target, input) {
      const strategy = entries.get(target)
      return strategy ? strategy.createDocument(input) : {
        document: null,
        errors: [{ path: 'project.target', code: 'unsupported-target' }],
      }
    },
  })
}

export const defaultTargetStrategyRegistry = createTargetStrategyRegistry()
