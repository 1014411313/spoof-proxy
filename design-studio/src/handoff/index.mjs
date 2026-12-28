export {
  CODE_TARGETS,
  CODE_TARGET_IDS,
  detectFramework,
  getCodeTarget,
  isCodeTarget,
} from './targets.mjs'
export {
  HANDOFF_MARKDOWN_FILE,
  HANDOFF_SCHEMA_VERSION,
  createHandoffDocument,
  renderHandoffMarkdown,
  validateHandoffDocument,
} from './document.mjs'
export {
  COMPARISON_STATUSES,
  SCREENSHOT_ROLES,
  createScreenComparisonReport,
  createScreenshotComparison,
  validateScreenshotRecord,
} from './comparison.mjs'
export {
  STRATEGY_EXECUTION_MODE,
  createTargetStrategy,
  createTargetStrategyRegistry,
  defaultTargetStrategyRegistry,
} from './strategy.mjs'
