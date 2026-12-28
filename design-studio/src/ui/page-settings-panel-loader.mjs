import { canStorePageSettings, createPageSettingsStorage } from './page-settings-storage.mjs'

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.unsubscribe === 'function') return () => value.unsubscribe()
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  return () => {}
}

function settingsFromState(state) {
  return isRecord(state?.pageSettings) ? state.pageSettings : {}
}

function featureSnapshot(state) {
  const settings = settingsFromState(state)
  return { ...state, settings, pageSettings: settings }
}

function hasExplicitChangeCallback(context) {
  const names = ['onChange', 'onSettingsChange', 'settingsChange']
  return [context?.callbacks, context].some((source) =>
    isRecord(source) && names.some((name) => typeof source[name] === 'function'))
}

export function createPageSettingsPanelLoader({ loadModule = () => import('../features/page-settings-ui/index.mjs') } = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The page-settings panel requires a page-settings-ui mount export.')

    return {
      mount(root, context = {}) {
        const designStore = context?.designStore
        if (!designStore) return mountFeature(root, context)
        if (typeof designStore.getState !== 'function'
          || typeof designStore.subscribe !== 'function'
          || typeof designStore.dispatch !== 'function') {
          throw new TypeError('The page-settings panel requires a design store with getState, subscribe, and dispatch.')
        }

        let disposed = false
        const subscriptions = new Set()
        const stopSubscriptions = () => {
          for (const stop of [...subscriptions]) stop()
        }
        const subscribe = (listener) => {
          if (typeof listener !== 'function') throw new TypeError('Page-settings subscriber must be a function.')
          if (disposed) return () => {}
          let active = true
          const stopStore = cleanupOf(designStore.subscribe((state) => {
            if (!disposed && active) listener(featureSnapshot(state))
          }))
          const stop = () => {
            if (!active) return
            active = false
            subscriptions.delete(stop)
            stopStore()
          }
          subscriptions.add(stop)
          return stop
        }
        const settings = settingsFromState(designStore.getState())
        const initialRevision = designStore.getState()?.revision
        const storage = canStorePageSettings(context)
          ? createPageSettingsStorage(context, { isActive: () => !disposed })
          : null
        const panelContext = {
          ...context,
          settings,
          pageSettings: settings,
          callbacks: isRecord(context.callbacks) ? { ...context.callbacks } : {},
        }
        if (typeof context.getState !== 'function') {
          panelContext.getState = () => featureSnapshot(designStore.getState())
        }
        if (typeof context.subscribe !== 'function') panelContext.subscribe = subscribe
        if (!hasExplicitChangeCallback(context)) {
          panelContext.onChange = (nextSettings) => {
            if (disposed) return
            designStore.dispatch({ type: 'page-settings.set', settings: nextSettings })
          }
        }
        const hasExplicitSave = ['onSave', 'save', 'onSaveSettings', 'saveSettings', 'onSavePageSettings']
          .some((name) => typeof context[name] === 'function' || typeof context.callbacks?.[name] === 'function')
        if (!hasExplicitSave && storage) panelContext.onSave = (nextSettings) => storage.save(nextSettings)

        let featureCleanup
        try {
          featureCleanup = cleanupOf(mountFeature(root, panelContext))
        } catch (error) {
          disposed = true
          stopSubscriptions()
          throw error
        }

        if (storage) {
          void storage.load().then((savedSettings) => {
            if (disposed || !savedSettings || designStore.getState()?.revision !== initialRevision) return
            designStore.dispatch({ type: 'page-settings.set', settings: savedSettings })
          }).catch((error) => {
            if (!disposed && typeof context.onStorageError === 'function') context.onStorageError(error)
          })
        }

        return () => {
          if (disposed) return
          disposed = true
          try {
            featureCleanup()
          } finally {
            stopSubscriptions()
          }
        }
      },
    }
  }
}

export default createPageSettingsPanelLoader
