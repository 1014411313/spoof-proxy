import { createElementEditDraft } from './element-edit-draft.mjs'

const CHAT_CALLBACK_NAMES = Object.freeze(['onAddToConversation', 'addToConversation', 'onAddToChat', 'addToChat', 'addToChatDraft'])
const MAX_DRAFT_MESSAGE_LENGTH = 16000
const MAX_WORKSPACE_LENGTH = 4096
const MAX_CONTEXT_KEY_LENGTH = 256
const MAX_SESSION_ID_LENGTH = 256
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u

const MESSAGE_BRIDGE_KEYS = Object.freeze([
  'subscribePreviewMessages',
  'subscribeMessages',
  'subscribeElementSelect',
  'onSubscribeElementSelect',
  'subscribeSelection',
  'onPreviewMessage',
  'verifyElementSelectPayload',
  'isTrustedPreviewMessage',
  'validateElementSelectMessage',
  'validatePreviewMessage',
])

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function callbackEntry(context, names) {
  for (const name of names) {
    if (typeof context?.[name] === 'function') return { callback: context[name], owner: context }
  }
  if (isRecord(context?.callbacks)) {
    for (const name of names) {
      if (typeof context.callbacks[name] === 'function') return { callback: context.callbacks[name], owner: context.callbacks }
    }
  }
  return null
}

function trustedResult(value) {
  return value === true || (isRecord(value) && value.ok === true)
}

function hasChatCallback(context) {
  return CHAT_CALLBACK_NAMES.some((name) => typeof context?.[name] === 'function' || typeof context?.callbacks?.[name] === 'function')
}

function scopeValue(value, maxLength) {
  if (typeof value !== 'string') return ''
  const normalized = value.trim()
  return normalized && normalized.length <= maxLength && !CONTROL_CHARACTERS.test(normalized) ? normalized : ''
}

function elementDraftScope(context) {
  return {
    workspace: scopeValue(context?.workspace, MAX_WORKSPACE_LENGTH),
    contextKey: scopeValue(context?.contextKey, MAX_CONTEXT_KEY_LENGTH),
    sessionId: scopeValue(context?.sessionId, MAX_SESSION_ID_LENGTH),
  }
}

function sameElementDraftScope(left, right) {
  return left.workspace === right.workspace
    && left.contextKey === right.contextKey
    && left.sessionId === right.sessionId
}

function elementDraftTaskMessage(draft, source) {
  let serialized
  try { serialized = JSON.stringify(draft) } catch { throw new TypeError('元素修改草稿无法安全序列化。') }
  if (typeof serialized !== 'string' || serialized.length > MAX_DRAFT_MESSAGE_LENGTH) {
    throw new TypeError('元素修改草稿超出当前会话发送上限。')
  }
  const previewPath = typeof source?.url === 'string' ? source.url : ''
  return [
    '用户已在 Design Studio 的安全预览中选择元素，并点击“加入对话”。',
    `当前预览文件：${JSON.stringify(previewPath)}`,
    `安全元素修改草稿：${serialized}`,
    '请在当前 workspace 通过本会话正常工具权限与审批读取对应文件，仅在新 HTML 副本中应用草稿中的纯文本、允许属性和白名单 CSS 修改，不覆盖原网页。不要调用预览 iframe DOM 注入或绕过审批。只有实际修改并读取核实文件后才能报告保存完成；当前请求仅表示草稿已提交/排队，不表示项目文件已更改。',
  ].join('\n')
}

function elementSelectMessage(payload, requestId) {
  return {
    channel: 'aicode-design-studio',
    version: 1,
    type: 'element:select',
    ...(typeof requestId === 'string' && requestId ? { requestId } : {}),
    payload,
  }
}

function isElementSelectEnvelope(value) {
  return isRecord(value)
    && value.channel === 'aicode-design-studio'
    && value.version === 1
    && value.type === 'element:select'
    && Object.hasOwn(value, 'payload')
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  if (value && typeof value.unsubscribe === 'function') return () => value.unsubscribe()
  return () => {}
}

function snapshotSelection(context) {
  try {
    const snapshot = context?.designStore?.getState?.() || context?.designStore?.snapshot
    return snapshot?.selection ?? null
  } catch {
    return null
  }
}

function withoutMessageAliases(context) {
  const panelContext = { ...context }
  for (const key of MESSAGE_BRIDGE_KEYS) delete panelContext[key]
  for (const key of ['callbacks', 'actions', 'handlers']) {
    if (!isRecord(context?.[key])) continue
    const container = { ...context[key] }
    for (const alias of MESSAGE_BRIDGE_KEYS) delete container[alias]
    panelContext[key] = container
  }
  return panelContext
}

function copyScopeVerifier(context) {
  const { workspace, contextKey, sessionId = '', aicode } = context
  if (typeof aicode?.context !== 'function' || !scopeValue(workspace, MAX_WORKSPACE_LENGTH).startsWith('/')
    || !scopeValue(contextKey, MAX_WORKSPACE_LENGTH) || context.visible === false) return null
  return async () => {
    const current = await aicode.context()
    if (!current || current.visible === false || current.workspace !== workspace || current.contextKey !== contextKey
      || (current.sessionId ?? '') !== sessionId) throw new Error('当前工作区或会话已变化，未保存副本。')
  }
}

export function createElementEditPanelLoader({ loadModule = () => import('../features/element-edit/index.mjs'), createExportWriter } = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The element-edit panel requires an element-edit mount export.')
    const validateFeaturePayload = typeof module?.validateElementSelectPayload === 'function'
      ? module.validateElementSelectPayload
      : () => true

    return {
      mount(root, context = {}) {
        let disposed = false
        const suppliedValidator = callbackEntry(context, ['isTrustedPreviewMessage', 'validateElementSelectMessage'])
        const suppliedSubscribe = callbackEntry(context, ['subscribePreviewMessages'])
        const validateSupplied = (value) => {
          if (!suppliedValidator) return false
          try {
            return trustedResult(suppliedValidator.callback.call(suppliedValidator.owner, value))
          } catch {
            return false
          }
        }
        const verifyElementSelectPayload = (payload) => {
          if (!suppliedValidator || !isRecord(payload)) return false
          if (isElementSelectEnvelope(payload)) return verifyElementSelectMessage(payload)
          try {
            if (!validateFeaturePayload(payload)) return false
          } catch {
            return false
          }
          if (validateSupplied(payload)) return true
          return validateSupplied(elementSelectMessage(payload, context.previewRequestId))
        }
        const verifyElementSelectMessage = (value) => {
          if (!suppliedValidator || !isElementSelectEnvelope(value)) return false
          return validateSupplied(value)
        }
        const storeTrustedSelection = (value) => {
          if (disposed || !isRecord(value) || value.type !== 'element:select' || !Object.hasOwn(value, 'payload')) return
          if (!verifyElementSelectMessage(value)) return
          try {
            if (!validateFeaturePayload(value.payload)) return
          } catch {
            return
          }
          const store = context?.designStore
          if (!store || typeof store.dispatch !== 'function') return
          try { store.dispatch({ type: 'element.select', selection: value }) } catch {}
        }
        let bridgeCleanup = () => {}
        const subscribePreviewMessages = suppliedSubscribe
          ? (listener) => {
            const result = suppliedSubscribe.callback.call(suppliedSubscribe.owner, (value) => {
              if (disposed) return false
              storeTrustedSelection(value)
              return listener(value)
            })
            const unsubscribe = cleanupOf(result)
            let active = true
            const stop = () => {
              if (!active) return
              active = false
              unsubscribe()
              if (bridgeCleanup === stop) bridgeCleanup = () => {}
            }
            bridgeCleanup = stop
            return stop
          }
          : undefined
        const initialSelection = snapshotSelection(context)
        const initialSelectionMessage = isElementSelectEnvelope(initialSelection)
          && verifyElementSelectMessage(initialSelection)
          && (() => {
            try { return validateFeaturePayload(initialSelection.payload) } catch { return false }
          })()
          ? initialSelection
          : undefined
        const panelContext = withoutMessageAliases(context)
        delete panelContext.selection
        delete panelContext.selectionPayload
        delete panelContext.initialSelectionPayload
        delete panelContext.elementEditDraft
        delete panelContext.elementEditUnavailable
        if (typeof context.getCurrentPreviewHtml === 'function') {
          try {
            const isActive = () => !disposed
            const writer = createExportWriter?.(context, () => isActive() && (panelContext.elementEditDraft?.isCurrent() ?? true))
            panelContext.elementEditDraft = createElementEditDraft({
              document: root?.ownerDocument || globalThis.document,
              context,
              validators: module,
              verifyMessage: verifyElementSelectMessage,
              verifyScope: copyScopeVerifier(context),
              isActive,
              writer,
            })
          } catch (error) {
            panelContext.elementEditUnavailable = error?.message || '当前安全预览无法创建编辑草稿。'
          }
        }
        panelContext.verifyElementSelectPayload = verifyElementSelectPayload
        if (suppliedValidator) {
          panelContext.isTrustedPreviewMessage = verifyElementSelectMessage
          panelContext.validateElementSelectMessage = verifyElementSelectMessage
        }
        if (subscribePreviewMessages) panelContext.subscribePreviewMessages = subscribePreviewMessages
        if (initialSelectionMessage !== undefined) panelContext.initialSelectionPayload = initialSelectionMessage
        if (!hasChatCallback(context)) {
          const chat = context?.aicode?.chat
          const hostContext = context?.aicode?.context
          const hasHostContext = hostContext !== undefined
          const mountScope = elementDraftScope(context)
          const hasRequiredScope = !!mountScope.sessionId
            && (!hasHostContext || (!!mountScope.workspace && !!mountScope.contextKey && typeof hostContext === 'function'))
          if (typeof chat?.sendMessage === 'function' && hasRequiredScope) {
            panelContext.onAddToConversation = async (draft) => {
              if (disposed) throw new Error('元素编辑面板已卸载，已拒绝提交元素修改草稿。')
              if (hasHostContext) {
                const currentScope = elementDraftScope(await hostContext.call(context.aicode))
                if (disposed) throw new Error('元素编辑面板已卸载，已拒绝提交元素修改草稿。')
                if (!sameElementDraftScope(currentScope, mountScope)) {
                  throw new Error('当前 workspace 上下文已变化，已拒绝提交元素修改草稿。')
                }
              }
              if (disposed) throw new Error('元素编辑面板已卸载，已拒绝提交元素修改草稿。')
              const source = typeof context.getCurrentPreviewSource === 'function'
                ? context.getCurrentPreviewSource()
                : context.currentPreviewSource
              const message = elementDraftTaskMessage(draft, source)
              if (disposed) throw new Error('元素编辑面板已卸载，已拒绝提交元素修改草稿。')
              const response = await chat.sendMessage.call(chat, mountScope.sessionId, message)
              if (disposed) throw new Error('元素编辑面板已卸载，已拒绝提交元素修改草稿。')
              if (!isRecord(response) || response.accepted !== true || (Object.hasOwn(response, 'sessionId') && response.sessionId !== mountScope.sessionId)) {
                throw new Error('当前会话未接受元素修改草稿。')
              }
              return { status: 'queued', service: 'ai-session', accepted: true }
            }
          }
        }
        const callbacks = isRecord(panelContext.callbacks) ? { ...panelContext.callbacks } : null
        if (callbacks) {
          callbacks.verifyElementSelectPayload = verifyElementSelectPayload
          if (suppliedValidator) {
            callbacks.isTrustedPreviewMessage = verifyElementSelectMessage
            callbacks.validateElementSelectMessage = verifyElementSelectMessage
          }
          if (panelContext.onAddToConversation) callbacks.onAddToConversation = panelContext.onAddToConversation
          panelContext.callbacks = callbacks
        }

        let instance
        try {
          instance = mountFeature(root, panelContext)
          if (!suppliedValidator && !panelContext.elementEditDraft && !panelContext.elementEditUnavailable
            && typeof instance?.handleMessage === 'function') instance.handleMessage(undefined)
          if (initialSelectionMessage !== undefined && typeof instance?.handleMessage === 'function') {
            instance.handleMessage(initialSelectionMessage)
          }
        } catch (error) {
          bridgeCleanup()
          throw error
        }
        const cleanup = cleanupOf(instance)
        return () => {
          if (disposed) return
          disposed = true
          try { cleanup() } finally { bridgeCleanup() }
        }
      },
    }
  }
}

export const createElementEditLoader = createElementEditPanelLoader

export default createElementEditPanelLoader
