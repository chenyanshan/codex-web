import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const sessionId = 'session_browser_history';
const generation = 'large-message-generation';
const step = 8191;
const turnId = 'large_message_active_turn';
const liveId = 'large_message_live';
const row = (id, text, position, version = 1) => ({
  id, kind: 'message', role: 'assistant', label: 'Assistant', meta: 'final', text,
  phase: 'final_answer', lifecycle: 'completed',
  timeline: { id, generation, revision: version, version, position, aliases: [] },
});

async function openSession(page, rows, readAnchor) {
  const session = { id: sessionId, title: 'Long message fixture', cwd: '/fixture', settings: {}, timelineCheckpoint: { generation, revision: 1 } };
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'large-message-fixture');
    localStorage.setItem('codexWebLanguage', 'en');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => {
        if (globalThis.__denyMessageCopy) throw new Error('Clipboard unavailable');
        globalThis.__copiedMessage = text;
      },
    } });
  });
  await page.route('**/app.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__longMessage = { state, applyTurnEvent, selectSession };` });
  });
  await page.route(new RegExp(`/api/sessions/${sessionId}/(?:status|timeline)(?:\\?|$)`, 'u'), async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/status')) return route.fulfill({ json: { session } });
    if (url.searchParams.get('limit') === '1') {
      expect(route.request().headers()['x-codex-include-turn-snapshot']).toBe('false');
      const item = readAnchor(url.searchParams.get('anchor'));
      return route.fulfill({ json: { session, anchorFound: Boolean(item), items: item ? [item] : [] } });
    }
    return route.fulfill({ json: { session, items: rows } });
  });
  await page.goto('/');
  await page.locator(`button[data-session-id="${sessionId}"]`).click();
  await expect(page.locator('#timeline')).toContainText('Small table');
  await expect.poll(() => page.evaluate(() => globalThis.__longMessage.state.sessionStatusPending)).toBe(false);
}

const start = row('ordinary_message', 'Small table\n\n| A | B |\n| --- | --- |\n| one | two |', 1);
const card = (page, id) => page.locator(`[data-timeline-id="${id}"]`);

async function boundedSource(reader) {
  await expect(reader.locator('[data-message-window] pre').first()).toBeVisible();
  const sizes = await reader.locator('[data-message-window] pre').evaluateAll(nodes => nodes.map(node => node.textContent.length));
  expect(sizes.length).toBeGreaterThan(0);
  expect(sizes.length).toBeLessThanOrEqual(3);
  expect(sizes.every(size => size <= 8192)).toBe(true);
  expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(24 * 1024);
  await expect(reader.getByRole('spinbutton')).toHaveCount(0);
  await expect(reader.getByRole('navigation')).toHaveCount(0);
}

test('oversized code and dense tables scroll continuously with bounded DOM and exact full export', async ({ page }, info) => {
  const dense = row('dense_message', '| A | B | C | D |\n| --- | --- | --- | --- |\n' + '|a|b|c|d|\n'.repeat(2100), 2);
  const code = row('large_code', '  ```html\r\n' + '<script>example</script>\r\n'.repeat(12_000) + '```\r\n  ', 3);
  const reads = [];
  await openSession(page, [start, dense, code], id => {
    reads.push(id);
    return id === dense.id ? dense : code;
  });
  await expect(card(page, start.id).locator('td')).toHaveCount(2);
  await expect(card(page, dense.id).locator('table')).toHaveCount(0);
  await expect(card(page, code.id).locator('pre')).toHaveCount(0);
  await expect(card(page, code.id).locator('[data-message-excerpt]')).toContainText('<script>example</script>');
  expect((await card(page, code.id).locator('[data-message-excerpt]').textContent()).length).toBeLessThanOrEqual(768);
  const draft = page.locator('#prompt-input');
  await draft.fill('Draft during long message reading');
  await card(page, dense.id).getByRole('button', { name: 'Load full message' }).click();
  const denseReader = card(page, dense.id).locator('.long-message-reader');
  await boundedSource(denseReader);
  await denseReader.locator('.long-message-page').evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(denseReader.locator('pre').last()).toHaveAttribute('data-source-index', '2');
  await boundedSource(denseReader);
  await denseReader.getByRole('button', { name: 'Collapse message' }).click();
  await expect(card(page, dense.id).getByRole('button', { name: 'Load full message' })).toBeFocused();

  await card(page, code.id).getByRole('button', { name: 'Load full message' }).click();
  const codeReader = card(page, code.id).locator('.long-message-reader');
  await expect(codeReader.locator('pre').first()).toContainText('<script>example</script>');
  await expect(codeReader.locator('script')).toHaveCount(0);
  await codeReader.locator('.long-message-page').evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(codeReader.locator('pre').last()).toHaveText(new RegExp('```\\s+$', 'u'));
  await boundedSource(codeReader);
  await codeReader.getByRole('button', { name: 'Copy full message' }).click();
  expect(await page.evaluate(() => globalThis.__copiedMessage)).toBe(code.text);

  await page.evaluate(() => { globalThis.__denyMessageCopy = true; });
  await codeReader.getByRole('button', { name: 'Copy full message' }).click();
  await expect(codeReader.getByRole('status')).toContainText('Clipboard unavailable');
  await expect(codeReader.getByRole('button', { name: 'Copy visible text' })).toBeVisible();
  const downloaded = page.waitForEvent('download');
  await codeReader.getByRole('button', { name: 'Download full message' }).click();
  const transfer = await downloaded;
  const chunks = [];
  for await (const chunk of await transfer.createReadStream()) chunks.push(chunk);
  expect(Buffer.concat(chunks).toString('utf8')).toBe(code.text);
  expect(reads).toEqual([dense.id, code.id]);
  await expect(draft).toHaveValue('Draft during long message reading');
  const width = await codeReader.evaluate(node => ({ width: node.clientWidth, extent: node.scrollWidth }));
  expect(width.extent).toBeLessThanOrEqual(width.width + 1);
  await codeReader.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.screenshot({ path: info.outputPath('long-message-reader.png'), animations: 'disabled' });
});

test('continuous live source follows the tail until scrolled and requires a fresh authorized body before export', async ({ page }) => {
  const initial = ''.padStart(step * 4 + 20, 'a') + ' initial tail ';
  let canonical = { ...row(liveId, initial, 2), lifecycle: 'delta', turnId };
  let reads = 0;
  await openSession(page, [start], () => { reads++; return canonical; });
  const draft = page.locator('#prompt-input');
  await draft.fill('Keep this draft during live output');
  const emit = (type, message, version, value) => page.evaluate(({ type, message, version, value, turnId }) => {
    const { state, applyTurnEvent } = globalThis.__longMessage;
    state.turnId = turnId;
    state.pendingTurn = true;
    applyTurnEvent({ type, itemId: message.id, turnId, phase: 'final_answer', eventType: type === 'assistant.final' ? 'completed' : 'delta',
      timeline: message.timeline, timelineCheckpoint: { generation: message.timeline.generation, revision: version }, ...value,
    }, null);
  }, { type, message, version, value, turnId });
  await emit('assistant.delta', canonical, 1, { text: initial });
  const message = card(page, liveId);
  const body = message.locator('[data-message-excerpt]');
  await expect(body).toBeVisible();
  const rowHandle = await message.elementHandle();
  await message.getByRole('button', { name: 'Load full message' }).click();
  const reader = message.locator('.long-message-reader');
  await expect(reader.locator('pre').last()).toContainText('initial tail');
  await reader.locator('.long-message-page').evaluate(node => { node.scrollTop = 0; });
  await expect(reader.locator('pre').first()).toHaveAttribute('data-source-index', '0');
  const pinned = await reader.locator('[data-message-window]').textContent();

  const delta = 'b'.repeat(step + 200) + ' streaming newest part ';
  canonical = { ...row(liveId, initial + delta, 2, 2), lifecycle: 'delta', turnId };
  await emit('assistant.delta', canonical, 2, { delta });
  await expect(reader.getByRole('button', { name: 'Load current full message' })).toBeVisible();
  await expect(reader.getByRole('button', { name: 'Copy full message' })).toBeDisabled();
  expect(await reader.locator('[data-message-window]').textContent()).toBe(pinned);
  expect(await message.evaluate((element, before) => element === before, rowHandle)).toBe(true);
  await rowHandle.dispose();
  await reader.getByRole('button', { name: 'Jump to latest' }).click();
  await expect(reader.locator('pre').last()).toContainText('streaming newest part');
  await boundedSource(reader);

  const authorized = '\r\n' + canonical.text + '\r\n' + 'complete final including the middle of the message  ';
  canonical = { ...row(liveId, authorized, 2, 3), turnId };
  await emit('assistant.final', canonical, 3, { text: 'a'.repeat(28_000) + '...[truncated]...' });
  await expect(reader.locator('pre').last()).toContainText('streaming newest part');
  await expect(reader.getByText('Output in progress')).toBeHidden();
  expect(reads).toBe(1);
  await reader.getByRole('button', { name: 'Load current full message' }).click();
  await expect(reader.getByRole('button', { name: 'Copy full message' })).toBeEnabled();
  await reader.getByRole('button', { name: 'Copy full message' }).click();
  expect(await page.evaluate(() => globalThis.__copiedMessage)).toBe(authorized);
  expect(reads).toBe(2);
  await expect(draft).toHaveValue('Keep this draft during live output');
  await page.evaluate(() => globalThis.__longMessage.selectSession('session_browser_idle'));
  await expect(page.locator('.long-message-reader')).toHaveCount(0);
});

test('a research report with more than 200 lines renders as continuous Markdown', async ({ page }, info) => {
  const report = row('research-report', '# Community research\n\n' + Array.from({ length: 60 }, (_, index) =>
    `## Community ${index + 1}\n\nEvidence for this community stays in the same document.\n\n`).join('')
    + '| 社区名称 | 语言区 | 判定 | 删帖风险 | 提前报备 | 账号门槛 | 核心结论 |\n| --- | --- | --- | --- | --- | --- | --- |\n| Last community | 德语 | 谨慎 | 中 | 待确认 | 注册账号 | 先了解社区规则 |\n\nEnd of the complete report.', 2);
  await openSession(page, [start, report], () => { throw new Error('The full report was already loaded'); });
  const message = card(page, report.id);
  await expect(message.locator('h2')).toHaveCount(60);
  await expect(message.locator('td')).toHaveCount(7);
  await expect(message).toContainText('End of the complete report.');
  await expect(message.locator('[data-load-full-message], .long-message-reader')).toHaveCount(0);
  const table = message.locator('.markdown-table');
  if (page.viewportSize().width <= 600) {
    expect(await table.locator('th').first().evaluate(node => node.clientWidth)).toBeGreaterThanOrEqual(90);
    expect(await table.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
    await table.evaluate(node => { node.scrollLeft = node.scrollWidth; });
    expect(await table.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await message.evaluate(node => node.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await page.screenshot({ path: info.outputPath('continuous-report.png'), animations: 'disabled' });
  if (info.project.name === 'desktop') {
    await page.setViewportSize({ width: 900, height: 900 });
    await expect(message.locator('h2')).toHaveCount(60);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: info.outputPath('continuous-report-breakpoint.png'), animations: 'disabled' });
  }
});

test('scrolling through a long source exposes every character without missing windows or idle churn', async ({ page }) => {
  test.setTimeout(60_000);
  const text = Array.from({ length: 1000 }, (_, index) => `${index}: ${'Evidence 😀 '.repeat(index % 5 + 1)}\r\n`).join('');
  const report = row('continuous-source', text, 2);
  await openSession(page, [start, report], () => report);
  const message = card(page, report.id);
  await message.getByRole('button', { name: 'Load full message' }).click();
  const reader = message.locator('.long-message-reader');
  await boundedSource(reader);
  const result = await reader.evaluate(async root => {
    const page = root.querySelector('.long-message-page');
    const source = root.querySelector('[data-message-window]');
    const chunks = new Map();
    let maxNodes = 0, maxUnits = 0, changes = 0;
    const observer = new MutationObserver(() => { changes++; });
    observer.observe(source, { subtree: true, childList: true, characterData: true });
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    let atEnd = false;
    for (let step = 0; step < 450; step++) {
      for (const node of source.children) chunks.set(Number(node.dataset.sourceIndex), node.textContent);
      maxNodes = Math.max(maxNodes, source.childElementCount);
      maxUnits = Math.max(maxUnits, source.textContent.length);
      if (page.scrollTop + page.clientHeight >= page.scrollHeight - 1) { atEnd = true; break; }
      page.scrollTop += page.clientHeight * 0.8;
      await settle();
    }
    await settle();
    const settledChanges = changes;
    for (let frame = 0; frame < 8; frame++) await settle();
    observer.disconnect();
    return { text: [...chunks].sort((a, b) => a[0] - b[0]).map(entry => entry[1]).join(''),
      atEnd, maxNodes, maxUnits, idleChanges: changes - settledChanges };
  });
  expect(result.atEnd).toBe(true);
  expect(result.text).toBe(text);
  expect(result.maxNodes).toBeLessThanOrEqual(3);
  expect(result.maxUnits).toBeLessThanOrEqual(24 * 1024);
  expect(result.idleChanges).toBe(0);
});
