const VERSION = '1.0.10'
const events = {
  'browser.paired': ['info', '工作台已连接'],
  'browser.visible': ['info', '工作台已回到前台'],
  'browser.hidden': ['info', '工作台在后台，暂停更新快照'],
  'session.bound': ['info', '会话和页面已绑定'],
  'session.failed': ['error', '会话绑定失败，保留原绑定'],
  'preview.ready': ['info', '安全预览加载成功'],
  'preview.failed': ['error', '安全预览加载失败'],
  'snapshot.accepted': ['info', '已收到快照和元素位置'],
  'snapshot.region': ['info', '已收到快照，仅可选取区域'],
  'snapshot.stale': ['warn', '快照版本不匹配，未替换当前画面'],
  'snapshot.failed': ['error', '快照生成或传输失败'],
  'snapshot.requested': ['info', '已请求工作台同步新版快照'],
  'snapshot.retry': ['warn', '多次未收到快照，将继续重试'],
  'snapshot.busy': ['info', '工作台忙碌或正在编辑，暂缓取图'],
  'snapshot.refresh': ['info', '画布版本较旧，正在重新加载'],
  'snapshot.blocked': ['warn', '当前画布未能刷新，等待下一次同步'],
  'dock.opened': ['info', '悬浮窗已开启'],
  'dock.closed': ['info', '悬浮窗已关闭'],
  'dock.live': ['info', '已发送实时预览'],
  'dock.fallback': ['info', '切换到兼容预览'],
  'dock.image': ['info', '已发送兼容快照'],
  'dock.shown': ['info', '悬浮窗已显示兼容快照'],
  'dock.decode': ['error', '悬浮窗解码或显示快照失败'],
  'dock.unavailable': ['warn', '悬浮窗未能核实页面版本'],
  'dock.selection': ['info', '悬浮窗选区已回传'],
  'dock.draft': ['info', '已追加到绑定会话草稿'],
  'dock.failed': ['error', '悬浮窗操作或消息传递失败'],
  'chat.sent': ['info', 'AI 请求已受理'],
  'chat.working': ['info', 'AI 正在处理'],
  'chat.waiting': ['warn', 'AI 等待用户确认或回答'],
  'chat.finished': ['info', 'AI 运行结束'],
  'chat.deferred': ['info', 'AI 已完成，等待前台画布就绪'],
  'chat.refreshFailed': ['warn', 'AI 已完成，画布刷新未成功，可重试刷新'],
  'chat.updated': ['info', 'AI 修改已刷新并记入版本历史'],
  'chat.failed': ['error', 'AI 请求或运行失败'],
  'chat.interrupted': ['warn', 'AI 运行状态查询中断'],
  'save.success': ['info', '文件保存并回读成功'],
  'save.conflict': ['warn', '原文已变化，未覆盖文件'],
  'save.path': ['error', '文件路径无法核验，已阻止写入'],
  'save.failed': ['error', '文件保存或回读失败'],
}

export function createDiagnostics(writeLog, now = Date.now) {
  const entries = []
  const states = new Map()
  let sequence = 0, nextWrite = 0

  // 只接受预定义事件和短版本号，绝不拼接调用参数、原始异常或宿主返回值。
  function record(event, version) {
    if (typeof event !== 'string' || !Object.hasOwn(events, event)) return
    const [level, message] = events[event]
    const fingerprint = typeof version === 'string' && /^[a-f0-9]{32}$/u.test(version) ? version.slice(0, 8) : ''
    const time = now()
    const last = entries.at(-1)
    if (last?.event === event && (last.fingerprint ?? '') === fingerprint && time - last.time < 5000) {
      last.time = time
      last.count = (last.count ?? 1) + 1
      return
    }
    entries.push({ sequence: ++sequence, time, level, event, message, ...(fingerprint ? { fingerprint } : {}) })
    if (entries.length > 200) entries.shift()
    if (writeLog && level === 'error' && time >= nextWrite) {
      nextWrite = time + 5000
      Promise.resolve().then(() => writeLog({ level, tag: 'mi.design-studio', message: `${VERSION} ${event} ${message}` })).catch(() => {})
    }
  }

  function transition(group, event, fingerprint) {
    if (states.get(group) === event) return
    states.set(group, event)
    record(event, fingerprint)
  }

  return {
    record, transition,
    list: () => ({ version: VERSION, entries: entries.map(entry => ({ ...entry })) }),
    clear() { entries.length = 0 },
    reset() { entries.length = 0; states.clear() },
  }
}
