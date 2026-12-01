import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'browser-fixture-token');
    localStorage.setItem('codexWebLanguage', 'zh-CN');
  });
  await page.route('**/app.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__listRecovery = { state, refreshSessionsList };` });
  });
});

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('identity recovery has its own retry and gates preloaded sessions without reloading', async ({ page }, info) => {
  const confirmed = deferred();
  let attempts = 0;
  await page.route('**/api/auth/me', async route => {
    if (++attempts === 1) return route.abort('failed');
    await confirmed.promise;
    await route.continue();
  });
  await page.goto('/');
  await expect(page.locator('#retry-auth-button')).toBeEnabled();
  await expect(page.locator('.session-list-error')).toContainText('连接暂未恢复');
  await expect(page.locator('[data-retry-sessions]')).toHaveCount(0);
  await expect(page.locator('button[data-session-id]')).toHaveCount(0);
  await page.evaluate(() => { window.recoveryDocument = 'original'; });
  await page.screenshot({ path: info.outputPath('auth-retry.png'), animations: 'disabled' });
  await page.locator('#retry-auth-button').click();
  await expect(page.locator('#retry-auth-button')).toBeDisabled();
  await expect.poll(() => attempts).toBe(2);
  await expect(page.locator('button[data-session-id]')).toHaveCount(0);
  confirmed.resolve();
  await expect(page.locator('button[data-session-id="session_browser_history"]')).toBeVisible();
  await expect(page.locator('#retry-auth-button')).toHaveCount(0);
  expect(await page.evaluate(() => window.recoveryDocument)).toBe('original');
  expect(attempts).toBe(2);
});

test('a list retry preserves the conversation and draft and coalesces repeated clicks', async ({ page }, info) => {
  let mode = 'ready';
  let reads = 0;
  const retry = deferred();
  await page.route(/\/api\/sessions(?:\?|$)/, async route => {
    reads++;
    if (mode === 'failed') return route.fulfill({ status: 503, json: { message: 'temporary list failure' } });
    if (mode === 'retrying') await retry.promise;
    await route.continue();
  });
  await page.goto('/');
  await page.locator('button[data-session-id="session_browser_history"]').click();
  await expect(page.locator('#timeline')).toContainText('Latest browser answer');
  await page.locator('#prompt-input').fill('列表恢复期间保留原会话草稿');
  if (info.project.name === 'mobile-portrait') await page.locator('#back-to-list-button').click();
  await page.evaluate(() => { window.recoveryDocument = 'original'; });
  mode = 'failed';
  await page.evaluate(() => globalThis.__listRecovery.refreshSessionsList({ scope: 'all' }).catch(() => {}));
  await expect(page.locator('.session-list-error[data-tone="warn"]')).toContainText('会话列表暂未更新');
  await expect(page.locator('button[data-session-id="session_browser_history"]')).toBeVisible();
  await expect(page.locator('.composer-error')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('list-retry.png'), animations: 'disabled' });
  const beforeRetry = reads;
  mode = 'retrying';
  await page.locator('#retry-sessions-button').click();
  await expect(page.locator('#retry-sessions-button')).toBeDisabled();
  await page.evaluate(() => {
    for (let i = 0; i < 8; i++) document.querySelector('#retry-sessions-button').click();
  });
  expect(reads).toBe(beforeRetry + 1);
  retry.resolve();
  await expect(page.locator('#retry-sessions-button')).toHaveCount(0);
  if (info.project.name === 'mobile-portrait') await page.locator('button[data-session-id="session_browser_history"]').click();
  await expect(page.locator('#prompt-input')).toHaveValue('列表恢复期间保留原会话草稿');
  await expect(page.locator('#timeline')).toContainText('Latest browser answer');
  expect(await page.evaluate(() => window.recoveryDocument)).toBe('original');
  await page.screenshot({ path: info.outputPath('recovered-chat.png'), animations: 'disabled' });
});

test('refresh and older-page failures recover only their own list boundary', async ({ page }, info) => {
  let failRefresh = false;
  let failOlder = true;
  await page.route(/\/api\/sessions(?:\?|$)/, route => {
    const older = new URL(route.request().url()).searchParams.has('cursor');
    return (older ? failOlder : failRefresh)
      ? route.fulfill({ status: 503, json: { message: 'temporary list failure' } })
      : route.continue();
  });
  await page.goto('/');
  await page.locator('#load-more-sessions-button').click();
  await expect(page.locator('#retry-sessions-more-button')).toBeVisible();
  await expect(page.locator('#load-more-sessions-button')).toHaveCount(0);
  failRefresh = true;
  await page.evaluate(() => globalThis.__listRecovery.refreshSessionsList({ scope: 'all' }).catch(() => {}));
  await expect(page.locator('#retry-sessions-button')).toBeVisible();
  await expect(page.locator('#retry-sessions-more-button')).toBeVisible();
  await page.screenshot({ path: info.outputPath('separate-list-boundaries.png'), animations: 'disabled' });
  failRefresh = false;
  await page.locator('#retry-sessions-button').click();
  await expect(page.locator('#retry-sessions-button')).toHaveCount(0);
  await expect(page.locator('#retry-sessions-more-button')).toBeVisible();
  failOlder = false;
  await page.locator('#retry-sessions-more-button').click();
  await expect(page.locator('#retry-sessions-more-button')).toHaveCount(0);
  await expect(page.locator('button[data-session-id="session_browser_older"]')).toBeVisible();
});
