import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('activity labels stay at the bottom-left below long titles without increasing card height', async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'browser-session-badge-token');
    localStorage.setItem('codexWebLanguage', 'zh-CN');
  });
  await page.route('**/app.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__badgeTest = { setSessionSummaryActivity, render };` });
  });
  await page.route(/\/api\/sessions(?:\?|$)/u, async route => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.items = payload.items.map(session => session.id === 'session_browser_idle' ? {
      ...session, title: '分析监控告警如何触发排查，并检查长会话标题与活动状态的布局',
    } : session);
    await route.fulfill({ response, json: payload });
  });
  await page.goto('/');
  const card = page.locator('.session-card').filter({ has: page.locator('button[data-session-id="session_browser_idle"]') });
  for (const width of info.project.name === 'desktop' ? [1440, 980] : [390, 320]) {
    await page.setViewportSize({ width, height: info.project.name === 'desktop' ? 900 : 844 });
    await page.evaluate(() => { globalThis.__badgeTest.setSessionSummaryActivity('session_browser_idle', null); globalThis.__badgeTest.render(); });
    await expect(card).toBeVisible();
    // Finish the workspace width transition before comparing row geometry.
    await page.screenshot({ path: info.outputPath(`idle-${width}.png`), animations: 'disabled' });
    const height = (await card.boundingBox()).height;
    for (const status of ['running', 'waiting_approval']) {
      await page.evaluate(status => { globalThis.__badgeTest.setSessionSummaryActivity('session_browser_idle', status, 'badge_turn'); globalThis.__badgeTest.render(); }, status);
      const badge = card.locator('.session-attention-state');
      await expect(badge).toBeVisible();
      const titleBox = await card.locator('.session-title').boundingBox();
      const badgeBox = await badge.boundingBox();
      const foot = await card.locator('.session-card-foot').boundingBox();
      expect(badgeBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
      expect(Math.abs(badgeBox.x - foot.x)).toBeLessThanOrEqual(1);
      expect(badgeBox.y).toBeGreaterThanOrEqual(foot.y);
      await expect(badge).toContainText(status === 'running' ? '运行中' : '待审批');
      expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual((await card.boundingBox()).x + (await card.boundingBox()).width);
      expect((await card.boundingBox()).height).toBe(height);
      if (status === 'running') await page.screenshot({ path: info.outputPath(`active-${width}.png`), animations: 'disabled' });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test('session titles use the full desktop card width and footer actions remain accessible', async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('requestfailed', request => errors.push(request.url()));
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'browser-session-layout-token');
    localStorage.setItem('codexWebLanguage', 'en');
  });
  await page.route('**/api/health', route => route.fulfill({ json: { ok: true } }));
  let idleSession;
  await page.route(/\/api\/sessions(?:\?|$)/u, async route => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.items = payload.items.map(session => session.id === 'session_browser_idle' ? {
      ...session,
      title: '检查会话列表的长标题与操作按钮布局，保留更多可读内容',
      firstUserInput: '检查会话列表的长标题与操作按钮布局，保留更多可读内容',
      lastUserInput: 'Review session-list layout with long previews and accessible actions',
    } : session);
    idleSession = payload.items.find(session => session.id === 'session_browser_idle') || idleSession;
    await route.fulfill({ response, json: payload });
  });
  let favorites = 0;
  await page.route('**/api/sessions/session_browser_idle/favorite', route => {
    favorites++;
    return route.fulfill({ json: { session: { ...idleSession, favorite: true } } });
  });
  await page.goto('/');
  const open = page.locator('button[data-session-id="session_browser_idle"]');
  const card = page.locator('.session-card').filter({ has: open });
  const menu = card.locator('.session-card-menu-button');
  const desktop = info.project.name === 'desktop';
  if (desktop) {
    await page.locator('button[data-session-id="session_browser_history"]').click();
    await page.locator('[data-sort-mode]').first().focus();
    await page.mouse.move(0, 0);
    await expect(menu).toHaveCSS('opacity', '0');
    await card.hover();
    await expect(menu).toHaveCSS('opacity', '1');
  } else {
    await expect(menu).toHaveCSS('opacity', '1');
    const box = await menu.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  const before = await card.boundingBox();
  await open.focus();
  await page.keyboard.press('Tab');
  await expect(menu).toBeFocused();
  await page.keyboard.press('Enter');
  const popover = page.getByRole('menu');
  await expect(popover).toBeVisible();
  await expect(popover.getByRole('menuitem', { name: 'Favorite', exact: true })).toBeFocused();
  expect(Math.abs((await card.boundingBox()).height - before.height)).toBeLessThanOrEqual(0.5);
  const box = await popover.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual((await page.viewportSize()).width);
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(menu).toBeFocused();
  await menu.click();
  await page.keyboard.press('ArrowDown');
  await expect(popover.getByRole('menuitem', { name: 'Archive', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Archive session?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await menu.click();
  await popover.getByRole('menuitem', { name: 'Favorite', exact: true }).click();
  await expect.poll(() => favorites).toBe(1);
  await expect(card.locator('.session-favorite-mark')).toHaveText('★');
  await menu.click();
  await expect(popover.locator('.session-favorite')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await menu.click();
  await page.locator('.session-list').evaluate(node => node.dispatchEvent(new Event('scroll')));
  await expect(popover).toHaveCount(0);
  await menu.click();
  await open.click();
  await expect(popover).toHaveCount(0);
  await expect(page.locator('#timeline')).toBeVisible();
  await page.screenshot({ path: info.outputPath('refined-composer.png') });
  expect(errors).toEqual([]);
});
