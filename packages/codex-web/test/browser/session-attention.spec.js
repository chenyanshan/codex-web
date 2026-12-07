import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('opening a watched session cancels the old status read and shares the new one', async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  const firstId = 'session_browser_history';
  const targetId = 'session_browser_older';
  const targetPath = `/api/sessions/${targetId}/status`;
  const first = { id: firstId, cwd: '/Users/test/work', title: 'Open conversation', settings: {}, listOrderAt: 2 };
  const target = { ...first, id: targetId, title: 'Watched conversation', listOrderAt: 1, activityState: 'running' };
  const fresh = { ...target, activityState: null, activeTurnId: null };
  const oldReply = Promise.withResolvers();
  const freshReply = Promise.withResolvers();
  let armed = false, reads = 0;
  await page.addInitScript(path => {
    localStorage.setItem('codexWebToken', 'browser-session-dots');
    const originalFetch = window.fetch;
    window.__watchedStatusSignals = [];
    window.fetch = (request, options) => {
      if (request === path) window.__watchedStatusSignals.push(options.signal);
      return originalFetch(request, options);
    };
  }, targetPath);
  await page.route('**/app.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__attentionNavigation = {
      start() { globalThis.__watchedStatusSignals.length = 0; this.watching = refreshBackgroundSessionAttention(); },
      repeat() { void refreshBackgroundSessionAttention(); },
      calibrate() { void refreshCurrentSessionStatus(); },
    };` });
  });
  await page.route(/\/api\/sessions(?:\?|$)/u, route => route.fulfill({ json: { items: [first, target] } }));
  await page.route(`**${targetPath}`, async route => {
    if (!armed) return route.fulfill({ json: { session: target } });
    if (++reads === 1) {
      await oldReply.promise;
      return route.fulfill({ json: { session: { ...target, title: 'Stale watched title' } } }).catch(() => {});
    }
    await freshReply.promise;
    return route.fulfill({ json: { session: fresh } });
  });
  await page.route(`**/api/sessions/${targetId}/timeline*`, route => route.fulfill({
    json: { session: fresh, items: [{ id: 'watched-answer', kind: 'message', role: 'assistant', text: 'Fresh target history' }] },
  }));
  await page.goto('/');
  const card = id => page.locator(`button[data-session-id="${id}"]`);
  await card(firstId).click();
  await expect(page.locator('#timeline')).toContainText('Latest browser answer');
  if (info.project.name === 'mobile-portrait') await page.locator('#back-to-list-button').click();
  armed = true;
  try {
    await page.evaluate(() => globalThis.__attentionNavigation.start());
    await expect.poll(() => reads).toBe(1);
    await page.evaluate(() => globalThis.__attentionNavigation.repeat());
    expect(reads).toBe(1);
    await card(targetId).click();
    await expect.poll(() => reads).toBe(2);
    await page.evaluate(() => globalThis.__attentionNavigation.watching);
    expect(await page.evaluate(() => globalThis.__watchedStatusSignals.map(signal => signal.aborted))).toEqual([true, false]);
    await page.evaluate(() => globalThis.__attentionNavigation.calibrate());
    expect(await page.evaluate(() => globalThis.__watchedStatusSignals.length)).toBe(2);
    freshReply.resolve();
    await expect(page.locator('#timeline')).toContainText('Fresh target history');
    expect(reads).toBe(2);
  } finally {
    oldReply.resolve();
    freshReply.resolve();
  }
  await expect(page.locator('body')).not.toContainText('Stale watched title');
});

test('session dots distinguish running, unread, approval and failure without growing rows', async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'browser-session-dots');
    localStorage.setItem('codexWebLanguage', 'zh-CN');
  });
  await page.route('**/app.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__attentionTest = { state, render, refreshBackgroundSessionAttention };` });
  });
  const ids = ['session_browser_fixture', 'session_browser_idle', 'session_browser_history', 'session_browser_files'];
  const sessions = [
    { id: ids[0], title: '检查正在运行的监控任务', activityState: 'running', activeTurnId: 'turn_running' },
    { id: ids[1], title: '已完成的排查结果，还没有查看', activityState: null, activeTurnId: null, latestTurn: { id: 'turn_unread', status: 'completed' } },
    { id: ids[2], title: '等待确认的文件修改', activityState: 'waiting_approval', activeTurnId: 'turn_approval' },
    { id: ids[3], title: '执行失败的任务，需要重试', activityState: 'failed', activeTurnId: null, latestTurn: { id: 'turn_failed', status: 'failed' } },
  ].map((session, index) => ({ ...session, cwd: '/Users/test/work', settings: {}, listOrderAt: 1000 - index, updatedAt: 1000 }));
  await page.route(/\/api\/sessions(?:\?|$)/u, route => route.fulfill({ json: { items: sessions, directoryComplete: true } }));
  for (const session of sessions) {
    await page.route(new RegExp(`/api/sessions/${session.id}(?:[/?]|$)`), route => {
      const turnId = session.latestTurn?.id || session.activeTurnId;
      const items = session.latestTurn?.status === 'completed' ? [
        { id: 'question', kind: 'message', role: 'user', turnId, text: '检查监控任务' },
        { id: 'answer', kind: 'message', role: 'assistant', turnId, text: '排查结果已经生成。', meta: 'final' },
      ] : [];
      return route.fulfill({ json: { session: { ...session, thread: { turns: [{ id: turnId, status: session.latestTurn?.status || 'inProgress', items: [] }] }, timeline: items }, items, hasMore: false } });
    });
  }
  await page.route('**/api/turns/*/events*', route => route.fulfill({ contentType: 'text/event-stream', body: ': waiting\n\n' }));
  await page.goto('/');
  const dot = id => page.locator(`button[data-session-id="${id}"] .session-attention-state`);
  await expect(dot(ids[0])).toHaveAttribute('data-state', 'running');
  await expect(dot(ids[1])).toHaveAttribute('data-state', 'unread');
  await expect(dot(ids[2])).toHaveAttribute('data-state', 'waiting_approval');
  await expect(dot(ids[3])).toHaveAttribute('data-state', 'failed');
  await expect(dot(ids[1])).toHaveAttribute('aria-label', '新结果');
  for (const width of info.project.name === 'desktop' ? [1440, 980] : [390, 320]) {
    await page.setViewportSize({ width, height: info.project.name === 'desktop' ? 900 : 844 });
    await expect(dot(ids[0]).locator('.session-status-dot')).toHaveCSS('width', '6px');
    await expect(dot(ids[0]).locator('.session-status-dot')).toHaveCSS('height', '6px');
    await expect(dot(ids[0])).toHaveText('运行中');
    await page.screenshot({ path: info.outputPath(`session-dots-${width}.png`), animations: 'disabled' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.locator(`button[data-session-id="${ids[1]}"]`).click();
  await expect(page.locator('#timeline')).toContainText('排查结果已经生成。');
  if (info.project.name !== 'desktop') await page.locator('.chat-back-button').click();
  await expect(dot(ids[1])).toHaveCount(0);
  await expect(dot(ids[3])).toHaveAttribute('data-state', 'failed');
  await page.reload();
  if (info.project.name !== 'desktop' && await page.locator('.chat-back-button').isVisible()) await page.locator('.chat-back-button').click();
  await expect(page.locator(`button[data-session-id="${ids[1]}"]`)).toBeVisible();
  await expect(dot(ids[1])).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(dot(ids[0]).locator('.session-status-dot')).toHaveCSS('animation-name', 'none');
  expect(errors).toEqual([]);
});

for (const action of ['read-visible-result', 'back-to-latest', 'read-history-then-result']) {
  test(`an automatically selected desktop result becomes read after ${action}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop');
    const id = 'session_browser_history';
    const turnId = 'completed_result';
    const session = { id, title: 'Completed project task', cwd: '/Users/test/work', activeTurnId: null, latestTurn: { id: turnId, status: 'completed' }, settings: {} };
    const items = [
      { id: 'question', kind: 'message', role: 'user', turnId, text: 'Check the project' },
      { id: 'answer', kind: 'message', role: 'assistant', turnId, meta: 'final', text: 'Completed result.\n\n' + 'Detailed outcome.\n\n'.repeat(80) },
    ];
    await page.addInitScript(({ id, items }) => {
      localStorage.setItem('codexWebToken', 'browser-session-dots');
      localStorage.setItem('codexWebLanguage', 'en');
      localStorage.setItem('codexWebTimelineCache', JSON.stringify({ version: 3, entries: [{ sessionId: id, savedAt: Date.now(), timeline: items, history: items, historyComplete: true, batches: [], approvals: [] }] }));
    }, { id, items });
    await page.route(/\/api\/sessions(?:\?|$)/u, route => route.fulfill({ json: { items: [session], directoryComplete: true } }));
    await page.route(new RegExp(`/api/sessions/${id}(?:[/?]|$)`), route => route.fulfill({ json: { session, items, hasMore: false, hasNewer: false } }));
    await page.goto('/');
    const dot = page.locator(`button[data-session-id="${id}"] .session-attention-state`);
    await expect(page.locator('#timeline')).toContainText('Completed result');
    await expect(dot).toHaveAttribute('data-state', 'unread');
    // Passive rendering alone must not acknowledge a result. User reading does.
    const readReceipt = page.waitForResponse(response => (
      new URL(response.url()).pathname.endsWith('/read')
      && response.request().method() === 'POST'
    ));
    if (action === 'back-to-latest') {
      await page.locator('#timeline').evaluate(el => { el.scrollTop = 100; el.dispatchEvent(new Event('scroll')); });
      await expect(dot).toHaveAttribute('data-state', 'unread');
      await page.locator('#timeline-jump-latest').click();
    } else if (action === 'read-history-then-result') {
      await page.locator('#timeline').evaluate(el => { el.scrollTop = 100; el.dispatchEvent(new Event('scroll')); });
      await page.locator('#timeline').dispatchEvent('pointerdown');
      await expect(dot).toHaveAttribute('data-state', 'unread');
      await page.locator('#timeline').evaluate(el => { el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')); });
    } else {
      await page.locator('#timeline').dispatchEvent('wheel', { deltaY: 100 });
    }
    await expect(dot).toHaveCount(0);
    await readReceipt;
    await page.reload();
    await expect(page.locator('#timeline')).toContainText('Completed result');
    await expect(dot).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`read-result-${action}.png`), animations: 'disabled' });
  });
}

test('viewing the latest reply clears a cached unread turn when lightweight status omits latestTurn', async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  const id = 'session_browser_history';
  const latestTurn = { id: 'new_completed_turn', status: 'completed' };
  const session = { id, title: 'Read completed project result', cwd: '/Users/test/work', activeTurnId: null, latestTurn: null, thread: { turns: [] }, settings: {} };
  const items = [
    { id: 'new_question', kind: 'message', role: 'user', turnId: latestTurn.id, text: 'Continue checking the project' },
    { id: 'new_answer', kind: 'message', role: 'assistant', turnId: latestTurn.id, meta: 'final', text: 'The latest completed result is visible.' },
  ];
  await page.addInitScript(({ id }) => {
    localStorage.setItem('codexWebToken', 'browser-session-dots');
    localStorage.setItem('codexWebLanguage', 'en');
    if (!localStorage.getItem('codexWebSessionRead:single')) localStorage.setItem('codexWebSessionRead:single', JSON.stringify({ [id]: { read: '', latestTurn: { id: 'old_completed_turn', status: 'completed' } } }));
  }, { id });
  await page.route(/\/api\/sessions(?:\?|$)/u, route => route.fulfill({ json: { items: [session], directoryComplete: true } }));
  await page.route(new RegExp(`/api/sessions/${id}(?:[/?]|$)`), route => {
    const timeline = new URL(route.request().url()).pathname.endsWith('/timeline');
    return route.fulfill({ json: timeline ? { session: { ...session, latestTurn }, items, hasMore: true, nextBefore: 'older' } : { session } });
  });
  await page.goto('/');
  const dot = page.locator(`button[data-session-id="${id}"] .session-attention-state`);
  await expect(dot).toHaveAttribute('data-state', 'unread');
  await page.locator(`button[data-session-id="${id}"]`).click();
  await expect(page.locator('#timeline')).toContainText('The latest completed result is visible.');
  if (info.project.name !== 'desktop') await page.locator('.chat-back-button').click();
  await expect(dot).toHaveCount(0);
  await page.reload();
  if (info.project.name !== 'desktop' && await page.locator('.chat-back-button').isVisible()) await page.locator('.chat-back-button').click();
  await expect(dot).toHaveCount(0);
});

test('server read receipt keeps another device clear after its local marker is removed', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const id = 'session_browser_cross_device';
  const turnId = 'cross_device_turn';
  let serverReadTurnId = null;
  const session = {
    id,
    title: 'Cross-device read result',
    cwd: '/Users/test/work',
    activeTurnId: null,
    latestTurn: { id: turnId, status: 'completed' },
    readTurnId: null,
    settings: {},
  };
  const items = [
    { id: 'question', kind: 'message', role: 'user', turnId, text: 'Check the project' },
    { id: 'answer', kind: 'message', role: 'assistant', turnId, meta: 'final', text: 'The result is available on every device.' },
  ];
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'browser-session-dots');
    localStorage.setItem('codexWebLanguage', 'en');
  });
  await page.route(/\/api\/sessions(?:\?|$)/u, route => route.fulfill({
    json: { items: [{ ...session, readTurnId: serverReadTurnId }], directoryComplete: true },
  }));
  await page.route(new RegExp(`/api/sessions/${id}(?:[/?]|$)`), route => {
    const request = route.request();
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/read')) {
      serverReadTurnId = request.postDataJSON()?.turnId || null;
      return route.fulfill({ json: { sessionId: id, readTurnId: serverReadTurnId } });
    }
    return route.fulfill({ json: {
      session: { ...session, readTurnId: serverReadTurnId, thread: { turns: [{ id: turnId, status: 'completed', items: [] }] }, timeline: items },
      items,
      hasMore: false,
      hasNewer: false,
    } });
  });
  await page.goto('/');
  const dot = page.locator(`button[data-session-id="${id}"] .session-attention-state`);
  await expect(dot).toHaveAttribute('data-state', 'unread');
  await page.locator(`button[data-session-id="${id}"]`).click();
  await expect(page.locator('#timeline')).toContainText('The result is available on every device.');
  await expect.poll(() => serverReadTurnId).toBe(turnId);
  if (await page.locator('.chat-back-button').count()) await page.locator('.chat-back-button').click();
  await expect(dot).toHaveCount(0);
  await page.evaluate((key) => localStorage.removeItem(key), `codexWebSessionRead:single`);
  await page.reload();
  await expect(page.locator(`button[data-session-id="${id}"]`)).toBeVisible();
  await expect(page.locator(`button[data-session-id="${id}"] .session-attention-state`)).toHaveCount(0);
});
