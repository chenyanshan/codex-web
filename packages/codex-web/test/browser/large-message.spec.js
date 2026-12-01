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

test('oversized code and dense tables use a single literal page with exact full export', async ({ page }, info) => {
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
  await card(page, dense.id).getByRole('button', { name: 'Read message in parts' }).click();
  const denseReader = card(page, dense.id).locator('.long-message-reader');
  await expect(denseReader.locator('pre')).toHaveCount(1);
  expect((await denseReader.locator('pre').textContent()).length).toBeLessThanOrEqual(8192);
  await denseReader.getByRole('button', { name: 'Next part' }).click();
  await expect(denseReader.getByRole('spinbutton')).toHaveValue('2');
  await denseReader.getByRole('button', { name: 'Collapse message' }).click();
  await expect(card(page, dense.id).getByRole('button', { name: 'Read message in parts' })).toBeFocused();

  await card(page, code.id).getByRole('button', { name: 'Read message in parts' }).click();
  const codeReader = card(page, code.id).locator('.long-message-reader');
  await expect(codeReader.locator('pre')).toContainText('<script>example</script>');
  await expect(codeReader.locator('script')).toHaveCount(0);
  const part = codeReader.getByRole('spinbutton');
  await part.fill('4');
  await part.press('Tab');
  await expect(part).toHaveValue('4');
  expect((await codeReader.locator('pre').textContent()).length).toBeLessThanOrEqual(8192);
  await expect(codeReader.locator('pre')).toHaveCount(1);
  await codeReader.getByRole('button', { name: 'Copy full message' }).click();
  expect(await page.evaluate(() => globalThis.__copiedMessage)).toBe(code.text);

  await page.evaluate(() => { globalThis.__denyMessageCopy = true; });
  await codeReader.getByRole('button', { name: 'Copy full message' }).click();
  await expect(codeReader.getByRole('status')).toContainText('Clipboard unavailable');
  await expect(codeReader.getByRole('button', { name: 'Copy this part' })).toBeVisible();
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

test('live parts follow the tail until pinned and require a fresh authorized body before export', async ({ page }) => {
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
  await message.getByRole('button', { name: 'Read message in parts' }).click();
  const reader = message.locator('.long-message-reader');
  const part = reader.getByRole('spinbutton');
  await expect(part).toHaveValue('5');
  await expect(reader.locator('pre')).toContainText('initial tail');
  await reader.getByRole('button', { name: 'Previous part' }).click();
  await expect(part).toHaveValue('4');
  const pinned = await reader.locator('pre').textContent();

  const delta = 'b'.repeat(step + 200) + ' streaming newest part ';
  canonical = { ...row(liveId, initial + delta, 2, 2), lifecycle: 'delta', turnId };
  await emit('assistant.delta', canonical, 2, { delta });
  await expect(reader.getByRole('button', { name: 'Load current full message' })).toBeVisible();
  await expect(reader.getByRole('button', { name: 'Copy full message' })).toBeDisabled();
  await expect(part).toHaveValue('4');
  expect(await reader.locator('pre').textContent()).toBe(pinned);
  expect(await message.evaluate((element, before) => element === before, rowHandle)).toBe(true);
  await rowHandle.dispose();
  await reader.getByRole('button', { name: 'Jump to latest part' }).click();
  await expect(part).toHaveValue('6');
  await expect(reader.locator('pre')).toContainText('streaming newest part');

  const authorized = '\r\n' + canonical.text + '\r\n' + 'complete final including the middle of the message  ';
  canonical = { ...row(liveId, authorized, 2, 3), turnId };
  await emit('assistant.final', canonical, 3, { text: 'a'.repeat(28_000) + '...[truncated]...' });
  await expect(part).toHaveValue('6');
  await expect(reader.locator('pre')).toContainText('streaming newest part');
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
