import { bytesFromPngDataUrl } from '../features/handoff-ui/image-diff.mjs'
import { ASPECTS, PAGE_LIMIT, pagesOf, proposedFile, relations, samePages, samples, scopedDraft, specTask } from './studio-pages-data.mjs'
import { showQuality } from './studio-pages-quality.mjs'
import { PAGES_STYLES } from './studio-pages-styles.mjs'

export function createPages(api) {
  let dispose, destroyed = false

  function open(panel = 'screens') {
    if (destroyed) return
    dispose?.()
    const state = api.state()
    const { sessionId, workspace, contextKey } = state
    const pages = pagesOf(state)
    const active = pages.find(page => page.id === state.source?.id || page.path === state.source?.url) || pages[0]
    const chosen = new Set((panel === 'quality' ? pages : active ? [active] : []).map(page => page.id))
    const photos = new Map()
    const aliases = {}
    let task = new AbortController()
    let changing = false
    function release() {
      task.abort()
      photos.clear()
    }
    const host = api.sheet('页面与质量', release)
    dispose = release
    const doc = host.ownerDocument
    function el(tag, cls = '', text = '') {
      const node = doc.createElement(tag)
      node.className = cls
      if (text) node.textContent = text
      return node
    }
    const shell = el('section', 'dsp')
    const root = el('div', 'dsp-stack')
    const feedback = el('p', 'dsp-error')
    feedback.setAttribute('role', 'alert')
    shell.append(el('style', '', PAGES_STYLES), feedback, root)
    host.append(shell)
    function warn(message) {
      feedback.textContent = message
      host.scrollTop = 0
    }
    function check() {
      if (destroyed || task.signal.aborted) return false
      const current = api.state()
      if (current.sessionId === sessionId && current.workspace === workspace && current.contextKey === contextKey && samePages(pages, current)) return true
      warn('页面或会话已更新，请关闭面板后重开。')
      return false
    }
    function button(text, fn, cls = '', label = text) {
      const node = el('button', cls, text)
      node.type = 'button'
      if (label) node.setAttribute('aria-label', label)
      const { signal } = task
      node.addEventListener('click', async () => {
        if (signal.aborted || changing || node.disabled || !check()) return
        feedback.textContent = ''
        try { await fn() } catch {
          if (!signal.aborted) warn('操作未完成，请确认工作台状态后重试。')
        }
      })
      return node
    }
    const note = text => el('p', 'dsp-note', text)
    const row = (...items) => {
      const group = el('div', 'dsp-row')
      group.append(...items)
      return group
    }
    function field(label, input) {
      const wrapper = el('label', 'dsp-field', label)
      input.setAttribute('aria-label', label)
      wrapper.append(input)
      return wrapper
    }
    function input(value, maxLength = 60) {
      const node = el('input')
      node.type = 'text'
      node.maxLength = maxLength
      node.value = value
      return node
    }
    function dropdown(items, selected) {
      const node = el('select')
      for (const page of items) {
        const option = el('option', '', `${page.title} · ${page.relative}`)
        option.value = page.id
        node.append(option)
      }
      node.value = selected.id
      return node
    }
    function checkbox(text, checked, change, label = text) {
      const wrapper = el('label', 'dsp-check')
      const control = el('input')
      control.type = 'checkbox'
      control.checked = checked
      control.setAttribute('aria-label', label)
      control.addEventListener('change', () => change(control.checked))
      wrapper.append(control, el('span', '', text))
      return wrapper
    }
    function reset() {
      task.abort()
      task = new AbortController()
      root.replaceChildren()
      feedback.textContent = ''
      host.scrollTop = 0
    }
    function compose(targets, taskText) {
      let text
      try { text = scopedDraft(targets, taskText) } catch (error) { return warn(error.message) }
      const added = api.compose(text, () => api.targets(targets.map(page => page.path)))
      if (!added) warn('未生成草稿，已保留表单和原修改范围。')
    }
    async function showPage(page, issue) {
      const { signal } = task
      changing = true
      try {
        const loaded = page.id ? await api.select(page.id) : await api.openPath(page.path, pages.map(item => item.path))
        if (signal.aborted) return
        if (!loaded) return warn('未能打开这个页面，请检查文件后重试。')
        if (page.id && !check()) return
        if (issue) {
          const source = api.state().source
          if (source?.url ? source.url !== page.path : source?.id !== page.id) return warn('画布已切换，请重新检测。')
        }
        api.close()
        if (issue) {
          const { tag, selector, rect } = issue
          api.highlight([{ tag, selector, rect }], 'error')
        }
      } finally { changing = false }
    }
    function picture(page, queue) {
      const shot = button('', () => showPage(page), 'dsp-shot', `打开 ${page.title} · ${page.relative}`)
      const well = el('span', 'dsp-well')
      const ratio = page.width > 0 && page.height > 0 ? Math.min(2.4, Math.max(.35, page.width / page.height)) : .45
      const frame = el('span', ratio > 1 ? 'dsp-frame dsp-land' : 'dsp-frame')
      frame.style.setProperty('--pg-width', `${Math.round(130 * ratio + 8)}px`)
      const pixels = el('span', 'dsp-pixels')
      pixels.style.aspectRatio = String(ratio)
      pixels.append(el('span', '', '预览中'))
      frame.append(pixels)
      well.append(frame)
      const title = el('span', page === active ? 'dsp-current' : '', `${page === active ? '当前 · ' : ''}${page.title}`)
      const dimensions = page.width > 0 && page.height > 0 ? `${page.width}×${page.height}` : '尺寸未知'
      shot.append(well, title, el('span', 'dsp-note', dimensions))
      const { signal } = task
      function fail() {
        if (!signal.aborted) {
          photos.delete(page.id)
          pixels.replaceChildren(el('span', '', '无缩略图'))
        }
      }
      queue.push(async () => {
        try {
          const cached = photos.get(page.id)
          const png = cached || await api.thumbnail(page.id, signal)
          if (signal.aborted || !check()) return
          if (!cached) bytesFromPngDataUrl(png)
          const img = el('img')
          img.alt = ''
          img.addEventListener('error', fail, { once: true })
          img.src = png
          pixels.replaceChildren(img)
          photos.set(page.id, png)
        } catch { fail() }
      })
      return shot
    }
    const selected = () => pages.filter(page => chosen.has(page.id))
    function gallery() {
      reset()
      const grid = el('div', 'dsp-grid')
      const count = el('strong')
      count.setAttribute('role', 'status')
      const all = button('', () => {
        if (chosen.size === pages.length) chosen.clear()
        else for (const page of pages) chosen.add(page.id)
        gallery()
      })
      const spec = button('应用规范', () => specification(active), 'dsp-action')
      const quality = button('质量检测', inspect)
      const refresh = () => {
        count.textContent = `已选 ${chosen.size}/${pages.length} 页`
        all.textContent = chosen.size === pages.length ? '清空' : '全选'
        spec.disabled = quality.disabled = !chosen.size
      }
      refresh()
      root.append(row(count, all, button('新增页面', () => create(active, false))), row(spec, quality), grid)
      const queue = []
      for (const [index, page] of pages.entries()) {
        const card = el('article', 'dsp-box dsp-card')
        card.setAttribute('data-checked', String(chosen.has(page.id)))
        const toggle = checkbox(`第 ${index + 1} 页`, chosen.has(page.id), on => {
          if (on) chosen.add(page.id)
          else chosen.delete(page.id)
          card.setAttribute('data-checked', String(on))
          refresh()
        }, `选择 ${page.title} · ${page.relative}`)
        card.append(picture(page, queue), row(toggle, button('管理', () => manage(page), '', `管理 ${page.title} · ${page.relative}`)))
        grid.append(card)
      }
      root.append(note('点缩略图打开画布。管理中可排序、重命名、复制和查看页面关系。'))
      const { signal } = task
      async function load() {
        while (!signal.aborted && queue.length && check()) await queue.shift()()
      }
      void load()
      void load()
    }
    function manage(page) {
      reset()
      const index = pages.indexOf(page)
      const name = input(page.title, 120)
      function arrange(order, title) {
        const labels = title ? { ...aliases, [page.path]: title } : aliases
        if (api.arrange(order.map(item => item.path), labels) === false) return warn('页面列表已变化，请重开面板。')
        if (title) {
          page.title = title
          aliases[page.path] = title
        }
        pages.splice(0, pages.length, ...order)
        gallery()
      }
      function move(step) {
        const order = pages.slice()
        order.splice(index, 1)
        order.splice(index + step, 0, page)
        arrange(order)
      }
      const up = button('前移', () => move(-1))
      const down = button('后移', () => move(1))
      up.disabled = !index
      down.disabled = index === pages.length - 1
      root.append(row(button('返回页面', gallery), el('strong', '', `第 ${index + 1}/${pages.length} 页`)),
        note(page.relative), field('显示名称', name),
        row(button('重命名', () => {
          const value = name.value.trim()
          if (!value || value.length > 120 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)) return warn('请填写有效的页面名称。')
          arrange(pages.slice(), value)
        }, 'dsp-action'), up, down), note('排序和名称只在工作台生效，不改文件名。'),
        row(button('复制页面', () => create(page, true)), button('在同目录新增', () => create(page, false))))
      const links = relations(page, pages)
      root.append(el('strong', '', `页面关系 · ${links.length} 条跳转`))
      if (!links.length) root.append(note('静态预览中没有识别到同目录页面链接。'))
      for (const link of links) {
        const full = !link.target && pages.length >= PAGE_LIMIT
        const jump = button(link.target ? `打开 ${link.target.title}` : full ? '列表已满' : '载入查看', () => showPage(link.target || link))
        jump.disabled = full
        root.append(row(el('span', '', `→ ${link.file}`), jump))
      }
      const others = pages.filter(item => item !== page && item.dir === page.dir && !links.some(link => link.path === item.path))
      if (others.length) {
        const target = dropdown(others, others[0])
        root.append(field('新增跳转到', target), button('生成跳转草稿', () => {
          const to = others.find(item => item.id === target.value)
          compose([page], `在当前页面的合适位置补充可访问的同目录页面链接，跳转至 ${JSON.stringify(to.file)}。不要修改被链接页面。`)
        }))
      }
    }
    function create(page, copy) {
      reset()
      const name = input(copy ? `${page.file.replace(/\.html?$/i, '').slice(0, 60)}-copy` : '', 80)
      name.placeholder = '例如 details.html'
      const goal = input('', 160)
      goal.placeholder = '例如 商品详情与购买入口'
      root.append(button('返回页面', gallery), el('strong', '', copy ? '复制页面' : '新增页面'),
        note(`${copy ? '复制' : '在同目录新增，参考'} ${page.relative}`), field('新文件名', name), field('页面用途（可选）', goal),
        note('生成 AI 草稿，确认发送后才会处理文件。不会覆盖已有页面。'),
        button('生成草稿', () => {
          let target
          try { target = proposedFile(name.value, page, pages) } catch (error) { return warn(error.message) }
          const detail = goal.value.trim() ? `用途：${JSON.stringify(goal.value.trim())}。` : ''
          const base = copy ? '复制此页为独立副本' : '仅参考此页的风格和尺寸新增页面'
          compose([target], `只读参考 ${JSON.stringify(page.relative)}，${base}。${detail}先检查目标是否存在，若存在立即停止，不覆盖，不改原页。`)
        }, 'dsp-action'))
    }
    function scope() {
      const targets = selected()
      root.append(row(button('返回页面', gallery), el('strong', '', `范围 · ${targets.length} 页`)), note(targets.map(page => page.relative).join('、')))
      return targets
    }
    function specification(source, parts = new Set(ASPECTS)) {
      reset()
      const targets = scope()
      const from = dropdown(pages, source)
      from.addEventListener('change', () => {
        if (check()) specification(pages.find(page => page.id === from.value), parts)
      })
      root.append(field('规范参考页', from), note('以下样本取自静态样式；缺少样本的项目按参考页实际样式核对。'))
      const groups = samples(source)
      const submit = button('生成规范草稿', () => compose(targets, specTask(source, groups, parts)), 'dsp-action')
      submit.disabled = !parts.size
      for (const { key, values } of groups) {
        const control = checkbox(key, parts.has(key), on => {
          if (on) parts.add(key)
          else parts.delete(key)
          submit.disabled = !parts.size
        })
        root.append(row(control, note(values.join(' · ') || '按实际样式')))
      }
      root.append(note('仅对所选页生成 AI 草稿，发送前可修改。'), submit)
    }
    function inspect() {
      reset()
      const targets = scope()
      void showQuality({ el, root, button, check, compose, showPage, signal: task.signal, rerun: inspect }, targets)
    }
    if (!pages.length) root.append(note('尚无可管理的工作区页面，请先打开本地 HTML 预览。'))
    else if (panel === 'quality') inspect()
    else gallery()
  }
  return { open, destroy() { destroyed = true; dispose?.() } }
}
