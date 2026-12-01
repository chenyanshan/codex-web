import { test, expect } from '@playwright/test';
import { installAdminFixture } from './helpers/admin-fixture.js';

test.use({ serviceWorkers: 'block' });

for (const asset of ['app.js', 'session-loader.js']) {
  test(`cold startup recovers from a failed ${asset} without clearing device state`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('codexWebLanguage', 'zh-CN');
      localStorage.setItem('frontendRecoveryDraftSentinel', 'keep-this-draft');
    });
    const pattern = `**/${asset}?*`;
    await page.route(pattern, route => route.abort('failed'));
    await page.goto('/');
    await expect(page.locator('.boot-wordmark')).toHaveText('页面未能加载');
    await expect(page.locator('.boot-reload')).toBeVisible();
    await page.unroute(pattern);
    await page.locator('.boot-reload').click();
    await expect(page.locator('#login-form')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('frontendRecoveryDraftSentinel'))).toBe('keep-this-draft');
  });
}

test('admin resources stay out of startup and a failed module retries within the workspace', async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  await installAdminFixture(page);
  const assetRequests = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (/^\/admin-(?:ui\.(?:js|css)|(?:data|editor)\.js)$/u.test(url.pathname)) assetRequests.push(url);
  });
  let fail = true;
  await page.route('**/admin-data.js?*', route => fail ? route.abort('failed') : route.fallback());
  let releaseEditor;
  const heldEditor = new Promise(resolve => { releaseEditor = resolve; });
  await page.route('**/admin-editor.js?*', async route => { await heldEditor; await route.fallback(); });
  await page.goto('/');
  await expect(page.locator('.session-list[aria-busy="false"]')).toBeVisible();
  expect(assetRequests).toHaveLength(0);
  await page.evaluate(() => { window.adminRecoverySentinel = true; });
  if (info.project.name === 'mobile-portrait') await page.locator('#mobile-sidebar-toggle-button').click();
  await page.locator('#open-admin-console-button').click();
  await expect(page.locator('#retry-admin-console')).toBeVisible();
  fail = false;
  await page.locator('#retry-admin-console').click();
  await expect.poll(() => assetRequests.filter(url => url.pathname === '/admin-data.js').length).toBe(2);
  expect(assetRequests.filter(url => url.pathname === '/admin-editor.js')).toHaveLength(1);
  releaseEditor();
  await expect(page.getByRole('heading', { name: 'Session Audit' })).toBeVisible();
  await expect(page.locator('[data-admin-session-id]')).toHaveCount(2);
  expect(await page.evaluate(() => window.adminRecoverySentinel)).toBe(true);
  const attempts = assetRequests.filter(url => url.pathname === '/admin-data.js');
  expect(attempts).toHaveLength(2);
  expect(attempts[0].searchParams.has('v')).toBe(true);
  expect(attempts[1].searchParams.get('v')).toBe(attempts[0].searchParams.get('v'));
  expect(attempts[1].searchParams.get('attempt')).toBe('2');
});

test('settings can retry an unavailable admin stylesheet before opening the mode confirmation', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await installAdminFixture(page);
  let fail = true;
  await page.route('**/admin-ui.css?*', route => fail ? route.abort('failed') : route.fallback());
  await page.goto('/');
  await page.locator('#open-app-settings-button').click();
  await expect(page.locator('#retry-admin-settings')).toBeVisible();
  await expect(page.locator('#load-auth-devices')).toBeEnabled();
  await expect(page.locator('#admin-multi-user-toggle')).toBeDisabled();
  fail = false;
  await page.locator('#retry-admin-settings').click();
  const mode = page.locator('#admin-multi-user-toggle');
  await expect(mode).toBeChecked();
  await expect(mode).toBeEnabled();
  await expect(page.locator('#retry-admin-settings')).toHaveCount(0);
  await mode.click();
  await expect(page.locator('.admin-confirm-dialog')).toBeVisible();
  await page.locator('.admin-confirm-dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(mode).toBeChecked();
});

test('a stalled startup offers bounded recovery and can still finish loading', async ({ page }) => {
  await page.clock.install();
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/app.js?*', async route => { await held; await route.continue(); });
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('.boot-wordmark')).toHaveText('Codex');
  await page.waitForFunction(() => Boolean(globalThis.CodexWebBoot));
  await page.clock.fastForward(16000);
  await expect(page.locator('.boot-wordmark')).toHaveText('Taking longer to load');
  await expect(page.locator('.boot-reload')).toBeVisible();
  release();
  await expect(page.locator('#login-form')).toBeVisible();
  await expect(page.locator('.boot-shell')).toHaveCount(0);
});

test('the shell retains a recovery link even when the recovery script itself fails', async ({ page }) => {
  await page.route('**/boot-recovery.js?*', route => route.abort('failed'));
  await page.route('**/app.js?*', route => route.abort('failed'));
  await page.goto('/');
  await page.locator('.boot-help summary').click();
  await expect(page.getByRole('link', { name: 'Reload page' })).toBeVisible();
});

test('denied browser storage does not strand the login screen', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('Storage denied', 'SecurityError'); } });
  });
  await page.goto('/');
  await expect(page.locator('#login-form')).toBeVisible();
  await expect(page.locator('#password')).toBeEditable();
  await expect(page.locator('.boot-shell')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('share denial statuses use the same private-safe message and keep browser credentials off the request', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('codexWebLanguage', 'zh-CN');
    localStorage.setItem('codexWebToken', 'private-test-device');
  });
  for (const status of [401, 403, 404, 410]) {
    await page.route('**/api/share/test-link/session', route => {
      expect(route.request().headers().authorization).toBeUndefined();
      return route.fulfill({ status, json: { error: 'session_not_found', message: 'Selected session was not found.' } });
    });
    await page.goto('/share/test-link');
    await expect(page.getByRole('heading', { name: '分享链接不可用' })).toBeVisible();
    await expect(page.getByText('请向分享者索取新的链接。')).toBeVisible();
    await expect(page.locator('#shared-session-retry-button')).toHaveCount(0);
    await expect(page.locator('#timeline')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('Selected session');
    await page.unroute('**/api/share/test-link/session');
  }
});

test('a temporary share failure retries only on request and then renders read-only history', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/share/test-link/session', route => {
    requests++;
    return requests === 1
      ? route.fulfill({ status: 503, json: { message: 'private upstream detail' } })
      : route.fulfill({ json: { mode: 'share', session: {
        id: 'recovered-share', readOnly: true, settings: { metadata: {} }, thread: { turns: [] },
        timeline: [{ id: 'shared-message', kind: 'message', role: 'assistant', text: 'Recovered shared answer' }],
      } } });
  });
  await page.goto('/share/test-link');
  await expect(page.getByRole('heading', { name: 'Shared session could not load' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('private upstream detail');
  expect(requests).toBe(1);
  await page.locator('#shared-session-retry-button').click();
  await expect(page.locator('#timeline')).toContainText('Recovered shared answer');
  await expect(page.locator('#prompt-input')).toHaveCount(0);
  expect(requests).toBe(2);
});

test('keyboard navigation reaches every collapsed work item and stays inside the dialog', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('codexWebToken', 'keyboard-details-fixture'));
  await page.goto('/');
  await page.locator('button[data-session-id="session_browser_fixture"]').click();
  await page.locator('#open-work-details-button').click();
  const dialog = page.locator('.work-details-dialog');
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.locator('.work-detail > summary').count()).toBeGreaterThanOrEqual(3);
  const expectedIds = await dialog.locator('.work-detail > summary').evaluateAll(elements => elements.map(el => el.parentElement.dataset.workEventId));
  const visited = new Set();
  await page.locator('#close-work-details-button').focus();
  for (let index = 0; index < expectedIds.length * 4 + 8; index++) {
    await page.keyboard.press('Tab');
    const focus = await page.evaluate(() => ({
      contained: Boolean(document.activeElement.closest('.work-details-dialog')),
      id: document.activeElement.tagName === 'SUMMARY' ? document.activeElement.parentElement.dataset.workEventId : '',
    }));
    expect(focus.contained).toBe(true);
    if (focus.id) visited.add(focus.id);
  }
  for (const id of expectedIds) expect(visited.has(id)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#open-work-details-button')).toBeFocused();
});
