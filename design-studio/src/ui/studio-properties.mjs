import { isSafeInlineBitmap } from '../content-security/index.mjs'
import { createStaticPreview } from './static-preview.mjs'
import { fileTreeError } from './file-tree-errors.mjs'
import { FIELD_GROUPS, choices, colorHex, fieldLabel, fieldValue } from './studio-property-fields.mjs'
import {
  PropertyError, check, currentPath, fileSize, inspect, locksUnchanged, previewSize, previewText, validSelector, validText,
} from './studio-property-source.mjs'

const TITLES = { properties: '元素属性', history: '版本历史', compare: '前后对比', variants: '局部方案', locks: '锁定管理' }
const LIMIT = 8 * 1024 * 1024
const CONFLICT = '原文已变化，未覆盖文件。请刷新后重试。'
const STALE = '页面或选择已变化，请重新打开。'
const BUSY = '正在保存，请稍候。'
const CHOICES = [
  ['简洁', { color: '#172b48', 'background-color': '#f0f5ff', 'border-radius': '6px', 'font-weight': '500' }],
  ['醒目', { color: '#ffffff', 'background-color': '#235ac4', 'border-radius': '12px', 'font-weight': '700' }],
  ['柔和', { color: '#124338', 'background-color': '#dff7ed', 'border-radius': '20px', 'font-weight': '600' }],
]
const CSS = `
.ds-props { --edge:#d7e0ed;--ink:#172a45;--sub:#526681;--paper:#fff;--tint:#f1f5fb;--accent:#2257b8;--error:#a42840;
  display:grid;grid-template-columns:minmax(0,1fr);gap:10px;width:100%;min-width:0;color:var(--ink);background:var(--paper);
  font:400 14px/1.45 system-ui,sans-serif;overflow-wrap:anywhere;color-scheme:light }
.ds-props,.ds-props * { box-sizing:border-box;min-width:0;max-width:100% }
.ds-props [hidden],.ds-props :is(p,div):empty { display:none }
.ds-props p,.ds-props h3 { margin:0 }
.ds-props h3 { font-size:15px }
.ds-props .pr-muted { font-size:13px;color:var(--sub) }
.ds-props .pr-error,.ds-props [aria-invalid=true] { color:var(--error);border-color:var(--error) }
.ds-props .pr-row { display:flex;gap:7px;flex-wrap:wrap;align-items:center }
.ds-props .pr-row>* { flex:1 1 90px }
.ds-props .pr-box,.ds-props details { padding:10px;display:grid;gap:8px;background:var(--tint);border-radius:12px }
.ds-props details { padding-block:0 }
.ds-props summary { cursor:pointer;font-weight:600;line-height:24px;padding:10px 0 }
.ds-props .pr-grid { display:grid;grid-template-columns:repeat(auto-fit,minmax(min(136px,100%),1fr));gap:8px;padding-bottom:12px }
.ds-props label { display:grid;gap:4px;font-size:13px;font-weight:500 }
.ds-props :is(input,button,textarea,select) { margin:0;padding:8px;min-height:44px;font:inherit;border-radius:9px;border:1px solid var(--edge);background:var(--paper);color:var(--ink) }
.ds-props :is(input,textarea,select) { width:100%;font-size:16px }
.ds-props input[type=color] { flex:0 0 44px;height:44px;padding:4px }
.ds-props textarea { resize:vertical;min-height:76px }
.ds-props button { cursor:pointer;font-weight:600;white-space:normal;overflow-wrap:anywhere }
.ds-props button:is(.pr-main,[aria-pressed=true]) { background:var(--accent);color:#fff;border-color:var(--accent) }
.ds-props button:disabled { opacity:.52;cursor:default }
.ds-props :focus-visible { outline:2px solid var(--accent);outline-offset:1px }
.ds-props .pr-sticky { position:sticky;bottom:0;z-index:1;display:grid;gap:6px;background:var(--paper);padding-block:6px }
.ds-props .pr-pair { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px }
.ds-props .pr-shot { width:100%;height:auto;display:block;border:1px solid var(--edge);border-radius:6px }
.ds-props .pr-thumb { width:100%;height:96px;object-fit:contain }
[data-theme=dark] .ds-props { --edge:#40516a;--ink:#f1f5ff;--sub:#b3c5de;--paper:#192230;--tint:#243042;--accent:#3162c2;--error:#ffacb5;color-scheme:dark }
@media (prefers-color-scheme:dark) {
  :root:not([data-theme=light]) .ds-props { --edge:#40516a;--ink:#f1f5ff;--sub:#b3c5de;--paper:#192230;--tint:#243042;--accent:#3162c2;--error:#ffacb5;color-scheme:dark }
}
@media (max-width:360px) { .ds-props .pr-row>* { flex-basis:78px }.ds-props .pr-box,.ds-props details { padding-inline:7px } }
`

function node(tag, text = '', className = '') {
  const element = document.createElement(tag)
  if (text) element.textContent = text
  if (className) element.className = className
  return element
}

function group(className, ...children) {
  const element = node('div', '', className)
  element.append(...children)
  return element
}

const row = (...children) => group('pr-row', ...children)
const hint = text => node('p', text, 'pr-muted')
const reason = error => error instanceof PropertyError ? error.message : fileTreeError(error?.code, '').message || '无法完成操作，请检查文件和工作台连接。'
const time = date => date.toLocaleString('zh-CN', { hour12: false })

function button(text, onClick, primary = false) {
  const element = node('button', text, primary ? 'pr-main' : '')
  element.type = 'button'
  element.addEventListener('click', onClick)
  return element
}

function status() {
  const result = hint('')
  result.setAttribute('role', 'status')
  return (text, error = false) => {
    result.className = error ? 'pr-error' : 'pr-muted'
    result.textContent = text
    return result
  }
}

function scope(state) {
  const path = currentPath(state)
  return path ? JSON.stringify([state.workspace, state.contextKey, state.sessionId, path]) : ''
}

function snapshot(raw, html) {
  const previewBytes = previewSize(html)
  return { raw, html: previewBytes ? html : '', size: fileSize(raw), previewBytes }
}

function selection(items) {
  return JSON.stringify(items.map(({ selector, tag }) => [selector, tag]))
}

function describe(changes) {
  const parts = Object.entries(changes.styles).map(([key, value]) => `${fieldLabel(key)} ${value}`)
  if (changes.text !== undefined) parts.unshift(changes.text ? '修改文字' : '清空文字')
  if (changes.src !== undefined) parts.unshift('替换图片')
  return parts.join('，')
}

export function createProperties(api) {
  const pages = new Map()
  const tickets = new WeakMap()
  let active, busy = false, disposed = false, sequence = 0
  const same = page => !disposed && !!page && scope(api.state()) === page.key && pages.get(page.key) === page
  const current = panel => active === panel && !panel.controller.signal.aborted && same(panel.page)
  const sameChoice = panel => current(panel) && selection(panel.items) === selection(api.state().items || [])
  const dirty = () => busy || !!active?.draft
  const notify = text => { if (!disposed) api.notice(text) }

  function pageFor(state = api.state()) {
    const key = scope(state)
    check(key && !disposed, '请先打开工作区内的 HTML 页面。')
    let page = pages.get(key)
    if (!page) {
      page = { key, path: currentPath(state), contextKey: state.contextKey, locks: new Map(), entries: [], cursor: 0, revision: 0 }
      pages.set(key, page)
    }
    return page
  }

  async function read(page) {
    check(same(page), STALE)
    const value = await window.aicode.fs.read(page.path, { contextKey: page.contextKey, encoding: 'utf8', maxBytes: 524288 })
    check(same(page), STALE)
    const raw = typeof value === 'string' ? value : value?.content
    check(value?.truncated !== true, '读取不完整，请刷新后重试。')
    const size = fileSize(raw)
    check(value?.size === undefined || value.size === size, '读取不完整，请刷新后重试。')
    return raw
  }

  function record(page, entry) {
    page.entries.splice(page.cursor, Infinity, { ...entry, sequence: ++sequence })
    page.cursor = page.entries.length
    trimHistory()
  }

  function trimHistory() {
    const entries = [...pages.values()].flatMap(p => p.entries.map(item => [p, item]))
    let bytes = 0
    for (const [, { before, after }] of entries) bytes += before.size + after.size + before.previewBytes + after.previewBytes
    entries.sort(([, a], [, b]) => a.sequence - b.sequence)
    while (entries.length > 12 || bytes > LIMIT) {
      const [owner, removed] = entries.shift()
      bytes -= removed.before.size + removed.after.size + removed.before.previewBytes + removed.after.previewBytes
      owner.entries.shift()
      owner.cursor = Math.max(0, owner.cursor - 1)
    }
  }

  function release(panel) {
    if (!panel || panel.controller.signal.aborted) return
    panel.controller.abort()
    if (active === panel) {
      if (panel.previewing) api.reset()
      active = null
    }
  }

  function end(panel) {
    if (panel && active === panel) {
      release(panel)
      api.close()
    }
  }

  async function write(page, before, raw, title, detail, panel = active, move = 0) {
    if (busy) { notify(BUSY); return false }
    busy = true
    let saved = false
    const revision = page.revision
    try {
      check(same(page) && page.revision === revision && (!panel || current(panel)), STALE)
      check(raw !== before.raw, '已是这个版本，无需保存。')
      fileSize(raw)
      check(locksUnchanged(document, [...page.locks.values()], before.raw, raw), '此操作会改动锁定的元素，请先解锁。')
      const currentRaw = await read(page)
      check(same(page) && page.revision === revision && (!panel || current(panel)), STALE)
      check(currentRaw === before.raw, CONFLICT)
      let answer
      try { answer = await api.save(page.path, before.raw, raw) } catch (error) {
        if (error?.code) throw error
        throw new PropertyError(`${title}结果未确认，请核对文件写入权限并刷新页面后再试。`)
      }
      check(answer?.ok === true, answer?.conflict ? CONFLICT : '保存失败，请重新读取并核实原文。')
      saved = true
      if (disposed) return true
      page.revision++
      if (move) page.cursor += move
      const after = snapshot(raw, '')
      if (!move) record(page, { before, after, date: new Date(), title, detail })
      if (!same(page)) return true
      end(panel)
      const refreshed = await api.refresh()
      if (same(page)) {
        if (!move && refreshed !== false) {
          Object.assign(after, snapshot(raw, api.state().html))
          trimHistory()
        }
        notify(refreshed === false ? '文件已保存，画布刷新失败，请手动刷新。' : `已${title}。`)
      }
      return true
    } catch (error) {
      if (same(page)) {
        const message = saved ? '文件已保存，画布刷新失败，请手动刷新。' : reason(error)
        if (panel && current(panel)) panel.report(message, true)
        notify(message)
      }
      return saved
    } finally { busy = false }
  }

  async function move(direction) {
    try {
      check(!dirty(), busy ? BUSY : '请先应用或取消正在预览的修改。')
      const page = pageFor()
      const undo = direction === -1
      const entry = page.entries[page.cursor - (undo ? 1 : 0)]
      check(entry, undo ? '暂无可以撤销的修改。' : '暂无可以重做的修改。')
      const [before, target] = undo ? [entry.after, entry.before] : [entry.before, entry.after]
      return write(page, before, target.raw, undo ? '撤销' : '重做', '', active, direction)
    } catch (error) { notify(reason(error)); return false }
  }

  const isLocked = selector => !!pages.get(scope(api.state()))?.locks.has(selector)
  function locks() {
    const records = pages.get(scope(api.state()))?.locks
    if (!records?.size) return ''
    return `以下元素已锁定，请勿修改、移除或间接改变其样式、内容与子元素：\n${[...records.keys()].join('\n')}`
  }

  async function toggleLock() {
    try {
      check(!dirty(), busy ? BUSY : '请先应用或取消正在预览的修改。')
      const state = api.state()
      const page = pageFor(state)
      const items = state.items || []
      check(items.length && items.length <= 24 && items.every(item => validSelector(item.selector)), '请先点选要锁定的元素。')
      const unlock = items.every(item => isLocked(item.selector))
      if (unlock) {
        for (const item of items) page.locks.delete(item.selector)
      } else {
        check(new Set([...page.locks.keys(), ...items.map(item => item.selector)]).size <= 24, '每页最多锁定 24 个元素。')
        const revision = page.revision
        const raw = await read(page)
        check(page.revision === revision && !dirty() && selection(items) === selection(api.state().items || []), STALE)
        inspect(document, raw, state.html, items, [])
        for (const { selector, tag } of items) page.locks.set(selector, { selector, tag })
      }
      page.revision++
      api.highlight(items, unlock ? 'active' : 'reference')
      notify(unlock ? '已解锁所选元素。' : '已锁定所选元素。AI 会收到不修改的提醒。')
      return true
    } catch (error) { notify(reason(error)); return false }
  }

  async function beforeAI() {
    try {
      check(!dirty(), busy ? BUSY : '请先处理未应用的预览。')
      const state = api.state()
      const page = pageFor(state)
      const revision = page.revision
      const raw = await read(page)
      const latest = api.state()
      check(!dirty() && revision === page.revision && latest.fingerprint === state.fingerprint, STALE)
      const before = snapshot(raw, latest.html)
      const ticket = {}
      tickets.set(ticket, { page, before, revision, fingerprint: latest.fingerprint })
      return ticket
    } catch (error) { notify(`未创建 AI 前快照。${reason(error)}`); return null }
  }

  async function afterAI(ticket) {
    const saved = tickets.get(ticket)
    tickets.delete(ticket)
    if (!saved || !same(saved.page)) return false
    const { page, before, revision } = saved
    try {
      const state = api.state()
      const raw = await read(page)
      let latest = api.state()
      check(latest.fingerprint === state.fingerprint, '修改期间页面再次变化，未合并为 AI 版本。')
      if (before.raw === raw) return false
      const stalePreview = () => !latest.html || latest.html === before.html || (saved.fingerprint && latest.fingerprint === saved.fingerprint)
      if (stalePreview() && !dirty() && revision === page.revision) {
        let refreshed = false
        try { refreshed = await api.refresh() === true } catch {}
        const next = api.state()
        check(same(page) && await read(page) === raw, CONFLICT)
        if (refreshed && api.state().fingerprint === next.fingerprint) latest = next
      }
      check(!dirty() && revision === page.revision, '修改期间已有其他操作，未合并为 AI 版本。')
      const after = snapshot(raw, stalePreview() ? '' : latest.html)
      const changed = !locksUnchanged(document, [...page.locks.values()], before.raw, after.raw)
      const detail = changed ? '检测到锁定元素已变化，请对比并核实。' : '本页 HTML 已变化。'
      page.revision++
      record(page, { before, after, date: new Date(), title: 'AI 修改', detail })
      if (!after.html) notify('文件已变化，未取得新版预览。可从版本历史撤销。')
      else if (changed) notify(detail)
      return true
    } catch (error) { if (same(page)) notify(`未创建 AI 后快照。${reason(error)}`); return false }
  }

  function navigate(panel, method, value) {
    if (!current(panel)) return
    end(panel)
    api[method](value)
  }

  function lockList(panel) {
    const { page, body } = panel
    const list = group('pr-box')
    function render() {
      list.replaceChildren()
      if (!page.locks.size) list.append(hint('当前页还没有锁定元素。'))
      for (const [key, item] of page.locks) {
        list.append(hint(key), row(button('定位', () => api.highlight([item], 'reference')), button('解锁', () => {
          if (!current(panel) || busy) return
          page.locks.delete(key)
          page.revision++
          render()
          panel.report('已解锁。')
        })))
      }
    }
    render()
    body.append(hint('本工作台内锁定，保护元素及其内容。AI 仅收到提醒，外部文件和样式表仍可能变化。'), list)
    if (panel.items.length) body.append(button('切换所选锁定状态', async () => { if (sameChoice(panel) && await toggleLock() && current(panel)) render() }))
    body.append(button('回画布点选', () => navigate(panel, 'tool', 'pick')))
  }

  function compare(panel, entry) {
    const { body, page, controller } = panel
    const targets = [['修改前', entry.before], ['修改后', entry.after]]
    const pair = group('pr-pair')
    const approval = group('pr-box')
    const images = []
    const revision = page.revision
    body.append(node('h3', entry.title), hint(`${time(entry.date)} · ${entry.detail}`), pair, approval,
      hint('预览仅显示静态首屏，恢复只写入本页 HTML，不包含关联资源。'), button('查看版本历史', () => open('history')))
    for (const [name, shot] of targets) {
      const sample = hint('正在生成预览…')
      const size = hint(`${shot.size} 字节`)
      const text = previewText(document, shot.html).slice(0, 200)
      const restore = button(`恢复${name}`, () => {
        if (!current(panel) || busy) return
        approval.replaceChildren(hint(`将以${name}版本替换当前 HTML，确认恢复？`),
          row(button('取消', () => approval.replaceChildren()), button('确认恢复', async () => {
            if (!current(panel) || busy) return
            try {
              check(page.revision === revision && panel.baseline, STALE)
              await write(page, panel.baseline, shot.raw, '恢复版本', `${entry.title} · ${name}`, panel)
            } catch (error) { panel.report(reason(error), true) }
          }, true)))
        approval.scrollIntoView({ block: 'nearest' })
        approval.querySelector('button').focus({ preventScroll: true })
      })
      restore.disabled = !panel.baseline || shot.raw === panel.baseline.raw
      const col = group('pr-box', node('strong', name), sample, size, restore)
      pair.append(col)
      if (restore.disabled) col.append(hint(panel.baseline ? '当前文件版本' : '未核实原文，无法恢复'))
      if (text) col.append(hint(text))
      if (!shot.html) {
        sample.textContent = '此版本未取得新预览，已保留原文。'
        continue
      }
      createStaticPreview(document, shot.html, { width: 393, height: 873, signal: controller.signal }).then(image => {
        if (!current(panel)) return
        image.alt = `${name}静态预览`
        image.className = 'pr-shot'
        sample.replaceWith(image)
        images.push(image)
        if (images.length === 2 && images[0].src === images[1].src) {
          pair.before(hint('两个版本的首屏画面相同，HTML 原文不同。请核对首屏以外或脚本中的改动。'))
        }
      }).catch(() => { if (current(panel)) sample.textContent = '此版本无法生成安全截图。' })
    }
  }

  async function history(panel, chosen) {
    const { body, page } = panel
    if (!page.entries.length) {
      body.append(hint('当前页面还没有版本。应用第一次修改后，可在这里对比、撤销或恢复。'))
      return
    }
    if (panel.mode === 'compare') {
      const entry = chosen || page.entries.at(-1)
      try {
        panel.report('正在核对当前文件…')
        const state = api.state()
        const fingerprint = state.fingerprint
        const raw = await read(page)
        if (!current(panel)) return
        const latest = api.state()
        check(latest.fingerprint === fingerprint, STALE)
        const known = page.entries[page.cursor - 1]?.after || page.entries[0]?.before
        check(known && raw === known.raw, CONFLICT)
        panel.baseline = snapshot(raw, latest.html)
        panel.report('')
      } catch (error) { panel.report(`${reason(error)} 只能查看对比。`, true) }
      if (current(panel)) compare(panel, entry)
      return
    }
    const undo = button('撤销', () => move(-1))
    const redo = button('重做', () => move(1))
    undo.disabled = !page.cursor
    redo.disabled = page.cursor === page.entries.length
    body.append(hint('只在本工作台内存中保存，最多 12 次改动，合计不超过 8 MiB，关闭工作台后清空。'), row(undo, redo))
    for (let i = page.entries.length - 1; i >= 0; i--) {
      const entry = page.entries[i]
      const mark = page.cursor === i + 1 ? ' · 当前' : page.cursor <= i ? ' · 已撤销' : ''
      body.append(group('pr-box', node('h3', `${entry.title}${mark}`), hint(time(entry.date)), hint(entry.detail),
        button('对比与恢复', () => open('compare', entry))))
    }
  }

  function renderEditor(panel, model, image) {
    const { body, items, page, report } = panel
    const draft = { styles: {} }
    const errors = new Set()
    const preview = button('查看原版', () => {
      if (panel.previewing) {
        api.reset()
        panel.previewing = false
        preview.textContent = '查看修改'
        report('正在看原版，修改尚未保存。')
      } else update()
    })
    const actions = row(button('取消', () => end(panel)), preview)
    const approval = group('pr-box')
    const apply = button('应用修改', () => {
      if (apply.disabled || busy || !sameChoice(panel)) { report(STALE, true); return }
      const revision = page.revision
      try {
        const raw = model.apply(draft)
        const detail = describe(draft)
        approval.replaceChildren(hint(`将保存到当前 HTML，自动保留修改前后快照。${detail}`), row(
          button('返回编辑', () => approval.replaceChildren()), button('确认保存', async () => {
            if (busy) return
            if (!sameChoice(panel) || page.revision !== revision) { report(STALE, true); return }
            apply.disabled = true
            report(BUSY)
            const ok = await write(page, panel.baseline, raw, image ? '替换图片' : panel.mode === 'variants' ? '应用局部方案' : '应用属性', detail, panel)
            if (!ok && current(panel)) apply.disabled = false
          }, true)))
      } catch (error) { report(reason(error), true) }
    }, true)
    function update() {
      approval.replaceChildren()
      panel.draft = !!describe(draft) || !!errors.size
      preview.textContent = '查看原版'
      apply.disabled = preview.disabled = true
      if (!sameChoice(panel) || errors.size || !panel.draft) {
        if (panel.previewing) api.reset()
        panel.previewing = false
        if (!sameChoice(panel)) report(STALE, true)
        else if (errors.size) report(`请检查${[...errors].map(fieldLabel).join('、')}。`, true)
        else report('更改后仅在画布预览，确认保存才会修改原文。')
        return
      }
      if (items.some(item => api.preview(item.selector, draft) === false)) {
        api.reset()
        panel.previewing = false
        report('无法安全预览，请重新点选。', true)
        return
      }
      panel.previewing = true
      apply.disabled = preview.disabled = false
      report(`预览中 · ${items.length} 个元素 · 尚未保存`)
    }
    function addField([key, title, type, placeholder]) {
      const label = node('label', title)
      const value = model.value(key)
      const options = choices(type)
      const input = node(options ? 'select' : 'input')
      input.name = key
      if (options) {
        const first = node('option', `保持原样${value ? ` · ${options.find(([v]) => v === value)?.[1] || value}` : ''}`)
        first.value = ''
        input.append(first)
        for (const [raw, name] of options) {
          const option = node('option', name)
          option.value = raw
          input.append(option)
        }
      } else {
        input.type = 'text'
        input.maxLength = 128
        input.placeholder = value || (items.length > 1 ? '保持各自原值' : placeholder || '保持原样')
        input.autocomplete = 'off'
      }
      const controls = row(input)
      let picker
      if (type === 'color') {
        picker = node('input')
        picker.type = 'color'
        picker.value = colorHex(value) || '#000000'
        picker.setAttribute('aria-label', `选取${title}`)
        picker.addEventListener('input', () => { input.value = picker.value; change() })
        controls.append(picker)
      }
      function change() {
        const normalized = fieldValue(key, input.value)
        const invalid = !!input.value.trim() && !normalized
        input.setAttribute('aria-invalid', String(invalid))
        if (invalid) errors.add(key)
        else errors.delete(key)
        if (normalized && normalized !== value) draft.styles[key] = normalized
        else delete draft.styles[key]
        if (picker && colorHex(normalized)) picker.value = colorHex(normalized)
        update()
      }
      input.addEventListener(options ? 'change' : 'input', change)
      label.append(controls)
      return label
    }
    if (image) {
      check(model.image, '仅能直接替换普通图片。复杂图形或响应式图片请交给 AI。')
      draft.src = image
      const thumb = node('img', '', 'pr-thumb')
      thumb.src = image
      thumb.alt = '拟替换的图片'
      body.append(thumb, hint('确认后将以位图替换当前图片，保留原有替代文字。'))
    } else if (panel.mode === 'variants') {
      const options = CHOICES.map(([label, styles], index) => {
        const sample = button(`方案 ${index + 1} · ${label}`, () => {
          draft.styles = { ...styles }
          for (const option of options) option.setAttribute('aria-pressed', String(option === sample))
          update()
        })
        sample.setAttribute('aria-pressed', 'false')
        return sample
      })
      const proposals = row(...[1, 2, 3].map(count => button(`${count} 版`, () => navigate(panel, 'compose', `请仅针对所选区域提出 ${count} 版不同的局部设计方案，先说明差异，等我选定后再改，不动其他区域。`))))
      body.append(hint('点选本地方案预览。每次只保留选中的方案，不会叠加。'), ...options, node('h3', '让 AI 提方案'), hint('只会填入草稿，不自动发送。'), proposals)
    } else {
      if (model.text !== undefined && validText(model.text)) {
        const label = node('label', '文字内容')
        const input = node('textarea')
        input.value = model.text
        input.maxLength = 2048
        input.name = 'text'
        input.addEventListener('input', () => {
          const valid = validText(input.value)
          input.setAttribute('aria-invalid', String(!valid))
          if (valid) errors.delete('文字内容')
          else errors.add('文字内容')
          if (valid && input.value !== model.text) draft.text = input.value
          else delete draft.text
          update()
        })
        label.append(input)
        body.append(label)
      } else if (items.length > 1) body.append(hint('仅批量修改指定样式，保留各自的文字、图片和其他属性。'))
      if (model.image) body.append(button('从素材库替换图片', () => navigate(panel, 'tool', 'assets')))
      for (const [title, fields] of FIELD_GROUPS) {
        if (title === '图形' && !model.shapes || title === '图片适配' && !model.image) continue
        const details = node('details')
        details.open = title === '常用'
        details.append(node('summary', title), group('pr-grid', ...fields.map(addField)))
        body.append(details)
      }
    }
    actions.append(apply)
    body.append(group('pr-sticky', report(''), actions, approval))
    update()
  }

  async function editor(panel, image) {
    const { body, items, page, report } = panel
    if (!items.length) {
      body.append(hint('请先点选画布上的元素，再打开属性或局部方案。'), button('去点选', () => navigate(panel, 'tool', 'pick'), true))
      return
    }
    const locked = items.every(item => isLocked(item.selector))
    const lock = button(locked ? '解锁' : '锁定', async () => {
      if (sameChoice(panel) && await toggleLock() && current(panel)) open(panel.mode)
    })
    body.append(row(node('h3', items.length === 1 ? `已选 ${items[0].tag}` : `已选 ${items.length} 个元素`), lock, button('管理锁定', () => open('locks'))), hint(items.length === 1 ? items[0].selector : '批量编辑'))
    if (locked) { report('所选元素已锁定，解锁后才能修改。'); return }
    report('正在核对页面原文…')
    try {
      const raw = await read(page)
      if (!sameChoice(panel)) { if (current(panel)) report(STALE, true); return }
      const model = inspect(document, raw, panel.html, items, [...page.locks.values()])
      panel.baseline = snapshot(raw, panel.html)
      renderEditor(panel, model, image)
    } catch (error) {
      if (!current(panel)) return
      report(reason(error), true)
      body.append(button('填入 AI 草稿', () => navigate(panel, 'compose', image ? '请协助替换选中区域的图片，先确认替换内容再修改。' : '请仅调整所选元素，先提出修改建议，不动其他区域。')))
    }
  }

  async function open(mode = 'properties', chosen, image) {
    if (disposed) return
    if (busy) { notify(BUSY); return }
    if (dirty()) { notify('请先应用或取消正在预览的修改。'); return }
    try {
      const state = api.state()
      const page = pageFor(state)
      release(active)
      const panel = { page, items: state.items || [], html: state.html, mode, controller: new AbortController(), report: status() }
      const root = api.sheet(TITLES[mode] || TITLES.properties, () => release(panel))
      panel.body = group('ds-props', node('style', CSS), panel.report(''))
      root.append(panel.body)
      active = panel
      if (mode === 'history' || mode === 'compare') await history(panel, chosen)
      else if (mode === 'locks') lockList(panel)
      else await editor(panel, image)
    } catch (error) { notify(reason(error)) }
  }

  function replace(url) {
    if (!isSafeInlineBitmap(url)) { notify('请选择不超过 200 KiB 的安全位图。'); return }
    return open('properties', null, url)
  }

  function destroy() {
    release(active)
    disposed = true
    pages.clear()
  }

  return { open, replace, undo: () => move(-1), redo: () => move(1), toggleLock, isLocked, beforeAI, afterAI, locks, dirty, destroy }
}
