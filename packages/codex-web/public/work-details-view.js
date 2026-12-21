(function installWorkView(globalScope) {
  Object.assign((globalScope.CodexWebOptionalCopy ||= {})['zh-CN'] ||= {}, {
    Declined: '已拒绝',
    'In progress': '进行中',
    Added: '新增',
    Deleted: '删除',
    Modified: '修改',
    'Exit {code}': '退出码 {code}',
  });
  let numberFormatter;
  const PAGE_SIZE = 20;
  const CONTENT_PAGE_UNITS = 8 * 1024;
  const TEXT_LINE_LOOKBACK = 96;
  const TEXT_PAGE_STEP = CONTENT_PAGE_UNITS - TEXT_LINE_LOOKBACK - 1;
  const DIFF_PAGE_LINES = 80;
  const DIFF_PREVIEW_LINES = 12;
  const DIFF_CHECKPOINT_LIMIT = 64;
  const CLIPBOARD_TIMEOUT_MS = 4000;
  const workTextKeys = ['text', 'cmd', 'command', 'code', 'content', 'output', 'message'];
  const stripAnsi = text => text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu, '');

  function safeTextOffset(text, offset) {
    const before = text.charCodeAt(offset - 1);
    const after = text.charCodeAt(offset);
    const pair = before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
    return pair || before === 13 && after === 10 ? offset - 1 : offset;
  }

  function readTextPage(text, requested) {
    const count = Math.max(1, Math.ceil(text.length / TEXT_PAGE_STEP));
    const index = Math.max(0, Math.min(count - 1, Number.isSafeInteger(requested) ? requested : 0));
    function boundary(offset) {
      if (offset <= 0 || offset >= text.length) return Math.min(text.length, offset);
      let checkedEscape = false;
      for (let i = offset - 1; i >= Math.max(0, offset - TEXT_LINE_LOOKBACK); i--) {
        const code = text.charCodeAt(i);
        if (code === 10 || code === 13 && text.charCodeAt(i + 1) !== 10) return i + 1;
        if (code === 27 && !checkedEscape) {
          checkedEscape = true;
          const escape = /^\x1b\[[0-?]*[ -/]*[@-~]/u.exec(text.slice(i, offset + TEXT_LINE_LOOKBACK));
          if (escape && i + escape[0].length > offset) return i;
        }
      }
      return safeTextOffset(text, offset);
    }
    const start = boundary(index * TEXT_PAGE_STEP);
    const end = boundary((index + 1) * TEXT_PAGE_STEP);
    const continued = start > 0 && text[start - 1] !== '\n' && text[start - 1] !== '\r';
    return { index, count, start, end, continued, text: text.slice(start, end) };
  }

  function diffStart() {
    return { offset: 0, continued: '', oldLine: null, newLine: null, oldRemaining: 0, newRemaining: 0, fileAt: null };
  }

  function describeDiffLine(text, at, state, row) {
    if (state.continued) {
      if (row) row.kind = state.continued;
      return state.continued;
    }
    const fileStart = text.startsWith('diff ', at) || text.startsWith('***', at);
    const inHunk = state.oldRemaining || state.newRemaining;
    const fileLabel = !inHunk && (text.startsWith('--- ', at) || text.startsWith('+++ ', at));
    if (fileStart || fileLabel) {
      state.oldLine = state.newLine = null;
      state.oldRemaining = state.newRemaining = 0;
      state.fileAt = at;
    }
    const hunk = text.startsWith('@@', at);
    if (hunk) {
      // Unified hunk coordinates are short even when the context after the header is long.
      const header = text.slice(at, at + 120).match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u);
      const numbers = header && [header[1], header[2] ?? 1, header[3], header[4] ?? 1].map(Number);
      if (numbers?.every(Number.isSafeInteger) && Number.isSafeInteger(numbers[0] + numbers[1]) && Number.isSafeInteger(numbers[2] + numbers[3])) {
        [state.oldLine, state.oldRemaining, state.newLine, state.newRemaining] = numbers;
      } else {
        state.oldLine = state.newLine = null;
        state.oldRemaining = state.newRemaining = 0;
      }
    }
    const meta = fileStart || fileLabel || hunk || text.startsWith('index ', at) || text.startsWith('\\ No newline', at);
    const kind = meta ? 'header' : text[at] === '+' ? 'added' : text[at] === '-' ? 'removed' : 'context';
    const old = !meta && kind !== 'added' && state.oldRemaining > 0 ? state.oldLine++ : '';
    const next = !meta && kind !== 'removed' && state.newRemaining > 0 ? state.newLine++ : '';
    if (old !== '') state.oldRemaining--;
    if (next !== '') state.newRemaining--;
    if (row) {
      row.kind = kind;
      row.old = old;
      row.new = next;
    }
    return kind;
  }

  function readDiffSegment(text, cursor, units = CONTENT_PAGE_UNITS, maxLines = DIFF_PAGE_LINES, draw = true) {
    const next = { ...cursor };
    const rows = [];
    const stop = Math.min(text.length, cursor.offset + units);
    for (let count = 0; count < maxLines && next.offset < stop; count++) {
      const start = next.offset;
      let end = start;
      while (end < stop && text.charCodeAt(end) !== 10 && text.charCodeAt(end) !== 13) end++;
      const delimiter = end >= text.length ? 0
        : text.charCodeAt(end) === 13 ? text.charCodeAt(end + 1) === 10 ? 2 : 1
          : text.charCodeAt(end) === 10 ? 1 : 0;
      const whole = end === text.length || delimiter > 0 && end + delimiter <= stop;
      if (!whole && count) break;
      next.offset = whole ? end + delimiter : safeTextOffset(text, stop);
      const row = draw ? { kind: '', old: '', new: '', continued: Boolean(next.continued),
        text: text.slice(start, Math.min(end, next.offset)) } : null;
      const kind = describeDiffLine(text, start, next, row);
      if (row) rows.push(row);
      next.continued = whole ? '' : kind;
    }
    return { start: cursor.offset, end: next.offset, fileAt: cursor.fileAt, next, rows };
  }

  function createDiffPager(text) {
    let stride = 8;
    let last = null;
    let count = null;
    let checkpoints = [{ index: 0, cursor: diffStart() }];
    function remember(index, cursor) {
      if (index % stride || index <= checkpoints.at(-1).index) return;
      if (checkpoints.length === DIFF_CHECKPOINT_LIMIT) {
        stride *= 2;
        checkpoints = checkpoints.filter(point => point.index % stride === 0);
      }
      if (index % stride === 0) checkpoints.push({ index, cursor });
    }
    return requested => {
      const wanted = Math.min(Math.max(0, Number.isSafeInteger(requested) ? requested : 0), count === null ? Infinity : count - 1);
      let { index, cursor } = checkpoints.findLast(point => point.index <= wanted);
      if (last && last.index <= wanted && last.index >= index) {
        index = last.index;
        cursor = last.cursor;
      }
      while (index < wanted) {
        const { next } = readDiffSegment(text, cursor, CONTENT_PAGE_UNITS, DIFF_PAGE_LINES, false);
        if (next.offset === text.length) break;
        cursor = next;
        remember(++index, cursor);
      }
      const page = readDiffSegment(text, cursor);
      const more = page.end < text.length;
      if (more) {
        last = { index: index + 1, cursor: page.next };
        remember(last.index, last.cursor);
      } else count = index + 1;
      return { ...page, index, count, more };
    };
  }

  function boundWorkPreview(value, budget, depth = 0) {
    if (budget.nodes <= 0 || budget.units <= 0 || depth > 5) {
      budget.clipped = true;
      return '';
    }
    budget.nodes--;
    if (typeof value === 'string') {
      const end = safeTextOffset(value, Math.min(value.length, budget.units));
      budget.units -= end;
      budget.clipped ||= end < value.length;
      return end === value.length ? value : value.slice(0, end);
    }
    if (!value || typeof value !== 'object') return value;
    // Text wrappers take precedence over other object properties, as in the short formatter.
    if (!Array.isArray(value)) {
      for (const key of workTextKeys) {
        if (value[key] != null) return boundWorkPreview(value[key], budget, depth + 1);
      }
    }
    const array = Array.isArray(value);
    const result = array ? [] : Object.create(null);
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue;
      if (budget.nodes <= 0 || budget.units <= 0 || key.length > budget.units) {
        budget.clipped = true;
        break;
      }
      budget.units -= key.length;
      const entry = boundWorkPreview(value[key], budget, depth + 1);
      if (array) result.push(entry);
      else result[key] = entry;
    }
    return result;
  }

  function formatTokenCount(value) {
    if (!Number.isFinite(value) || value < 0) return '—';
    const units = ['', 'K', 'M', 'B'];
    let index = 0, amount = value;
    while (amount >= 1000 && index < units.length - 1) { amount /= 1000; index++; }
    amount = Number(amount.toFixed(index ? 2 : 0));
    if (amount >= 1000 && index < units.length - 1) { amount /= 1000; index++; }
    return `${amount}${units[index]}`;
  }
  function createRenderer({ icon = () => '', loadTurnDiff, startCase, t: translate, escapeHtml, escapeAttribute, inlineWorkTimelineId, hasSummaryValue, MAX_TIMELINE_SUMMARY_TEXT }) {
    const localCopy = {"Assigned task": "下发的任务", "Task prompt unavailable": "未记录任务提示词", "Agent ID": "子代理 ID", "Last response": "最近一次响应", "Thread total": "会话累计", "Context window limit": "上下文窗口上限", "Input": "输入", "Output": "输出", "Cached input": "缓存命中", "Usage is not current context occupancy.": "累计用量不代表当前上下文占用。","Completed": "完成", "Interrupted": "已中断", "Pending": "待处理", "Turn diff": "本轮差异", "Load retained diff": "加载已保留差异", "Loading diff…": "正在加载差异…", "Only retained diff is available.": "仅显示已保留的差异。", "Diff is no longer available.": "差异已不可用。", "Could not load diff.": "差异加载失败。", "Run command": "运行命令", "Read file": "读取文件", "Modify files": "修改文件", "Use tool": "使用工具", "Activity log": "活动记录", "{count} activities": "已收到 {count} 条活动", "Activity": "活动", "View retained content": "查看已保留内容", "Back to preview": "返回预览", "Offline, showing last record": "离线，显示上次记录", "Last observed: {time}": "最后观测：{time}", "Plan: {done}/{total} steps": "计划：完成 {done}/{total} 步", "Agents ({count})": "子代理（{count}）", "Tool status": "工具状态", "Token usage": "Token 用量", "Last response: {count} tokens": "最近一次响应：{count} tokens", "Thread total: {count} tokens": "本会话累计：{count} tokens", "Some older activity was not retained.": "部分较早活动未被保留。", "Context window limit: {count} tokens": "上下文窗口上限：{count} tokens", "Current activity": "当前正在进行", "Latest activity": "最近一项活动", "Last activity": "最后一项活动", "Waiting for work activity": "等待工作动态", "{done} of {total} activities completed": "已完成 {done} / {total} 项活动", "{count} failed": "{count} 项失败", "Raw data": "原始数据", "Duration (ms)": "耗时（毫秒）", "Preview truncated.": "预览内容已截断。", "Show {count} earlier": "查看更早的 {count} 条", "{count} hidden": "已隐藏 {count} 条", "{count} new activity": "{count} 条新活动", "{count} new activities": "{count} 条新活动", "Read {count}": "读取 {count}", "Ran {count}": "执行 {count}", "Edited {count}": "修改 {count} 个文件", "Approval {count}": "审批 {count}", "Tool input": "工具输入", "Files changed": "修改的文件", "No tool activity yet.": "暂无工具活动。"};
    const t = (key, values = {}) => {
      const label = globalScope.document?.documentElement?.lang?.startsWith('zh') ? localCopy[key] : null;
      return label ? label.replace(/\{([^}]+)\}/gu, (_, name) => String(values[name] ?? `{${name}}`)) : translate(key, values);
    };
    localCopy['Show {count} newer'] = '查看较新的 {count} 条';
    localCopy['{start}–{end} of {total}'] = '第 {start}–{end} 条，共 {total} 条';
    Object.assign(localCopy, {
      'Previous': '上一段', 'Next': '下一段', 'Previous part': '上一段', 'Next part': '下一段', 'Part {part}': '第 {part} 段',
      'Part {part} of {total}': '第 {part} / {total} 段', 'Retained content navigation': '已保留内容分段导航',
      'Back to details': '返回详情', 'Retained only': '仅已保留记录', 'Latest part': '回到最新段',
      'Following output': '正在跟随输出', 'Continued': '续上段',
      'Copy retained': '复制已保留', 'Copy retained content': '复制全部已保留内容',
      'Download': '下载', 'Download retained content': '下载已保留内容',
      'Copied retained content': '已复制已保留内容', 'Clipboard unavailable. Download to save the retained content.': '剪贴板不可用，可下载已保留内容。',
      'Download started': '已开始下载', 'Could not download. Try again.': '下载失败，请重试。',
    });

function workEventTone(value, summary, approval) {
  const exitCode = finiteWorkNumber(summary?.exitCode);
  const status = String(value || '').trim().toLowerCase();
  if (exitCode !== null && exitCode !== 0) return 'failed';
  if (approval && ['accept', 'accept-for-session', 'deny', 'cancel'].includes(status)) return 'done';
  if (status === 'failed' || status === 'error' || hasSummaryValue(summary?.error)) return 'failed';
  if (!status || ['started', 'running', 'pending', 'requested'].includes(status)) return 'running';
  return 'done';
}
function formatWorkEventStatus(detail) {
  const exitCode = finiteWorkNumber(detail?.summary?.exitCode);
  if (exitCode !== null && exitCode !== 0) {
    return { label: t('Exit {code}', { code: exitCode }), tone: 'failed' };
  }
  const status = String(detail?.status || '').trim().toLowerCase();
  if (detail?.kind === 'approval' && ['accept', 'accept-for-session', 'deny', 'cancel'].includes(status)) {
    return { label: t(status === 'deny' || status === 'cancel' ? 'Declined' : 'Accepted'), tone: 'done' };
  }
  if (status === 'failed' || status === 'error' || hasSummaryValue(detail?.summary?.error)) {
    return { label: t('Failed'), tone: 'failed' };
  }
  if (!status || status === 'started' || status === 'running' || status === 'pending') {
    return { label: t('In progress'), tone: 'running' };
  }
  if (status === 'requested') {
    return { label: t('Requested'), tone: 'running' };
  }
  if (status === 'completed' || status === 'complete' || status === 'success' || status === 'succeeded' || status === 'resolved') {
    return { label: t('Done'), tone: 'done' };
  }
  return { label: startCase(status), tone: 'done' };
}

function formatWorkTextValue(value, seen = new Set()) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (!value || typeof value !== 'object' || seen.has(value)) {
    return '';
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((entry) => formatWorkTextValue(entry, seen)).filter(Boolean).join('\n');
  }
  for (const key of ['text', 'delta', 'content', 'value', 'message', 'output']) {
    const text = formatWorkTextValue(value[key], seen);
    if (text) {
      return text;
    }
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return '';
  }
}

function formatWorkFileAction(value) {
  const action = primitiveWorkText(value).toLowerCase();
  const label = {
    add: 'Added',
    added: 'Added',
    create: 'Added',
    created: 'Added',
    delete: 'Deleted',
    deleted: 'Deleted',
    remove: 'Deleted',
    removed: 'Deleted',
    update: 'Modified',
    updated: 'Modified',
    modify: 'Modified',
    modified: 'Modified',
  }[action] || (action ? startCase(action) : '');
  return label ? t(label) : '';
}

function formatWorkChangeStats(change) {
  const additions = finiteWorkNumber(change?.additions ?? change?.added ?? change?.linesAdded);
  const deletions = finiteWorkNumber(change?.deletions ?? change?.deleted ?? change?.linesDeleted);
  if (additions === null && deletions === null) {
    return '';
  }
  return `+${additions ?? 0} / -${deletions ?? 0}`;
}

function workKindLabel(kind) {
  return t({
    read: 'Read',
    command: 'Ran',
    edit: 'Edited',
    approval: 'Approval',
    tool: 'Tool',
  }[kind] || 'Tool');
}


function workBatchHasError(batch) {
  const status = String(batch?.status || '').toLowerCase();
  const exitCode = Number(batch?.summary?.exitCode);
  return Boolean(batch?.summary?.error) || status === 'failed' || status === 'error' || (Number.isFinite(exitCode) && exitCode !== 0);
}

function primitiveWorkText(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return '';
}



function finiteWorkNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

function classifyWorkBatch(batch) {
  if (batch.batchKind === 'file_change') {
    return 'edit';
  }
  if (batch.batchKind === 'command' && isReadCommand(batch.title || batch.summary?.command || '')) {
    return 'read';
  }
  if (batch.batchKind === 'command') {
    return 'command';
  }
  if (batch.batchKind === 'permission') {
    return 'approval';
  }
  return 'tool';
}

function isReadCommand(command) {
  return /^(rg|sed|cat|less|head|tail|ls|find|git\s+(show|diff|status|log|grep)|wc)\b/u.test(String(command || '').trim());
}

function workFileChanges(batch) {
  const summary = batch?.summary || {};
  for (const value of [summary.fileChanges, summary.file_changes, summary.changes, summary.files]) {
    const changes = normalizeWorkFileChanges(value);
    if (changes.length) {
      return changes;
    }
  }
  const path = workFilePath(summary.path ?? summary.file ?? summary.target ?? summary.source);
  return path ? [{ path }] : [];
}

function normalizeWorkFileChanges(value, fallbackPath = '', depth = 0) {
  if (depth > 4 || value == null) {
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((entry) => normalizeWorkFileChanges(entry, '', depth + 1));
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) {
      return [];
    }
    if (fallbackPath) {
      return [{ path: fallbackPath, ...(isWorkFileAction(text) ? { action: text } : {}) }];
    }
    return [{ path: text }];
  }
  if (!value || typeof value !== 'object') {
    return fallbackPath ? [{ path: fallbackPath }] : [];
  }
  const directPath = workFilePath(value.path ?? value.file ?? value.target ?? value.source) || fallbackPath;
  if (directPath) {
    const action = primitiveWorkText(value.action ?? value.type ?? value.status);
    const additions = finiteWorkNumber(value.additions ?? value.added ?? value.linesAdded);
    const deletions = finiteWorkNumber(value.deletions ?? value.deleted ?? value.linesDeleted);
    return [{
      path: directPath,
      ...(action ? { action } : {}),
      ...(additions !== null ? { additions } : {}),
      ...(deletions !== null ? { deletions } : {}),
      ...(typeof (value.diff ?? value.patch) === 'string' ? { diff: value.diff ?? value.patch } : {}),
    }];
  }
  for (const key of ['fileChanges', 'file_changes', 'changes', 'files']) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) {
      continue;
    }
    const nested = normalizeWorkFileChanges(value[key], '', depth + 1);
    if (nested.length) {
      return nested;
    }
  }
  return Object.entries(value).flatMap(([path, change]) => {
    const normalizedPath = primitiveWorkText(path);
    return normalizedPath
      ? normalizeWorkFileChanges(change, normalizedPath, depth + 1)
      : [];
  });
}

function workFilePath(value) {
  const direct = primitiveWorkText(value);
  if (direct) {
    return direct;
  }
  if (!value || typeof value !== 'object') {
    return '';
  }
  return primitiveWorkText(value.path ?? value.value ?? value.text ?? value.name);
}

function isWorkFileAction(value) {
  return /^(?:add|added|create|created|delete|deleted|modify|modified|remove|removed|update|updated)$/iu.test(value);
}

function buildWorkTimelineItem(turnId, batches, approvals = []) {
  const normalizedTurnId = String(turnId || '').trim();
  const normalizedBatches = Array.isArray(batches) ? batches : [];
  const normalizedApprovals = Array.isArray(approvals) ? approvals : [];
  if (!normalizedTurnId || (!normalizedBatches.length && !normalizedApprovals.length)) {
    return null;
  }
  const status = workTimelineStatus(normalizedBatches);
  return {
    id: `work_${normalizedTurnId}`,
    kind: 'work',
    turnId: normalizedTurnId,
    status,
    batches: normalizedBatches,
    approvals: normalizedApprovals,
  };
}

function workTimelineStatus(batches) {
  if (!batches.length) {
    return 'running';
  }
  if (batches.some(workBatchHasError)) {
    return 'failed';
  }
  if (batches.some((batch) => {
    const status = String(batch?.status || '').trim().toLowerCase();
    return !status || status === 'started' || status === 'running' || status === 'pending';
  })) {
    return 'running';
  }
  return 'completed';
}

function workDetailsItemForTurn({ turnId, batches, approvals }) {
  const matchingBatches = [];
  const matchingApprovals = [];
  for (const batch of batches?.values() || []) {
    if (batch?.turnId === turnId) matchingBatches.push(batch);
  }
  for (const approval of approvals?.values() || []) {
    if (approval?.turnId === turnId) matchingApprovals.push(approval);
  }
  return buildWorkTimelineItem(turnId, matchingBatches, matchingApprovals);
}

    const emptySummary = {};
    const previewLimit = Math.min(MAX_TIMELINE_SUMMARY_TEXT || 1200, 1200);
    function activityLabel(detail) {
      return t({ command: 'Run command', read: 'Read file', edit: 'Modify files', tool: 'Use tool', approval: 'Approval' }[detail.kind] || workKindLabel(detail.kind));
    }

    function orderedEvents(item, timeline) {
      const order = new Map();
      for (const [index, entry] of timeline.entries()) {
        if ((entry?.kind === 'work' || entry?.kind === 'approval') && entry.turnId === item.turnId && !order.has(entry.id)) {
          order.set(entry.id, index);
        }
      }
      const records = [];
      const append = (source, approval, index) => {
        const id = String((approval ? source.approvalId : source.batchId) || source.id
          || `${item.turnId || 'turn'}-${approval ? 'approval' : 'batch'}-${index}`);
        const inlineId = approval ? `approval_${source.approvalId || ''}` : inlineWorkTimelineId(item.turnId, source.batchId);
        const position = order.get(inlineId) ?? timeline.length + records.length;
        const summary = source.summary || emptySummary;
        const status = approval ? source.resolved ? summary.decision || 'resolved' : 'requested' : source.status || '';
        records.push({ id, key: `${approval ? 'approval' : 'batch'}:${id}`, source, approval, position, summary, status });
      };
      (item.batches || []).forEach((source, index) => append(source, false, index));
      (item.approvals || []).forEach((source, index) => append(source, true, (item.batches?.length || 0) + index));
      if (order.size) records.sort((a, b) => a.position - b.position);
      return records;
    }

    function projectDetail(record, previous) {
      if (!record) return null;
      const { source, summary, status, id, key, approval } = record;
      const kind = approval ? 'approval' : classifyWorkBatch(source);
      const sourceTitle = source.title || source.approvalKind;
      const sameContent = previous?.summary === summary && previous.kind === kind && previous.sourceTitle === sourceTitle;
      if (sameContent) return previous.status === status ? previous : { ...previous, status };
      const fileChanges = approval || kind === 'command' || kind === 'read' ? [] : workFileChanges(source);
      const firstPath = primitiveWorkText(fileChanges[0]?.path);
      const title = approval ? summary.command || summary.reason || source.approvalKind || 'Approval requested'
        : kind === 'command' || kind === 'read' ? primitiveWorkText(summary.command) || primitiveWorkText(source.title) || 'Command'
        : kind === 'edit' && firstPath ? firstPath + (fileChanges.length > 1 ? ` +${fileChanges.length - 1}` : '')
        : primitiveWorkText(source.title) || primitiveWorkText(summary.command || summary.reason) || 'Tool activity';
      return { id, key, kind, title, sourceTitle, status, summary, fileChanges };
    }

    function projectWindow(snapshot, previous, movement, rows) {
      const item = workDetailsItemForTurn(snapshot) || { turnId: snapshot.turnId };
      const all = orderedEvents(item, snapshot.timeline || []);
      const total = all.length;
      let end = total;
      let start = Math.max(0, end - PAGE_SIZE);
      if (movement === 'earlier') {
        end = previous.start;
        start = Math.max(0, end - PAGE_SIZE);
      } else if (movement === 'newer') {
        start = Math.min(previous.end, total);
        end = Math.min(total, start + PAGE_SIZE);
      } else if (previous && movement !== 'latest') {
        const anchoredEnd = all.findIndex(record => record.key === previous.endKey);
        end = Math.min(total, anchoredEnd >= 0 ? anchoredEnd + 1 : previous.end);
        start = Math.max(0, end - (previous.end - previous.start || PAGE_SIZE));
      }
      let failed = 0;
      let pendingApproval = null;
      let running = null;
      const turnRunning = snapshot.running || !item.status || item.status === 'running' ? t('In progress') : '';
      for (const record of all) {
        const tone = workEventTone(record.status, record.summary, record.approval);
        if (tone === 'failed') failed += 1;
        if (turnRunning && tone === 'running') {
          if (record.approval) pendingApproval ||= record;
          running = record;
        }
      }
      const active = pendingApproval || running;
      const latest = active || all.at(-1);
      const details = all.slice(start, end).map(record => projectDetail(record, rows?.get(record.key)?.detail));
      const headline = projectDetail(latest, rows?.get(latest?.key)?.detail);
      const paging = movement === 'earlier' || movement === 'newer' || (!movement && previous?.paging);
      return { start, end, total, endKey: all[end - 1]?.key, details, failed, turnRunning, paging,
        active: Boolean(active), latest: headline && { title: headline.title, kind: headline.kind } };
    }

    function refreshPageBodies(page, batches) {
      const details = [];
      for (const detail of page.details) {
        const source = detail.key.startsWith('batch:') ? batches.get(detail.id) : null;
        if (!source && detail.key.startsWith('batch:')) return null;
        details.push(source && source.summary !== detail.summary
          ? projectDetail({ ...detail, source, summary: source.summary || emptySummary }, detail) : detail);
      }
      return { ...page, details };
    }

    function earlierControl(page) {
      return page.start ? `<div class="work-history-control"><button type="button" class="ghost compact-button" data-work-show-earlier>${escapeHtml(t('Show {count} earlier', { count: Math.min(PAGE_SIZE, page.start) }))}</button><span>${escapeHtml(t('{count} hidden', { count: page.start }))}</span></div>` : '';
    }

    function laterControls(page) {
      const newer = page.total - page.end;
      if (!newer) return '';
      const nextPage = page.paging && newer > PAGE_SIZE ? `<button type="button" class="ghost compact-button" data-work-show-newer>${escapeHtml(t('Show {count} newer', { count: PAGE_SIZE }))}</button>` : '';
      const latest = page.paging ? t('Back to latest')
        : t(newer === 1 ? '{count} new activity' : '{count} new activities', { count: newer });
      return nextPage + `<button type="button" class="ghost compact-button" data-work-show-latest>${escapeHtml(latest)}</button>`;
    }

    function historyHeading(page) {
      const count = page.paging ? t('{start}–{end} of {total}', { start: page.start + 1, end: page.end, total: page.total })
        : t('{count} activities', { count: page.total });
      return `<span>${escapeHtml(t('Activity log'))}</span><span class="work-progress-count">${escapeHtml(count)}</span>`;
    }

    function renderPanel(snapshot, page) {
      return `
        <section class="work-turn" data-work-turn-id="${escapeAttribute(snapshot.turnId || '')}">
          <div class="work-overview"><header class="work-turn-header">
            <div class="work-turn-copy">${renderProgress(page, snapshot.activity)}</div>
          </header><div data-work-overview-content>${renderActivityState(snapshot)}</div></div>
          <div class="work-history-heading"${page.total ? '' : ' hidden'}>${historyHeading(page)}</div>
          <div class="work-events"><div data-work-earlier-control>${earlierControl(page)}</div>${page.details.map(renderWorkDetail).join('')}</div>
          <p class="meta" data-work-empty${page.total ? ' hidden' : ''}>${escapeHtml(t('No tool activity yet.'))}</p>
          <div class="work-new-activity"${page.end === page.total ? ' hidden' : ''}>${laterControls(page)}</div>
        </section>
      `;
    }

    function renderWorkDetail(detail) {
      return `<details class="work-detail" data-work-kind="${escapeAttribute(detail.kind)}" data-work-event-id="${escapeAttribute(detail.id)}" data-work-event-key="${escapeAttribute(detail.key)}">
          <summary>${renderWorkDetailSummary(detail)}</summary><div class="work-detail-body"></div>
        </details>`;
    }

    function renderWorkDetailSummary(detail) {
      const eventStatus = formatWorkEventStatus(detail);
      return `
            <span class="work-event-icon" aria-hidden="true">${icon({ read: 'search', edit: 'file', approval: 'user', tool: 'settings' }[detail.kind] || 'sessions')}</span>
            <span class="work-event-copy"><span class="work-event-kind">${escapeHtml(activityLabel(detail))}</span>
            <span class="work-event-meta"><span class="work-event-title" data-i18n-skip>${escapeHtml(workHeadline(detail.title))}</span>
            ${eventStatus.label ? `<span class="work-event-status" data-tone="${escapeAttribute(eventStatus.tone)}" data-i18n-skip>${escapeHtml(eventStatus.label)}</span>` : ''}</span></span>
            <span class="work-detail-chevron" aria-hidden="true"></span>
      `;
    }

    function workFieldValue(detail, key) {
      const summary = detail.summary || {};
      switch (key) {
        case 'Activity': return detail.title;
        case 'Command':
        case 'Tool input': return summary.command || summary.input || summary.arguments || summary.code
          || (detail.kind === 'command' || detail.kind === 'read' ? detail.title : '');
        case 'Diff': return summary.diff || summary.patch;
        case 'Output': return summary.output ?? summary.stdout;
        case 'Error': return summary.error ?? summary.stderr;
        case 'Details': return Object.fromEntries(workSummaryGroups(summary).raw);
        default: return key.startsWith('file-diff:') ? detail.fileChanges?.[Number(key.slice(10))]?.diff : summary[key];
      }
    }

    function renderWorkDetailBody(detail) {
      const summary = detail.summary || {};
      const field = key => renderWorkTextBlock(key, workFieldValue(detail, key));
      const command = field(detail.kind === 'tool' ? 'Tool input' : 'Command');
      const files = renderWorkFileChanges(detail.fileChanges || []);
      return [command || (files ? '' : field('Activity')), files, field('Diff'),
        renderWorkSummaryRows(summary), field('Output'), field('Error')].join('');
    }

    const visibleSummaryLabels = { cwd: 'Directory', durationMs: 'Duration (ms)', reason: 'Reason', message: 'Message' };
    function workSummaryGroups(summary) {
      const excludedKeys = [
        'fileChanges', 'file_changes', 'changes', 'files',
        'output', 'stdout', 'stderr', 'diff', 'patch', 'raw',
        'command', 'title', 'name', 'status', 'exitCode',
        'path', 'file', 'target', 'source', 'input', 'arguments', 'code', 'error',
      ];
      const visible = [];
      const raw = [];
      for (const [key, value] of Object.entries(summary || {})) {
        if (excludedKeys.includes(key) || !hasSummaryValue(value)) continue;
        (Object.hasOwn(visibleSummaryLabels, key) && typeof value !== 'object' ? visible : raw).push([key, value]);
      }
      return { visible, raw };
    }

    function renderWorkSummaryRows(summary) {
      const { visible, raw } = workSummaryGroups(summary);
      if (!visible.length && !raw.length) return '';
      const rows = visible.map(([key, value]) => {
        const preview = workPreview(value, 800);
        if (preview.clipped) return renderWorkTextBlock(visibleSummaryLabels[key], value, key, true, preview);
        return `<div class="work-row"><strong>${escapeHtml(t(visibleSummaryLabels[key]))}</strong><span data-i18n-skip>${escapeHtml(preview.text)}</span></div>`;
      });
      return `<div class="work-summary" data-work-field="summary">${rows.join('')}</div>${raw.length ? `<details class="work-raw" data-work-field="raw"><summary>${escapeHtml(t('Raw data'))}</summary>${renderWorkTextBlock('Details', Object.fromEntries(raw))}</details>` : ''}`;
    }

    function renderWorkFileChanges(changes) {
      if (!changes.length) {
        return '';
      }
      let previewed = 0;
      return `<div class="work-files" data-work-field="files">
        <strong class="work-section-label">${escapeHtml(t('Files changed'))}</strong>
        <div class="work-file-list">${changes.map((change, index) => {
        const path = primitiveWorkText(change?.path);
        const action = formatWorkFileAction(change?.action || change?.type || change?.status);
        const stats = formatWorkChangeStats(change);
        return `
          <div class="work-file-change">
            <span class="work-file-path" data-i18n-skip>${escapeHtml(path)}</span>
            ${action ? `<span class="work-file-action" data-i18n-skip>${escapeHtml(action)}</span>` : ''}
            ${stats ? `<span class="work-file-stats">${escapeHtml(stats)}</span>` : ''}
          </div>
          ${change.diff ? renderWorkTextBlock('Diff', change.diff, `file-diff:${index}`, previewed++ < 2) : ''}
        `;
      }).join('')}</div>
      </div>`;
    }

    function workPreview(value, limit = previewLimit, raw = false) {
      const budget = { nodes: 64, units: limit, clipped: false };
      const projected = boundWorkPreview(value, budget);
      const text = raw && typeof projected === 'string' ? projected : cleanText(projected, 0, !budget.clipped);
      const end = safeTextOffset(text, Math.min(text.length, limit));
      return { text: text.slice(0, end), clipped: budget.clipped || end < text.length };
    }

    function workHeadline(value) {
      return workPreview(value, 160).text.split(/\r\n?|\n/u, 1)[0];
    }

    function renderWorkTextBlock(label, value, key = label, withPreview = true, preview = null) {
      const diff = label === 'Diff';
      const copy = preview || (withPreview ? workPreview(value, previewLimit, diff) : { text: '', clipped: Boolean(value) });
      if (!copy.text && !copy.clipped) return '';
      const page = diff ? readDiffSegment(copy.text, diffStart(), previewLimit, DIFF_PREVIEW_LINES) : null;
      const clipped = copy.clipped || page?.end < copy.text.length;
      let excerpt = '';
      if (copy.text) {
        excerpt = diff ? renderDiff(page)
          : `<pre class="work-output" tabindex="0" role="region" aria-label="${escapeAttribute(t(label))}" data-i18n-skip>\n${escapeHtml(copy.text + (clipped ? '…' : ''))}</pre>`;
      }
      return `
        <div class="work-text-block" data-work-field="${escapeAttribute(key)}">
          <strong class="work-section-label">${escapeHtml(t(label))}</strong>
          <div class="work-text-content">
            ${excerpt}
            ${clipped ? `<button type="button" class="ghost work-content-open" data-work-content-open="${escapeAttribute(label)}">${escapeHtml(t('View retained content'))}</button>` : ''}
            ${clipped && withPreview ? `<span class="meta">${escapeHtml(t('Preview truncated.'))}</span>` : ''}
          </div>
        </div>
      `;
    }

    function cleanText(value, depth = 0, parseJson = true) {
      if (depth > 5) return '';
      if (typeof value === 'string') {
        const text = stripAnsi(value).trim();
        if (parseJson && /^[{\[]/u.test(text)) {
          try { return cleanText(JSON.parse(text), depth + 1); } catch {}
        }
        return text;
      }
      if (Array.isArray(value)) return value.map(entry => cleanText(entry, depth + 1, parseJson)).filter(Boolean).join('\n');
      if (value && typeof value === 'object') {
        for (const key of workTextKeys) {
          if (value[key] != null) return cleanText(value[key], depth + 1, parseJson);
        }
      }
      return formatWorkTextValue(value);
    }

    function renderDiffRows(rows) {
      return rows.map(row => `<div class="work-diff-line" data-change="${row.kind}"${row.continued ? ' data-work-line-continuation' : ''}><span class="work-line-number" aria-hidden="true">${row.old}</span><span class="work-line-number" aria-hidden="true">${row.new}</span><code>${escapeHtml(row.text || ' ')}</code></div>`).join('');
    }

    function renderDiff(page) {
      return `<div class="work-diff" tabindex="0" role="region" aria-label="${escapeAttribute(t('Diff'))}" style="--work-diff-number-width:${diffNumberWidth(page.rows)}" data-i18n-skip>${renderDiffRows(page.rows)}</div>`;
    }

    function diffNumberWidth(rows) {
      const digits = rows.reduce((width, row) => Math.max(width, String(row.old).length, String(row.new).length), 1);
      return `${digits}ch`;
    }

    function renderProgress({ failed, active, latest, turnRunning }, activity) {
      const health = activity?.health?.status;
      const stateLabel = activity?.observation === 'disconnected' ? t('Offline, showing last record')
        : health === 'retrying' ? t('Model connection retrying')
        : health === 'failed' ? t('Failed')
        : activity?.compaction === 'running' ? t('Compacting context')
        : health === 'completed' ? t('Completed')
        : health === 'interrupted' ? t('Interrupted')
        : active ? activityLabel(latest) : turnRunning || t('Last activity');
      return `<p class="work-progress-title" data-tone="${health === 'retrying' ? 'warning' : health === 'failed' ? 'failed' : ''}">${escapeHtml(stateLabel)}</p>
        <p class="work-progress-current" data-i18n-skip>${escapeHtml(latest ? workHeadline(latest.title) : t('Waiting for work activity'))}</p>
        ${failed ? `<p class="work-progress-failed">${escapeHtml(t('{count} failed', { count: failed }))}</p>` : ''}`;
    }

    let observedTimeFormatter = null;
    function observedTime(value) {
      if (!Number.isFinite(value)) return '';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return date.toString();
      observedTimeFormatter ||= new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' });
      return observedTimeFormatter.format(date);
    }
    function renderActivityState({ activity, batches, approvals, turnId }) {
      if (!activity) return '';
      const parts = [];
      if (activity.observation === 'disconnected' && activity.observedAt) parts.push(`<p class="meta">${escapeHtml(t('Last observed: {time}', { time: observedTime(activity.observedAt) }))}</p>`);
      if (activity.health?.lastError && ['retrying', 'failed'].includes(activity.health.status)) parts.push(`<p class="work-activity-error" data-tone="${activity.health.status === 'retrying' ? 'warning' : 'failed'}" data-i18n-skip>${escapeHtml(activity.health.lastError)}</p>`);
      const section = (key, label, body) => `<details class="work-supplement" data-work-section="${key}"><summary>${escapeHtml(label)}</summary><div class="work-supplement-body">${body}</div></details>`;
      if (activity.plan?.steps?.length) {
        const steps = activity.plan.steps;
        parts.push(section('plan', t('Plan: {done}/{total} steps', { done: steps.filter(step => step.status === 'completed').length, total: steps.length }),
          `${activity.plan.explanation ? `<p data-i18n-skip>${escapeHtml(activity.plan.explanation)}</p>` : ''}<ol class="work-plan">${steps.map(step => `<li><span data-i18n-skip>${escapeHtml(step.step)}</span><span class="work-event-status">${escapeHtml(t({ completed: 'Completed', inProgress: 'In progress', in_progress: 'In progress', pending: 'Pending' }[step.status] || step.status))}</span></li>`).join('')}</ol>`));
      }
      if (activity.agents?.length) parts.push(section('agents', t('Agents ({count})', { count: activity.agents.length }), activity.agents.map(agent => {
        const status = { running: 'In progress', completed: 'Completed', errored: 'Failed', shutdown: 'Completed', pendingInit: 'Pending', unknown: 'Unknown' }[agent.status] || agent.status;
        return `<article class="work-agent" data-work-agent="${escapeAttribute(agent.threadId)}"><div class="work-agent-heading"><span class="work-agent-label">${escapeHtml(t('Assigned task'))}</span><span class="work-agent-status">${escapeHtml(t(status))}</span></div>
          <p class="work-agent-prompt" data-i18n-skip>${escapeHtml(agent.prompt || t('Task prompt unavailable'))}</p>
          ${agent.message ? `<p class="work-agent-result" data-i18n-skip>${escapeHtml(agent.message)}</p>` : ''}
          <details class="work-agent-meta"><summary>${escapeHtml(t('Agent ID'))}</summary><span data-i18n-skip>${escapeHtml(agent.threadId)}</span><small>${escapeHtml(t('Last observed: {time}', { time: observedTime(agent.observedAt) }))}</small></details></article>`;
      }).join('')));
      const tools = (activity.tools || []).filter(tool =>
        batches?.get(tool.itemId)?.turnId !== turnId && approvals?.get(tool.itemId)?.turnId !== turnId);
      if (tools.length) parts.push(section('tools', t('Tool status'), tools.map(tool => `<div class="work-row"><span data-i18n-skip>${escapeHtml(tool.title)}</span><span>${escapeHtml(t(tool.status))}</span></div>`).join('')));
      if (activity.diff?.available && loadTurnDiff) parts.push(section('diff', t('Turn diff'), `<button type="button" class="ghost" data-work-load-diff>${escapeHtml(t('Load retained diff'))}</button>`));
      if (activity.tokenUsage) {
        const usage = activity.tokenUsage;
        const metric = (label, count) => `<div><dt>${escapeHtml(t(label))}</dt><dd title="${escapeAttribute(Number.isFinite(count) ? (numberFormatter ||= new Intl.NumberFormat('en-US')).format(count) : '—')}">${formatTokenCount(count)}</dd></div>`;
        parts.push(section('usage', t('Token usage'), `<dl class="work-token-metrics">${metric('Thread total', usage.total?.totalTokens)}${metric('Last response', usage.last?.totalTokens)}${metric('Context window limit', usage.modelContextWindow)}</dl>
          <dl class="work-token-breakdown">${metric('Input', usage.total?.inputTokens)}${metric('Output', usage.total?.outputTokens)}${metric('Cached input', usage.total?.cachedInputTokens)}</dl><p class="work-token-note">${escapeHtml(t('Usage is not current context occupancy.'))}</p>`));
      }
      if (activity.truncated) parts.push(`<p class="meta">${escapeHtml(t('Some older activity was not retained.'))}</p>`);
      return parts.length ? `<div class="work-supplements">${parts.join('')}</div>` : '';
    }

    let active = null;
    let pendingCopy = null;

    function noteBatchOutput(revision) {
      // Any gap may contain a membership, order, or status change that needs a fresh page.
      if (active && revision === (active.outputRevision ?? active.snapshot.revision) + 1) active.outputRevision = revision;
    }

    function elementKey(node) {
      if (node?.nodeType !== 1) return '';
      return node.dataset.workSection || node.dataset.workAgent || node.dataset.workField
        || (node.hasAttribute('data-work-show-newer') ? 'newer' : node.hasAttribute('data-work-show-latest') ? 'latest' : '');
    }

    function patchChildren(parent, desired, keepDiff = false) {
      let node = parent.firstChild;
      for (const target of [...desired.childNodes]) {
        const key = elementKey(target);
        if (key && elementKey(node) !== key) {
          const match = [...parent.children].find(child => elementKey(child) === key);
          if (match) parent.insertBefore(match, node);
          else parent.insertBefore(target, node);
          if (!match) continue;
          node = match;
        }
        if (!node || (!key && elementKey(node))) {
          parent.insertBefore(target, node);
          continue;
        }
        const next = node.nextSibling;
        if (node.nodeName !== target.nodeName) node.replaceWith(target);
        else if (node.nodeType !== 1) {
          if (node.nodeValue !== target.nodeValue) node.nodeValue = target.nodeValue;
        } else {
          for (const attr of [...node.attributes]) {
            if (attr.name !== 'open' && !target.hasAttribute(attr.name)) node.removeAttribute(attr.name);
          }
          for (const attr of target.attributes) {
            if (node.getAttribute(attr.name) !== attr.value) node.setAttribute(attr.name, attr.value);
          }
          if (node !== active?.reader?.host && !(keepDiff && node.matches('[data-work-section="diff"] > .work-supplement-body'))) {
            patchChildren(node, target, keepDiff);
          }
        }
        node = next;
      }
      while (node) {
        const next = node.nextSibling;
        node.remove();
        node = next;
      }
    }

    function patchHtml(target, markup, keepDiff = false) {
      const template = target.ownerDocument.createElement('template');
      template.innerHTML = markup;
      patchChildren(target, template.content, keepDiff);
    }

    function patchBody(node, detail, previous = null) {
      const body = node.lastElementChild;
      if (previous && previous.kind === detail.kind && previous.title === detail.title
        && Object.keys({ ...previous.summary, ...detail.summary }).every(key =>
          /^(output|stdout|stderr)(Delta)?$/u.test(key) || previous.summary[key] === detail.summary[key])) {
        const updates = [];
        let reusable = true;
        for (const field of ['Output', 'Error']) {
          const oldValue = workFieldValue(previous, field), value = workFieldValue(detail, field);
          if (value === oldValue) continue;
          const before = workPreview(oldValue), after = workPreview(value);
          const pre = body.querySelector(`[data-work-field="${field}"] pre.work-output`);
          if (!pre || !before.text || !after.text || before.clipped !== after.clipped
            || active?.reader?.host?.contains(pre)) { reusable = false; break; }
          updates.push([pre, after.text + (after.clipped ? '…' : '')]);
        }
        if (reusable) {
          for (const [pre, text] of updates) if (pre.textContent !== text) pre.textContent = text;
          return;
        }
      }
      body.dataset.hydrated = 'true';
      patchHtml(body, renderWorkDetailBody(detail));
    }

    function readerIsLive(scope, detail, field, value) {
      return Boolean(typeof value === 'string' && scope.snapshot.running && detail && ['Output', 'Error'].includes(field)
        && workEventTone(detail.status, detail.summary, false) === 'running');
    }

    function plainFileContext(text, start) {
      if (start === null) return '';
      return text.slice(start, safeTextOffset(text, start + 160)).split(/\r\n?|\n/u, 1)[0];
    }

    function updateReaderText(reader, value) {
      reader.value = value;
      // String fields are already retained by the activity. The reader and export
      // share that source. Structured snapshots are serialized on explicit use.
      reader.text = typeof value === 'string' ? value : null;
      reader.diffPager = null;
    }

    function retainedReaderText(reader) {
      reader.text ??= JSON.stringify(reader.value, null, 2);
      return reader.text;
    }

    function readerCount(reader) {
      return reader.diff || reader.text === null ? reader.page.count : Math.max(1, Math.ceil(reader.text.length / TEXT_PAGE_STEP));
    }

    function readerPartLabel(reader) {
      const count = readerCount(reader);
      const part = reader.page.index + 1;
      return t(count && count >= part ? 'Part {part} of {total}' : 'Part {part}', { part, total: count });
    }

    function paintReaderChrome(reader) {
      const { root, page, controls } = reader;
      const count = readerCount(reader);
      controls.previous.disabled = page.index <= 0;
      controls.next.disabled = reader.diff ? !page.more : page.index >= count - 1;
      root.querySelector('nav').hidden = count === 1 && !reader.live && !reader.stale;
      const label = readerPartLabel(reader);
      const position = root.querySelector('[data-work-part]');
      if (position.textContent !== label) position.textContent = label;
      const following = root.querySelector('[data-work-following]');
      const continued = root.querySelector('[data-work-part-continuation]');
      following.hidden = !reader.follow;
      continued.hidden = !page.continued;
      controls.latest.hidden = reader.follow || (!reader.live && !reader.stale && controls.next.disabled);
      root.querySelector('.work-retained-meta').hidden = reader.fileContext.hidden && continued.hidden && following.hidden && controls.latest.hidden;
    }

    function drawReader(reader, requested, { resetScroll = false, scrollToEnd = reader.follow } = {}) {
      const { region } = reader;
      const source = retainedReaderText(reader);
      if (reader.diff) reader.diffPager ||= createDiffPager(source);
      const page = reader.diff ? reader.diffPager(requested) : readTextPage(source, requested);
      if (reader.diff) {
        patchHtml(region, renderDiffRows(page.rows));
        region.style.setProperty('--work-diff-number-width', diffNumberWidth(page.rows));
        const context = plainFileContext(source, page.fileAt);
        reader.fileContext.textContent = context;
        reader.fileContext.hidden = !context;
      } else {
        const visible = stripAnsi(page.text).replaceAll('\x1b', '␛');
        if (region.textContent !== visible) region.textContent = visible;
      }
      reader.page = { index: page.index, count: page.count, more: page.more,
        continued: reader.diff ? Boolean(page.rows[0]?.continued) : page.continued };
      reader.stale = false;
      if (scrollToEnd || resetScroll) {
        region.scrollTop = scrollToEnd ? region.scrollHeight : 0;
        if (resetScroll) region.scrollLeft = 0;
        reader.programScrollTop = region.scrollTop;
      }
      paintReaderChrome(reader);
    }

    function releaseReaderDownload(reader) {
      if (!reader.download) return;
      clearTimeout(reader.download.timer);
      URL.revokeObjectURL(reader.download.url);
      reader.download = null;
    }

    function closeReader(scope, { restore = true, focus = false } = {}) {
      const reader = scope.reader;
      if (!reader) return;
      scope.reader = null;
      if (pendingCopy?.reader === reader) {
        clearTimeout(pendingCopy.timer);
        pendingCopy.reader = null;
      }
      releaseReaderDownload(reader);
      reader.root.remove();
      reader.value = null;
      reader.text = '';
      reader.diffPager = null;
      reader.page = null;
      reader.detail = null;
      if (!restore) return;
      const row = scope.rows.get(reader.eventKey);
      if (row?.node.open) patchBody(row.node, row.detail);
      else if (!reader.eventKey) paintTurnDiff(scope);
      if (focus) {
        setScroll(scope, reader.returnTop);
        const overview = scope.list.querySelector('.work-overview');
        if (overview) overview.scrollTop = reader.returnOverviewTop;
        (reader.host.querySelector('[data-work-content-open]') || row?.node.firstElementChild)?.focus({ preventScroll: true });
      }
    }

    function mountReader(scope, host, { label, field, row, value, focus }) {
      closeReader(scope);
      if (!scope.list.contains(host)) return;
      const diff = label === 'Diff';
      const root = host.ownerDocument.createElement('section');
      const live = readerIsLive(scope, row?.detail, field, value);
      root.className = 'work-retained-reader';
      root.setAttribute('aria-label', t(label));
      const action = (id, copy, label = copy) => `<button type="button" class="ghost compact-button" data-work-content-${id} aria-label="${escapeAttribute(t(label))}">${escapeHtml(t(copy))}</button>`;
      root.innerHTML = `
        <div class="work-retained-toolbar">
          ${action('back', 'Back to details')}
          <div class="work-retained-title"><strong class="work-section-label">${escapeHtml(t(label))}</strong><span class="meta">${escapeHtml(t('Retained only'))}</span></div>
          <div class="work-retained-actions">${action('copy', 'Copy retained', 'Copy retained content')}${action('download', 'Download', 'Download retained content')}</div>
        </div>
        <p class="work-activity-error work-retained-error" data-i18n-skip hidden></p>
        <div class="work-retained-meta" hidden>
          <span class="work-retained-file" data-i18n-skip hidden></span>
          <span data-work-part-continuation hidden>${escapeHtml(t('Continued'))}</span>
          <span data-work-following hidden>${escapeHtml(t('Following output'))}</span>
          ${action('latest', 'Latest part')}
        </div>
        <${diff ? 'div' : 'pre'} class="${diff ? 'work-diff' : 'work-output'} work-retained-page" tabindex="0" role="region" aria-label="${escapeAttribute(t(label))}" data-i18n-skip></${diff ? 'div' : 'pre'}>
        <nav class="work-retained-nav" aria-label="${escapeAttribute(t('Retained content navigation'))}">
          ${action('previous', 'Previous', 'Previous part')}
          <span data-work-part></span>
          ${action('next', 'Next', 'Next part')}
        </nav>
        <p class="meta work-retained-feedback visually-hidden" role="status" aria-atomic="true"></p>`;
      const controls = Object.fromEntries(['back', 'copy', 'download', 'previous', 'next', 'latest']
        .map(key => [key, root.querySelector(`[data-work-content-${key}]`)]));
      const reader = { root, controls, host, field, diff, live, follow: live,
        eventKey: row?.detail.key, detail: row?.detail, region: root.querySelector('.work-retained-page'),
        returnTop: scope.list.scrollTop, returnOverviewTop: scope.list.querySelector('.work-overview').scrollTop,
        feedback: root.querySelector('[role="status"]'), fileContext: root.querySelector('.work-retained-file') };
      scope.reader = reader;
      scope.followLatest = false;
      updateReaderText(reader, value);
      host.replaceChildren(root);
      paintReaderError(reader, row?.detail);
      drawReader(reader, reader.follow ? Number.MAX_SAFE_INTEGER : 0, { resetScroll: true });
      if (focus) {
        controls.back.focus({ preventScroll: true });
        revealReader(scope, reader);
      }
    }

    function revealReader(scope, reader) {
      const area = scope.list.getBoundingClientRect();
      const overview = scope.list.querySelector('.work-overview').getBoundingClientRect();
      const top = reader.eventKey ? Math.max(area.top, overview.bottom) : area.top;
      const region = reader.root.getBoundingClientRect();
      if (region.height > area.bottom - top - 8 || region.top >= top && region.bottom <= area.bottom) return;
      setScroll(scope, scope.list.scrollTop + region.top - top - 4);
    }

    function paintReaderError(reader, detail) {
      if (!detail || reader.field === 'Error') return;
      const error = reader.root.querySelector('.work-retained-error');
      const preview = workPreview(workFieldValue(detail, 'Error'), 160);
      const message = preview.text ? `${t('Error')} · ${preview.text}${preview.clipped ? '…' : ''}` : '';
      if (error.textContent !== message) error.textContent = message;
      error.hidden = !message;
    }

    function syncReader(scope) {
      const reader = scope.reader;
      if (!reader?.eventKey) return;
      const row = scope.rows.get(reader.eventKey);
      if (!row?.node.open || !scope.list.contains(reader.host)) {
        closeReader(scope, { restore: false });
        return;
      }
      if (reader.field.startsWith('file-diff:')) {
        const index = Number(reader.field.slice(10));
        if (reader.detail.fileChanges?.[index]?.path !== row.detail.fileChanges?.[index]?.path) {
          closeReader(scope);
          return;
        }
      }
      const value = row.detail === reader.detail
        || reader.field === 'Details' && row.detail.summary === reader.detail.summary
        ? reader.value : workFieldValue(row.detail, reader.field);
      if (reader.detail.summary?.error !== row.detail.summary?.error || reader.detail.summary?.stderr !== row.detail.summary?.stderr) {
        paintReaderError(reader, row.detail);
      }
      reader.detail = row.detail;
      if (value == null || value === '') { closeReader(scope); return; }
      const live = readerIsLive(scope, row.detail, reader.field, value);
      const selection = reader.region.ownerDocument.getSelection();
      if (reader.follow && selection && !selection.isCollapsed
        && (reader.region.contains(selection.anchorNode) || reader.region.contains(selection.focusNode))) reader.follow = false;
      const advance = reader.follow && typeof value === 'string';
      reader.live = live;
      reader.follow = advance && live;
      if (value !== reader.value) {
        updateReaderText(reader, value);
        if (advance) drawReader(reader, Number.MAX_SAFE_INTEGER, { scrollToEnd: true });
        else reader.stale = true;
      }
      paintReaderChrome(reader);
    }

    function setReaderFeedback(reader, text, { visible = true } = {}) {
      reader.feedback.textContent = text;
      reader.feedback.classList.toggle('visually-hidden', !visible);
    }

    function showCopyFailure(reader) {
      setReaderFeedback(reader, t('Clipboard unavailable. Download to save the retained content.'));
      if (reader.host.ownerDocument.activeElement === reader.controls.copy) reader.controls.download.focus({ preventScroll: true });
    }

    function copyReaderContent(reader) {
      if (pendingCopy) {
        if (pendingCopy.reader !== reader || pendingCopy.timedOut) showCopyFailure(reader);
        return;
      }
      const operation = { reader, timer: null, timedOut: false };
      pendingCopy = operation;
      reader.controls.copy.setAttribute('aria-disabled', 'true');
      reader.controls.copy.setAttribute('aria-busy', 'true');
      const finish = success => {
        pendingCopy = null;
        clearTimeout(operation.timer);
        const current = operation.reader;
        operation.reader = null;
        if (!current || active?.reader !== current) return;
        current.controls.copy.removeAttribute('aria-disabled');
        current.controls.copy.removeAttribute('aria-busy');
        if (operation.timedOut) return;
        if (success) setReaderFeedback(current, t('Copied retained content'));
        else showCopyFailure(current);
      };
      try {
        const writing = globalScope.navigator.clipboard.writeText(retainedReaderText(reader));
        operation.timer = setTimeout(() => {
          const current = operation.reader;
          operation.timedOut = true;
          if (!current || active?.reader !== current) return;
          // Clipboard writes cannot be aborted. Keep one native operation until it settles.
          current.controls.copy.removeAttribute('aria-busy');
          showCopyFailure(current);
        }, CLIPBOARD_TIMEOUT_MS);
        Promise.resolve(writing).then(() => finish(true), () => finish(false));
      } catch { finish(false); }
    }

    function downloadReaderContent(reader) {
      try {
        const retained = retainedReaderText(reader);
        releaseReaderDownload(reader);
        const url = URL.createObjectURL(new Blob([retained], { type: 'text/plain;charset=utf-8' }));
        reader.download = { url, timer: setTimeout(() => releaseReaderDownload(reader), 1000) };
        const link = reader.host.ownerDocument.createElement('a');
        link.href = url;
        link.download = reader.diff ? 'work-diff.patch' : 'work-content.txt';
        reader.root.appendChild(link);
        try { link.click(); } finally { link.remove(); }
        setReaderFeedback(reader, t('Download started'));
      } catch {
        setReaderFeedback(reader, t('Could not download. Try again.'));
      }
    }

    function readingState() {
      if (!active) return null;
      const { list, rows } = active;
      const document = list.ownerDocument;
      const focus = list.contains(document.activeElement) ? document.activeElement : null;
      const selection = document.getSelection();
      const selected = selection && !selection.isCollapsed && list.contains(selection.anchorNode) && list.contains(selection.focusNode)
        ? { start: selection.anchorNode, end: selection.focusNode, startOffset: selection.anchorOffset, endOffset: selection.focusOffset }
        : null;
      const top = list.getBoundingClientRect().top;
      const contentTop = list.querySelector('.work-overview').getBoundingClientRect().bottom;
      const anchor = [...rows.values()].find(({ node }) => node.getBoundingClientRect().bottom > contentTop + 1);
      return { list, focus, selected, scrollTop: list.scrollTop, overviewTop: list.querySelector('.work-overview').scrollTop,
        anchor: anchor?.node, offset: anchor ? anchor.node.getBoundingClientRect().top - top : 0 };
    }

    function setScroll(scope, top) {
      const { list } = scope;
      if (top === list.scrollTop) return;
      const before = list.scrollTop;
      list.scrollTop = top;
      if (list.scrollTop !== before) scope.programScrollTop = list.scrollTop;
    }

    function restoreReading(scope, reading) {
      const { list } = scope;
      const { selected, anchor, offset, focus } = reading || {};
      if (focus && list.contains(focus) && list.ownerDocument.activeElement !== focus) focus.focus({ preventScroll: true });
      if (selected && list.contains(selected.start) && list.contains(selected.end)) {
        const selection = list.ownerDocument.getSelection();
        const length = node => node.nodeType === 3 ? node.length : node.childNodes.length;
        const start = Math.min(selected.startOffset, length(selected.start));
        const end = Math.min(selected.endOffset, length(selected.end));
        if (selection.anchorNode !== selected.start || selection.anchorOffset !== start || selection.focusNode !== selected.end || selection.focusOffset !== end) {
          selection.setBaseAndExtent(selected.start, start, selected.end, end);
        }
      }
      const overview = list.querySelector('.work-overview');
      if (reading && overview.scrollTop !== reading.overviewTop) overview.scrollTop = reading.overviewTop;
      if (scope.followLatest) setScroll(scope, list.scrollHeight);
      else if (anchor && list.contains(anchor)) {
        setScroll(scope, list.scrollTop + anchor.getBoundingClientRect().top - list.getBoundingClientRect().top - offset);
      } else if (reading) setScroll(scope, reading.scrollTop);
    }

    function patchRows(scope, details, languageChanged) {
      const events = scope.list.querySelector('.work-events');
      const desired = new Set(details.map(detail => detail.key));
      for (const [key, { node }] of scope.rows) {
        if (!desired.has(key)) {
          if (scope.reader?.eventKey === key) closeReader(scope, { restore: false });
          node.remove();
          scope.rows.delete(key);
        }
      }
      const rows = new Map();
      let previous = events.firstElementChild;
      for (const detail of details) {
        const existing = scope.rows.get(detail.key);
        let node = existing?.node;
        if (!node) {
          const template = events.ownerDocument.createElement('template');
          template.innerHTML = renderWorkDetail(detail);
          node = template.content.firstElementChild;
        } else if (languageChanged || existing.detail !== detail) {
          const old = existing.detail;
          const headerChanged = languageChanged || old.kind !== detail.kind || old.title !== detail.title
            || old.status !== detail.status || old.summary.exitCode !== detail.summary.exitCode
            || old.summary.error !== detail.summary.error;
          if (headerChanged) {
            const kindChanged = old.kind !== detail.kind;
            if (kindChanged) node.dataset.workKind = detail.kind;
            patchHtml(node.firstElementChild, renderWorkDetailSummary(detail));
          }
          const body = node.lastElementChild;
          if (body.dataset.hydrated && (languageChanged || old.summary !== detail.summary
            || old.kind !== detail.kind || old.title !== detail.title)) {
            patchBody(node, detail, languageChanged ? null : old);
          }
        }
        if (previous.nextElementSibling !== node) events.insertBefore(node, previous.nextElementSibling);
        previous = node;
        rows.set(detail.key, { detail, node });
      }
      scope.rows = rows;
    }

    function patchPart(scope, selector, markup, keepDiff = false) {
      if (scope.parts.get(selector) === markup) return;
      scope.parts.set(selector, markup);
      patchHtml(scope.list.querySelector(selector), markup, keepDiff);
    }

    function update(list, snapshot, reading, movement) {
      if (active?.owner !== snapshot.owner || active?.snapshot.turnId !== snapshot.turnId) dispose();
      if (!active) {
        const page = projectWindow(snapshot);
        list.innerHTML = renderPanel(snapshot, page);
        const nodes = [...list.querySelectorAll('.work-detail')];
        active = { owner: snapshot.owner, list, snapshot, page, followLatest: true, parts: new Map(),
          rows: new Map(page.details.map((detail, index) => [detail.key, { detail, node: nodes[index] }])) };
        bind(active);
        setScroll(active, list.scrollHeight);
        return;
      }
      const scope = active;
      if (list !== scope.list) list.replaceWith(scope.list);
      const previous = scope.snapshot;
      const languageChanged = previous.language !== snapshot.language;
      const sourceChanged = previous.batches !== snapshot.batches || previous.approvals !== snapshot.approvals
        || previous.running !== snapshot.running;
      const workChanged = previous.revision !== snapshot.revision || sourceChanged;
      const activityChanged = previous.activity !== snapshot.activity;
      scope.snapshot = snapshot;
      if (!workChanged && !activityChanged && !languageChanged && !movement) {
        if (reading?.list === scope.list) restoreReading(scope, reading);
        return;
      }

      reading ||= readingState();
      if (reading.selected && !movement) scope.followLatest = false;
      const outputPage = workChanged && !sourceChanged && !movement && scope.outputRevision === snapshot.revision
        ? refreshPageBodies(scope.page, snapshot.batches) : null;
      scope.outputRevision = null;
      if (workChanged || movement) {
        scope.page = outputPage || projectWindow(snapshot, scope.page, movement || (scope.followLatest ? 'latest' : null), scope.rows);
      }
      const page = scope.page;
      const { list: current } = scope;
      patchPart(scope, '.work-turn-copy', renderProgress(page, snapshot.activity));
      if (activityChanged || (workChanged && !outputPage) || languageChanged) {
        patchPart(scope, '[data-work-overview-content]', renderActivityState(snapshot), true);
        if (!current.querySelector('[data-work-section="diff"]')) {
          scope.diffRequest?.abort();
          scope.diffRequest = null;
          scope.diffRecord = null;
          if (scope.reader && !scope.reader.eventKey) closeReader(scope, { restore: false });
        }
      }
      if (workChanged || movement || languageChanged) {
        const history = current.querySelector('.work-history-heading');
        const empty = current.querySelector('[data-work-empty]');
        history.hidden = Boolean(!page.total);
        empty.hidden = Boolean(page.total);
        patchPart(scope, '.work-history-heading', historyHeading(page));
        const emptyText = t('No tool activity yet.');
        if (empty.textContent !== emptyText) empty.textContent = emptyText;
        patchPart(scope, '[data-work-earlier-control]', earlierControl(page));
        current.querySelector('.work-new-activity').hidden = page.end === page.total;
        patchPart(scope, '.work-new-activity', laterControls(page));
        patchRows(scope, page.details, languageChanged);
      }
      syncReader(scope);

      if (!movement) {
        restoreReading(scope, reading);
        return;
      }
      scope.followLatest = movement === 'latest';
      const rows = [...scope.rows.values()];
      const landing = movement === 'newer' ? rows[0] : rows.at(-1);
      setScroll(scope, movement === 'newer' ? 0 : current.scrollHeight);
      landing?.node.firstElementChild.focus({ preventScroll: true });
    }

    function bind(scope) {
      const { list } = scope;
      const controller = new AbortController();
      scope.binding = controller;
      const signal = controller.signal;
      list.addEventListener('scroll', event => {
        const reader = scope.reader;
        if (reader && event.target === reader.region) {
          const { region, programScrollTop } = reader;
          reader.programScrollTop = null;
          if (reader.follow && region.scrollTop !== programScrollTop && region.scrollHeight - region.clientHeight - region.scrollTop > 24) {
            reader.follow = false;
            paintReaderChrome(reader);
          }
          return;
        }
        if (event.target !== list) return;
        if (list.scrollTop === scope.programScrollTop) {
          scope.programScrollTop = null;
          return;
        }
        scope.programScrollTop = null;
        scope.followLatest = !scope.reader && scope.page.end === scope.page.total && list.scrollHeight - list.clientHeight - list.scrollTop <= 32;
      }, { signal, passive: true, capture: true });
      list.addEventListener('toggle', event => {
        const node = event.target;
        if (node.matches('[data-work-section="diff"]')) {
          if (node.open) {
            if (!scope.diffRequest && (!scope.reader || scope.reader.eventKey)) paintTurnDiff(scope);
          } else {
            scope.diffRequest?.abort();
            scope.diffRequest = null;
            scope.diffRecord = null;
            if (scope.reader && !scope.reader.eventKey) closeReader(scope, { restore: false });
            node.lastElementChild.replaceChildren();
          }
          return;
        }
        if (!node.open && node.matches('.work-raw') && scope.reader && node.contains(scope.reader.host)) {
          closeReader(scope);
        }
        if (!node.matches('.work-detail')) return;
        const body = node.lastElementChild;
        if (!node.open) {
          if (scope.reader && node.contains(scope.reader.host)) closeReader(scope, { restore: false });
          body.replaceChildren();
          delete body.dataset.hydrated;
        } else {
          scope.followLatest = false;
          const row = scope.rows.get(node.dataset.workEventKey);
          if (row && !body.dataset.hydrated) patchBody(node, row.detail);
        }
      }, { capture: true, signal });
      list.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (!button) return;
        for (const direction of ['earlier', 'newer', 'latest']) {
          if (button.hasAttribute(`data-work-show-${direction}`)) {
            update(list, scope.snapshot, null, direction);
            return;
          }
        }
        if (button.hasAttribute('data-work-load-diff')) {
          void fetchDiff(scope, button);
          return;
        }
        if (button.hasAttribute('data-work-content-open')) {
          const host = button.closest('.work-text-content');
          const label = button.dataset.workContentOpen;
          const row = scope.rows.get(button.closest('.work-detail')?.dataset.workEventKey);
          const field = button.closest('[data-work-field]')?.dataset.workField;
          const value = row ? workFieldValue(row.detail, field) : scope.diffRecord?.text;
          if (value != null) mountReader(scope, host, { label, field, row, value, focus: true });
          return;
        }
        const reader = scope.reader;
        if (!reader?.root.contains(button)) return;
        const { controls } = reader;
        if (button === controls.back) closeReader(scope, { focus: true });
        else if (button === controls.copy) copyReaderContent(reader);
        else if (button === controls.download) downloadReaderContent(reader);
        else if ([controls.previous, controls.next, controls.latest].includes(button)) {
          reader.follow = button === controls.latest && reader.live;
          const index = button === controls.latest ? Number.MAX_SAFE_INTEGER : reader.page.index + (button === controls.next ? 1 : -1);
          drawReader(reader, index, { resetScroll: true });
          setReaderFeedback(reader, readerPartLabel(reader), { visible: false });
          if (button.hidden || button.disabled) {
            const other = button === controls.previous ? controls.next : controls.previous;
            (button.disabled && !other.disabled ? other : reader.region).focus({ preventScroll: true });
          }
          revealReader(scope, reader);
        }
      }, { signal });
    }

    function paintTurnDiff(scope, { openReader = false, focus = false } = {}) {
      const body = scope.list.querySelector('[data-work-section="diff"] .work-supplement-body');
      if (!body) return;
      const diff = scope.diffRecord;
      if (!diff?.text) {
        const error = diff?.error ? `<p class="meta" role="status">${escapeHtml(t('Could not load diff.'))}</p>` : '';
        patchHtml(body, diff?.empty ? `<p class="meta">${escapeHtml(t('Diff is no longer available.'))}</p>`
          : `${error}<button type="button" class="ghost" data-work-load-diff>${escapeHtml(t(diff?.error ? 'Retry' : 'Load retained diff'))}</button>`);
        if (focus) body.querySelector('button')?.focus({ preventScroll: true });
        return;
      }
      const page = readDiffSegment(diff.text, diffStart(), previewLimit, DIFF_PREVIEW_LINES);
      const more = page.end < diff.text.length;
      const notice = diff.truncated ? `<p class="meta">${escapeHtml(t('Only retained diff is available.'))}</p>` : '';
      patchHtml(body, `${notice}<div class="work-text-content" data-work-turn-diff>${renderDiff(page)}
        ${more ? `<button type="button" class="ghost work-content-open" data-work-content-open="Diff">${escapeHtml(t('View retained content'))}</button>` : ''}
        </div>`);
      if (more && openReader && !scope.reader) {
        mountReader(scope, body.querySelector('[data-work-turn-diff]'), { label: 'Diff', value: diff.text, focus });
      } else if (focus) body.querySelector('.work-diff')?.focus({ preventScroll: true });
    }

    async function fetchDiff(scope, button) {
      const { turnId } = scope.snapshot;
      if (!turnId || scope.diffRequest) return;
      const controller = new AbortController();
      scope.diffRequest = controller;
      button.setAttribute('aria-disabled', 'true');
      button.setAttribute('aria-busy', 'true');
      button.textContent = t('Loading diff…');
      try {
        const diff = await loadTurnDiff(turnId, { signal: controller.signal });
        if (active !== scope || scope.diffRequest !== controller || controller.signal.aborted) return;
        scope.diffRecord = diff?.text ? { text: diff.text, truncated: diff.truncated } : { empty: true };
      } catch {
        if (active !== scope || scope.diffRequest !== controller || controller.signal.aborted) return;
        scope.diffRecord = { error: true };
      }
      scope.diffRequest = null;
      paintTurnDiff(scope, { openReader: true, focus: button === button.ownerDocument.activeElement });
    }

    function dispose() {
      if (!active) return;
      const previous = active;
      active = null;
      previous.binding.abort();
      previous.diffRequest?.abort();
      previous.diffRequest = previous.diffRecord = null;
      closeReader(previous, { restore: false });
      previous.snapshot = previous.page = null;
      previous.rows.clear();
      previous.parts.clear();
      previous.list.replaceChildren();
    }

    return { update, dispose, readingState, noteBatchOutput, projectWindow, workDetailsItemForTurn, renderWorkDetailBody,
      renderWorkItem: (snapshot, page = projectWindow(snapshot)) => renderPanel(snapshot, page) };
  }
  globalScope.CodexWebWorkView = { formatTokenCount, createRenderer, readTextPage, createDiffPager };
})(globalThis);
