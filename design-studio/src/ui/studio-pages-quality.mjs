import { PREVIEW_CSP } from '../preview-runtime/index.mjs'
import { checkStaticQuality } from '../quality/index.mjs'
import { startLayoutCheck } from './quality-measure.mjs'

const POLICY = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`
const SEVERITY = { error: '错误', high: '严重', warning: '提醒', medium: '提醒', info: '提示' }
const LIMIT = 40

function staticChecks(pages) {
  const files = new Map()
  for (const { relative, html, status } of pages) {
    if (!html || (status && status !== 'ready')) continue
    files.set(relative, html.replace(POLICY, '')
      .replace(/<script\b[^>]*\bdata-aicode-preview-bridge\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
      .replace(/data:[\w.+/-]+;base64,[a-z0-9+/]+=*/gi, '#'))
  }
  const { checkedFiles, findings } = checkStaticQuality({ files })
  return { checkedFiles, findings: findings.filter(item => item.code !== 'tokens-file-missing') }
}

export function qualityTask(item) {
  const evidence = item.measuredLayout
    ? `${item.title}，${item.evidence}。选择器：${JSON.stringify(item.selector)}。`
    : `规则 ${item.code}${item.line ? `，静态快照第 ${item.line} 行（不是源码行号）` : ''}。`
  return `请先核实并修复此问题：${evidence}检测基于清洗后的静态预览，以源码为准。只改问题根因，保留其他内容与行为。修复后复测并说明结果。`
}

export async function showQuality(ui, pages) {
  const { el, button, root, signal, showPage, compose, check, rerun } = ui
  const results = el('div', 'dsp-stack')
  const summary = el('strong', '', `正在检查 ${pages.length} 页…`)
  summary.setAttribute('role', 'status')
  root.append(summary, el('p', 'dsp-note', '按各页原尺寸测量静态预览。资源可能被重写，未检查脚本和真实交互。'), results)
  function issue(item, page) {
    const high = ['error', 'high'].includes(item.severity)
    const tile = el('article', 'dsp-box dsp-stack')
    const name = item.measuredLayout ? item.title : item.code
    tile.append(el('strong', high ? 'dsp-error' : '', `${SEVERITY[item.severity]} · ${name}`))
    if (page) tile.append(el('span', 'dsp-note', `${page.title} · ${page.relative}${item.line ? ` · 快照行 ${item.line}` : ''}`))
    tile.append(el('span', '', item.measuredLayout ? item.evidence : item.message.slice(0, 300)))
    if (item.selector) tile.append(el('code', 'dsp-note', item.selector))
    if (page) {
      const row = el('div', 'dsp-row')
      const locate = Boolean(item.rect && item.tag)
      row.append(button(locate ? '定位高亮' : '查看页面', () => showPage(page, locate ? item : null)),
        button('交给 AI', () => compose([page], qualityTask(item)), 'dsp-action'))
      tile.append(row)
    }
    return tile
  }
  try {
    const { findings, checkedFiles } = staticChecks(pages)
    const views = pages.map(({ title, width, height, html, status }) => ({ title, width, height, status,
      preview: { kind: 'aicode-preview', sanitized: true, srcdoc: html } }))
    const run = startLayoutCheck(root.ownerDocument, views, signal)
    const report = run.done ? await run.done : run.initial
    if (signal.aborted || !check()) return
    const { measured, total, issues, status, screens } = report
    const complete = status === 'complete' && checkedFiles === total
    summary.textContent = `布局已测 ${measured}/${total} · 静态已查 ${checkedFiles}/${total} · ${issues.length + findings.length} 项发现`
    if (!complete) results.append(el('strong', 'dsp-error', '部分检查未完成，未测不算通过。'))
    else if (!issues.length && !findings.length) results.append(el('span', '', '本次检查未发现问题。'))
    for (const screen of screens) {
      const detail = screen.reason ? `未测：${screen.reason}` : `文档宽 ${screen.scrollWidth}px${screen.limited ? '，到达上限，部分未测' : ''}`
      results.append(el('span', 'dsp-note', `${screen.label} · ${detail}`))
    }
    results.append(button('重新检测', rerun))
    if (issues.length) results.append(el('strong', '', `布局问题 · ${issues.length}`))
    for (const item of issues) results.append(issue(item, pages[Number(item.id.split('-')[1])]))
    if (findings.length) results.append(el('strong', '', `静态检查 · ${findings.length}`))
    for (const item of findings.slice(0, LIMIT)) results.append(issue(item, pages.find(page => page.relative === item.file)))
    if (findings.length > LIMIT) results.append(el('span', 'dsp-note', `仅显示前 ${LIMIT} 项静态发现，请缩小范围复查。`))
  } catch {
    if (signal.aborted) return
    summary.textContent = '检查未完成，请重新检测或重新加载预览。'
    results.replaceChildren(button('重新检测', rerun))
  }
}
