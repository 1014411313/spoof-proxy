function sameValue(left, right) {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left)
      && Array.isArray(right)
      && left.length === right.length
      && left.every((value, index) => sameValue(value, right[index]))
  }
  if (!left || typeof left !== 'object' || !right || typeof right !== 'object') return false
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]))
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  return () => {}
}

export function createCanvasPanelLoader({ loadModule = () => import('../features/canvas/index.mjs') } = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The canvas panel requires a canvas mount export.')

    return {
      mount(root, context = {}) {
        const designStore = context?.designStore
        if (!designStore) return mountFeature(root, context)

        let disposed = false
        let initialState = designStore.getState()
        const initialScreens = Array.isArray(context.screens)
          ? context.screens
          : Array.isArray(context.initialScreens) ? context.initialScreens : null
        if (initialState.screens.length === 0 && initialScreens?.length) {
          designStore.dispatch({ type: 'screens.replace', screens: initialScreens })
          initialState = designStore.getState()
        }
        const suppliedCallbacks = context.callbacks && typeof context.callbacks === 'object' && !Array.isArray(context.callbacks)
          ? context.callbacks
          : {}
        const callbacks = { ...suppliedCallbacks }

        if (typeof suppliedCallbacks.onChange !== 'function' && typeof context.onChange !== 'function') {
          callbacks.onChange = (change) => {
            let state = designStore.getState()
            if (!sameValue(state.screens, change.screens)) {
              designStore.dispatch({ type: 'screens.replace', screens: change.screens })
              state = designStore.getState()
            }
            if (typeof change.focusedId === 'string'
              && change.focusedId !== state.focusedId
              && state.screens.some((screen) => screen.id === change.focusedId)) {
              designStore.dispatch({ type: 'screen.select', screenId: change.focusedId })
              state = designStore.getState()
            }
            const view = {}
            if (state.zoom !== change.zoom) view.zoom = change.zoom
            if (state.canvasView.pan.x !== change.pan.x || state.canvasView.pan.y !== change.pan.y) view.pan = change.pan
            if (state.canvasView.view !== change.view) view.view = change.view
            if (Object.keys(view).length) designStore.dispatch({ type: 'canvas.view', ...view })
          }
        }

        if (typeof suppliedCallbacks.subscribe !== 'function' && typeof context.subscribe !== 'function') {
          callbacks.subscribe = (listener) => designStore.subscribe((state) => {
            listener({ screens: state.screens, focusedId: state.focusedId })
          })
        }

        if (typeof suppliedCallbacks.onPreviewMessage !== 'function'
          && typeof context.onPreviewMessage !== 'function'
          && typeof context.onCanvasPreviewMessage === 'function') {
          callbacks.onPreviewMessage = (message) => context.onCanvasPreviewMessage(message)
        }

        const panelContext = {
          ...context,
          screens: initialState.screens,
          focusedId: initialState.focusedId,
          zoom: initialState.zoom,
          onChange: context.onChange || callbacks.onChange,
          subscribe: context.subscribe || callbacks.subscribe,
          callbacks,
        }
        const cleanup = cleanupOf(mountFeature(root, panelContext))

        return () => {
          if (disposed) return
          disposed = true
          cleanup()
        }
      },
    }
  }
}
