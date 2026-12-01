import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'session-settings-fixture');
    localStorage.setItem('codexWebLanguage', 'zh-CN');
  });
});

async function open(page) {
  await page.goto('/');
  await page.locator('[data-session-id="session_browser_idle"]').click();
  await page.locator('#prompt-input').fill('保留这个未发送草稿');
  await page.locator('#settings-toggle').click();
  return page.locator('.settings-drawer');
}

function response(body) { return { session: { id: 'session_browser_idle', cwd: '/Users/test/yanshan_quant', settings: body } }; }

test('settings failure stays in the drawer and keyboard retry preserves the document and draft', async ({ page }, info) => {
  let calls = 0;
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/sessions/session_browser_idle/settings', route => {
    calls++;
    return calls === 1 ? route.fulfill({ status: 503, json: { message: 'Settings temporarily unavailable' } })
      : route.fulfill({ json: response(route.request().postDataJSON()) });
  });
  const drawer = await open(page);
  await page.evaluate(() => { window.settingsDocument = 'same'; });
  await drawer.locator('[data-mode="plan"]').click();
  await expect(drawer).toContainText('设置未保存，请重试。');
  await expect(page.locator('.composer-error')).toHaveCount(0);
  const retry = page.locator('#retry-session-settings');
  await retry.focus();
  await page.screenshot({ path: `artifacts/resource-ui-2026-12-01/settings-retry-${info.project.name}.png`, animations: 'disabled' });
  await page.keyboard.press('Enter');
  await expect(drawer).toContainText('设置已保存');
  await expect(retry).toHaveCount(0);
  await expect(drawer.locator('[data-mode="plan"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-drawer-close').click();
  await expect(page.locator('#prompt-input')).toHaveValue('保留这个未发送草稿');
  expect(await page.evaluate(() => window.settingsDocument)).toBe('same');
  expect(calls).toBe(2);
  expect(errors).toEqual([]);
});

test('rapid permission and mode edits send one current write followed by only the latest snapshot', async ({ page }) => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const calls = [];
  await page.route('**/api/sessions/session_browser_idle/settings', async route => {
    const body = route.request().postDataJSON(); calls.push(body);
    if (calls.length === 1) await gate;
    await route.fulfill({ json: response(body) });
  });
  const drawer = await open(page);
  await drawer.locator('[data-mode="plan"]').click();
  await expect.poll(() => calls.length).toBe(1);
  await drawer.locator('[data-permission-preset="read-only"]').click();
  await drawer.locator('[data-mode="default"]').click();
  expect(calls.length).toBe(1);
  await expect(drawer).toContainText('正在保存设置');
  release();
  await expect(drawer).toContainText('设置已保存');
  expect(calls.length).toBe(2);
  expect(calls[1].collaborationMode).toBe('default');
  expect(calls[1].accessPreset).toBe('read-only');
  await page.locator('#settings-drawer-close').click();
  await expect(page.locator('#prompt-input')).toHaveValue('保留这个未发送草稿');
});

test('late unavailable settings response cannot close a newly selected session', async ({ page }, info) => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let arrived = false;
  await page.route('**/api/sessions/session_browser_idle/settings', async route => {
    arrived = true;
    await gate;
    await route.fulfill({ status: 404, json: { error: 'session_not_found' } });
  });
  const drawer = await open(page);
  await drawer.locator('[data-mode="plan"]').click();
  await expect.poll(() => arrived).toBe(true);
  await page.locator('#settings-drawer-close').click();
  if (info.project.name === 'mobile-portrait') await page.locator('#back-to-list-button').click();
  await page.locator('[data-session-id="session_browser_history"]').click();
  await expect(page.locator('#timeline')).toContainText('Latest browser answer');
  await page.locator('#prompt-input').fill('新会话的草稿');
  const responseReceived = page.waitForResponse('**/api/sessions/session_browser_idle/settings');
  release(); await responseReceived;
  await expect(page.locator('#timeline')).toContainText('Latest browser answer');
  await expect(page.locator('#prompt-input')).toHaveValue('新会话的草稿');
  await expect(page.locator('.composer-error')).toHaveCount(0);
});
