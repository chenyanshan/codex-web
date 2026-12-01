import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';

const evidence = process.env.WORK_CONTENT_SCREENSHOT_DIR || 'docs/audits/2026-09-30-activity-panel-evidence';
test.use({ serviceWorkers: 'block' });
const diff = ['diff --git a/public/app.js b/public/app.js', '--- a/public/app.js', '+++ b/public/app.js', '@@ -12,2 +12,3 @@', '-  showStatus("Ready");', '+  showStatus(connection.label());', '+  keepDraft("<script>alert(1)</script>");', '   render();', '\\ No newline at end of file'].join('\n');
const compactEnglish = info => info.project.name === 'mobile-compact' && info.tags.includes('@retained-content');

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name === 'desktop-portrait');
  await fs.mkdir(evidence, { recursive: true });
  if (info.tags.includes('@retained-content')) {
    await page.route('**/api/health', route => route.fulfill({ json: { ok: true } }));
  }
  await page.addInitScript(({ token, language }) => {
    localStorage.setItem('codexWebToken', token);
    localStorage.setItem('codexWebLanguage', language);
  }, { token: `work-view-${info.project.name}-${info.workerIndex}`, language: compactEnglish(info) ? 'en' : 'zh-CN' });
});

async function emit(page, event) {
  const delivered = await page.evaluate(async event => {
    const response = await fetch('/__test/turn-event', {
      method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('codexWebToken')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnId: 'turn_browser_active', ...event }),
    });
    return (await response.json()).delivered;
  }, event);
  expect(delivered).toBe(1);
}

async function openSession(page, status = '等待审批') {
  await page.goto('/');
  await page.locator('button[data-session-id="session_browser_fixture"]').click();
  await expect(page.locator('.composer-status')).toContainText(status);
}

test('work details show actual progress, readable output and numbered diffs without disrupting reading', async ({ page }, info) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await openSession(page);
  await emit(page, { type: 'approval.resolved', approvalId: 'approval_browser_fixture', decision: 'accept' });
  await emit(page, { type: 'batch.updated', batchId: 'batch_browser_command', summary: {
    command: JSON.stringify({ cmd: 'npm run typecheck\nnpm test' }),
    output: JSON.stringify({ content: [{ type: 'text', text: '\u001b[32m类型检查通过\u001b[0m\n58 项测试通过\n<script>alert(1)</script>' }] }),
    cwd: '/Users/test/Documents/codex-mobile-web-app', durationMs: 1240,
    transport: { requestId: 'synthetic-only', attempts: 1 },
  } });
  await emit(page, { type: 'batch.updated', batchId: 'batch_browser_edit', summary: {
    fileChanges: { 'public/app.js': { action: 'updated', additions: 2, deletions: 1, diff }, 'public/styles.css': { action: 'updated' } },
  } });
  await page.locator('#open-work-details-button').click();
  const dialog = page.locator('.work-details-dialog');
  await expect(dialog.locator('.work-progress-current')).toHaveText('public/app.js +1');
  await expect(dialog.locator('.work-progress-count')).toHaveText('已收到 3 条活动');
  await expect(dialog.locator('.work-progress-title')).toContainText('修改文件');
  const command = dialog.locator('[data-work-event-id="batch_browser_command"]');
  const edit = dialog.locator('[data-work-event-id="batch_browser_edit"]');
  await command.locator(':scope > summary').click();
  await expect(command.locator('.work-output').first()).toHaveText('npm run typecheck\nnpm test');
  await expect(command.locator('.work-output').last()).toContainText('类型检查通过\n58 项测试通过\n<script>alert(1)</script>');
  await expect(command).not.toContainText('input_text');
  await expect(command.locator('.work-raw')).not.toHaveAttribute('open');
  await command.locator(':scope > summary').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${evidence}/work-output-${info.project.name}.png` });
  await command.locator(':scope > summary').click();
  await edit.locator(':scope > summary').click();
  await expect(edit.locator('.work-diff-line[data-change="added"]')).toHaveCount(2);
  await expect(edit.locator('.work-diff-line[data-change="removed"]')).toHaveCount(1);
  await expect(edit.locator('.work-diff-line[data-change="added"]').first().locator('.work-line-number').nth(1)).toHaveText('12');
  await expect(edit.locator('script')).toHaveCount(0);
  await edit.locator(':scope > summary').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${evidence}/work-diff-${info.project.name}.png` });
  const region = edit.locator('.work-diff');
  await region.focus();
  if (await region.evaluate(el => el.scrollWidth > el.clientWidth)) {
    await region.evaluate(el => {
      el.__keyboardScrollEnded = new Promise(resolve => el.addEventListener('scrollend', resolve, { once: true }));
    });
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => region.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    await region.evaluate(async el => { await el.__keyboardScrollEnded; delete el.__keyboardScrollEnded; });
  }
  // Wait for the actual keyboard scroll to finish before testing event-update
  // preservation. Otherwise Chromium can continue moving after this assignment.
  const horizontal = await region.evaluate(el => {
    const target = Math.min(24, el.scrollWidth - el.clientWidth);
    el.scrollTo({ left: target, top: el.scrollTop, behavior: 'instant' });
    return target;
  });
  await expect.poll(() => region.evaluate(el => el.scrollLeft)).toBe(horizontal);
  await emit(page, { type: 'batch.completed', batchId: 'batch_browser_edit', status: 'completed' });
  await expect(dialog.locator('.work-progress-count')).toHaveText('已收到 3 条活动');
  await expect(region).toBeFocused();
  await expect(edit).toHaveAttribute('open', '');
  await expect.poll(() => region.evaluate(el => el.scrollLeft)).toBe(horizontal);
  await emit(page, { type: 'batch.started', batchId: 'read_results', kind: 'command', title: 'git diff --check' });
  await expect(dialog.locator('.work-progress-current')).toHaveText('git diff --check');
  await expect(dialog.locator('.work-events')).not.toContainText('git diff --check');
  await expect(dialog.locator('[data-work-show-latest]')).toBeVisible();
  await expect(region).toBeFocused();
  const boxes = await dialog.evaluate(el => {
    const progress = el.querySelector('.work-details-list').getBoundingClientRect();
    const button = el.querySelector('[data-work-show-latest]').getBoundingClientRect();
    return { progress: { top: progress.top, bottom: progress.bottom, right: progress.right }, button: { top: button.top, bottom: button.bottom, right: button.right }, pageWidth: document.documentElement.scrollWidth, viewportHeight: window.innerHeight };
  });
  expect(boxes.button.top).toBeGreaterThanOrEqual(boxes.progress.top);
  expect(boxes.button.bottom).toBeLessThanOrEqual(boxes.progress.bottom);
  expect(boxes.button.bottom).toBeLessThanOrEqual(boxes.viewportHeight);
  expect(boxes.button.right).toBeLessThanOrEqual(boxes.progress.right);
  expect(boxes.pageWidth).toBeLessThanOrEqual(info.project.use.viewport.width);
  await page.screenshot({ path: `${evidence}/work-live-${info.project.name}.png` });
  await dialog.locator('[data-work-show-latest]').click();
  await expect(dialog.locator('.work-events')).toContainText('git diff --check');
  await command.locator(':scope > summary').click();
  await command.locator('.work-raw > summary').click();
  await emit(page, { type: 'batch.completed', batchId: 'read_results', status: 'failed', summary: { exitCode: 1 } });
  await expect(dialog.locator('.work-progress-failed')).toHaveText('1 项失败');
  await expect(command.locator('.work-raw')).toHaveAttribute('open', '');
  await expect(command.locator('.work-raw > summary')).toBeFocused();

  if (info.project.name === 'desktop') {
    for (const width of [901, 900, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(dialog).toBeVisible();
      await expect(command.locator('.work-raw')).toHaveAttribute('open', '');
      await expect(command).toHaveAttribute('open', '');
      await expect(edit).toHaveAttribute('open', '');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await dialog.locator('.work-details-list').evaluate(el => { el.scrollTop = 0; });
      await page.screenshot({ path: `${evidence}/work-width-${width}.png` });
    }
  }
  await page.locator('#close-work-details-button').click();
  await expect(page.locator('#open-work-details-button')).toBeFocused();
  expect(errors).toEqual([]);
});

test('a slow work module cannot reopen a closed dialog or leak into another session', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/work-details-view.js*', async route => { await held; await route.continue(); });
  await openSession(page);
  await page.locator('#open-work-details-button').click();
  await expect(page.locator('.work-details-dialog')).toContainText('正在加载工作详情');
  await page.locator('#close-work-details-button').click();
  await page.locator('button[data-session-id="session_browser_history"]').click();
  release();
  await expect(page.locator('#timeline')).toContainText('Latest browser answer');
  await expect(page.locator('.work-details-dialog')).toHaveCount(0);
});

test('a failed work module can be retried by reopening the dialog', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  let attempts = 0;
  await page.route('**/work-details-view.js*', async route => {
    attempts += 1;
    if (attempts === 1) return route.abort('failed');
    return route.continue();
  });
  await openSession(page);
  await page.locator('#open-work-details-button').click();
  await expect(page.locator('.work-details-dialog')).toContainText('工作详情加载失败');
  await page.locator('#close-work-details-button').click();
  await page.locator('#open-work-details-button').click();
  await expect(page.locator('.work-progress-count')).toHaveText('已收到 3 条活动');
  expect(attempts).toBe(2);
});

test('work text and diff lines remain readable in every theme', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await openSession(page);
  await emit(page, { type: 'batch.updated', batchId: 'batch_browser_edit', summary: { fileChanges: [{ path: 'public/app.js', action: 'updated', diff }] } });
  await page.locator('#open-work-details-button').click();
  const dialog = page.locator('.work-details-dialog');
  await dialog.locator('[data-work-event-id="batch_browser_edit"] > summary').click();
  await expect(dialog.locator('.work-diff')).toBeVisible();
  const checks = [];
  for (const theme of ['fresh-light', 'retro', 'terminal', 'dark-gold', 'oled-black']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    const contrast = await dialog.evaluate(el => {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d');
      const color = css => { context.clearRect(0, 0, 1, 1); context.fillStyle = css; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data]; };
      const luminance = rgba => rgba.slice(0, 3).map(value => { const n = value / 255; return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; }).reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
      return ['.work-event-kind', '.work-event-title', '.work-event-status[data-tone="running"]', '.work-progress-count', '.work-diff-line[data-change="added"] code', '.work-diff-line[data-change="removed"] code', '.work-line-number'].map(selector => {
        const element = el.querySelector(selector);
        const foreground = luminance(color(getComputedStyle(element).color));
        let parent = element;
        while (parent.parentElement && !color(getComputedStyle(parent).backgroundColor)[3]) parent = parent.parentElement;
        const background = luminance(color(getComputedStyle(parent).backgroundColor));
        return { selector, ratio: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05) };
      });
    });
    for (const sample of contrast) expect(sample.ratio, `${theme} ${sample.selector}`).toBeGreaterThanOrEqual(4.5);
    checks.push({ theme, contrast });
    await page.screenshot({ path: `${evidence}/work-theme-${theme}.png` });
  }
  await fs.writeFile(`${evidence}/work-contrast.json`, JSON.stringify(checks, null, 2));
});

test('long retained output is lazy, expandable and survives updates without losing return focus', async ({ page }, info) => {
  await openSession(page);
  const output = Array.from({ length: 100 }, (_, index) => `record ${index}: retained test output`).join('\n');
  await emit(page, { type: 'batch.updated', batchId: 'batch_browser_command', summary: { output } });
  await page.locator('#open-work-details-button').click();
  const detail = page.locator('[data-work-event-id="batch_browser_command"]');
  await expect(detail.locator('.work-output')).toHaveCount(0);
  await detail.locator(':scope > summary').click();
  await expect(detail.locator('.work-output').last()).not.toContainText('record 99');
  await detail.locator('[data-work-content-open]').click();
  await expect(detail.locator('.work-output').last()).toContainText('record 99');
  await expect(detail.locator('[data-work-content-back]')).toBeFocused();
  await emit(page, { type: 'batch.completed', batchId: 'batch_browser_command', status: 'completed' });
  await expect(detail.locator('.work-output').last()).toContainText('record 99');
  await expect(detail.locator('[data-work-content-back]')).toBeFocused();
  await detail.locator('[data-work-content-back]').click();
  await expect(detail.locator('[data-work-content-open]')).toBeFocused();
  await expect(detail.locator('.work-output').last()).not.toContainText('record 99');
  await page.keyboard.press('Escape');
  await expect(page.locator('#open-work-details-button')).toBeFocused();
});

test('official activity state is compact, optional and keeps plan disclosure across updates', async ({ page }, info) => {
  const activity = {
    threadId: 'session_browser_fixture', turnId: 'turn_browser_active', revision: 1, observedAt: Date.now(), lastProgressAt: Date.now(),
    health: { status: 'retrying', observedRetryCount: 2, lastError: 'Upstream connection interrupted; retrying' }, observation: 'connected', compaction: 'idle',
    plan: { explanation: 'Verify the narrow-screen activity workflow', steps: [{ step: 'Inspect existing activity', status: 'completed' }, { step: 'Exercise keyboard and retained output', status: 'in_progress' }] },
    agents: [{ threadId: 'agent-ui-review', status: 'running', message: 'Checking mobile reading position', observedAt: Date.now() }],
    tools: [], tokenUsage: { last: { totalTokens: 1200 }, total: { totalTokens: 4600 } }, diff: { available: false }, truncated: false,
  };
  await page.route(/\/api\/sessions\/session_browser_fixture(?:\?.*)?$/, async route => {
    const response = await route.fetch();
    const json = await response.json();
    json.session.turnActivity = activity;
    await route.fulfill({ response, json });
  });
  await openSession(page);
  await emit(page, { type: 'turn.activity', activity });
  await page.locator('#open-work-details-button').click();
  const dialog = page.locator('.work-details-dialog');
  await expect(dialog.locator('.work-progress-title')).toHaveText('模型连接重试中');
  const plan = dialog.locator('[data-work-section="plan"]');
  await expect(plan).not.toHaveAttribute('open');
  await expect(plan.locator('summary')).toHaveText('计划：完成 1/2 步');
  await plan.locator('summary').click();
  await emit(page, { type: 'batch.completed', batchId: 'batch_browser_command', status: 'completed' });
  await expect(plan).toHaveAttribute('open', '');
  await expect(dialog.locator('.work-progress-count')).toHaveText('已收到 3 条活动');
  await dialog.locator('.work-details-list').evaluate(el => { el.scrollTop = 0; });
  await page.screenshot({ path: `${evidence}/work-retry-plan-${info.project.name}.png` });
});

test('turn diff loads on demand, retries locally, and preserves horizontal reading through updates', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  let requests = 0;
  await page.route('**/api/sessions/session_browser_fixture/turns/turn_browser_active/diff', async route => {
    requests += 1;
    if (requests === 1) return route.fulfill({ status: 503, json: { error: 'Temporarily unavailable' } });
    return route.fulfill({ json: { diff: { text: `${diff}\n+${'long_code_'.repeat(180)}`, bytes: 5000, truncated: true } } });
  });
  await openSession(page);
  await emit(page, { type: 'turn.activity', activity: { turnId: 'turn_browser_active', revision: 1, health: { status: 'working' }, diff: { available: true } } });
  await page.locator('#open-work-details-button').click();
  const section = page.locator('[data-work-section="diff"]');
  await section.locator('summary').click();
  expect(requests).toBe(0);
  await section.locator('[data-work-load-diff]').click();
  await expect(section).toContainText('差异加载失败');
  await section.locator('[data-work-load-diff]').click();
  const region = section.locator('.work-diff');
  await expect(region).toBeVisible();
  await expect(section).toContainText('仅显示已保留的差异');
  await region.focus();
  await region.evaluate(el => { el.scrollLeft = 100; });
  await emit(page, { type: 'batch.completed', batchId: 'batch_browser_command', status: 'completed' });
  await expect(region).toBeFocused();
  expect(await region.evaluate(el => el.scrollLeft)).toBe(100);
  expect(requests).toBe(2);
});

test('long activity history stays inside the panel with a pinned overview and readable assignments and token units', async ({ page }, info) => {
  await openSession(page);
  const activity = { turnId: 'turn_browser_active', revision: 1, health: { status: 'working' }, observation: 'connected',
    agents: [{ threadId: 'child-opaque-123', prompt: '检查手机端的活动窗口，保留阅读位置与输入焦点。\n核对弱网下的恢复行为。', status: 'running', observedAt: Date.now() }],
    tools: [], tokenUsage: { total: { totalTokens: 2400000000, inputTokens: 2100000000, outputTokens: 300000000, cachedInputTokens: 1250000 }, last: { totalTokens: 12500 }, modelContextWindow: 1000000 } };
  await emit(page, { type: 'turn.activity', activity });
  for (let i = 0; i < 35; i++) await emit(page, { type: 'batch.started', batchId: `overflow-${i}`, kind: 'command', title: `Read activity record ${i}` });
  await page.locator('#open-work-details-button').click();
  const dialog = page.locator('.work-details-dialog');
  const checkBounds = async () => {
    await expect(dialog.locator('.work-overview')).toBeVisible();
    const bounds = await dialog.evaluate(el => {
      const rect = node => { const r = node.getBoundingClientRect(); return {top:r.top,bottom:r.bottom,height:r.height}; };
      return { dialog: rect(el), header: rect(el.querySelector('.work-details-header')), overview: rect(el.querySelector('.work-overview')), list: rect(el.querySelector('.work-details-list')), viewport: innerHeight };
    });
    expect(bounds.dialog.top).toBeGreaterThanOrEqual(0);
    expect(bounds.dialog.bottom).toBeLessThanOrEqual(bounds.viewport + 1);
    expect(bounds.header.top).toBeGreaterThanOrEqual(bounds.dialog.top);
    expect(bounds.overview.top).toBeGreaterThanOrEqual(bounds.header.bottom - 1);
    expect(bounds.overview.bottom).toBeLessThan(bounds.list.bottom);
    expect(bounds.list.height - bounds.overview.height).toBeGreaterThan(70);
  };
  await checkBounds();
  const agents = dialog.locator('[data-work-section="agents"]');
  await agents.locator(':scope > summary').click();
  await expect(agents.locator('.work-agent-prompt')).toContainText('检查手机端的活动窗口');
  await expect(agents.locator('.work-agent-meta')).not.toHaveAttribute('open');
  await checkBounds();
  await agents.locator(':scope > summary').click();
  const usage = dialog.locator('[data-work-section="usage"]');
  await usage.locator(':scope > summary').click();
  await expect(usage.locator('.work-token-metrics')).toContainText('2.4B');
  await expect(usage.locator('.work-token-metrics')).toContainText('12.5K');
  await expect(usage.locator('.work-token-metrics')).toContainText('1M');
  await usage.locator('.work-token-metrics').scrollIntoViewIfNeeded();
  await checkBounds();
  await page.screenshot({ path: `${evidence}/refined-tokens-${info.project.name}.png` });
  await usage.locator(':scope > summary').click();
  await agents.locator(':scope > summary').click();
  await agents.locator('.work-agent-prompt').scrollIntoViewIfNeeded();
  await emit(page, { type: 'turn.activity', activity: { ...activity, revision: 2 } });
  await expect(agents).toHaveAttribute('open', '');
  await checkBounds();
  await page.screenshot({ path: `${evidence}/refined-agents-${info.project.name}.png` });
  await dialog.locator('.work-details-list').evaluate(el => { el.scrollTop = 0; });
  await checkBounds();
  await dialog.locator('.work-details-list').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await checkBounds();
});

test('work updates retain the same event, selection and diff request through full renders', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  let releaseDiff;
  const held = new Promise(resolve => { releaseDiff = resolve; });
  let requests = 0;
  await page.route('**/api/sessions/session_browser_fixture/turns/turn_browser_active/diff', async route => {
    requests++;
    await held;
    await route.fulfill({ json: { diff: { text: diff, bytes: diff.length, truncated: false } } });
  });
  await openSession(page);
  await page.evaluate(async () => {
    await import('/work-details-view.js?browser-work-patches');
    const view = window.CodexWebWorkView;
    const createRenderer = view.createRenderer;
    window.__workSourceReads = 0;
    view.createRenderer = options => {
      const renderer = createRenderer(options);
      const update = renderer.update;
      const sources = new WeakMap();
      renderer.update = (list, snapshot, reading) => {
        const { batches } = snapshot;
        if (!sources.has(batches)) sources.set(batches, {
          get: id => batches.get(id),
          values: () => {
            window.__workSourceReads++;
            return batches.values();
          },
        });
        return update(list, { ...snapshot, batches: sources.get(batches) }, reading);
      };
      return renderer;
    };
  });
  const activity = {
    turnId: 'turn_browser_active', revision: 8, health: { status: 'working' }, diff: { available: true },
    plan: { steps: [{ step: 'Retain the selected text', status: 'pending' }] },
  };
  await emit(page, { type: 'turn.activity', activity });
  await emit(page, { type: 'batch.updated', batchId: 'batch_browser_command', summary: { output: 'Select one portion of this output.' } });
  await page.locator('#open-work-details-button').click();
  const dialog = page.locator('.work-details-dialog');
  const retainedDiff = dialog.locator('[data-work-section="diff"]');
  await retainedDiff.locator('summary').click();
  await retainedDiff.locator('[data-work-load-diff]').click();
  await expect(retainedDiff).toContainText('正在加载差异…');
  const command = dialog.locator('[data-work-event-id="batch_browser_command"]');
  await command.locator(':scope > summary').click();
  const output = command.locator('.work-output').last();
  await expect(output).toHaveText('Select one portion of this output.');
  await output.evaluate(el => {
    window.__workUpdate = {
      list: el.closest('.work-details-list'),
      command: el.closest('.work-detail'),
      edit: document.querySelector('[data-work-event-id="batch_browser_edit"]'),
      diff: document.querySelector('[data-work-section="diff"]'),
      plan: document.querySelector('[data-work-section="plan"]'),
      output: el,
      text: el.firstChild,
      sourceReads: window.__workSourceReads,
    };
    el.focus({ preventScroll: true });
    window.getSelection().setBaseAndExtent(el.firstChild, 0, el.firstChild, 6);
  });
  await expect(output).toBeFocused();
  await emit(page, { type: 'batch.updated', batchId: 'batch_browser_command', summary: { outputDelta: ' More output.' } });
  await expect(output).toHaveText('Select one portion of this output. More output.');
  await expect(output).toBeFocused();
  expect(await page.evaluate(() => window.__workSourceReads - window.__workUpdate.sourceReads)).toBe(0);
  await page.setViewportSize({ width: 901, height: 900 });
  await expect(command).toHaveAttribute('open', '');
  await expect(retainedDiff).toContainText('正在加载差异…');
  await expect(output).toBeFocused();
  expect(requests).toBe(1);
  releaseDiff();
  await expect(retainedDiff.locator('.work-diff-line[data-change="added"]')).toHaveCount(2);
  await emit(page, { type: 'turn.activity', activity: { ...activity, revision: 7, plan: { steps: [{ step: 'Outdated activity', status: 'completed' }] } } });
  await emit(page, { type: 'turn.activity', activity: { ...activity, revision: 8, plan: { steps: [{ step: 'Duplicate activity', status: 'completed' }] } } });
  await emit(page, { type: 'assistant.delta', itemId: 'visible_work_session_reply', phase: 'commentary', delta: 'Assistant output stays live' });
  await expect(page.locator('#timeline')).toContainText('Assistant output stays live');
  await expect(output).toBeFocused();
  const after = await output.evaluate(el => {
    const saved = window.__workUpdate;
    delete window.__workUpdate;
    return {
      sameList: saved.list === el.closest('.work-details-list'),
      sameCommand: saved.command === el.closest('.work-detail'),
      sameEdit: saved.edit === document.querySelector('[data-work-event-id="batch_browser_edit"]'),
      sameDiff: saved.diff === document.querySelector('[data-work-section="diff"]'),
      samePlan: saved.plan === document.querySelector('[data-work-section="plan"]'),
      sameOutput: saved.output === el,
      sameText: saved.text === el.firstChild,
      selected: window.getSelection().toString(),
    };
  });
  expect(after).toEqual({ sameList: true, sameCommand: true, sameEdit: true, sameDiff: true,
    samePlan: true, sameOutput: true, sameText: true, selected: 'Select' });
  await expect(dialog.locator('[data-work-section="plan"] summary')).toHaveText('计划：完成 0/1 步');
});

test('closing the work dialog aborts the retained diff and a reopen starts with no loaded text', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  let finishDiff;
  const response = new Promise(resolve => { finishDiff = resolve; });
  const endpoint = '**/api/sessions/session_browser_fixture/turns/turn_browser_active/diff';
  await page.route(endpoint, async route => {
    await response;
    // The request may have disconnected before the route is released.
    await route.fulfill({ json: { diff: { text: diff, bytes: diff.length, truncated: false } } }).catch(() => {});
  });
  await openSession(page);
  await emit(page, { type: 'turn.activity', activity: {
    turnId: 'turn_browser_active', revision: 2, health: { status: 'working' }, diff: { available: true },
  } });
  await page.locator('#open-work-details-button').click();
  const section = page.locator('[data-work-section="diff"]');
  await section.locator('summary').click();
  const failed = page.waitForEvent('requestfailed', request => request.url().endsWith('/diff'));
  await section.locator('[data-work-load-diff]').click();
  await expect(section).toContainText('正在加载差异…');
  await page.locator('#close-work-details-button').click();
  await failed;
  finishDiff();
  await expect(section).toHaveCount(0);
  await page.locator('#open-work-details-button').click();
  await section.locator('summary').click();
  await expect(section.locator('[data-work-load-diff]')).toBeVisible();
  await expect(section.locator('.work-diff')).toHaveCount(0);
});

test('activity pages mount at most twenty events and every retained event remains reachable', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop' && info.project.name !== 'mobile-compact');
  await openSession(page);
  const overflow = Array.from({ length: 64 }, (_, index) => `activity-page-${index}`);
  for (const id of overflow) await emit(page, { type: 'batch.started', batchId: id, kind: 'command', title: id });
  await page.locator('#open-work-details-button').click();
  const dialog = page.locator('.work-details-dialog');
  const events = dialog.locator('.work-detail');
  await expect(events).toHaveCount(20);
  const ids = () => events.evaluateAll(nodes => nodes.map(node => node.dataset.workEventId));
  const earlier = dialog.locator('[data-work-show-earlier]');
  const newer = dialog.locator('[data-work-show-newer]');
  const latest = dialog.locator('[data-work-show-latest]');
  const newestPage = await ids();
  const visited = [...newestPage];
  while (await earlier.count()) {
    await earlier.click();
    const showing = await ids();
    expect(showing.length).toBeGreaterThan(0);
    expect(showing.length).toBeLessThanOrEqual(20);
    expect(showing.every(id => !visited.includes(id))).toBe(true);
    visited.unshift(...showing);
  }
  expect(visited).toEqual(['approval_browser_fixture', 'batch_browser_command', 'batch_browser_edit', ...overflow]);
  await expect(dialog.locator('.work-progress-count')).toHaveText('第 1–7 条，共 67 条');
  await expect(earlier).toHaveCount(0);
  await expect(newer).toHaveText('查看较新的 20 条');
  await expect(latest).toHaveText('回到最新');
  await newer.click();
  expect(await ids()).toEqual(visited.slice(7, 27));
  await newer.click();
  expect(await ids()).toEqual(visited.slice(27, 47));
  const list = dialog.locator('.work-details-list');
  const scrollTop = await list.evaluate(node => node.scrollTop);
  await emit(page, { type: 'batch.started', batchId: 'activity-page-new', kind: 'command', title: 'Activity while reading' });
  await expect(dialog.locator('.work-progress-count')).toHaveText('第 28–47 条，共 68 条');
  expect(await ids()).toEqual(visited.slice(27, 47));
  expect(await list.evaluate(node => node.scrollTop)).toBe(scrollTop);
  await latest.click();
  await expect(events).toHaveCount(20);
  expect(await ids()).toEqual([...newestPage.slice(1), 'activity-page-new']);
  await page.locator('#close-work-details-button').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-approval-id="approval_browser_fixture"]').first()).toBeVisible();
  await page.locator('#open-work-details-button').click();
  await expect(events).toHaveCount(20);
  expect(await ids()).toEqual([...newestPage.slice(1), 'activity-page-new']);
});

const contentEvidence = process.env.WORK_CONTENT_SCREENSHOT_DIR;

async function emitOutput(page, batchId, source) {
  for (let offset = 0; offset < source.length; offset += 3000) {
    await emit(page, { type: 'batch.updated', batchId, summary: { outputDelta: source.slice(offset, offset + 3000) } });
  }
}

async function checkContentGeometry(page, context, region, suffix) {
  await expect(region).toBeVisible();
  const dimensions = await context.evaluate(el => {
    const region = el.querySelector('.work-retained-page');
    const nav = el.querySelector('.work-retained-nav');
    const list = el.closest('.work-details-list');
    const pane = list.getBoundingClientRect();
    const top = el.closest('.work-overview') ? pane.top
      : Math.max(pane.top, list.querySelector('.work-overview').getBoundingClientRect().bottom);
    const visibleButtons = [...el.querySelectorAll('button')].filter(button => button.getClientRects().length);
    return {
      viewport: window.innerWidth, page: document.documentElement.scrollWidth,
      reader: el.clientWidth, code: region.clientWidth, nav: nav.scrollWidth, navClient: nav.clientWidth,
      rows: region.querySelectorAll('.work-diff-line').length,
      touchTargets: visibleButtons.every(button => button.getBoundingClientRect().height >= 44),
      clippedControls: visibleButtons.filter(button => {
        const rect = button.getBoundingClientRect();
        return rect.top < top - 1 || rect.bottom > pane.bottom + 1 || rect.left < pane.left - 1 || rect.right > pane.right + 1;
      }).map(button => button.textContent),
    };
  });
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport);
  expect(dimensions.code).toBeLessThanOrEqual(dimensions.reader);
  expect(dimensions.nav).toBeLessThanOrEqual(dimensions.navClient);
  expect(dimensions.touchTargets).toBe(true);
  expect(dimensions.clippedControls).toEqual([]);
  if (contentEvidence) {
    await fs.mkdir(contentEvidence, { recursive: true });
    await page.screenshot({ path: `${contentEvidence}/${suffix}.png` });
  }
  return dimensions;
}

function recordWorkViewErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('requestfailed', request => {
    if (/\/work-details-view\.(?:js|css)\b/u.test(request.url())) errors.push(request.failure()?.errorText || request.url());
  });
  return errors;
}

test('retained output follows the latest part, keeps an older part stable, and exports all retained text', { tag: '@retained-content' }, async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait', 'mobile-compact'].includes(info.project.name));
  const errors = recordWorkViewErrors(page);
  const english = compactEnglish(info);
  await openSession(page, english ? 'Needs approval' : '等待审批');
  const batchId = 'work-retained-output-budget';
  const output = ['FIRST RETAINED RECORD', ...Array.from({ length: 128 }, (_, index) => `Check frontend instrumentation ${String(index).padStart(3, '0')}. KEEP_STDOUT valid account data ready.`),
    'TAIL BEFORE \x1b[31mΔ\x1b[0m'].join('\r\n');
  await emit(page, { type: 'batch.started', batchId, kind: 'command', title: 'npm run test:output' });
  await emitOutput(page, batchId, output);
  await page.locator('#open-work-details-button').click();
  const dialog = page.locator('.work-details-dialog');
  const detail = dialog.locator(`[data-work-event-id="${batchId}"]`);
  await expect(detail.locator('.work-output')).toHaveCount(0);
  await detail.locator(':scope > summary').click();
  await expect(detail.locator('[data-work-field="Output"] pre')).not.toContainText('TAIL BEFORE');
  await detail.locator('[data-work-field="Output"] [data-work-content-open]').click();
  const reader = detail.locator('.work-retained-reader');
  const region = reader.locator('.work-retained-page');
  await expect(region).toContainText('TAIL BEFORE Δ');
  await expect(region).not.toContainText('FIRST RETAINED RECORD');
  await expect(reader.locator('[data-work-following]')).toBeVisible();
  await checkContentGeometry(page, reader, region, `output-live-${info.project.name}`);
  await reader.locator('[data-work-content-previous]').click();
  await expect(reader.locator('[data-work-content-next]')).toBeFocused();
  await expect(region).toContainText('FIRST RETAINED RECORD');
  const initialPart = await region.evaluate(el => {
    window.__retainedRegion = el;
    el.focus({ preventScroll: true });
    window.getSelection().setBaseAndExtent(el.firstChild, 0, el.firstChild, 5);
    return el.textContent;
  });
  const firstDelta = `\r\n${'completed file check successfully\r\n'.repeat(230)}TAIL AFTER Δ`;
  await emitOutput(page, batchId, firstDelta);
  await expect(reader.locator('[data-work-part]')).toHaveText(english ? 'Part 1 of 3' : '第 1 / 3 段');
  expect(await region.evaluate(el => el.textContent)).toBe(initialPart);
  expect(await region.evaluate(el => ({ same: el === window.__retainedRegion, selected: window.getSelection().toString() })))
    .toEqual({ same: true, selected: 'FIRST' });
  await expect(region).toBeFocused();
  if (info.project.name === 'desktop') {
    for (const width of [899, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await checkContentGeometry(page, reader, region, `output-older-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await reader.locator('[data-work-content-latest]').click();
  await expect(region).toContainText('TAIL AFTER Δ');
  const secondDelta = '\r\nTAIL AFTER SECOND Δ';
  await emit(page, { type: 'batch.updated', batchId, summary: { outputDelta: secondDelta } });
  await expect(region).toContainText('TAIL AFTER SECOND Δ');
  const outputPage = await region.evaluate(el => el.textContent.length);
  expect(outputPage).toBeLessThanOrEqual(8192);
  await reader.locator('[data-work-content-previous]').click();
  const beforeCompletion = await region.textContent();
  await emit(page, { type: 'batch.completed', batchId, status: 'completed' });
  await expect(detail.locator('.work-event-status')).toHaveText(english ? 'Done' : '完成');
  expect(await region.textContent()).toBe(beforeCompletion);
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async value => { window.__retainedCopy = value; } });
  });
  await reader.locator('[data-work-content-copy]').click();
  await expect(reader.locator('[role="status"]')).toContainText(english ? 'Copied retained content' : '已复制');
  expect(await page.evaluate(() => window.__retainedCopy)).toBe(output + firstDelta + secondDelta);
  const downloaded = page.waitForEvent('download');
  await reader.locator('[data-work-content-download]').click();
  const download = await downloaded;
  expect(await fs.readFile(await download.path(), 'utf8')).toBe(output + firstDelta + secondDelta);
  await detail.locator(':scope > summary').click();
  await expect(detail.locator('.work-retained-reader')).toHaveCount(0);
  await expect(detail.locator('.work-output')).toHaveCount(0);
  await detail.locator(':scope > summary').click();
  await expect(detail.locator('[data-work-field="Output"] [data-work-content-open]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a dense retained turn diff pages by rows, preserves its file and line numbers, and releases expanded nodes', { tag: '@retained-content' }, async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait', 'mobile-compact'].includes(info.project.name));
  const errors = recordWorkViewErrors(page);
  const firstFile = ['diff --git a/a.js b/a.js', '--- a/a.js', '+++ b/a.js', '@@ -1 +1,1000 @@', ...Array(1000).fill('+a')].join('\n');
  const nextFile = ['diff --git a/b.js b/b.js', '--- a/b.js', '+++ b/b.js', '@@ -7,2 +14,2 @@', '-removed', '+added <script>', ' return result;'].join('\n');
  const text = `${firstFile}\n${nextFile}`;
  let requests = 0;
  await page.route('**/api/sessions/session_browser_fixture/turns/turn_browser_active/diff', route => {
    requests++;
    return route.fulfill({ json: { diff: { text, bytes: Buffer.byteLength(text), truncated: true } } });
  });
  const english = compactEnglish(info);
  await openSession(page, english ? 'Needs approval' : '等待审批');
  await emit(page, { type: 'turn.activity', activity: { turnId: 'turn_browser_active', revision: 1, diff: { available: true } } });
  await page.locator('#open-work-details-button').click();
  const dialog = page.locator('.work-details-dialog');
  const section = dialog.locator('[data-work-section="diff"]');
  await section.locator('summary').click();
  expect(requests).toBe(0);
  await section.locator('[data-work-load-diff]').click();
  const reader = section.locator('.work-retained-reader');
  const region = reader.locator('.work-retained-page');
  const rows = region.locator('.work-diff-line');
  await expect(rows).toHaveCount(80);
  await expect(section).toContainText(english ? 'Only retained diff is available.' : '仅显示已保留的差异');
  await expect(rows.last().locator('span').last()).toHaveText('76');
  expect(await region.locator('*').count()).toBe(320);
  await reader.locator('[data-work-content-next]').click();
  await expect(rows.first().locator('span').last()).toHaveText('77');
  await expect(reader.locator('.work-retained-file')).toContainText('b/a.js');
  await checkContentGeometry(page, reader, region, `diff-next-${info.project.name}`);
  if (contentEvidence && info.project.name === 'desktop') {
    const previousTheme = await page.evaluate(() => {
      const theme = document.documentElement.dataset.theme;
      document.documentElement.dataset.theme = 'oled-black';
      return theme;
    });
    await checkContentGeometry(page, reader, region, 'diff-next-oled-black');
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, previousTheme);
  }
  await reader.locator('[data-work-content-latest]').click();
  await expect(region).toContainText('diff --git a/b.js b/b.js');
  await expect(region.locator('script')).toHaveCount(0);
  const lastChange = region.locator('.work-diff-line[data-change="added"]').last();
  await expect(lastChange.locator('span').last()).toHaveText('14');
  await expect(lastChange.locator('code')).toHaveText('+added <script>');
  expect(await rows.count()).toBeLessThanOrEqual(80);
  const downloaded = page.waitForEvent('download');
  await reader.locator('[data-work-content-download]').click();
  expect(await fs.readFile(await (await downloaded).path(), 'utf8')).toBe(text);
  await section.locator('summary').click();
  await expect(section.locator('.work-diff-line')).toHaveCount(0);
  await section.locator('summary').click();
  await expect(section.locator('.work-diff-line')).toHaveCount(12);
  expect(requests).toBe(1);
  await section.locator('[data-work-content-open]').click();
  await expect(rows).toHaveCount(80);
  await page.locator('#close-work-details-button').click();
  await expect(reader).toHaveCount(0);
  await page.locator('#open-work-details-button').click();
  await section.locator('summary').click();
  await expect(section.locator('[data-work-load-diff]')).toBeVisible();
  await expect(section.locator('.work-diff')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('structured snapshots format on demand and a pending full copy cannot duplicate or report into a reopened reader', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await openSession(page);
  await page.evaluate(() => {
    const stringify = JSON.stringify;
    window.__completeCopies = [];
    window.__structuredEncodes = 0;
    JSON.stringify = function (value, ...options) {
      if (value?.workStructuredSource?.length > 3000) window.__structuredEncodes++;
      return stringify.call(this, value, ...options);
    };
    Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: () =>
      new Promise(resolve => window.__completeCopies.push(resolve))
    });
  });
  const batchId = 'work-retained-structured';
  const snapshot = label => ({ workStructuredSource: `${label} ${'structured fixture field '.repeat(140)}` });
  await emit(page, { type: 'batch.started', batchId, kind: 'tool', title: 'Read tool result' });
  await emit(page, { type: 'batch.updated', batchId, summary: { output: snapshot('EARLIER') } });
  await page.locator('#open-work-details-button').click();
  const detail = page.locator(`[data-work-event-id="${batchId}"]`);
  await detail.locator(':scope > summary').click();
  const open = detail.locator('[data-work-content-open="Output"]');
  const reader = detail.locator('.work-retained-reader');
  const region = reader.locator('.work-retained-page');
  const copy = reader.locator('[data-work-content-copy]');
  const latest = reader.locator('[data-work-content-latest]');
  const feedback = reader.locator('[role="status"]');
  await open.click();
  await expect(region).toContainText('EARLIER');
  expect(await page.evaluate(() => window.__structuredEncodes)).toBe(1);
  await emit(page, { type: 'batch.updated', batchId, summary: { output: snapshot('CURRENT') } });
  await expect(latest).toBeVisible();
  await expect(region).toContainText('EARLIER');
  expect(await page.evaluate(() => window.__structuredEncodes)).toBe(1);
  await latest.click();
  await expect(region).toContainText('CURRENT');
  expect(await page.evaluate(() => window.__structuredEncodes)).toBe(2);
  await copy.click();
  await expect(copy).toHaveAttribute('aria-busy', 'true');
  await copy.dispatchEvent('click');
  expect(await page.evaluate(() => window.__completeCopies.length)).toBe(1);
  await expect(feedback).toContainText('剪贴板不可用', { timeout: 7000 });
  await expect(reader.locator('[data-work-content-download]')).toBeFocused();
  await reader.locator('[data-work-content-back]').click();
  await expect(open).toBeFocused();
  await open.click();
  await copy.click();
  await expect(feedback).toContainText('剪贴板不可用');
  expect(await page.evaluate(() => window.__completeCopies.length)).toBe(1);
  await page.evaluate(() => window.__completeCopies[0]());
  await expect(feedback).toContainText('剪贴板不可用');
  await copy.click();
  await expect(copy).toHaveAttribute('aria-busy', 'true');
  expect(await page.evaluate(() => window.__completeCopies.length)).toBe(2);
  await page.evaluate(() => window.__completeCopies[1]());
  await expect(feedback).toContainText('已复制已保留内容');
});
