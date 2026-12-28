const STYLE = `
.command-ui, .command-ui * { box-sizing: border-box; min-width: 0; }
.command-ui {
  width: 100%; color: var(--text, #17202a); overflow-wrap: anywhere;
  font: var(--ds-body, 13px)/1.5 var(--font, system-ui, sans-serif);
}
.command-ui [hidden] { display: none; }
.command-ui :is(button,input) { font: inherit; color: inherit; }
.command-ui button { min-height: var(--ds-control,44px); border: 1px solid var(--line, #d6dde5); border-radius: 8px; background: var(--surface, #fff); cursor: pointer; }
.command-ui :is(button,input):focus-visible { outline: 2px solid var(--accent, #2458b8); outline-offset: 1px; }
.command-ui button:disabled { cursor: not-allowed; opacity: .65; }
.command-ui button:active:not(:disabled) { opacity: .76; }
.command-ui .command-ui__trigger {
  display: inline-flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
  max-width: 100%; padding: 8px 12px; background: var(--accent, #2458b8); border-color: transparent; color: var(--on-accent, #fff); font-weight: 650;
}
.command-ui__shortcut, .command-ui__option-hint { display: inline-flex; align-items: center; gap: 3px; flex-wrap: wrap; justify-content: flex-end; }
.command-ui__key {
  display: inline-block; padding: 1px 5px; border: 1px solid var(--line, #d6dde5); border-radius: 5px;
  background: var(--surface-muted, #f4f6f8); color: var(--text-muted, #465566); font: 600 11px/1.5 ui-monospace, monospace;
}
.command-ui__live, .command-ui[data-inline="true"] .command-ui__header {
  position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%);
}
.command-ui__backdrop { position: fixed; z-index: 10000; inset: 0; display: grid; grid-template-columns: minmax(0,1fr); place-items: center; padding: 10px; background: rgba(12, 16, 25, .55); }
.command-ui__dialog {
  display: flex; flex-direction: column; width: min(680px, 100%); max-height: calc(100vh - 20px); max-height: calc(100dvh - 20px);
  overflow-y: auto; border: 1px solid var(--line, #d6dde5); border-radius: var(--ds-corner, 10px); background: var(--surface, #fff); box-shadow: var(--shadow);
  padding: var(--ds-pad, 12px); gap: var(--ds-gap, 8px);
}
.command-ui__header, .command-ui__footer, .command-ui__search-wrap, .command-ui__filter-bar { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 8px; }
.command-ui__title { margin: 0; font-size: 15px; }
.command-ui__description { margin: 2px 0 0; font-size: 12px; color: var(--text-muted, #465566); }
.command-ui .command-ui__close { flex: none; width: 44px; font-size: 20px; }
.command-ui__search {
  width: 100%; min-height: var(--ds-control, 44px); padding: 8px 10px;
  border: 1px solid var(--line-strong, #717d8b); border-radius: 8px; background: var(--surface, #fff);
}
.command-ui__search::placeholder { color: var(--text-subtle, #536273); opacity: 1; }
.command-ui .command-ui__reset { flex: none; padding-inline: 10px; color: var(--accent, #2458b8); }
.command-ui__categories { display: flex; flex-wrap: wrap; gap: 5px; flex: none; }
.command-ui .command-ui__category { display: inline-flex; align-items: center; justify-content: center; gap: 4px; max-width: 100%; padding: 5px 9px; font-size: 12px; }
.command-ui .command-ui__category[aria-pressed="true"] { background: var(--accent, #2458b8); border-color: transparent; color: var(--on-accent, #fff); font-weight: 650; }
.command-ui__category-count { font-size: 11px; font-variant-numeric: tabular-nums; }
.command-ui__filter-bar, .command-ui__footer { color: var(--text-muted, #465566); font-size: var(--ds-caption, 12px); flex-wrap: wrap; }
.command-ui__filter { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; min-height: 44px; }
.command-ui__filter input { margin: 0; accent-color: var(--accent, #2458b8); width: 16px; height: 16px; }
.command-ui__results-wrap { display: flex; flex-direction: column; min-height: 120px; }
.command-ui__results { min-height: 120px; max-height: min(480px, 56vh); overflow-y: auto; overscroll-behavior: contain; }
.command-ui__group { margin: 0 0 8px; }
.command-ui__group-title { margin: 0 0 5px; color: var(--text-muted, #465566); font-size: var(--ds-caption, 12px); }
.command-ui .command-ui__option {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding: 8px 10px; border-radius: 0; text-align: left;
}
.command-ui__option + .command-ui__option { margin-top: -1px; }
.command-ui .command-ui__option:first-of-type { border-radius: 8px 8px 0 0; }
.command-ui .command-ui__option:last-of-type { border-radius: 0 0 8px 8px; }
.command-ui .command-ui__option:only-of-type { border-radius: 8px; }
.command-ui .command-ui__option[aria-selected="true"]:not(:disabled), .command-ui__option:not(:disabled):hover { position: relative; border-color: var(--accent, #2458b8); background: var(--accent-soft, #e6efff); }
.command-ui__option-copy { display: grid; gap: 1px; }
.command-ui__option-label { font-size: var(--ds-body, 13px); font-weight: 650; }
.command-ui__option-description { color: var(--text-muted, #465566); font-size: var(--ds-caption, 12px); }
.command-ui__option-hint { max-width: 40%; color: var(--accent, #2458b8); flex: none; font-size: 12px; text-align: end; }
.command-ui__disabled-hint { color: var(--warning, #845000); }
.command-ui__empty { display: grid; gap: 4px; padding: 14px 0; font-size: 12px; color: var(--text-muted, #465566); }
.command-ui__empty strong { color: var(--text, #17202a); font-size: 14px; }
.command-ui__help { display: flex; flex-wrap: wrap; gap: 8px 12px; }
.command-ui__help-item { display: inline-flex; align-items: center; gap: 4px; }
.command-ui__message { margin: 0; color: var(--text-muted, #465566); font-size: 12px; }
.command-ui__message[data-kind="error"] { color: var(--danger, #ae3047); }
.command-ui__message[data-kind="success"] { color: var(--success, #12663f); }
.command-ui[data-inline="true"] .command-ui__trigger[aria-expanded="true"] { display: none; }
.command-ui[data-inline="true"] .command-ui__backdrop { position: static; padding: 0; background: transparent; }
.command-ui[data-inline="true"] .command-ui__dialog { max-height: none; width: min(900px, 100%); border: 0; box-shadow: none; background: transparent; overflow: visible; }
.command-ui[data-inline="true"] .command-ui__results { max-height: none; overflow: visible; }
@media (min-width: 760px) {
  .command-ui[data-inline="true"] .command-ui__results { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; }
}
@media (max-width: 520px) {
  .command-ui .command-ui__category { padding-inline: 7px; }
  .command-ui__footer { display: none; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .command-ui * { scroll-behavior: auto; }
}
`

let mountSequence = 0

function textValue(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim()
  return ''
}

function errorText(error) {
  if (error && typeof error === 'object' && typeof error.message === 'string') return error.message
  return textValue(error) || '未知错误'
}

function commandAction(command) {
  if (typeof command.execute === 'function') return command.execute
  if (typeof command.run === 'function') return command.run
  if (typeof command.action === 'function') return command.action
  if (typeof command.handler === 'function') return command.handler
  return null
}

export function normalizeCommands(commands) {
  if (!Array.isArray(commands)) return []
  const seenIds = new Set()
  return commands.flatMap((command, index) => {
    if (!command || typeof command !== 'object' || Array.isArray(command)) return []
    const requestedId = textValue(command.id) || `command-${index + 1}`
    let id = requestedId
    let suffix = index + 1
    while (seenIds.has(id)) id = `${requestedId}-${suffix++}`
    seenIds.add(id)
    const label = textValue(command.label ?? command.title ?? command.name) || id
    const description = textValue(command.description)
    const requestedCategory = textValue(command.category ?? command.group) || '其他'
    const category = requestedCategory === 'all' ? '其他' : requestedCategory
    const keywords = Array.isArray(command.keywords)
      ? command.keywords.map(textValue).filter(Boolean)
      : textValue(command.keywords).split(/[\s,，]+/).filter(Boolean)
    const action = commandAction(command)
    return [{
      id,
      label,
      description,
      category,
      keywords,
      shortcut: textValue(command.shortcut ?? command.key),
      disabled: command.disabled === true || !action,
      disabledReason: textValue(command.disabledReason) || (command.disabled === true ? '当前不可用' : action ? '' : '此命令没有可执行回调'),
      action,
      raw: command,
    }]
  })
}

export function filterCommands(commands, query = '', category = 'all') {
  const needle = textValue(query).toLocaleLowerCase()
  return commands.filter((command) => {
    if (category !== 'all' && command.category !== category) return false
    if (!needle) return true
    const searchable = [command.label, command.description, command.category, ...command.keywords]
      .join(' ')
      .toLocaleLowerCase()
    return searchable.includes(needle)
  })
}

function parseShortcut(value) {
  const parts = textValue(value).split('+').map((part) => part.trim()).filter(Boolean)
  if (!parts.length) return null
  const keyPart = parts.pop()
  const modifiers = { ctrl: false, meta: false, alt: false, shift: false, mod: false }
  for (const part of parts) {
    const modifier = part.toLowerCase()
    if (modifier === 'mod' || modifier === 'cmdorctrl') modifiers.mod = true
    else if (modifier === 'ctrl' || modifier === 'control') modifiers.ctrl = true
    else if (modifier === 'meta' || modifier === 'cmd' || modifier === 'command') modifiers.meta = true
    else if (modifier === 'alt' || modifier === 'option') modifiers.alt = true
    else if (modifier === 'shift') modifiers.shift = true
    else return null
  }
  const aliases = new Map([['esc', 'escape'], ['space', ' '], ['plus', '+']])
  const key = (aliases.get(keyPart.toLowerCase()) || keyPart).toLowerCase()
  return { key, ...modifiers }
}

export function matchesShortcut(event, shortcut) {
  const parsed = parseShortcut(shortcut)
  if (!parsed) return false
  const key = String(event.key || '').toLowerCase()
  if (key !== parsed.key) return false
  const expectedCtrl = parsed.ctrl || (parsed.mod && !event.metaKey)
  const expectedMeta = parsed.meta || (parsed.mod && !event.ctrlKey)
  return Boolean(event.ctrlKey) === expectedCtrl
    && Boolean(event.metaKey) === expectedMeta
    && Boolean(event.altKey) === parsed.alt
    && Boolean(event.shiftKey) === parsed.shift
}

function shortcutLabel(shortcut) {
  const value = textValue(shortcut)
  return value ? value.split('+').map((part) => part.trim()).filter(Boolean) : []
}

function createElement(doc, tag, className, text) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function statusFrom(context) {
  if (context.loading === true || context.status === 'loading') return 'loading'
  if (context.error || context.status === 'error') return 'error'
  return 'ready'
}

function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false
  if (target.isContentEditable) return true
  return typeof target.matches === 'function' && target.matches('input, textarea, select')
}

export function mount(root, context = {}) {
  if (!root || !root.ownerDocument || typeof root.appendChild !== 'function') throw new TypeError('command-ui mount requires a DOM root')
  const doc = root.ownerDocument
  const hostContext = context && typeof context === 'object' ? context : {}
  const configuredShortcuts = hostContext.shortcuts && typeof hostContext.shortcuts === 'object' ? hostContext.shortcuts : {}
  const commands = normalizeCommands(hostContext.commands).map((command) => {
    const configuredShortcut = configuredShortcuts.commands && typeof configuredShortcuts.commands === 'object'
      ? configuredShortcuts.commands[command.id]
      : configuredShortcuts[command.id]
    return configuredShortcut === undefined ? command : { ...command, shortcut: textValue(configuredShortcut) }
  })
  const openShortcut = textValue(configuredShortcuts.open ?? hostContext.shortcut ?? hostContext.openShortcut ?? hostContext.shortcutKey)
  const instanceId = `command-ui-${++mountSequence}`
  const inline = hostContext.panelId === 'command' && hostContext.open === true
  const hasUnavailable = commands.some((command) => command.disabled)
  const state = {
    open: hostContext.open === true,
    query: '',
    category: 'all',
    onlyAvailable: false,
    activeIndex: 0,
    tabCompleted: false,
    busyId: '',
  }
  const container = createElement(doc, 'section', 'command-ui')
  container.setAttribute('aria-label', textValue(hostContext.label) || '快捷操作')
  container.dataset.inline = String(inline)
  const style = createElement(doc, 'style')
  style.textContent = STYLE
  const trigger = createElement(doc, 'button', 'command-ui__trigger')
  trigger.type = 'button'
  trigger.setAttribute('aria-haspopup', 'dialog')
  trigger.setAttribute('aria-controls', `${instanceId}-dialog`)
  trigger.append(createElement(doc, 'span', 'command-ui__trigger-label', textValue(hostContext.triggerLabel) || '打开命令面板'))
  const triggerShortcut = createElement(doc, 'span', 'command-ui__shortcut')
  triggerShortcut.setAttribute('aria-hidden', 'true')
  shortcutLabel(openShortcut).forEach((key) => triggerShortcut.append(createElement(doc, 'kbd', 'command-ui__key', key)))
  triggerShortcut.hidden = !openShortcut
  trigger.append(triggerShortcut)
  const live = createElement(doc, 'p', 'command-ui__live')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('aria-atomic', 'true')
  container.append(style, trigger, live)
  root.appendChild(container)

  let overlay = null
  let searchInput = null
  let resultsNode = null
  let listboxNode = null
  let categoriesNode = null
  let countNode = null
  let messageNode = null
  let resetButton = null
  let availableCheck = null
  let focusReturnTarget = null
  let disposed = false

  function candidates(category) {
    return filterCommands(commands, state.query, category).filter((command) => !state.onlyAvailable || !command.disabled)
  }

  function filtered() {
    const enabledGroups = new Map()
    const unavailable = []
    for (const command of candidates(state.category)) {
      if (command.disabled) unavailable.push(command)
      else {
        if (!enabledGroups.has(command.category)) enabledGroups.set(command.category, [])
        enabledGroups.get(command.category).push(command)
      }
    }
    return [...enabledGroups.values()].flat().concat(unavailable)
  }

  function resetFilters() {
    if (!state.query && state.category === 'all' && !state.onlyAvailable) return false
    state.query = searchInput.value = ''
    state.category = 'all'
    state.activeIndex = 0
    state.tabCompleted = false
    state.onlyAvailable = false
    if (availableCheck) availableCheck.checked = false
    updateResults()
    return true
  }

  function announce(message, kind = 'info') {
    live.textContent = message
    live.dataset.kind = kind
    live.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite')
  }

  function updateCategoryState() {
    if (!categoriesNode) return
    for (const button of categoriesNode.querySelectorAll('[data-category]')) {
      const selected = button.dataset.category === state.category
      button.setAttribute('aria-pressed', String(selected))
      const count = button.querySelector('.command-ui__category-count')
      if (count) count.textContent = String(candidates(button.dataset.category).length)
    }
  }

  function updateResults(announceCount = true) {
    if (!resultsNode || !listboxNode) return
    const matches = filtered()
    if (resetButton) resetButton.hidden = !state.query && state.category === 'all' && !state.onlyAvailable
    state.activeIndex = Math.max(0, Math.min(state.activeIndex, matches.length - 1))
    const status = statusFrom(hostContext)
    listboxNode.setAttribute('aria-busy', String(status === 'loading' || Boolean(state.busyId)))
    listboxNode.replaceChildren()
    if (status === 'loading') {
      const empty = createElement(doc, 'div', 'command-ui__empty')
      empty.setAttribute('role', 'status')
      empty.append(createElement(doc, 'strong', '', '正在载入命令'))
      empty.append(createElement(doc, 'span', '', '正在获取可执行操作。'))
      listboxNode.append(empty)
      searchInput?.removeAttribute('aria-activedescendant')
      if (countNode) countNode.textContent = '正在载入命令'
      return
    }
    if (status === 'error') {
      const empty = createElement(doc, 'div', 'command-ui__empty')
      empty.setAttribute('role', 'alert')
      empty.append(createElement(doc, 'strong', '', '命令暂不可用'))
      empty.append(createElement(doc, 'span', '', errorText(hostContext.error)))
      listboxNode.append(empty)
      searchInput?.removeAttribute('aria-activedescendant')
      if (countNode) countNode.textContent = '命令载入失败'
      return
    }
    if (!commands.length) {
      const empty = createElement(doc, 'div', 'command-ui__empty')
      empty.append(createElement(doc, 'strong', '', '没有可用命令'))
      empty.append(createElement(doc, 'span', '', '当前工作区没有可用操作，请打开项目后再试。'))
      listboxNode.append(empty)
      searchInput?.removeAttribute('aria-activedescendant')
      if (countNode) countNode.textContent = '0 条命令'
      return
    }
    if (!matches.length) {
      const empty = createElement(doc, 'div', 'command-ui__empty')
      empty.append(createElement(doc, 'strong', '', '没有匹配的命令'))
      empty.append(createElement(doc, 'span', '', '尝试更短的搜索词或选择其他分类。'))
      listboxNode.append(empty)
      searchInput?.removeAttribute('aria-activedescendant')
      if (countNode) countNode.textContent = '0 条匹配结果'
      updateCategoryState()
      return
    }

    const groups = new Map()
    matches.forEach((command, index) => {
      const key = command.disabled ? null : command.category
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push({ command, index })
    })
    for (const [category, entries] of groups) {
      const categoryIndex = [...groups.keys()].indexOf(category)
      const headingId = `${instanceId}-group-${categoryIndex}`
      const group = createElement(doc, 'div', 'command-ui__group')
      group.setAttribute('role', 'group')
      group.setAttribute('aria-labelledby', headingId)
      const heading = createElement(doc, 'h3', 'command-ui__group-title', category ?? '暂不可用')
      heading.id = headingId
      group.append(heading)
      for (const { command, index } of entries) {
        const optionId = `${instanceId}-option-${index}`
        const option = createElement(doc, 'button', 'command-ui__option')
        option.type = 'button'
        option.id = optionId
        option.setAttribute('role', 'option')
        option.setAttribute('aria-selected', String(!command.disabled && index === state.activeIndex))
        option.setAttribute('aria-label', `${command.label}${command.description ? `，${command.description}` : ''}${command.disabled ? `，不可用，${command.disabledReason}` : ''}`)
        option.dataset.commandIndex = String(index)
        option.tabIndex = -1
        option.disabled = command.disabled || Boolean(state.busyId)
        const copy = createElement(doc, 'span', 'command-ui__option-copy')
        copy.append(createElement(doc, 'span', 'command-ui__option-label', command.label))
        if (command.description) copy.append(createElement(doc, 'span', 'command-ui__option-description', command.description))
        option.append(copy)
        const hint = createElement(doc, 'span', 'command-ui__option-hint')
        if (command.disabled) hint.append(createElement(doc, 'span', 'command-ui__disabled-hint', command.disabledReason || '不可用'))
        else if (!command.shortcut || command.id === state.busyId) hint.append(createElement(doc, 'span', '', command.id === state.busyId ? '执行中…' : inline ? '打开 ›' : '执行'))
        if (command.shortcut) {
          const shortcut = createElement(doc, 'span', 'command-ui__shortcut')
          shortcut.setAttribute('aria-hidden', 'true')
          shortcutLabel(command.shortcut).forEach((key) => shortcut.append(createElement(doc, 'kbd', 'command-ui__key', key)))
          hint.append(shortcut)
        }
        option.append(hint)
        option.addEventListener('click', () => { void executeCommand(command) })
        group.append(option)
      }
      listboxNode.append(group)
    }
    const available = matches.filter((item) => !item.disabled).length
    const active = available ? matches[state.activeIndex] : null
    if (active) {
      const optionId = `${instanceId}-option-${state.activeIndex}`
      if (!inline || state.activeIndex) listboxNode.querySelector(`#${optionId}`)?.scrollIntoView?.({ block: 'nearest' })
      searchInput?.setAttribute('aria-activedescendant', optionId)
    } else searchInput?.removeAttribute('aria-activedescendant')
    const count = `${available} 项可执行${matches.length > available ? ` · ${matches.length - available} 项不可用` : ''}`
    if (countNode) countNode.textContent = count
    if (announceCount) announce(`${count}${active ? `，当前选择：${active.label}` : ''}`)
    updateCategoryState()
  }

  function closePanel(restoreFocus = true) {
    if (!state.open) return
    state.open = false
    overlay?.remove()
    overlay = null
    searchInput = null
    resultsNode = null
    listboxNode = null
    categoriesNode = null
    countNode = null
    messageNode = null
    resetButton = null
    availableCheck = null
    trigger.setAttribute('aria-expanded', 'false')
    if (restoreFocus) {
      const target = focusReturnTarget && focusReturnTarget !== doc.body && focusReturnTarget.isConnected
        ? focusReturnTarget
        : trigger
      target.focus?.()
    }
  }

  function setMessage(message, kind = 'info') {
    announce(message, kind)
    if (messageNode) {
      messageNode.textContent = message
      messageNode.dataset.kind = kind
      messageNode.hidden = !message
    }
  }

  async function executeCommand(command) {
    if (!command || command.disabled || state.busyId || statusFrom(hostContext) !== 'ready') return
    state.busyId = command.id
    setMessage(`正在执行：${command.label}`)
    updateResults(false)
    try {
      const response = await command.action.call(command.raw, command.raw)
      if (disposed) return
      if (response === false) throw new Error('操作未完成，请稍后重试。')
      setMessage(`已执行：${command.label}`, 'success')
      if (hostContext.closeOnExecute !== false && !inline) closePanel(true)
    } catch (error) {
      setMessage(`执行失败：${errorText(error)}`, 'error')
      state.busyId = ''
      updateResults(false)
    } finally {
      state.busyId = ''
      if (state.open) updateResults(false)
    }
  }

  function focusSearch() {
    searchInput?.focus()
    if (searchInput && state.query) searchInput.setSelectionRange?.(state.query.length, state.query.length)
  }

  function openPanel(returnTarget = doc.activeElement) {
    if (disposed || state.open) return
    focusReturnTarget = returnTarget
    state.open = true
    state.activeIndex = 0
    createPanel()
    trigger.setAttribute('aria-expanded', 'true')
    focusSearch()
  }

  function createPanel() {
    const backdrop = createElement(doc, 'div', 'command-ui__backdrop')
    backdrop.dataset.commandUiBackdrop = 'true'
    backdrop.addEventListener('click', (event) => {
      if (!inline && event.target === backdrop) closePanel(true)
    })
    const dialog = createElement(doc, 'section', 'command-ui__dialog')
    dialog.id = `${instanceId}-dialog`
    dialog.setAttribute('role', inline ? 'region' : 'dialog')
    if (!inline) dialog.setAttribute('aria-modal', 'true')
    dialog.setAttribute('aria-labelledby', `${instanceId}-title`)
    dialog.setAttribute('aria-describedby', `${instanceId}-description`)
    const header = createElement(doc, 'header', 'command-ui__header')
    const heading = createElement(doc, 'div', 'command-ui__heading')
    const title = createElement(doc, 'h2', 'command-ui__title', textValue(hostContext.title) || '快捷操作')
    title.id = `${instanceId}-title`
    heading.append(title)
    const defaultDescription = openShortcut
      ? `搜索并运行命令 · ${openShortcut} 打开或关闭`
      : '按名称搜索，点选即可执行。'
    const description = createElement(doc, 'p', 'command-ui__description', textValue(hostContext.description) || defaultDescription)
    description.id = `${instanceId}-description`
    heading.append(description)
    const close = createElement(doc, 'button', 'command-ui__close', '×')
    close.type = 'button'
    close.hidden = inline
    close.setAttribute('aria-label', '关闭命令面板')
    close.addEventListener('click', () => closePanel(true))
    header.append(heading, close)
    dialog.append(header)

    const searchWrap = createElement(doc, 'div', 'command-ui__search-wrap')
    const input = createElement(doc, 'input', 'command-ui__search')
    input.type = 'search'
    input.autocomplete = 'off'
    input.spellcheck = false
    input.placeholder = textValue(hostContext.placeholder) || '搜索操作或关键词'
    input.setAttribute('role', 'combobox')
    input.setAttribute('aria-label', '搜索命令')
    input.setAttribute('aria-autocomplete', 'list')
    input.setAttribute('aria-haspopup', 'listbox')
    input.setAttribute('aria-expanded', 'true')
    input.setAttribute('aria-controls', `${instanceId}-listbox`)
    input.value = state.query
    input.addEventListener('input', () => {
      state.query = input.value
      state.activeIndex = 0
      state.tabCompleted = false
      updateResults()
    })
    resetButton = createElement(doc, 'button', 'command-ui__reset', '重置')
    resetButton.type = 'button'
    resetButton.setAttribute('aria-label', '清空搜索和筛选')
    resetButton.addEventListener('click', () => { resetFilters(); focusSearch() })
    searchWrap.append(input, resetButton)
    dialog.append(searchWrap)

    const categories = createElement(doc, 'div', 'command-ui__categories')
    categories.setAttribute('aria-label', '命令分类')
    const categoryNames = ['all', ...new Set(commands.map((command) => command.category))]
    categoryNames.forEach((category) => {
      const button = createElement(doc, 'button', 'command-ui__category')
      button.type = 'button'
      button.dataset.category = category
      button.setAttribute('aria-pressed', String(category === state.category))
      const label = category === 'all' ? '全部' : category
      button.append(createElement(doc, 'span', '', label))
      button.append(createElement(doc, 'span', 'command-ui__category-count', '0'))
      button.addEventListener('click', () => {
        state.category = category
        state.activeIndex = 0
        state.tabCompleted = false
        updateResults()
      })
      categories.append(button)
    })
    dialog.append(categories)

    const filterBar = createElement(doc, 'div', 'command-ui__filter-bar')
    const count = createElement(doc, 'span', 'command-ui__result-count')
    count.setAttribute('aria-live', 'polite')
    filterBar.append(count)
    if (hasUnavailable) {
      const filter = createElement(doc, 'label', 'command-ui__filter')
      availableCheck = createElement(doc, 'input')
      availableCheck.type = 'checkbox'
      availableCheck.checked = state.onlyAvailable
      availableCheck.addEventListener('change', () => {
        state.onlyAvailable = availableCheck.checked
        state.activeIndex = 0
        state.tabCompleted = false
        updateResults()
      })
      filter.append(availableCheck, doc.createTextNode('只看可执行'))
      filterBar.append(filter)
    }
    dialog.append(filterBar)
    const resultsWrap = createElement(doc, 'div', 'command-ui__results-wrap')
    const results = createElement(doc, 'div', 'command-ui__results')
    results.id = `${instanceId}-listbox`
    results.setAttribute('role', 'listbox')
    results.setAttribute('aria-label', '可用命令')
    resultsWrap.append(results)
    const footer = createElement(doc, 'footer', 'command-ui__footer')
    const help = createElement(doc, 'div', 'command-ui__help')
    help.setAttribute('aria-hidden', 'true')
    for (const [key, label] of [['↑ ↓', '导航'], ['Tab', '补全'], ['Enter', '执行'], ['Esc', '关闭']]) {
      const item = createElement(doc, 'span', 'command-ui__help-item')
      item.append(createElement(doc, 'kbd', 'command-ui__key', key), doc.createTextNode(label))
      help.append(item)
    }
    footer.append(help)
    const message = createElement(doc, 'p', 'command-ui__message')
    message.setAttribute('role', 'status')
    message.hidden = true
    dialog.append(message, resultsWrap, footer)

    backdrop.append(dialog)
    container.append(backdrop)
    overlay = backdrop
    searchInput = input
    resultsNode = resultsWrap
    listboxNode = results
    categoriesNode = categories
    countNode = count
    messageNode = message
    trigger.setAttribute('aria-expanded', 'true')
    updateResults(false)
  }

  function handlePanelKeydown(event) {
    if (event.isComposing || event.defaultPrevented) return
    if (event.key === 'Tab') {
      const matches = filtered()
      if (!event.shiftKey && event.target === searchInput && matches[state.activeIndex] && !matches[state.activeIndex].disabled && !state.tabCompleted) {
        event.preventDefault()
        state.query = matches[state.activeIndex].label
        state.tabCompleted = true
        searchInput.value = state.query
        searchInput.setSelectionRange?.(state.query.length, state.query.length)
        updateResults()
        return
      }
      if (inline) return
      const focusable = [...overlay.querySelectorAll('button:not(:disabled), input:not(:disabled)')]
        .filter((node) => node.getAttribute('tabindex') !== '-1' && !node.hidden)
      if (!focusable.length) {
        event.preventDefault()
        focusSearch()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && doc.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && doc.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
      return
    }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.target === searchInput) {
      if (statusFrom(hostContext) !== 'ready') return
      const matches = filtered().filter((command) => !command.disabled)
      if (!matches.length) return
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      state.activeIndex = (state.activeIndex + delta + matches.length) % matches.length
      state.tabCompleted = false
      updateResults()
    } else if (event.key === 'Enter' && event.target === searchInput) {
      if (statusFrom(hostContext) !== 'ready') return
      const command = filtered()[state.activeIndex]
      if (command) {
        event.preventDefault()
        void executeCommand(command)
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      if (!inline) closePanel(true)
      else if (!resetFilters()) hostContext.onBack?.()
    } else if (event.target?.matches?.('.command-ui__category') && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      const categories = [...categoriesNode.querySelectorAll('.command-ui__category')]
      const current = categories.indexOf(event.target)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? categories.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + categories.length) % categories.length
      event.preventDefault()
      categories[next]?.focus()
    }
  }

  function handleGlobalKeydown(event) {
    if (disposed || event.defaultPrevented || event.isComposing || event.repeat) return
    if (openShortcut && matchesShortcut(event, openShortcut)) {
      event.preventDefault()
      if (state.open) closePanel(true)
      else openPanel(doc.activeElement)
      return
    }
    if (!state.open || statusFrom(hostContext) !== 'ready') return
    if (!isEditableTarget(event.target)) {
      const shortcutCommand = commands.find((command) => command.shortcut && matchesShortcut(event, command.shortcut))
      if (shortcutCommand) {
        event.preventDefault()
        void executeCommand(shortcutCommand)
      }
    }
  }

  trigger.addEventListener('click', () => openPanel(trigger))
  container.addEventListener('keydown', (event) => {
    if (overlay?.contains(event.target)) handlePanelKeydown(event)
  })
  if (openShortcut || commands.some((command) => command.shortcut)) doc.addEventListener('keydown', handleGlobalKeydown)
  trigger.setAttribute('aria-expanded', 'false')

  const unregisterBack = hostContext.registerSystemBackHandler?.(() => {
    if (disposed || !state.open) return false
    if (inline) return resetFilters()
    closePanel(true)
    return true
  })
  if (state.open) {
    focusReturnTarget = doc.activeElement
    createPanel()
    trigger.setAttribute('aria-expanded', 'true')
    if (!inline) focusSearch()
  }

  return () => {
    if (disposed) return
    disposed = true
    state.open = false
    unregisterBack?.()
    if (openShortcut || commands.some((command) => command.shortcut)) doc.removeEventListener('keydown', handleGlobalKeydown)
    overlay?.remove()
    container.remove()
  }
}

export default mount
