export { PrototypeError, ok, fail, asFailure, attempt } from './result.mjs'
export {
  STATE_RE,
  MAX_STATES,
  parseStates,
  statesOfHtml,
  followsMock,
  parseQueryState,
  statesOfText,
  withState,
  expandStates,
  splitStateNames,
  stateName,
} from './states.mjs'
export {
  MAX_EXPRESSION_LENGTH,
  MAX_TOKENS,
  MAX_DATA_STRING_LENGTH,
  BAD_PATH_SEGMENTS,
  parseExpression,
  parsePatch,
  parsePairs,
  parseEach,
  evaluateExpression,
  MockModel,
  createMockModel,
  safeAttributeName,
} from './mock.mjs'
