const STYLE = `
.quality-ui {
  --quality-bg: #0d111a;
  --quality-panel: var(--surface, #182131);
  --quality-panel-soft: var(--surface-muted, #111925);
  --quality-border: var(--line, #2d3b52);
  --quality-border-strong: var(--line-strong, #435571);
  --quality-text: var(--text, #edf3ff);
  --quality-text-muted: var(--text-muted, #9caac2);
  --quality-accent: var(--accent, #78a9ff);
  --quality-accent-soft: var(--accent-soft, rgba(120, 169, 255, .14));
  --quality-on-accent: var(--on-accent, #fff);
  --quality-focus: var(--focus, #b9d3ff);
  --quality-critical: var(--danger, #ff8293);
  --quality-critical-soft: var(--danger-soft, rgba(255, 130, 147, .13));
  --quality-warning: var(--warning, #f0bd69);
  --quality-success: var(--success, #63d6a0);
  box-sizing: border-box;
  color-scheme: dark;
  width: 100%;
  min-width: 0;
  color: var(--quality-text);
  background: var(--bg, var(--quality-bg));
  font: 400 var(--ds-body, 13px)/1.45 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
html[data-theme="light"] .quality-ui {
  --quality-bg: #f3f6fb;
  color-scheme: light;
}
.quality-ui *, .quality-ui *::before, .quality-ui *::after { box-sizing: border-box; }
.quality-ui :is(h2, h3, p, figure) { margin: 0; }
.quality-ui :is(h2, h3) { font-size: 14px; }
.quality-ui :is(button, select) { font: inherit; cursor: pointer; }
.quality-ui :is(button, select, summary):focus-visible { outline: 2px solid var(--quality-focus); outline-offset: 2px; }
.quality-ui button:active:not(:disabled) { opacity: .75; }
.quality-ui :disabled { cursor: not-allowed; opacity: .5; }
.quality-ui .quality-ui__shell, .quality-ui .quality-ui__list-panel, .quality-ui .quality-ui__detail-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--ds-gap, 8px);
  min-width: 0;
}
.quality-ui .quality-ui__shell { max-width: 1120px; margin-inline: auto; padding: var(--ds-pad, 12px); }
.quality-ui__header, .quality-ui__panel-heading, .quality-ui__group-heading, .quality-ui__detail-header,
.quality-ui__screenshots-heading, .quality-ui__header-actions, .quality-ui__issue-actions, .quality-ui__detail-actions, .quality-ui__issue-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px var(--ds-gap, 8px);
  min-width: 0;
}
.quality-ui__header, .quality-ui__panel-heading, .quality-ui__group-heading, .quality-ui__detail-header, .quality-ui__screenshots-heading { justify-content: space-between; }
.quality-ui .quality-ui__button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: min(44px, 100%);
  max-width: 100%;
  min-height: 44px;
  padding: 6px 10px;
  border: 1px solid var(--quality-border-strong);
  border-radius: 8px;
  color: var(--quality-text);
  background: var(--quality-panel);
  text-align: center;
}
.quality-ui .quality-ui__button--primary { border-color: var(--quality-accent); background: var(--quality-accent); color: var(--quality-on-accent); font-weight: 650; }
.quality-ui .quality-ui__button--quiet { background: transparent; }
.quality-ui .quality-ui__button:hover:not(:disabled) { border-color: var(--quality-accent); }
.quality-ui .quality-ui__close {
  width: 44px;
  height: 44px;
  padding: 0;
  border: 1px solid var(--quality-border);
  border-radius: 8px;
  color: var(--quality-text);
  background: var(--quality-panel);
  font-size: 18px;
}
.quality-ui__status, .quality-ui__meta-chip {
  display: inline-block;
  min-width: 0;
  padding: 3px 6px;
  border-radius: 5px;
  color: var(--quality-text-muted);
  background: var(--quality-panel);
  font-size: var(--ds-caption, 12px);
  font-weight: 650;
}
.quality-ui__status[data-status="complete"], .quality-ui [data-tone="success"] { color: var(--quality-success); }
.quality-ui__status:is([data-status="partial"], [data-status="degraded"]), .quality-ui [data-tone="warning"] { color: var(--quality-warning); }
.quality-ui__status[data-status="error"], .quality-ui [data-tone="error"] { color: var(--quality-critical); }
.quality-ui__status[data-status="loading"] { color: var(--quality-accent); }
.quality-ui__header-actions { flex: none; max-width: 100%; }
.quality-ui__header-actions .quality-ui__button { min-width: 44px; }
.quality-ui__summary-grid { display: flex; flex: 1 1 130px; min-width: 0; flex-wrap: wrap; gap: 3px 12px; color: var(--quality-text-muted); }
.quality-ui__summary-card { display: inline-flex; align-items: baseline; gap: 5px; font-size: var(--ds-caption, 12px); }
.quality-ui__summary-value { color: var(--quality-text); font-size: 14px; font-variant-numeric: tabular-nums; }
.quality-ui__summary-card[data-urgent="true"] .quality-ui__summary-value { color: var(--quality-critical); }
.quality-ui__coverage, .quality-ui__live, .quality-ui__notice, .quality-ui__feedback, .quality-ui__detail-label, .quality-ui__count, .quality-ui__screenshots-heading p {
  color: var(--quality-text-muted);
  font-size: var(--ds-caption, 12px);
}
.quality-ui__coverage { min-width: 0; }
.quality-ui__coverage summary { min-height: 44px; padding: 11px 0; color: var(--quality-text); cursor: pointer; line-height: 1.6; }
.quality-ui__coverage summary strong { margin-inline-start: 5px; color: var(--quality-accent); }
.quality-ui__coverage p { padding: 3px 0; }
.quality-ui__notice { padding: 7px 9px; border-radius: 7px; background: var(--quality-panel); }
.quality-ui__notice[data-tone="error"] { background: var(--quality-critical-soft); }
.quality-ui__panel-heading > h2 { flex: 1 1 auto; }
.quality-ui__filters { display: flex; gap: 6px; align-items: center; flex: 1 1 200px; max-width: 440px; min-width: 0; }
.quality-ui__filters select {
  flex: 1 1 0;
  min-width: 0;
  max-width: 100%;
  min-height: var(--ds-control, 44px);
  padding: 5px;
  border: 1px solid var(--quality-border-strong);
  border-radius: 8px;
  color: var(--quality-text);
  background: var(--quality-panel);
}
.quality-ui__empty, .quality-ui__loading { display: grid; justify-items: center; gap: 6px; padding: 14px 10px; text-align: center; border-top: 1px solid var(--quality-border); }
.quality-ui__empty span, .quality-ui__loading span { color: var(--quality-text-muted); font-size: var(--ds-caption, 12px); }
.quality-ui__group-heading { padding: 2px 0 6px; }
.quality-ui__group-heading h3 { font-size: 13px; }
.quality-ui [data-severity="critical"], .quality-ui [data-severity="high"] { color: var(--quality-critical); }
.quality-ui [data-severity="medium"] { color: var(--quality-warning); }
.quality-ui__issue-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--ds-gap, 8px); }
.quality-ui__issue-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
  border: 1px solid var(--quality-border);
  border-radius: var(--ds-corner, 10px);
  padding: 7px 9px;
  background: var(--quality-panel);
}
.quality-ui__issue-card[data-selected="true"] { border-color: var(--quality-accent); }
.quality-ui__issue-meta { gap: 3px 6px; }
.quality-ui__issue-meta .quality-ui__meta-chip { padding: 0; font-weight: 500; }
.quality-ui__issue-meta .quality-ui__meta-chip + .quality-ui__meta-chip::before { content: '·'; padding-right: 6px; }
.quality-ui .quality-ui__issue-title {
  justify-content: flex-start;
  width: 100%;
  padding: 4px 0;
  border: 0;
  background: transparent;
  font-weight: 650;
  text-align: left;
  user-select: text;
}
.quality-ui .quality-ui__issue-title:hover { color: var(--quality-accent); }
.quality-ui .quality-ui__issue-summary { grid-column: 1 / -1; color: var(--quality-text-muted); font-size: var(--ds-caption, 12px); }
.quality-ui__issue-thumbnail, .quality-ui__no-screenshot { max-width: 66px; color: var(--quality-text-muted); font-size: 11px; }
.quality-ui__issue-thumbnail img { display: block; width: 66px; max-height: 85px; border-radius: 5px; object-fit: contain; }
.quality-ui__issue-actions, .quality-ui__feedback, .quality-ui__detail-panel { grid-column: 1 / -1; min-width: 0; }
.quality-ui__issue-actions, .quality-ui__detail-actions { gap: 5px; }
.quality-ui .quality-ui__issue-actions .quality-ui__button {
  min-height: 44px;
  flex: 1 1 auto;
  padding: 6px;
}
.quality-ui__detail-panel { border-top: 1px solid var(--quality-border); padding: 6px 0; }
.quality-ui__detail-body, .quality-ui__feedback, .quality-ui__issue-summary { user-select: text; }
.quality-ui__detail-actions .quality-ui__button { flex: 1 1 auto; padding-inline: 6px; }
.quality-ui__detail-code, .quality-ui__detail-value { color: var(--quality-text); white-space: pre-wrap; }
.quality-ui__detail-code { font: 400 12px/1.45 monospace; color: var(--quality-accent); }
.quality-ui__detail-image img { display: block; max-width: 100%; max-height: 56vh; height: auto; margin-inline: auto; }
.quality-ui__screenshots { padding-top: 6px; }
.quality-ui__screenshot-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 128px), 1fr)); gap: var(--ds-gap, 8px); margin-top: 8px; }
.quality-ui__screenshot { text-align: center; font-size: var(--ds-caption, 12px); color: var(--quality-text-muted); }
.quality-ui__screenshot img { display: block; margin: 0 auto 4px; max-width: 100%; max-height: 200px; }
@media (min-width: 780px) {
  .quality-ui .quality-ui__issue-card { grid-template-columns: minmax(0, 1fr) auto minmax(170px, 32%); gap: 6px 12px; }
  .quality-ui .quality-ui__issue-summary { grid-column: 1 / 3; }
  .quality-ui .quality-ui__issue-actions { grid-area: 1 / 3 / 3 / 4; }
}
@media (max-width: 360px) {
  .quality-ui__filters { flex-basis: 176px; }
  .quality-ui__header-actions { gap: 4px; }
  .quality-ui__summary-grid { gap: 2px 8px; }
  .quality-ui__summary-card { gap: 3px; }
  .quality-ui .quality-ui__button { padding-inline: 7px; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .quality-ui * { scroll-behavior: auto !important; }
}
`;

const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'info'];
const SEVERITY_LABELS = {
  critical: '阻断',
  high: '高',
  medium: '中',
  low: '低',
  info: '提示'
};
const STATUS_LABELS = {
  complete: '已完成',
  partial: '部分测量',
  degraded: '降级结果',
  error: '测量失败',
  loading: '测量中',
  idle: '待复查'
};
const ACTION_LABELS = {
  locate: '定位',
  draft: '加入聊天草稿',
  recheck: '复查'
};
let mountInstance = 0;

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined && content !== null) node.textContent = String(content);
  return node;
}

function button(label, action, className = '') {
  const node = element('button', `quality-ui__button${className ? ` ${className}` : ''}`, label);
  node.type = 'button';
  node.dataset.action = action;
  return node;
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

function asText(value, fallback = '') {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') {
    return asText(firstDefined(value.name, value.label, value.title, value.value, value.id), fallback);
  }
  return fallback;
}

function normalizeSeverity(value) {
  if (typeof value === 'number') {
    if (value <= 0) return 'critical';
    if (value === 1) return 'high';
    if (value === 2) return 'medium';
    if (value === 3) return 'low';
    return 'info';
  }
  const normalized = asText(value).trim().toLowerCase();
  if (/critical|blocker|fatal|error|错误|阻断|严重|致命|p0/.test(normalized)) return 'critical';
  if (/high|major|高|p1/.test(normalized)) return 'high';
  if (/medium|moderate|warning|warn|提醒|警告|中|一般|p2/.test(normalized)) return 'medium';
  if (/low|minor|低|p3/.test(normalized)) return 'low';
  if (/info|note|提示|建议|p4/.test(normalized)) return 'info';
  return 'medium';
}

function normalizeStatus(value) {
  const normalized = asText(value).trim().toLowerCase();
  if (/loading|running|pending|测量中|检查中/.test(normalized)) return 'loading';
  if (/error|failed|failure|错误|失败/.test(normalized)) return 'error';
  if (/degraded|fallback|降级/.test(normalized)) return 'degraded';
  if (/partial|incomplete|unmeasured|部分|未完整|不完整/.test(normalized)) return 'partial';
  if (/complete|completed|success|done|完成|成功/.test(normalized)) return 'complete';
  return 'idle';
}

function sourceOf(value) {
  if (!value || typeof value !== 'object') return {};
  return Array.isArray(value) ? { issues: value } : value;
}

function extractScreenshotSource(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value !== 'object') return '';
  return asText(firstDefined(value.src, value.url, value.image, value.imageUrl, value.data, value.thumbnail));
}

function safeImageSource(value) {
  const source = extractScreenshotSource(value).trim();
  if (!source) return '';
  if (/^(https?:|blob:|\/|\.\.?\/)/i.test(source)) return source;
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z\d+/]+=*$/i.test(source)) return source;
  return '';
}

function screenshotLabel(value, fallback) {
  if (!value || typeof value !== 'object') return fallback;
  return asText(firstDefined(value.alt, value.caption, value.label, value.name, value.screen), fallback);
}

function reportScreenshots(report) {
  const candidates = firstDefined(report.screenshots, report.screenshot, report.images, report.thumbnails, report.evidence);
  const list = Array.isArray(candidates) ? candidates : candidates ? [candidates] : [];
  return list.map((value, index) => ({
    id: asText(firstDefined(value && value.id, value && value.key), `screenshot-${index + 1}`),
    src: safeImageSource(value),
    label: screenshotLabel(value, `截图 ${index + 1}`),
    raw: value
  })).filter((value) => value.src);
}

function screenshotForIssue(raw, screenshots) {
  const direct = firstDefined(raw.thumbnail, raw.screenshot, raw.image, raw.imageUrl, raw.screenshotUrl);
  const directSource = safeImageSource(direct);
  if (directSource) return { src: directSource, label: screenshotLabel(direct, '问题截图') };
  const screenshotId = asText(firstDefined(raw.screenshotId, raw.imageId, raw.thumbnailId));
  if (screenshotId) {
    const match = screenshots.find((value) => value.id === screenshotId);
    if (match) return { src: match.src, label: match.label };
  }
  const screen = asText(firstDefined(raw.screen, raw.viewport, raw.page, raw.route));
  if (screen) {
    const match = screenshots.find((value) => value.label === screen);
    if (match) return { src: match.src, label: match.label };
  }
  return null;
}

function normalizeIssue(value, index, screenshots) {
  const raw = value && typeof value === 'object' ? value : { message: value };
  const id = asText(firstDefined(raw.id, raw.issueId, raw.key, raw.ruleId), `issue-${index + 1}`);
  const severity = normalizeSeverity(firstDefined(raw.severity, raw.level, raw.priority, raw.impact));
  const screenId = asText(firstDefined(raw.screenId, raw.screen?.id));
  const screen = asText(firstDefined(raw.screen, raw.viewport, raw.page, raw.route, raw.file, raw.surface, screenId), '未指定屏幕');
  const type = asText(firstDefined(raw.type, raw.category, raw.kind, raw.rule, raw.code, raw.group), '其他问题');
  const title = asText(firstDefined(raw.title, raw.name, raw.summary, raw.message, raw.ruleName, raw.code), `问题 ${index + 1}`);
  const summary = asText(firstDefined(raw.summary, raw.message, raw.description, raw.detail, raw.explanation), '暂无问题说明');
  const description = asText(firstDefined(raw.description, raw.detail, raw.explanation, raw.message, raw.summary), summary);
  const recommendation = asText(firstDefined(raw.recommendation, raw.fix, raw.suggestion, raw.remediation, raw.solution));
  const selector = asText(firstDefined(raw.selector, raw.element, raw.path, raw.target, raw.location && raw.location.selector, Number.isFinite(raw.line) ? `${screen}:${raw.line}` : raw.file));
  const evidence = asText(firstDefined(raw.evidence, raw.observation, raw.actual, raw.expected));
  const status = asText(firstDefined(raw.status, raw.state));
  const screenshot = screenshotForIssue(raw, screenshots);
  return {
    raw,
    id,
    severity,
    severityLabel: SEVERITY_LABELS[severity],
    screenKey: screenId ? `id:${screenId}` : screen,
    screen,
    type,
    title,
    summary,
    description,
    recommendation,
    selector,
    evidence,
    status,
    screenshot,
    index
  };
}

function issueValues(report) {
  const direct = firstDefined(report.issues, report.findings, report.violations, report.problems, report.results);
  if (Array.isArray(direct)) return direct;
  if (!Array.isArray(report.groups)) return [];
  const flattened = [];
  report.groups.forEach((group) => {
    const entries = firstDefined(group && group.issues, group && group.findings, group && group.items);
    if (!Array.isArray(entries)) return;
    entries.forEach((entry) => {
      if (entry && typeof entry === 'object') {
        flattened.push({
          ...entry,
          severity: firstDefined(entry.severity, group.severity),
          screen: firstDefined(entry.screen, group.screen),
          type: firstDefined(entry.type, group.type)
        });
      } else {
        flattened.push(entry);
      }
    });
  });
  return flattened;
}

function measurementState(report) {
  const measurement = report.measurement && typeof report.measurement === 'object' ? report.measurement : {};
  const browserCheck = report.browserCheck && typeof report.browserCheck === 'object' ? report.browserCheck : {};
  const rawStatus = firstDefined(measurement.status, report.measurementStatus);
  const complete = firstDefined(measurement.complete, report.measurementComplete, report.complete);
  const status = normalizeStatus(rawStatus);
  const browserState = asText(browserCheck.status).trim().toLowerCase();
  const browserNotRun = browserState === 'not-run' || browserState === 'not_run' || browserState === 'unavailable';
  const browserFailed = browserState === 'failed' || browserState === 'error';
  const browserPassed = browserState === 'passed' || browserState === 'complete' || browserState === 'completed';
  const incomplete = complete === false || report.partial === true || report.incomplete === true || status === 'partial' || browserNotRun;
  const measured = firstDefined(measurement.measured, measurement.measuredCount, report.measured, report.measuredCount);
  const total = firstDefined(measurement.total, measurement.totalCount, report.total, report.totalCount);
  const note = asText(firstDefined(measurement.note, measurement.message, report.measurementNote, report.coverageNote, browserCheck.message,
    browserNotRun ? '未进行完整的渲染和截图检查。' : ''));
  return { incomplete, measured, total, note, status: browserFailed ? 'error' : status, browserNotRun, browserPassed };
}

function normalizeReport(value, fallbackContext = {}) {
  const report = sourceOf(value);
  const screenshots = reportScreenshots(report);
  const issues = issueValues(report).map((item, index) => normalizeIssue(item, index, screenshots));
  const measurement = measurementState(report);
  let status = normalizeStatus(firstDefined(report.status, report.state, report.phase));
  if (report.loading === true || report.pending === true || measurement.status === 'loading') status = 'loading';
  if (report.error || report.errorMessage || report.failed === true || measurement.status === 'error') status = 'error';
  if (report.degraded === true || report.fallback === true || measurement.status === 'degraded') status = 'degraded';
  if (measurement.incomplete && !['error', 'degraded', 'loading'].includes(status)) status = 'partial';
  if (status === 'idle' && (issues.length || report.completed === true || report.complete === true || report.success === true || report.ok === true || measurement.browserPassed)) status = 'complete';
  const error = asText(firstDefined(report.errorMessage, report.error?.message || report.error, measurement.status === 'error' ? measurement.note : '', report.snapshotStatic?.failed ? report.snapshotStatic.message : '', status === 'error' ? report.message : ''));
  const subtitle = asText(firstDefined(report.subtitle, report.description, report.target, report.url, fallbackContext.subtitle), '');
  const screens = new Map();
  for (const issue of issues) if (!screens.has(issue.screenKey)) screens.set(issue.screenKey, issue.screen);
  return { raw: report, issues, screens, screenshots, status, error, subtitle, measurement };
}

function currentContextSource(context) {
  let state;
  if (typeof context.getState === 'function') {
    try { state = context.getState(); } catch { state = undefined; }
  }
  const candidates = [
    context.report,
    context.result,
    context.quality,
    context.qualityReport,
    context.data && context.data.report,
    context.data && context.data.result,
    context.data && context.data.quality,
    context.data && context.data.qualityReport,
    context.state && context.state.report,
    context.state && context.state.result,
    context.state && context.state.quality,
    context.state && context.state.qualityReport,
    state && state.report,
    state && state.result,
    state && state.quality,
    state && state.qualityReport,
    state,
    context.data,
    context.state,
    context
  ];
  return candidates.find((candidate) => candidate !== undefined && candidate !== null) || {};
}

function callbackFrom(context, names) {
  const containers = [context, context && context.callbacks, context && context.actions, context && context.handlers];
  for (const container of containers) {
    if (!container || typeof container !== 'object') continue;
    for (const name of names) {
      if (typeof container[name] === 'function') return container[name].bind(container);
    }
  }
  return null;
}

function errorText(error) {
  if (error && typeof error === 'object' && error.message) return String(error.message);
  return asText(error, '操作失败');
}

function groupedIssues(issues) {
  const severityMap = new Map();
  issues.forEach((issue) => {
    if (!severityMap.has(issue.severity)) severityMap.set(issue.severity, new Map());
    const screenMap = severityMap.get(issue.severity);
    if (!screenMap.has(issue.screenKey)) screenMap.set(issue.screenKey, new Map());
    const typeMap = screenMap.get(issue.screenKey);
    if (!typeMap.has(issue.type)) typeMap.set(issue.type, []);
    typeMap.get(issue.type).push(issue);
  });
  return [...severityMap.entries()].sort((a, b) => {
    const severityOrder = SEVERITY_ORDER.indexOf(a[0]) - SEVERITY_ORDER.indexOf(b[0]);
    return severityOrder || a[0].localeCompare(b[0]);
  });
}

function createStatus(report) {
  const status = report.status;
  const node = element('span', 'quality-ui__status', STATUS_LABELS[status] || STATUS_LABELS.idle);
  node.dataset.status = status;
  return node;
}

function createSummary(report) {
  const serious = report.issues.filter((issue) => issue.severity === 'critical' || issue.severity === 'high').length;
  const screens = report.screens.size;
  const grid = element('div', 'quality-ui__summary-grid');
  for (const [label, value] of [['问题', report.issues.length], ['优先处理', serious], ['涉及屏幕', screens]]) {
    const card = element('div', 'quality-ui__summary-card');
    if (label === '优先处理' && serious) card.dataset.urgent = 'true';
    card.append(element('span', 'quality-ui__summary-label', label), element('strong', 'quality-ui__summary-value', value));
    grid.append(card);
  }
  return grid;
}

function createCoverage(report, open) {
  const { layoutCheck: layout, snapshotStatic: snapshot } = report.raw;
  const { incomplete, measured, total, note, browserNotRun } = report.measurement;
  if (!layout && !snapshot && !incomplete && !report.subtitle && !note) return null;
  const details = element('details', 'quality-ui__coverage');
  details.open = open;
  const parts = [];
  if (snapshot?.available && !snapshot.failed) parts.push(`静态检查 ${snapshot.checkedFiles} 个文件${snapshot.limited ? '（部分未测）' : ''}`);
  if (layout) {
    parts.push(layout.status === 'loading' ? '正在测量本机布局' : layout.measured ? `本机布局已测 ${layout.measured}/${layout.total} 屏${layout.status === 'partial' ? '（部分未测）' : ''}` : '本机布局未测');
  } else if (incomplete) parts.push(browserNotRun ? '未运行完整测量' : '未完整测量');
  const summary = element('summary', '', parts.join(' · ') || '本次检查');
  summary.append(element('strong', '', '检查范围'));
  details.append(summary);
  const descriptions = new Set([report.subtitle, layout?.message,
    layout ? '本机只检查安全快照的横向溢出、出界和控件尺寸，不执行页面脚本，不含截图或交互测试。' : '',
    snapshot?.message, note, measured !== undefined && total !== undefined ? `已完成 ${measured}/${total} 项。` : '']);
  for (const value of descriptions) if (value) details.append(element('p', '', value));
  return details;
}

function feedback(message, failed = false, className = 'quality-ui__feedback') {
  const node = element('p', className, message);
  node.setAttribute('role', failed ? 'alert' : 'status');
  if (failed) node.dataset.tone = 'error';
  return node;
}

function appendNotices(shell, report, state) {
  if (report.status === 'error') {
    shell.append(feedback(`检查失败：${report.error || '没有收到可用结果。'}`, true, 'quality-ui__notice'));
  } else if (report.status === 'degraded') {
    const warning = element('p', 'quality-ui__notice', asText(firstDefined(report.raw.degradedReason, report.raw.fallbackReason, report.raw.note), '部分检查不可用，以下只显示已返回的结果。'));
    warning.dataset.tone = 'warning';
    shell.append(warning);
  }
  if (state.disabled) shell.append(feedback('当前只读，可以查看问题详情。'));
  if (state.actionError || state.liveMessage) shell.append(feedback(state.actionError || state.liveMessage, !!state.actionError, 'quality-ui__live'));
}

function attachImageFallback(image, parent, label) {
  image.addEventListener('error', () => {
    parent.replaceChildren(element('span', 'quality-ui__thumbnail-placeholder', `${label}无法加载`));
  }, { once: true });
}

function createIssueThumbnail(issue) {
  if (!issue.screenshot || !issue.screenshot.src) return element('span', 'quality-ui__no-screenshot', '无截图');
  const figure = element('figure', 'quality-ui__issue-thumbnail');
  const image = document.createElement('img');
  image.src = issue.screenshot.src;
  image.alt = issue.screenshot.label || `${issue.title} 截图缩略图`;
  image.loading = 'lazy';
  image.decoding = 'async';
  attachImageFallback(image, figure, '截图');
  figure.append(image);
  return figure;
}

function issueControl(issue, state, action, label, className = '') {
  const control = button(label, action, className);
  control.dataset.issueId = issue.id;
  control.setAttribute('aria-label', `${label}：${issue.title}`);
  if (action === 'details') {
    control.setAttribute('aria-expanded', String(state.selectedId === issue.id));
  } else {
    control.disabled = state.disabled || state.pending.has('recheck') || state.pending.has(`issue:${issue.id}`);
  }
  return control;
}

function createIssueCard(issue, state, headingId) {
  const expanded = state.selectedId === issue.id;
  const article = element('article', 'quality-ui__issue-card');
  article.dataset.issueId = issue.id;
  article.dataset.selected = String(expanded);
  const content = element('div', 'quality-ui__issue-content');
  const meta = element('div', 'quality-ui__issue-meta');
  meta.append(element('span', 'quality-ui__meta-chip', issue.screen), element('span', 'quality-ui__meta-chip', issue.type));
  if (issue.status) meta.append(element('span', 'quality-ui__meta-chip', issue.status));
  const title = issueControl(issue, state, 'details', issue.title, 'quality-ui__issue-title');
  title.setAttribute('aria-label', `查看问题详情：${issue.title}`);
  content.append(meta, title);
  article.append(content, createIssueThumbnail(issue));
  if (issue.summary !== issue.title && issue.summary !== '暂无问题说明') article.append(element('p', 'quality-ui__issue-summary', issue.summary));
  const actions = element('div', 'quality-ui__issue-actions');
  if (state.callbacks.locate) actions.append(issueControl(issue, state, 'locate', '定位', 'quality-ui__button--primary'));
  actions.append(issueControl(issue, state, 'details', expanded ? '收起详情' : '查看详情', state.callbacks.locate ? '' : 'quality-ui__button--primary'));
  if (state.callbacks.draft) actions.append(issueControl(issue, state, 'draft', '加入聊天草稿', 'quality-ui__button--quiet'));
  article.append(actions);
  const message = state.feedback.get(issue.id);
  if (message) article.append(feedback(message.text, message.failed));
  if (expanded) article.append(createDetail(issue, state, headingId));
  return article;
}

function issueFilter(key, label, options, current) {
  const select = element('select');
  select.dataset.filter = key;
  select.setAttribute('aria-label', label);
  for (const [value, name] of [['', label], ...options]) {
    const option = element('option', '', name);
    option.value = value;
    select.append(option);
  }
  select.value = current;
  return select;
}

function createIssueList(report, state, headingId) {
  const panel = element('section', 'quality-ui__list-panel');
  panel.setAttribute('aria-label', '问题清单');
  if (!report.issues.length) {
    const snapshot = report.raw.snapshotStatic;
    const layout = report.raw.layoutCheck;
    const loading = report.status === 'loading' || layout?.status === 'loading';
    const empty = element('div', loading ? 'quality-ui__loading' : 'quality-ui__empty');
    empty.setAttribute('role', 'status');
    let message = '暂无检查结果';
    let detail = state.callbacks.recheck ? '点“复查”重新检查当前页面。' : '打开项目后再查看检查结果。';
    if (report.status === 'error') {
      message = '暂时没有可展示的问题';
    } else if (loading) {
      message = '正在检查页面…';
      detail = '完成后会自动更新。';
    } else if (layout?.measured) {
      message = snapshot?.available ? '已检查的快照和布局未发现问题' : '已测布局未发现问题';
      detail = '仅代表已测内容，未覆盖的屏幕和交互仍需手动查看。';
    } else if (snapshot?.available === false) {
      message = '尚未执行快照静态检查';
      detail = '先在项目中打开 HTML，再回来检查。';
    } else if (snapshot?.available) {
      message = '快照静态检查未发现问题';
      detail = '只检查了 HTML 文本，不代表布局和交互正常。';
    } else if (report.status === 'complete') {
      message = '本次检查未发现问题';
      detail = '仅代表本次检查覆盖的内容。';
    } else if (report.status !== 'idle') {
      message = '暂无已报告的问题';
      detail = '检查未完整运行，仍需手动查看。';
    }
    empty.append(element('strong', '', message), element('span', '', detail));
    if (!loading && !layout?.measured && snapshot?.available === false && state.callbacks.navigate) {
      const open = button('打开项目', 'project', 'quality-ui__button--primary');
      open.disabled = state.disabled;
      empty.append(open);
    }
    panel.append(empty);
    return panel;
  }
  const screens = report.screens;
  const levels = SEVERITY_ORDER.filter((level) => report.issues.some((issue) => issue.severity === level));
  if (!screens.has(state.screen)) state.screen = '';
  if (!levels.includes(state.severity)) state.severity = '';
  const visible = report.issues.filter((issue) => (!state.screen || issue.screenKey === state.screen) && (!state.severity || issue.severity === state.severity));
  if (screens.size > 1 || levels.length > 1) {
    const heading = element('div', 'quality-ui__panel-heading');
    heading.append(element('h2', '', `问题 ${visible.length} 项`));
    const filters = element('div', 'quality-ui__filters');
    if (levels.length > 1) filters.append(issueFilter('severity', '全部级别', levels.map((level) => [level, SEVERITY_LABELS[level]]), state.severity));
    if (screens.size > 1) {
      const choices = [...screens].map(([key, name], index) => [key, `${index + 1} · ${name}`]);
      filters.append(issueFilter('screen', '全部屏幕', choices, state.screen));
    }
    heading.append(filters);
    panel.append(heading);
  }
  if (!visible.length) {
    const empty = element('div', 'quality-ui__empty');
    empty.append(element('strong', '', '没有符合条件的问题'), button('清除筛选', 'clear-filters'));
    panel.append(empty);
  }
  groupedIssues(visible).forEach(([severity, screens]) => {
    const section = element('section', 'quality-ui__severity-group');
    const heading = element('div', 'quality-ui__group-heading');
    const title = element('h3', '', `${SEVERITY_LABELS[severity]}${['critical', 'info'].includes(severity) ? '' : '优先级'}`);
    title.dataset.severity = severity;
    const list = element('div', 'quality-ui__issue-list');
    let count = 0;
    screens.forEach((types) => types.forEach((items) => items.forEach((issue) => {
      list.append(createIssueCard(issue, state, headingId));
      count++;
    })));
    heading.append(title, element('span', 'quality-ui__count', `${count} 项`));
    section.append(heading, list);
    panel.append(section);
  });
  return panel;
}

function detailField(label, value, code = false) {
  if (!value) return null;
  const field = element('div');
  field.append(element('div', 'quality-ui__detail-label', label));
  field.append(element('div', code ? 'quality-ui__detail-code' : 'quality-ui__detail-value', value));
  return field;
}

function createDetail(issue, state, headingId) {
  const panel = element('aside', 'quality-ui__detail-panel');
  panel.setAttribute('aria-labelledby', headingId);
  const header = element('div', 'quality-ui__detail-header');
  const heading = element('h2', '', '问题详情');
  heading.id = headingId;
  header.append(heading);
  const close = element('button', 'quality-ui__close', '×');
  close.type = 'button';
  close.dataset.action = 'close-detail';
  close.setAttribute('aria-label', '关闭问题详情');
  header.append(close);
  panel.append(header);
  const body = element('div', 'quality-ui__detail-body');
  body.append(element('h3', 'quality-ui__detail-title', issue.title));
  const tags = element('div', 'quality-ui__issue-meta');
  const severity = element('span', 'quality-ui__meta-chip', issue.severityLabel);
  severity.dataset.severity = issue.severity;
  tags.append(severity, element('span', 'quality-ui__meta-chip', issue.screen), element('span', 'quality-ui__meta-chip', issue.type));
  body.append(tags);
  [
    detailField('说明', issue.description === issue.title ? '' : issue.description),
    detailField('建议', issue.recommendation),
    detailField('定位信息', issue.selector, true),
    detailField('证据', issue.evidence)
  ].forEach((field) => {
    if (field) body.append(field);
  });
  if (issue.screenshot && issue.screenshot.src) {
    const image = element('figure', 'quality-ui__detail-image');
    const imageNode = document.createElement('img');
    imageNode.src = issue.screenshot.src;
    imageNode.alt = issue.screenshot.label || `${issue.title} 截图`;
    imageNode.loading = 'lazy';
    imageNode.decoding = 'async';
    attachImageFallback(imageNode, image, '截图');
    image.append(imageNode);
    body.append(image);
  }
  if (!state.callbacks.locate || !state.callbacks.draft) {
    const help = !state.callbacks.locate && issue.selector ? '可按上方定位信息查找。' : '';
    body.append(feedback(`${help}长按详情文字可手动复制。`));
  }
  if (state.callbacks.recheck) {
    const actions = element('div', 'quality-ui__detail-actions');
    actions.append(issueControl(issue, state, 'recheck-issue', state.pending.has('recheck') ? '复查中…' : '复查此问题', 'quality-ui__button--quiet'));
    body.append(actions);
  }
  panel.append(body);
  return panel;
}

function createScreenshots(report) {
  if (!report.screenshots.length) return null;
  const section = element('section', 'quality-ui__screenshots');
  const heading = element('div', 'quality-ui__screenshots-heading');
  heading.append(element('h2', '', '报告截图'), element('p', '', `${report.screenshots.length} 张`));
  section.append(heading);
  const list = element('div', 'quality-ui__screenshot-list');
  report.screenshots.forEach((screenshot) => {
    const figure = element('figure', 'quality-ui__screenshot');
    const image = document.createElement('img');
    image.src = screenshot.src;
    image.alt = screenshot.label;
    image.loading = 'lazy';
    image.decoding = 'async';
    attachImageFallback(image, figure, '截图');
    figure.append(image, element('figcaption', '', screenshot.label));
    list.append(figure);
  });
  section.append(list);
  return section;
}

function findIssue(report, id) {
  return report.issues.find((issue) => issue.id === id) || null;
}

function reportLike(value) {
  return Array.isArray(value) || (value && typeof value === 'object' && [
    'issues', 'findings', 'violations', 'problems', 'results', 'groups', 'status', 'measurement', 'browserCheck', 'error', 'screenshots'
  ].some((key) => key in value));
}

export function mount(root, context = {}) {
  if (!root || typeof root.appendChild !== 'function') throw new TypeError('quality-ui mount requires a DOM root');
  const initialContext = context && typeof context === 'object' ? context : {};
  const state = {
    selectedId: null,
    callbacks: {
      locate: callbackFrom(initialContext, ['onLocateIssue', 'locateIssue', 'onLocate', 'locate']),
      draft: callbackFrom(initialContext, ['onAddToChatDraft', 'addToChatDraft', 'onAddDraft', 'addDraft', 'onAddToChat', 'addToChat', 'onAddToConversation', 'draft']),
      recheck: callbackFrom(initialContext, ['onRecheck', 'recheck', 'runRecheck', 'review', 'refresh']),
      navigate: callbackFrom(initialContext, ['navigate'])
    },
    screen: '',
    severity: '',
    feedback: new Map(),
    pending: new Set(),
    actionError: '',
    liveMessage: '',
    disabled: initialContext.disabled === true || initialContext.actionsDisabled === true
  };
  let report = normalizeReport(currentContextSource(initialContext), initialContext);
  const instanceId = ++mountInstance;
  let disposed = false;
  let unsubscribe = null;

  const container = element('section', 'quality-ui');
  container.setAttribute('aria-label', '质量检查结果');
  const style = element('style');
  style.textContent = STYLE;
  container.append(style);
  root.appendChild(container);

  const getCallback = (names) => callbackFrom(initialContext, names);
  const issueForId = (id) => findIssue(report, id);

  let opener = null;
  function anchor(control) {
    if (!control) return null;
    return {
      action: control.dataset.action,
      issueId: control.dataset.issueId,
      filter: control.dataset.filter,
      title: control.className.includes('quality-ui__issue-title'),
      top: control.getBoundingClientRect?.().top
    };
  }

  function restore(saved) {
    if (!saved || !container.querySelectorAll) return;
    const target = [...container.querySelectorAll('[data-action], [data-filter]')].find((node) =>
      node.dataset.action === saved.action && node.dataset.issueId === saved.issueId && node.dataset.filter === saved.filter &&
      node.classList.contains('quality-ui__issue-title') === saved.title);
    if (!target) return;
    target.focus({ preventScroll: true });
    if (!Number.isFinite(saved.top)) return;
    let parent = target.parentElement;
    while (parent && parent !== document.scrollingElement && !(parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY))) parent = parent.parentElement;
    if (parent) parent.scrollTop += target.getBoundingClientRect().top - saved.top;
  }

  function render(saved = null) {
    if (disposed) return;
    if (state.selectedId && !issueForId(state.selectedId)) state.selectedId = null;
    const coverageOpen = container.querySelector?.('.quality-ui__coverage')?.open || false;
    const active = document.activeElement;
    if (!saved && active && container.contains(active) && (active.dataset.action || active.dataset.filter)) saved = anchor(active);
    const shell = element('div', 'quality-ui__shell');
    const header = element('header', 'quality-ui__header');
    const actions = element('div', 'quality-ui__header-actions');
    actions.append(createStatus(report));
    if (state.callbacks.recheck) {
      const recheck = button(state.pending.has('recheck') ? '复查中…' : '复查', 'recheck', 'quality-ui__button--primary');
      recheck.disabled = state.disabled || state.pending.has('recheck') || report.status === 'loading';
      actions.append(recheck);
    }
    if (report.issues.length) header.append(createSummary(report));
    header.append(actions);
    shell.append(header);
    const coverage = createCoverage(report, coverageOpen);
    if (coverage) shell.append(coverage);
    appendNotices(shell, report, state);
    shell.append(createIssueList(report, state, `quality-ui-detail-heading-${instanceId}`));
    const screenshots = createScreenshots(report);
    if (screenshots) shell.append(screenshots);
    container.replaceChildren(style, shell);
    restore(saved);
  }

  function callbackPayload(issue, action) {
    return {
      ...issue.raw,
      action,
      issue: issue.raw,
      finding: issue.raw,
      issueId: issue.id,
      severity: issue.severity,
      screen: issue.screen,
      type: issue.type
    };
  }

  function isFailure(result) {
    return result === false || result?.ok === false || result?.success === false || result?.accepted === false || ['error', 'failed', 'rejected'].includes(result?.status);
  }

  async function performIssueAction(action, issueId) {
    const issue = issueForId(issueId);
    const callback = state.callbacks[action];
    const key = `issue:${issueId}`;
    if (!issue || !callback || state.disabled || state.pending.has(key) || state.pending.has('recheck')) return;
    state.pending.add(key);
    state.actionError = '';
    state.liveMessage = '';
    state.feedback.set(issueId, { text: `正在${ACTION_LABELS[action]}…` });
    render();
    try {
      const result = await callback(callbackPayload(issue, action));
      if (disposed) return;
      const message = asText(result?.message);
      if (result?.status === 'cancelled' || result?.status === 'canceled') {
        state.feedback.set(issueId, { text: message || '已取消操作。' });
      } else if (isFailure(result)) {
        state.feedback.set(issueId, { text: message || `${ACTION_LABELS[action]}未完成。`, failed: true });
      } else if (result === true || result?.ok === true || result?.success === true) {
        state.feedback.set(issueId, { text: message || (action === 'locate' ? '已定位。' : '已加入聊天草稿，未发送。') });
      } else {
        state.feedback.set(issueId, { text: message || (action === 'locate' ? '已请求定位，请核对页面位置。' : '未确认写入，请查看聊天草稿。') });
      }
    } catch (error) {
      state.feedback.set(issueId, { failed: true, text: `${ACTION_LABELS[action]}失败：${errorText(error)}` });
    } finally {
      state.pending.delete(key);
      render();
    }
  }

  async function performRecheck(issueId) {
    const callback = state.callbacks.recheck;
    const key = 'recheck';
    if (!callback || state.disabled || state.pending.has(key)) return;
    state.feedback.clear();
    const issue = issueId ? issueForId(issueId) : null;
    state.pending.add(key);
    state.actionError = '';
    state.liveMessage = '';
    render();
    try {
      const result = issue
        ? await callback(callbackPayload(issue, 'recheck'))
        : await callback({ action: 'recheck', report: report.raw, issues: report.issues.map((entry) => entry.raw) });
      if (disposed) return;
      if (isFailure(result)) throw new Error(asText(result?.message, '未能更新检查结果。'));
      if (reportLike(result)) {
        report = normalizeReport(result, initialContext);
        state.liveMessage = report.status === 'error' ? '' : `已更新结果，当前报告有 ${report.issues.length} 项问题。`;
      } else {
        state.liveMessage = '已请求复查，等待更新。';
      }
    } catch (error) {
      state.actionError = `复查失败：${errorText(error)}`;
    } finally {
      state.pending.delete(key);
      render();
    }
  }

  function closeDetail() {
    if (disposed || !state.selectedId) return false;
    state.selectedId = null;
    render(opener);
    opener = null;
    return true;
  }

  function selectIssue(issueId, control) {
    const issue = issueForId(issueId);
    if (!issue) return;
    if (state.selectedId === issue.id) return closeDetail();
    opener = anchor(control);
    state.selectedId = issue.id;
    state.actionError = '';
    state.liveMessage = '';
    render();
    const close = container.querySelector?.('.quality-ui__close');
    if (close) {
      close.focus({ preventScroll: true });
      close.scrollIntoView({ block: 'nearest' });
    }
    const callback = !state.disabled && getCallback(['onSelectIssue', 'selectIssue', 'onIssueSelected']);
    if (callback) {
      Promise.resolve().then(() => callback(callbackPayload(issue, 'details'))).catch((error) => {
        if (disposed) return;
        state.actionError = `打开问题详情失败：${errorText(error)}`;
        render();
      });
    }
  }

  function handleClick(event) {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const control = target.closest('[data-action]');
    if (!control || !container.contains(control) || control.disabled || disposed) return;
    const action = control.dataset.action;
    const issueId = control.dataset.issueId;
    if (action === 'details' && issueId) selectIssue(issueId, control);
    else if (action === 'close-detail') closeDetail();
    else if (action === 'clear-filters') {
      state.screen = '';
      state.severity = '';
      render();
    } else if (action === 'locate' && issueId) void performIssueAction('locate', issueId);
    else if (action === 'draft' && issueId) void performIssueAction('draft', issueId);
    else if (action === 'recheck') void performRecheck();
    else if (action === 'recheck-issue' && issueId) void performRecheck(issueId);
    else if (action === 'project' && state.callbacks.navigate && !state.disabled) {
      Promise.resolve().then(() => state.callbacks.navigate('project')).then((result) => {
        if (isFailure(result)) throw new Error('请从底部进入项目页。');
      }).catch((error) => {
        state.actionError = `无法打开项目：${errorText(error)}`;
        render();
      });
    }
  }

  function handleFilter(event) {
    const key = event.target?.dataset.filter;
    if (key !== 'screen' && key !== 'severity') return;
    state[key] = event.target.value;
    state.selectedId = null;
    render(anchor(event.target));
  }

  function handleBack() {
    if (closeDetail()) return true;
    const coverage = container.querySelector?.('.quality-ui__coverage');
    if (coverage?.open) {
      coverage.open = false;
      coverage.querySelector('summary')?.focus({ preventScroll: true });
      return true;
    }
    return false;
  }

  function handleKey(event) {
    if (event.key === 'Escape' && handleBack()) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  container.addEventListener('click', handleClick);
  container.addEventListener('change', handleFilter);
  container.addEventListener('keydown', handleKey);
  render();
  const unregisterBack = getCallback(['registerSystemBackHandler'])?.(handleBack);

  const subscribe = getCallback(['subscribe']);
  if (subscribe) {
    try {
      const maybeUnsubscribe = subscribe((next) => {
        if (disposed) return;
        report = normalizeReport(next, initialContext);
        state.liveMessage = '';
        state.feedback.clear();
        state.actionError = '';
        render();
      });
      if (typeof maybeUnsubscribe === 'function') unsubscribe = maybeUnsubscribe;
    } catch (error) {
      state.actionError = `订阅质量结果失败：${errorText(error)}`;
      render();
    }
  }

  return () => {
    if (disposed) return;
    disposed = true;
    if (unsubscribe) {
      try { unsubscribe(); } catch {}
    }
    if (typeof unregisterBack === 'function') unregisterBack();
    container.removeEventListener('change', handleFilter);
    container.removeEventListener('keydown', handleKey);
    container.removeEventListener('click', handleClick);
    container.remove();
  };
}

export default mount;
