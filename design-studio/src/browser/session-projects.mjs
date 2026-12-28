const MAX_MESSAGES = 240
const MAX_TEXT = 32_000
const MAX_TOTAL_TEXT = 192_000
const MAX_HINTS = 32
const MAX_RESULTS = 24
const MAX_CALLS = 128
const MAX_ENTRIES = 500
const MAX_DESIGNS = 16
const UNSAFE = /[\\?#:%\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff\u202a-\u202e\u2066-\u2069]/u
const HTML = /\.html?$/iu
const INDEX = /^index\.html?$/iu
const SOURCE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|dart|py|go|rs|java|kts?|swift|php|rb|cs|cpp|qml|wxml)$/iu
const MANIFEST = /^(?:package\.json|pubspec\.yaml|pyproject\.toml|requirements\.txt|go\.mod|Cargo\.toml|pom\.xml|(?:settings|build)\.gradle(?:\.kts)?|composer\.json|pages\.json|app\.json)$/iu
const DESIGN = /^(?:(.+)\/)?src\/features\/designs\/[^/]+$/u
const EXAMPLE = /(?:举例|比如|例如|示例|样例|假设|仅供|参考|无关|不要|不用|忽略|并非|不是|随便|提到|\b(?:example|sample|ignore|unrelated|e\.g\.)\b)/iu
const PROJECT = /(?:项目|工程|仓库|目录|文件夹|保存位置|工作区|\b(?:project|repo|repository|folder|directory|workspace)\b)/iu
const ENTRY = /(?:入口|首页|主页|设计稿|预览页|\b(?:entry|homepage)\b)/iu
const ACTION = /(?:打开|预览|生成|创建|保存|写入|输出|放在|位于|实现|修改|改动|编辑|完成|开发|维护|更新|调整|修复|重构|查看|检查|路由|源码|代码|设计|\b(?:open|preview|create|save|edit|update|route|path)\b)/iu
const TOKEN = /`[^`]*`|"[^"]*"|'[^']*'|“[^“”]*”|「[^「」]*」|[^\s`'"“”「」【】()（）<>[\]{}，。！？；：、,;]+/gu

function validPart(part) {
  return typeof part === 'string' && part.length > 0 && part.length <= 255 && part.trim() === part
    && !UNSAFE.test(part) && !/^[.~]|[\/<>"`|*]/u.test(part)
    && !/^(?:id_rsa|id_ed25519|authorized_keys)(?:\.|$)|^node_modules$|^aicode-temp-|\.aicode-tmp-|\.tmp(?:\.|$)/iu.test(part)
}

function relative(path) {
  if (typeof path !== 'string' || path.length > 1024) return false
  const parts = path.split('/')
  return parts.length <= 32 && parts.every(validPart)
}

function join(dir, name) {
  return dir === '.' ? name : `${dir}/${name}`
}

function parent(path) {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? '.' : path.slice(0, slash)
}

function owner(dir) {
  const design = DESIGN.exec(dir)
  return design ? design[1] || '.' : dir
}

function parseHint(line, match, workspace, directoryEnd) {
  const token = match[0]
  if (token.length > 2048) return
  const quoted = /^[`"'“「]/u.test(token)
  let raw = quoted ? token.slice(1, -1) : token.replace(/[.!]$/u, '')
  const contextStart = Math.max(0, match.index - 64)
  let before = line.slice(contextStart, match.index)
  let after = line.slice(match.index + token.length, match.index + token.length + 48)
  if (!quoted) {
    const prefix = /^(?:请|已|继续|正在)?(?:项目(?:根目录|目录|路径|入口|文件)?|工程目录|目录|入口(?:文件|路径)?|保存到|位于|打开|预览|生成|修改|更新|调整|修复|开发|在|project:|entry:|path:)(?:在|是|为|到|了|:)?/iu.exec(raw)?.[0]
    if (prefix && prefix.length < raw.length && (raw[prefix.length] !== '/' || raw.startsWith(`${prefix}${workspace}/`))) {
      before += prefix
      raw = raw.slice(prefix.length)
    }
    const suffix = /(?:的(?:入口|路由|页面|代码|文件|首页|设计)|(?:里|中)(?:的|修改|开发|实现)|为入口|这个项目).*$/u.exec(raw)
    if (suffix && !suffix[0].includes('/')) {
      after = suffix[0] + after
      raw = raw.slice(0, suffix.index)
    }
  }
  if (EXAMPLE.test(before) || /^(?:\s*(?:只是|仅是|是|为))?\s*(?:示例|例子|样例|无关)/u.test(after)) return
  const qualified = raw.startsWith('~/workspace/') || raw.startsWith(`${workspace}/`) || raw.startsWith('./')
  if (raw.startsWith('~/workspace/')) raw = raw.slice('~/workspace/'.length)
  else if (raw.startsWith(`${workspace}/`)) raw = raw.slice(workspace.length + 1)
  else if (raw.startsWith('./')) raw = raw.slice(2)
  const path = raw.replace(/:\d{1,8}(?::\d{1,8})?$/u, '').replace(/\/$/u, '')
  if (!relative(path) || !/^[\p{L}\p{N}_@+() /.-]+$/u.test(path)) return
  const context = before + ' ' + after
  const project = PROJECT.test(context)
  const entry = ENTRY.test(context)
  const action = ACTION.test(context)
  const alone = !before.trim() && !after.trim()
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dir = parent(path)
  if (HTML.test(path)) {
    if (dir === '.' && INDEX.test(name)) {
      if (!entry || !(qualified || project || /为入口/u.test(after))) return
      if (!qualified && directoryEnd) {
        const sinceDirectory = line.slice(Math.max(directoryEnd, contextStart), match.index)
        if (!/(?:工作区|根目录|\bworkspace\b|[。！？])/iu.test(sinceDirectory) && !/^\s*(?:为|是)(?:工作区|根目录)/u.test(after)) return
      }
    }
    if (entry || action || project || alone || (INDEX.test(name) && (quoted || qualified) && dir !== '.')) return { path, type: 'html' }
    return
  }
  if (DESIGN.test(path) && (project || action || entry || alone)) return { path, type: 'dir' }
  const code = SOURCE.test(name) || MANIFEST.test(name)
  const route = /(?:^|\/)(?:src|pages|routes|router|lib|views|components|screens)(?:\/|$)/u.exec(path)
  if (code || (route && !name.includes('.'))) {
    if (!(project || action || entry || alone || (quoted && route))) return
    if (dir === '.' && !project && !MANIFEST.test(name) && !route) return
    return { path, type: 'code', project: route ? path.slice(0, route.index) || '.' : dir }
  }
  if (name.includes('.') && !quoted && !qualified && !raw.endsWith('/')) return
  if (!(path.includes('/') || quoted || qualified || raw.endsWith('/')
    || /(?:目录|项目|路径|工程|仓库|位置|\bproject|\bfolder|\brepo)(?:在|是|为)?\s*[:：]?\s*$/iu.test(before)
    || /^\s*(?:这个|的)?(?:目录|项目|工程|仓库)/u.test(after))) return
  if (project || entry || (action && (quoted || qualified || path.includes('/'))) || (alone && (qualified || raw.endsWith('/')))) {
    return { path, type: 'dir' }
  }
}

function extract(messages, workspace, add, limits) {
  let remaining = MAX_TOTAL_TEXT
  if (messages.length > MAX_MESSAGES) limits.partial = true
  for (let i = messages.length - 1; i >= Math.max(0, messages.length - MAX_MESSAGES); i--) {
    const message = messages[i]
    if (!['user', 'assistant'].includes(message?.role) || typeof message.content !== 'string') continue
    const size = Math.min(remaining, MAX_TEXT)
    const cut = message.content.length > size
    if (cut || message.truncated === true) limits.partial = true
    if (!size) break
    const text = message.content.slice(0, size)
    remaining -= text.length
    let fence, hidden
    const lines = text.split(/\r?\n/u)
    if (cut) lines.pop()
    for (const source of lines) {
      const line = source.trim()
      if (!line) continue
      if (/^(?:```|~~~)/u.test(line)) {
        fence = fence === line.slice(0, 3) ? null : fence || line.slice(0, 3)
        continue
      }
      if (fence) continue
      if (/<(?:think(?:ing)?|analysis|reasoning|tool(?:_call|_result)?|system|developer|instructions?)\b/iu.test(line)) hidden = true
      if (hidden) {
        if (/<\/(?:think(?:ing)?|analysis|reasoning|tool(?:_call|_result)?|system|developer|instructions?)>/iu.test(line)) hidden = false
        continue
      }
      if (/^(?:[>{]|\[\s*[{"\]]|(?:完整 DesignRequest|系统指令|思考|工具调用|工具结果|system|developer|instruction|tool|analysis|reasoning)\s*[:：])/iu.test(line)) continue
      const report = /^设计工作台入口[：:]\s*(?:`([^`]+)`|([^`]+?\.html?))\s*[。]?$/iu.exec(line)
      if (report) {
        if (message.role === 'assistant') {
          const raw = report[1] || report[2]
          const path = raw.startsWith(`${workspace}/`) ? raw.slice(workspace.length + 1) : raw.replace(/^(?:~\/workspace|\.)\//u, '')
          if (relative(path) && HTML.test(path) && /^[\p{L}\p{N}_@+() /.-]+$/u.test(path)) {
            limits.recommended ??= path
            if (!add({ path, type: 'html' })) return
          }
        }
        continue
      }
      if (!line.includes('/') && !line.includes('.') && !PROJECT.test(line) && !ENTRY.test(line)) continue
      let directoryEnd = 0
      for (const match of line.matchAll(TOKEN)) {
        const hint = parseHint(line, match, workspace, directoryEnd)
        if (hint?.type === 'dir') directoryEnd = match.index + match[0].length
        if (hint && !add(hint)) return
      }
    }
  }
}

function validInfo(value) {
  return value && typeof value.isDir === 'boolean' && !value.isSymlink && !value.isSymbolicLink
    && (value.size === undefined || (Number.isSafeInteger(value.size) && value.size >= 0))
}

function safeReason(reason) {
  return typeof reason === 'string' && reason.trim() && reason.length <= 120 && !UNSAFE.test(reason) && !/[<>/]/u.test(reason)
    ? reason : '入口可读取，但没有可直接预览的正文，需另存升级。'
}

export async function findSessionProjects({ workspace, messages = [], known = [], stat, list, inspect, truncated = false } = {}) {
  const root = typeof workspace === 'string' && workspace.replace(/\/+$/u, '')
  if (!root || !root.startsWith('/') || root.length > 4096 || UNSAFE.test(root)
    || root.slice(1).split('/').some(part => !part || part === '.' || part === '..')
    || !Array.isArray(messages) || !Array.isArray(known) || typeof truncated !== 'boolean'
    || ![stat, list, inspect].every(fn => typeof fn === 'function')) throw new TypeError('会话项目识别参数无效。')

  const limits = { partial: truncated || known.length > MAX_RESULTS }
  const hints = new Map()
  function add(hint) {
    if (hints.has(hint.path)) return true
    if (hints.size >= MAX_HINTS) {
      limits.partial = true
      return false
    }
    hints.set(hint.path, hint)
    if (hints.size > MAX_RESULTS) limits.partial = true
    return true
  }
  for (const path of known.slice(0, MAX_RESULTS)) {
    if (relative(path) && HTML.test(path)) add({ path, type: 'html', confirmed: true })
  }
  extract(messages, root, add, limits)

  const cache = new Map()
  async function call(fn, path) {
    const key = `${fn === stat ? 'stat' : fn === list ? 'list' : 'inspect'}:${path}`
    if (!cache.has(key)) {
      if (cache.size >= MAX_CALLS || (path !== '.' && !relative(path))) throw new Error('超出核验范围。')
      cache.set(key, Promise.resolve().then(() => fn(path)))
    }
    return cache.get(key)
  }
  async function status(path) {
    const info = await call(stat, path)
    if (typeof info?.exists !== 'boolean' || (info.exists && !validInfo(info)) || info.truncated || info.isSymlink || info.isSymbolicLink) {
      throw new Error('无法确认文件状态。')
    }
    return info.exists ? info : null
  }
  async function entries(path) {
    const result = await call(list, path)
    if (!Array.isArray(result?.entries) || result.entries.length > MAX_ENTRIES || result.truncated || result.hasMore) throw new Error('目录不完整。')
    const items = new Map()
    for (const item of result.entries) {
      if (!validInfo(item) || typeof item.name !== 'string' || !item.name || item.name.includes('/') || items.has(item.name)) throw new Error('目录数据无效。')
      if (validPart(item.name)) items.set(item.name, item)
    }
    return items
  }

  const results = new Map()
  function save(project, entry, kind, reason, confirmed = false) {
    const key = entry || project
    if (!results.has(key)) results.set(key, { project, entry, kind, reason, confirmed })
  }
  function blocked(project, entry = '', confirmed = false) {
    save(project, entry, 'blocked', '无法完整核验项目或读取入口，请检查路径与权限。', confirmed)
  }
  async function page(project, path, confirmed = false, listed = false) {
    let entry = ''
    try {
      const info = await status(path)
      if (!info && !listed) return false
      if (!info || info.isDir) throw new Error('入口状态不匹配。')
      entry = path
      const checked = await call(inspect, entry)
      if (checked?.ok === true) save(project, entry, 'ready', '已找到可预览的 HTML 入口。', confirmed)
      else if (checked?.ok === false && typeof checked.reason === 'string') save(project, entry, 'upgrade', safeReason(checked.reason), confirmed)
      else throw new Error('无法确认预览状态。')
    } catch {
      blocked(project, entry, confirmed)
    }
    return true
  }
  async function indexes(project, dir, items) {
    let found = false
    for (const name of ['index.html', 'index.htm']) {
      if (await page(project, join(dir, name), false, items.has(name))) found = true
    }
    return found
  }
  async function scan(project, dir, code) {
    const info = await status(dir)
    if (!info?.isDir) return
    const items = await entries(dir)
    if (DESIGN.test(dir)) {
      await indexes(project, dir, items)
      return
    }
    let found = false
    let uncertain = [...items.keys()].some(name => HTML.test(name) && (dir === '.' || !INDEX.test(name)))
    code ||= [...items.values()].some(item => !item.isDir && (MANIFEST.test(item.name) || SOURCE.test(item.name)))
    let path = dir
    for (const part of ['src', 'features', 'designs']) {
      path = join(path, part)
      const node = await status(path)
      if (!node) break
      if (!node.isDir) throw new Error('设计目录状态无效。')
      if (part === 'src' && !code) code = [...(await entries(path)).values()].some(item => !item.isDir && SOURCE.test(item.name))
      if (part !== 'designs') continue
      const designs = [...(await entries(path)).values()].filter(item => item.isDir)
      if (dir === '.') {
        uncertain ||= designs.length > 0
        break
      }
      uncertain ||= designs.length > MAX_DESIGNS
      for (const { name } of designs.slice(0, MAX_DESIGNS)) {
        const sub = join(path, name)
        const children = await entries(sub)
        if (await indexes(project, sub, children)) found = true
        else uncertain ||= children.size > 0
      }
    }
    if (dir !== '.' && await indexes(project, dir, items)) found = true
    if (found || !code) return
    if (limits.partial || uncertain) save(project, '', 'blocked', '会话或目录信息不足，无法确认设计入口是否缺失。')
    else save(project, '', 'missing', '已确认代码项目，未找到设计入口。')
  }

  const directories = new Map()
  for (const { path, type, project, confirmed } of hints.values()) {
    if (type === 'html') {
      await page(owner(parent(path)), path, confirmed)
    } else if (type === 'code') {
      try {
        const info = await status(path)
        if (info && !info.isDir) directories.set(project, true)
      } catch {
        blocked(project)
      }
    } else if (!directories.has(path)) directories.set(path, false)
  }
  for (const [dir, code] of directories) {
    const project = owner(dir)
    if ([...results.values()].some(item => item.project === project && (dir === project || parent(item.entry) === dir))) continue
    try {
      await scan(project, dir, code)
    } catch {
      blocked(project)
    }
  }
  const rank = { ready: 0, upgrade: 1, missing: 2, blocked: 3 }
  const recommended = results.get(limits.recommended)
  if (recommended?.kind === 'ready') recommended.recommended = true
  return [...results.values()].sort((a, b) => Number(!!b.recommended) - Number(!!a.recommended)
    || Number(b.confirmed) - Number(a.confirmed) || rank[a.kind] - rank[b.kind]).slice(0, MAX_RESULTS)
}
