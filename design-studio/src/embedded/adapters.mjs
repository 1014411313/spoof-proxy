import { EMBEDDED_FRAMEWORKS } from './project.mjs'
import { validateEmbeddedScreen } from './screen.mjs'

const FRAMEWORK_SET = new Set(EMBEDDED_FRAMEWORKS)
const ACTIONS = new Set(['compile', 'screenshot'])
const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const SAFE_ID = /^[A-Za-z0-9_-]{1,200}$/
const SAFE_STATE = /^[A-Za-z0-9_-]{0,64}$/

function validateRequest(input) {
  const errors = []
  if (!plainObject(input)) return { valid: false, errors: [{ path: '$', code: 'expected-object' }] }
  if (!ACTIONS.has(input.action)) errors.push({ path: 'action', code: 'unsupported-action' })
  if (!FRAMEWORK_SET.has(input.framework)) errors.push({ path: 'framework', code: 'unsupported-framework' })
  if (typeof input.projectId !== 'string' || !SAFE_ID.test(input.projectId)) errors.push({ path: 'projectId', code: 'invalid-project-id' })
  if (typeof input.projectFingerprint !== 'string' || !/^[a-f0-9]{32,128}$/i.test(input.projectFingerprint)) {
    errors.push({ path: 'projectFingerprint', code: 'invalid-fingerprint' })
  }
  if (typeof input.screenId !== 'string' || !SAFE_ID.test(input.screenId)) errors.push({ path: 'screenId', code: 'invalid-screen-id' })
  if (input.state !== undefined && (typeof input.state !== 'string' || !SAFE_STATE.test(input.state))) errors.push({ path: 'state', code: 'invalid-state' })
  const screen = validateEmbeddedScreen(input.screen, { framework: input.framework, project: input.project })
  if (!screen.valid) errors.push(...screen.errors.map((error) => ({ ...error, path: `screen.${error.path}` })))
  if (input.timeoutMs !== undefined && (!Number.isSafeInteger(input.timeoutMs) || input.timeoutMs < 1 || input.timeoutMs > 10 * 60 * 1000)) {
    errors.push({ path: 'timeoutMs', code: 'out-of-range' })
  }
  return errors.length ? { valid: false, errors } : {
    valid: true,
    errors: [],
    request: {
      action: input.action,
      framework: input.framework,
      projectId: input.projectId,
      projectFingerprint: input.projectFingerprint.toLowerCase(),
      screenId: input.screenId,
      state: input.state ?? '',
      screen: screen.screen,
      timeoutMs: input.timeoutMs ?? null,
    },
  }
}

function validateAdapterResult(action, value) {
  if (!plainObject(value)) return { status: 'failed', error: { code: 'invalid-adapter-result' } }
  if (value.status === 'unsupported') return { status: 'unsupported', error: { code: 'adapter-unsupported' } }
  if (value.status === 'failed') {
    const code = typeof value.error?.code === 'string' && /^[a-z0-9_-]{1,80}$/i.test(value.error.code) ? value.error.code : 'adapter-failed'
    return { status: 'failed', error: { code } }
  }
  if (action === 'compile') {
    const artifact = value.artifact
    if (value.status !== 'compiled' || !plainObject(artifact)
      || typeof artifact.path !== 'string' || !artifact.path.trim() || artifact.path.length > 1024
      || artifact.path.split(/[\\/]/).some((part) => part === '..')
      || (artifact.format !== undefined && (typeof artifact.format !== 'string' || !/^[A-Za-z0-9_.+-]{1,40}$/.test(artifact.format)))) {
      return { status: 'failed', error: { code: 'invalid-adapter-result' } }
    }
    return { status: 'compiled', artifact: { path: artifact.path, format: artifact.format ?? null } }
  }
  const image = value.image
  if (value.status !== 'captured' || !plainObject(image)
    || !['png', 'bmp', 'jpeg'].includes(image.format)
    || !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height)
    || image.width < 1 || image.height < 1
    || (image.reference !== undefined && (typeof image.reference !== 'string' || !image.reference.trim() || image.reference.length > 1024))) {
    return { status: 'failed', error: { code: 'invalid-adapter-result' } }
  }
  return { status: 'captured', image: { format: image.format, width: image.width, height: image.height, reference: image.reference ?? null } }
}

export function createEmbeddedAdapterRegistry(adapters = {}) {
  const registry = new Map()
  const errors = []
  if (!plainObject(adapters)) return { valid: false, errors: [{ path: '$', code: 'expected-object' }], registry: null }
  for (const framework of EMBEDDED_FRAMEWORKS) {
    const candidate = adapters[framework]
    if (candidate === undefined) continue
    if (!plainObject(candidate)) {
      errors.push({ path: framework, code: 'expected-object' })
      continue
    }
    for (const action of ACTIONS) {
      if (candidate[action] !== undefined && typeof candidate[action] !== 'function') {
        errors.push({ path: `${framework}.${action}`, code: 'expected-function' })
      }
    }
    registry.set(framework, { compile: candidate.compile, screenshot: candidate.screenshot })
  }
  for (const name of Object.keys(adapters)) if (!FRAMEWORK_SET.has(name)) errors.push({ path: name, code: 'unsupported-framework' })
  if (errors.length) return { valid: false, errors, registry: null }

  const api = Object.freeze({
    frameworks: Object.freeze([...registry.keys()]),
    supports(framework, action) {
      return FRAMEWORK_SET.has(framework) && ACTIONS.has(action) && typeof registry.get(framework)?.[action] === 'function'
    },
    async run(input, context = {}) {
      const checked = validateRequest(input)
      if (!checked.valid) return { status: 'invalid-input', errors: checked.errors, result: null }
      const adapter = registry.get(checked.request.framework)?.[checked.request.action]
      if (typeof adapter !== 'function') return { status: 'unavailable', errors: [], result: null }
      try {
        const raw = await adapter(Object.freeze({ ...checked.request }), context)
        const result = validateAdapterResult(checked.request.action, raw)
        return { status: result.status, errors: [], result }
      } catch {
        return { status: 'failed', errors: [], result: { status: 'failed', error: { code: 'adapter-threw' } } }
      }
    },
  })
  return { valid: true, errors: [], registry: api }
}

export function validateEmbeddedAdapterRequest(input) {
  return validateRequest(input)
}
