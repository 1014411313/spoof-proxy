import {
  IMAGE_ACCEPT, MAX_MIX, MAX_REFS, MAX_REFERENCES, canReplace, colorsOf, createResources, filters,
  importImage, makeReference, matches, paletteFromImage, replacement, roleChoices, roles, scopes, strengths,
} from './studio-library-data.mjs'
import { LIBRARY_STYLES } from './studio-library-styles.mjs'

const panels = { gallery: '图库', assets: '素材', motion: '动效', references: '参考' }
const searches = { gallery: '搜风格、配色、排版', assets: '搜图标、字体、画作…', motion: '搜按钮、滑动、加载…' }
const intro = { gallery: '借鉴风格、配色或信息层级', assets: '指定资源，图片可在预览里替换', motion: '点开卡片看动效示意，可触摸或重播' }
const perPage = 18

function sessionOf(api) {
  const { workspace, sessionId } = api.state()
  return JSON.stringify([workspace, sessionId])
}

function newStore() {
  return { favorites: new Set(), recent: [], mix: [], images: [], serial: 0, views: {} }
}

export function createLibrary(api) {
  let session, store, resources, release
  let destroyed = false

  function open(panel = 'gallery') {
    if (destroyed) return
    release?.()
    const key = sessionOf(api)
    if (key !== session) {
      store = newStore()
      session = key
    }
    const { favorites, recent, images, mix, views } = store
    let task = new AbortController()
    let closed = false
    function dispose() {
      closed = true
      task.abort()
    }
    const host = api.sheet('设计资源', dispose)
    release = dispose
    const doc = host.ownerDocument
    const el = (tag, cls = '', text = '') => {
      const node = doc.createElement(tag)
      node.className = cls
      if (text) node.textContent = text
      return node
    }
    const root = el('section', 'dsl')
    const tabs = el('div', 'dsl-tabs')
    const body = el('div', 'dsl-body')
    root.append(el('style', '', LIBRARY_STYLES), tabs, body)
    host.append(root)
    const valid = (signal) => !destroyed && !closed && !signal.aborted && key === sessionOf(api)
    const on = (node, type, callback) => {
      const { signal } = task
      node.addEventListener(type, event => {
        if (valid(signal)) callback(event)
      })
    }
    const button = (text, click, cls = '', label = text) => {
      const node = el('button', cls, text)
      node.type = 'button'
      node.setAttribute('aria-label', label)
      on(node, 'click', click)
      return node
    }
    const hint = value => el('p', 'dsl-hint', value)
    const status = value => {
      const node = el('p', 'dsl-status', value)
      node.setAttribute('role', 'status')
      return node
    }
    function dropdown(label, options, value, change) {
      const select = el('select')
      select.setAttribute('aria-label', label)
      for (const [id, name] of Object.entries(options)) {
        const option = el('option', '', name)
        option.value = id
        select.append(option)
      }
      select.value = value
      on(select, 'change', () => change(select.value))
      return select
    }
    function nav(active) {
      tabs.replaceChildren()
      for (const [id, label] of Object.entries(panels)) {
        const title = id === 'references' && mix.length ? `参考 ${mix.length}` : label
        const tab = button(title, () => show(id), 'dsl-tab', label)
        tab.setAttribute('aria-pressed', String(active === id))
        tabs.append(tab)
      }
    }
    function reset(active) {
      task.abort()
      task = new AbortController()
      body.replaceChildren()
      host.scrollTop = 0
      nav(active)
      return task.signal
    }
    function star(item, changed) {
      const node = button('', () => {
        if (favorites.has(item.key)) favorites.delete(item.key)
        else favorites.add(item.key)
        update()
        changed?.()
      }, 'dsl-star')
      function update() {
        const active = favorites.has(item.key)
        node.setAttribute('aria-label', `${active ? '取消收藏' : '收藏'}${item.title}`)
        node.setAttribute('aria-pressed', String(active))
        node.textContent = active ? '★' : '☆'
      }
      update()
      return node
    }
    function picture(item, large = false, ready) {
      const box = el('span', large ? 'dsl-preview dsl-large' : 'dsl-preview')
      box.dataset.kind = item.kind
      const image = el('img')
      image.alt = ''
      image.decoding = 'async'
      if (!large) image.loading = 'lazy'
      const { signal } = task
      const unavailable = () => {
        if (!valid(signal)) return
        box.replaceChildren(el('span', '', '暂无预览'))
        ready?.('')
      }
      on(image, 'error', unavailable)
      on(image, 'load', () => {
        if (large && item.type === 'photo') {
          try { item.hex = paletteFromImage(doc, image) } catch {}
        }
        ready?.(image.src)
      })
      box.append(image)
      const source = item.type === 'local' ? Promise.resolve(item.src) : resources.preview(item)
      source.then(src => {
        if (!valid(signal)) return
        if (src) image.src = src
        else unavailable()
      }, unavailable)
      return box
    }
    function swatches(item, detailed = false) {
      const palette = el('span', detailed ? 'dsl-colors' : 'dsl-strip')
      for (const [label, color] of colorsOf(item).slice(0, 5)) {
        const swatch = el('span')
        swatch.style.backgroundColor = color
        swatch.title = `${label} ${color}`
        if (detailed) {
          const cell = el('span', 'dsl-sample')
          cell.append(swatch, el('span', '', swatch.title))
          palette.append(cell)
        } else palette.append(swatch)
      }
      return palette
    }
    function transfer(entries, compose) {
      const { items, refs } = api.state()
      if (!items?.length && entries.some(entry => entry.scope !== 'page')) {
        api.notice('请先选中元素，或改为作用于当前页面。')
        return
      }
      const ref = makeReference(entries)
      if (compose) {
        api.compose(`请按以下参考调整设计，先保留现有内容与功能。\n${ref.description}`)
      } else if (refs?.length >= MAX_REFS) {
        api.notice(`最多附加 ${MAX_REFS} 条参考，请先移除一条。`)
      } else if (refs?.some(item => item.description === ref.description)) {
        api.notice('这条参考已附加。')
      } else {
        api.addRef(ref)
        if (entries === mix) references()
      }
    }
    function actions(entries) {
      const group = el('div', 'dsl-actions')
      group.append(button('加入参考', () => transfer(entries, false), 'dsl-primary'), button('写入 AI 输入框', () => transfer(entries, true)))
      return group
    }
    function motionDemo(item) {
      const dock = item.id === 'dock-magnify'
      const knob = item.id === 'dial-knob'
      const stream = item.id === 'token-stream' || ['ai', 'text'].includes(item.cat)
      const jelly = item.id === 'like-jelly'
      const stage = el('div', 'dsl-demo')
      const scene = el('div', 'dsl-scene')
      const controls = el('div', 'dsl-row')
      const icons = []
      const track = dock || knob || item.play === 'drag' || item.play === 'hover'
      let subject, running = []
      if (dock) {
        const tray = el('div', 'dsl-tray')
        for (const symbol of ['◈', '✦', '◎', '♪', '◇']) {
          const icon = el('span', '', symbol)
          icons.push(icon)
          tray.append(icon)
        }
        scene.append(tray)
      } else {
        subject = knob ? el('span', 'dsl-knob') : jelly ? el('span', 'dsl-heart', '♥')
          : stream ? el('span', 'dsl-stream', '正在为你生成设计方案…') : picture(item, true)
        scene.append(subject)
      }
      const stop = () => {
        for (const effect of running) effect.cancel()
        running = []
      }
      const animate = (target, frames, duration, delay = 0, easing = 'ease-in-out') => {
        if (target.animate) running.push(target.animate(frames, { duration, delay, easing }))
      }
      function play() {
        stop()
        if (dock) {
          icons.forEach((icon, i) => animate(icon, { transform: ['none', 'translateY(-8px) scale(1.38)', 'none'] }, 780, i * 230))
        } else if (knob) animate(subject, { transform: ['rotate(-110deg)', 'rotate(114deg)', 'rotate(0deg)'] }, 1800, 0, 'steps(20)')
        else if (jelly) animate(subject, { transform: ['none', 'scale(1.14,.78)', 'scale(1.36)', 'scale(.9)', 'scale(1.1)', 'none'] }, 900)
        else if (stream) animate(subject, { clipPath: ['inset(0 100% 0 0)', 'inset(0)'] }, 1850, 0, 'steps(11)')
        else if (item.cat === 'chart' || item.cat === 'loading') animate(subject, { clipPath: ['inset(0 100% 0 0)', 'inset(0)'] }, 1450)
        else if (item.play === 'drag') animate(subject, { transform: ['none', 'translateX(17%)', 'translateX(-17%)', 'none'] }, 1600)
        else if (item.play === 'hover') animate(subject, { transform: ['none', 'translateY(-6px) scale(1.12)', 'none'] }, 1250)
        else if (item.play === 'press') animate(subject, { transform: ['none', 'scale(.85)', 'scale(1.05)', 'none'] }, 800)
        else animate(subject, { opacity: [.15, 1], transform: ['translateY(35px)', 'none'] }, 1100)
      }
      if (track) {
        scene.dataset.track = 'true'
        const move = event => {
          stop()
          const box = scene.getBoundingClientRect()
          const pos = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
          if (dock) {
            for (const icon of icons) {
              const b = icon.getBoundingClientRect()
              const f = Math.max(0, 1 - Math.abs(event.clientX - b.left - b.width / 2) / 78)
              icon.style.transform = `translateY(${-8 * f}px) scale(${1 + .38 * f})`
            }
          } else subject.style.transform = knob ? `rotate(${Math.round(pos * 20) * 12 - 120}deg)`
            : item.play === 'drag' ? `translateX(${(pos - .5) * 44}%)` : `scale(1.1) rotate(${(pos - .5) * 8}deg)`
        }
        const reset = () => { for (const node of dock ? icons : [subject]) node.style.transform = '' }
        on(scene, 'pointerdown', move)
        on(scene, 'pointermove', move)
        for (const type of ['pointerup', 'pointercancel', 'pointerleave']) on(scene, type, reset)
      } else on(scene, 'click', play)
      controls.append(hint(track ? '动效示意 · 左右滑动试试' : '动效示意 · 轻触试试'), button('播放 / 重播', play, 'dsl-replay'))
      stage.append(scene, controls)
      task.signal.addEventListener('abort', stop, { once: true })
      if (!doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce), (update: slow)').matches) play()
      return stage
    }
    function detail(item, origin) {
      const signal = reset(origin)
      if (item.type !== 'local') {
        const index = recent.indexOf(item.key)
        if (index >= 0) recent.splice(index, 1)
        recent.unshift(item.key)
        recent.length = Math.min(60, recent.length)
      }
      const hasTarget = !!api.state().items?.length
      const existing = mix.find(entry => entry.item.key === item.key)
      const draft = { item, role: roleChoices(item)[0], strength: 'medium', scope: hasTarget ? 'picked' : 'page', ...existing }
      if (!hasTarget) draft.scope = 'page'
      const header = el('div', 'dsl-row')
      header.append(button('返回', () => show(origin), 'dsl-plain'), el('h3', 'dsl-title', item.title))
      if (item.type !== 'local') header.append(star(item))
      const info = el('div', 'dsl-info')
      info.append(hint([item.meta, item.license, item.type === 'photo' ? 'AI 生成，非实拍' : ''].filter(Boolean).join(' · ')))
      if (item.caption && item.caption !== item.title) info.append(el('p', '', item.caption))
      if (item.nzh && item.nzh !== item.caption) info.append(hint(item.nzh))
      if (item.type === 'motion') info.append(hint(item.prompt))
      const colors = el('div')
      const options = el('div', 'dsl-options')
      const settings = () => {
        const allowed = roleChoices(item)
        if (!allowed.includes(draft.role)) draft.role = allowed[0]
        const fields = [
          ['参考内容', 'role', Object.fromEntries(allowed.map(role => [role, roles[role]]))],
          ['强度', 'strength', strengths],
          ['作用范围', 'scope', hasTarget ? scopes : { page: scopes.page }],
        ]
        options.replaceChildren()
        for (const [label, key, choices] of fields) {
          const field = el('label', 'dsl-field')
          const choice = dropdown(label, choices, draft[key], value => { draft[key] = value })
          choice.disabled = Object.keys(choices).length < 2
          field.append(el('span', '', label), choice)
          options.append(field)
        }
        colors.replaceChildren(swatches(item, true))
      }
      settings()
      let src = ''
      const replace = button(hasTarget ? '在预览中替换' : '选目标替换', async () => {
        if (replace.disabled || !src) return
        replace.disabled = true
        try {
          const url = await replacement(doc, item, src)
          if (valid(signal)) api.replace(url)
        } catch {
          if (valid(signal)) api.notice('无法生成预览位图，请换一个素材。')
        } finally {
          if (valid(signal)) replace.disabled = false
        }
      })
      replace.disabled = true
      const image = item.type === 'motion' ? motionDemo(item) : picture(item, true, value => {
        src = value
        replace.disabled = !value
        if (item.type === 'photo') settings()
      })
      body.append(header, image, info)
      if (item.type === 'local') {
        const note = el('textarea')
        note.setAttribute('aria-label', '视觉备注')
        note.placeholder = '补充画面特点，例如：上方通栏，下方左右分栏'
        note.maxLength = 120
        note.rows = 2
        note.value = item.note
        on(note, 'input', () => { item.note = note.value.slice(0, 120) })
        body.append(note)
      }
      body.append(colors, options)
      const group = actions([draft])
      const combine = button(existing ? '更新组合' : '加入组合', () => {
        if (existing) mix.splice(mix.indexOf(existing), 1, draft)
        else if (mix.length >= MAX_MIX) return api.notice(`组合最多 ${MAX_MIX} 项，请先移除一项。`)
        else mix.push(draft)
        references()
      })
      group.append(combine)
      if (canReplace(item)) group.append(replace)
      body.append(group, hint(canReplace(item)
        ? '替换仅使用预览位图。给 AI 的参考只含描述与色值，不含图片。'
        : '只填入文字参考，不会自动发送。'))
      if (!hasTarget) body.append(hint('在画布选中元素后，可指定局部范围。'))
    }
    function tile(item, origin, refresh) {
      const card = el('article', 'dsl-card')
      const pick = button('', () => {
        views[origin].scroll = host.scrollTop
        detail(item, origin)
      }, 'dsl-pick', `查看${item.title}`)
      pick.append(picture(item), swatches(item), el('span', 'dsl-name', item.title))
      if (item.type === 'icon' || item.type === 'motion') pick.append(el('span', 'dsl-caption', item.meta))
      card.append(pick, star(item, refresh))
      return card
    }
    async function browse(active) {
      const signal = reset(active)
      const view = views[active] ||= { query: '', filter: 'all', mode: 'all', page: 0, scroll: 0 }
      const search = el('div', 'dsl-search')
      const input = el('input')
      input.type = 'search'
      input.placeholder = searches[active]
      input.value = view.query
      input.maxLength = 64
      input.setAttribute('aria-label', searches[active])
      const modes = el('div', 'dsl-modes')
      const result = el('div', 'dsl-result')
      result.append(status('正在加载离线目录…'))
      let list
      function render() {
        if (!list) return
        let items = list.filter(item => matches(item, view.filter, view.query))
        if (view.mode === 'favorites') items = items.filter(item => favorites.has(item.key))
        if (view.mode === 'recent') {
          const lookup = new Map(items.map(item => [item.key, item]))
          items = recent.map(key => lookup.get(key)).filter(Boolean)
        }
        const pages = Math.ceil(items.length / perPage)
        view.page = Math.max(0, Math.min(view.page, pages - 1))
        const count = status(`${intro[active]} · ${items.length} 项`)
        const grid = el('div', 'dsl-grid')
        result.replaceChildren(count, grid)
        if (!items.length) {
          const empty = view.mode === 'all' ? '没有匹配项，试试其他关键词。' : '当前筛选下没有记录。'
          result.append(hint(empty), button('查看全部', () => {
            delete views[active]
            browse(active)
          }))
          return
        }
        for (const item of items.slice(view.page * perPage, (view.page + 1) * perPage)) {
          grid.append(tile(item, active, () => { if (view.mode === 'favorites') render() }))
        }
        if (pages > 1) {
          const pager = el('div', 'dsl-pager')
          function turn(offset) {
            view.page += offset
            view.scroll = host.scrollTop = 0
            render()
          }
          const prev = button('上一页', () => turn(-1))
          const next = button('下一页', () => turn(1))
          prev.disabled = view.page === 0
          next.disabled = view.page === pages - 1
          pager.append(prev, el('span', '', `${view.page + 1} / ${pages}`), next)
          result.append(pager)
        }
      }
      function filter(key, value) {
        view[key] = value
        view.page = view.scroll = 0
        render()
      }
      on(input, 'input', () => filter('query', input.value))
      search.append(input, dropdown('筛选分类', filters[active], view.filter, value => filter('filter', value)))
      for (const [key, label] of Object.entries({ all: '全部', favorites: '收藏', recent: '最近' })) {
        const tab = button(label, () => {
          for (const option of modes.children) option.setAttribute('aria-pressed', String(option === tab))
          filter('mode', key)
        }, 'dsl-plain')
        tab.setAttribute('aria-pressed', String(view.mode === key))
        modes.append(tab)
      }
      body.append(search, modes, result)
      try {
        resources ||= createResources()
        list = await resources.load(active)
      } catch {
        if (valid(signal)) result.replaceChildren(status('离线目录加载失败。'), button('重试', () => {
          resources = null
          browse(active)
        }))
        return
      }
      if (!valid(signal)) return
      render()
      host.scrollTop = view.scroll
    }
    function referenceRow(item, description, remove) {
      const row = el('div', 'dsl-entry')
      const choose = button('', () => detail(item, 'references'), 'dsl-edit', `编辑${item.title}`)
      const copy = el('span')
      copy.append(el('strong', '', item.title), el('span', 'dsl-hint', description))
      choose.append(picture(item), copy)
      row.append(choose, button('移除', () => { remove(); references() }, 'dsl-plain', `移除${item.title}`))
      return row
    }
    function references() {
      const signal = reset('references')
      const head = el('div', 'dsl-row')
      head.append(el('h3', 'dsl-title', `参考组合 ${mix.length}/${MAX_MIX}`), button('继续选图', () => show('gallery'), 'dsl-plain'))
      body.append(head)
      if (mix.length) {
        for (const entry of mix) {
          const summary = [roles[entry.role], strengths[entry.strength], scopes[entry.scope]].join(' · ')
          body.append(referenceRow(entry.item, summary, () => mix.splice(mix.indexOf(entry), 1)))
        }
        body.append(actions(mix), hint('点选任一项调整用途、强度和范围。组合将作为一条文字参考。'))
      } else body.append(hint('从图库、素材或动效里点「加入组合」，例如借一张图的配色，再借另一张图的层级。'))
      const picker = el('input')
      picker.type = 'file'
      picker.hidden = true
      picker.accept = IMAGE_ACCEPT
      const result = status('PNG / JPEG / 静态 WebP，单张不超过 1 MiB。仅在当前工作台内保留，不上传原图。')
      const add = button('导入参考图', () => picker.click())
      add.disabled = images.length >= MAX_REFERENCES
      if (add.disabled) result.textContent = `最多保留 ${MAX_REFERENCES} 张图片，请先移除一张。`
      on(picker, 'change', async () => {
        const file = picker.files?.[0]
        if (!file || add.disabled) return
        picker.value = ''
        add.disabled = true
        result.textContent = '正在处理本地图片…'
        try {
          const item = await importImage(doc, file, store.serial + 1, signal)
          if (!valid(signal)) return
          store.serial++
          images.push(item)
          detail(item, 'references')
        } catch {
          if (!valid(signal)) return
          add.disabled = false
          result.textContent = '导入失败。请选 1 MiB 以内的 PNG、JPEG 或静态 WebP，单边不超过 4096 像素。'
        }
      })
      body.append(el('h3', 'dsl-subtitle', '我的图片'), picker, add, result)
      for (const item of images) {
        body.append(referenceRow(item, item.note || item.caption, () => {
          images.splice(images.indexOf(item), 1)
          const index = mix.findIndex(entry => entry.item === item)
          if (index >= 0) mix.splice(index, 1)
        }))
      }
      const refs = api.state().refs || []
      body.append(el('h3', 'dsl-subtitle', `已附加的参考 ${refs.length}/${MAX_REFS}`))
      for (const ref of refs) {
        const details = el('details')
        details.append(el('summary', '', ref.label), el('p', 'dsl-copy', ref.description))
        body.append(details)
      }
      if (!refs.length) body.append(hint('点「加入参考」后，可在输入框查看或移除。'))
      body.append(button('打开参考文件管理', () => { api.close(); api.navigate('references') }, 'dsl-plain'))
    }
    function show(id) {
      if (id === 'references') references()
      else browse(Object.hasOwn(panels, id) ? id : 'gallery')
    }
    show(panel)
  }
  function destroy() {
    destroyed = true
    release?.()
    release = store = resources = null
  }
  return { open, destroy }
}
