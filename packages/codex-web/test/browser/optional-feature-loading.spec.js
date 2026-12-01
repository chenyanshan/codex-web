import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'lazy-view-fixture');
    localStorage.setItem('codexWebLanguage', 'zh-CN');
  });
});

test('chat startup defers optional views and a failed file module retries on the next open', async ({ page }) => {
  const requests = [];
  let fileAttempts = 0;
  page.on('request', request => requests.push(new URL(request.url()).pathname));
  await page.route('**/session-file-viewer.js*', route => ++fileAttempts === 1 ? route.abort('failed') : route.continue());
  await page.goto('/');
  await page.locator('[data-session-id="session_browser_files"]').click();
  const guide = page.getByRole('link', { name: 'Browser session guide', exact: true });
  await expect(guide).toBeVisible();
  expect(requests).not.toContain('/session-file-viewer.js');
  expect(requests).not.toContain('/webhook-settings.js');
  expect(requests).not.toContain('/admin-ui.css');
  expect(requests).not.toContain('/app-settings-view.js');
  expect(requests).not.toContain('/settings-ui.css');
  await page.locator('#prompt-input').fill('Keep this draft');
  await guide.click();
  await expect.poll(() => fileAttempts).toBe(1);
  await expect(page.locator('.composer-error')).toBeVisible();
  await guide.click();
  await expect(page.locator('.session-file-document')).toBeVisible();
  expect(fileAttempts).toBe(2);
  await page.locator('#close-session-file-button').click();
  await expect(page.locator('#prompt-input')).toHaveValue('Keep this draft');
  if (!await page.locator('#open-app-settings-button').isVisible() && await page.locator('#back-to-list-button').isVisible()) await page.locator('#back-to-list-button').click();
  if (!await page.locator('#open-app-settings-button').isVisible()) await page.locator('#mobile-sidebar-toggle-button').click();
  await page.locator('#open-app-settings-button').click();
  await page.locator('[data-settings-group="account"]').click();
  expect(requests).toContain('/app-settings-view.js');
  expect(requests).toContain('/settings-ui.css');
  await expect(page.locator('#webhook-enabled-toggle')).toBeEnabled();
  expect(requests).toContain('/webhook-settings.js');
  await expect(page.locator('.webhook-settings-section')).toContainText('启用 Webhook');
  await page.locator('#webhook-enabled-toggle').check();
  await expect(page.locator('label[for="webhook-key-input"]')).toHaveText('Webhook 密钥');
  await expect(page.locator('#webhook-rotate-key-button')).toHaveText('重新生成密钥');
});

test('a late optional file module cannot reopen the previous session after navigation', async ({ page }) => {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  let requested = false;
  await page.route('**/session-file-viewer.js*', async route => { requested = true; await wait; await route.continue(); });
  await page.goto('/');
  await page.locator('[data-session-id="session_browser_files"]').click();
  await page.getByRole('link', { name: 'Browser session guide', exact: true }).click();
  await expect.poll(() => requested).toBe(true);
  if (!await page.locator('[data-session-id="session_browser_history"]').isVisible()) await page.locator('#back-to-list-button').click();
  await page.locator('[data-session-id="session_browser_history"]').click();
  await expect(page.locator('#timeline')).toContainText('Latest browser answer');
  release();
  await expect.poll(() => page.evaluate(() => Boolean(globalThis.CodexWebFileViewer))).toBe(true);
  await expect(page.locator('#timeline')).toContainText('Latest browser answer');
  await expect(page.locator('.session-file-viewer')).toHaveCount(0);
});

for (const asset of ['app-settings-view.js', 'settings-ui.css']) {
  test(`settings opens with a keyboard retry after a failed ${asset} request`, async ({ page }) => {
    let attempts = 0;
    await page.route(`**/${asset}*`, route => ++attempts === 1 ? route.abort('failed') : route.continue());
    await page.goto('/');
    const settings = page.locator('#open-app-settings-button');
    if (!await settings.isVisible()) await page.locator('#mobile-sidebar-toggle-button').click();
    await settings.click();
    const retry = page.locator('#retry-app-settings');
    await expect(retry).toHaveText('重试');
    await expect(page.locator('.settings-group-nav')).toHaveCount(0);
    await retry.focus();
    await retry.press('Enter');
    await expect(page.getByRole('navigation', { name: '设置分区' })).toBeVisible();
    await expect(page.locator('[data-app-theme="dark-gold"]')).toHaveText('黑金');
    await page.locator('[data-app-theme="dark-gold"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark-gold');
    await expect(page.locator('link[href*="/settings-ui.css"]')).toHaveCount(1);
    expect(attempts).toBe(2);
  });
}

test('closing Settings during an asset load prevents a late view or private API request', async ({ page }) => {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const arrived = page.waitForRequest('**/app-settings-view.js*');
  const accountReads = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path === '/api/webhook' || path === '/api/auth/sessions') accountReads.push(path);
  });
  await page.route('**/app-settings-view.js*', async route => { await wait; await route.continue(); });
  await page.goto('/');
  const settings = page.locator('#open-app-settings-button');
  if (!await settings.isVisible()) await page.locator('#mobile-sidebar-toggle-button').click();
  await settings.click();
  await arrived;
  await expect(page.getByRole('status', { name: '' }).filter({ hasText: '正在加载设置…' })).toBeVisible();
  await page.locator('#desktop-settings-close-button, .settings-mobile-screen #back-to-list-button').click();
  release();
  await expect.poll(() => page.evaluate(() => Boolean(globalThis.CodexWebAppSettingsView))).toBe(true);
  await expect(page.locator('.settings-group-nav')).toHaveCount(0);
  expect(accountReads).toEqual([]);
  if (!await settings.isVisible()) await page.locator('#mobile-sidebar-toggle-button').click();
  await settings.click();
  await expect(page.getByRole('navigation', { name: '设置分区' })).toBeVisible();
});
