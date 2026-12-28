import { MAX_IMAGE_BYTES, MAX_REFERENCES, readLocalImage } from '../features/references-ui/image-file.mjs'

const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/u

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function scopeFrom(value) {
  if (!isRecord(value) || value.visible === false) return null
  const { workspace, contextKey, sessionId } = value
  if (typeof workspace !== 'string' || !workspace.startsWith('/') || workspace === '/' || workspace.length > 4096
    || /[\\]/u.test(workspace) || CONTROLS.test(workspace)
    || workspace.split('/').some((part) => part === '.' || part === '..')
    || typeof contextKey !== 'string' || !contextKey.trim() || contextKey.length > 4096 || CONTROLS.test(contextKey)
    || typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 256 || CONTROLS.test(sessionId)) return null
  return Object.freeze({ workspace: workspace.replace(/\/+$/u, ''), contextKey, sessionId })
}

function sameScope(left, right) {
  return !!left && !!right && left.workspace === right.workspace && left.contextKey === right.contextKey && left.sessionId === right.sessionId
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (typeof value?.dispose === 'function') return () => value.dispose()
  if (typeof value?.unmount === 'function') return () => value.unmount()
  return () => {}
}

function base64(bytes) {
  let value = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) value += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  return btoa(value)
}

function safeName(value) {
  return String(value || 'reference').replace(/\.[^.]*$/u, '').replace(/[^\p{L}\p{N}_-]/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 48) || 'reference'
}

export function createReferencesPanelLoader({ loadModule = () => import('../features/references-ui/index.mjs'), createId } = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('参考图面板缺少可用的挂载入口。')
    return {
      mount(root, context = {}) {
        const bridge = context.aicode
        const fs = bridge?.fs
        const chat = bridge?.chat
        const scope = scopeFrom(context)
        const canUse = !!scope && typeof bridge?.context === 'function' && typeof chat?.setDraft === 'function'
          && ['stat', 'mkdir', 'writeBinary', 'rename', 'delete'].every((name) => typeof fs?.[name] === 'function')
        const records = new Map()
        let disposed = false
        let busy = false
        let counter = 0

        function assertActive(signal) {
          if (disposed || signal?.aborted) throw new Error('参考图面板已关闭或导入已取消，请重新选择图片。')
        }

        async function checkpoint(signal) {
          assertActive(signal)
          if (!scope || typeof bridge?.context !== 'function') throw new Error('无法确认当前对话，请返回聊天页后重试。')
          let current
          try { current = scopeFrom(await bridge.context.call(bridge)) } catch {
            assertActive(signal)
            throw new Error('无法确认当前对话，操作已停止，请重新打开参考图。')
          }
          assertActive(signal)
          if (!sameScope(scope, current)) throw new Error('工作区或对话已切换，请重新打开参考图。')
        }

        async function perform(operation, signal) {
          await checkpoint(signal)
          const value = await operation()
          await checkpoint(signal)
          return value
        }

        function nextId() {
          counter += 1
          const raw = typeof createId === 'function' ? createId()
            : typeof globalThis.crypto?.randomUUID === 'function' ? globalThis.crypto.randomUUID()
              : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
          return `${String(raw).replace(/[^A-Za-z0-9_-]/gu, '').slice(0, 64) || 'image'}-${counter}`
        }

        async function importImage(file, options = {}) {
          assertActive(options.signal)
          if (records.size >= MAX_REFERENCES) throw new Error(`最多保留 ${MAX_REFERENCES} 张图片，请先移除一张。`)
          if (scope && typeof bridge?.context === 'function') await checkpoint(options.signal)
          const image = await readLocalImage(file, { signal: options.signal, view: root?.ownerDocument?.defaultView })
          assertActive(options.signal)
          if (scope && typeof bridge?.context === 'function') await checkpoint(options.signal)
          const id = `local-reference-${nextId()}`
          records.set(id, { file, image, savedPath: '', added: false })
          return { id, source: '本机图片', license: '用户提供，许可未声明' }
        }

        async function writeCopy(record) {
          const directory = `${scope.workspace}/refs`
          const prefix = `${safeName(record.file.name)}-${nextId()}`
          const temporary = `${directory}/.aicode-reference-${nextId()}.tmp`
          let written = false
          let moved = false
          try {
            await perform(() => fs.mkdir.call(fs, directory, { contextKey: scope.contextKey }))
            const temporaryStat = await perform(() => fs.stat.call(fs, temporary, { contextKey: scope.contextKey }))
            if (temporaryStat?.exists !== false) throw new Error('无法分配图片副本路径，请重试。')
            await checkpoint()
            await fs.writeBinary.call(fs, temporary, base64(record.image.bytes), { contextKey: scope.contextKey })
            written = true
            await checkpoint()
            for (let attempt = 0; attempt < 8; attempt += 1) {
              const suffix = attempt ? `-${attempt + 1}` : ''
              const target = `${directory}/${prefix}${suffix}.${record.image.extension}`
              const stat = await perform(() => fs.stat.call(fs, target, { contextKey: scope.contextKey }))
              if (stat?.exists === true) continue
              if (stat?.exists !== false) throw new Error('无法确认目标图片状态，未覆盖任何文件。')
              await checkpoint()
              try { await fs.rename.call(fs, temporary, target, { contextKey: scope.contextKey }) } catch (error) {
                await checkpoint()
                if (error?.code === 'FILE_EXISTS' || error?.code === 'EEXIST') continue
                throw error
              }
              moved = true
              record.savedPath = target
              await checkpoint()
              return target
            }
            throw new Error('图片副本文件名冲突，请稍后重试。')
          } catch (error) {
            if (written && !moved && !disposed) {
              try {
                await checkpoint()
                await fs.delete.call(fs, temporary, { contextKey: scope.contextKey })
              } catch {}
            }
            throw error
          }
        }

        async function addToDesign(reference) {
          assertActive()
          if (!canUse) throw new Error('当前无法保存到工作区或填写草稿；仍可选择、预览和移除图片。')
          if (busy) throw new Error('正在加入设计，请稍候。')
          const record = records.get(reference?.id)
          if (!record || record.file !== reference?.file) throw new Error('请先选择本机图片，不支持网址或已有路径。')
          busy = true
          try {
            await checkpoint()
            if (record.added) return { status: 'drafted', path: record.savedPath, message: '该参考图已加入当前对话草稿，尚未发送。' }
            if (!record.savedPath) await writeCopy(record)
            const stat = await perform(() => fs.stat.call(fs, record.savedPath, { contextKey: scope.contextKey }))
            if (stat?.exists !== true || stat?.isDir === true || stat.size !== record.image.sizeBytes) {
              record.savedPath = ''
              throw new Error('无法确认图片副本完整，未填写对话草稿，请重试。')
            }
            await checkpoint()
            const text = `\n〔参考图〕\n工作区图片副本：${JSON.stringify(record.savedPath)}\n尺寸：${record.image.width} × ${record.image.height} 像素\n请以此图作为当前设计的视觉参考。这是本地文件路径，不是聊天附件。\n`
            try {
              await chat.setDraft.call(chat, text, { sessionId: scope.sessionId, append: true })
            } catch {
              await checkpoint()
              throw new Error('图片副本已保存，草稿未填写；请点击“加入设计”重试，不会重复保存。')
            }
            await checkpoint()
            record.added = true
            return { status: 'drafted', path: record.savedPath, message: '图片副本已保存，真实路径已加入当前对话草稿；尚未发送。' }
          } finally {
            busy = false
          }
        }

        const panelContext = {
          ...context,
          callbacks: {},
          status: 'ready',
          loading: false,
          error: null,
          references: [],
          items: [],
          assets: [],
          getReferences: () => [],
          subscribe: undefined,
          onPickImage: undefined,
          pickImage: undefined,
          onPasteImage: undefined,
          pasteImage: undefined,
          importImage: undefined,
          removeReference: undefined,
          addToDesign: undefined,
          onRetry: undefined,
          retry: undefined,
          maxImageBytes: MAX_IMAGE_BYTES,
          multiple: true,
          description: '选择本机图片，预览后加入设计。图片仅暂存在当前面板。',
          designUseHint: canUse
            ? '可在此粘贴图片。“加入设计”会保存工作区副本、追加真实路径到草稿，不会发送消息。'
            : '可在此粘贴图片。当前无法保存图片或填写草稿，请在聊天页打开后重试。',
          onImportImage: importImage,
          onRemoveReference(reference) {
            assertActive()
            if (busy) throw new Error('正在加入设计，请稍候。')
            records.delete(reference?.id)
          },
          onAddToDesign: canUse ? addToDesign : undefined,
        }
        let cleanup
        try { cleanup = cleanupOf(mountFeature(root, panelContext)) } catch (error) {
          disposed = true
          records.clear()
          throw error
        }
        return () => {
          if (disposed) return
          disposed = true
          records.clear()
          cleanup()
        }
      },
    }
  }
}

export default createReferencesPanelLoader
