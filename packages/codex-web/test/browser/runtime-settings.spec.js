import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });
const installed = {
  webBuild: 'web-test-build', installedVersion: '0.153.4', runningVersion: '0.152.0',
  protocolVersion: '0.163.0', installation: 'npm', updateSupported: true,
  limitation: 'In-place npm installation', operation: null,
};

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test.beforeEach(async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'runtime-settings-fixture');
    localStorage.setItem('codexWebLanguage', 'zh-CN');
  });
  await page.route('**/app.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__runtimeSettingsTest = { state, render, showSessionList, switchIdentity() { setLoggedOut(); state.token = 'runtime-second-user'; state.authSession = { id: 'runtime-second-session', principal: { mode: 'single', userId: 'second-user', isAdmin: true } }; state.view = 'sessions'; render(); } };` });
  });
});

async function openRuntimeSettings(page) {
  await expect(page.locator('#open-app-settings-button')).toBeAttached();
  if (!await page.locator('#open-app-settings-button').isVisible()) await page.locator('#mobile-sidebar-toggle-button').click();
  await page.locator('#open-app-settings-button').click();
  await page.locator('[data-settings-group="server"]').click();
  await expect(page.locator('#runtime-version-settings')).toBeVisible();
  return page.locator('#runtime-version-settings');
}

test('Chinese runtime versions stay distinct and local render reconciliation preserves the loaded panel', async ({ page }, info) => {
  let statusReads = 0;
  await page.route('**/api/runtime/status', route => { statusReads++; return route.fulfill({ json: installed }); });
  await page.goto('/');
  const panel = await openRuntimeSettings(page);
  await expect(panel).toContainText('已安装 CLI');
  await expect(panel).toContainText('运行中的 app-server');
  await expect(panel).toContainText('协议基准版本');
  for (const version of ['0.153.4', '0.152.0', '0.163.0']) await expect(panel).toContainText(version);
  await expect(panel.getByRole('button', { name: '检查更新', exact: true })).toBeVisible();
  await page.evaluate(() => { globalThis.__runtimePanel = document.querySelector('#runtime-version-settings'); globalThis.__runtimeSettingsTest.render(); globalThis.__runtimeSettingsTest.render(); });
  expect(await page.evaluate(() => document.querySelector('#runtime-version-settings') === globalThis.__runtimePanel)).toBe(true);
  await expect(panel).toContainText('0.153.4');
  expect(statusReads).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await panel.getByRole('button', { name: '空闲后应用已安装版本', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('runtime-settings-zh.png'), animations: 'disabled' });
});

for (const transition of ['leave', 'identity']) {
  test(`late runtime status cannot replace the new page after ${transition}`, async ({ page }) => {
    let release;
    const waiting = new Promise(resolve => { release = resolve; });
    let reads = 0;
    let delivered = false;
    await page.route('**/api/runtime/status', async route => {
      reads++;
      if (reads === 1) {
        await waiting;
        await route.fulfill({ json: { ...installed, installedVersion: 'STALE_PRIVATE_VERSION' } }).catch(() => {});
        delivered = true;
      } else await route.fulfill({ json: { ...installed, installedVersion: 'CURRENT_VERSION' } });
    });
    await page.goto('/');
    await openRuntimeSettings(page);
    await expect.poll(() => reads).toBe(1);
    if (transition === 'identity') await page.evaluate(() => globalThis.__runtimeSettingsTest.switchIdentity());
    else await page.evaluate(() => globalThis.__runtimeSettingsTest.showSessionList());
    await expect(page.locator('#runtime-version-settings')).toHaveCount(0);
    const newPanel = await openRuntimeSettings(page);
    await expect(newPanel).toContainText('CURRENT_VERSION');
    release();
    await expect.poll(() => delivered).toBe(true);
    await expect(newPanel).toContainText('CURRENT_VERSION');
    await expect(page.locator('body')).not.toContainText('STALE_PRIVATE_VERSION');
  });
}

test('lost maintenance POST is never resent and explicit status refresh reconciles its original operation', async ({ page }) => {
  let operation = null;
  let posts = 0;
  let statusReads = 0;
  await page.route('**/api/runtime/status', route => { statusReads++; return route.fulfill({ json: { ...installed, operation } }); });
  await page.route('**/api/runtime/maintenance', async route => {
    posts++;
    const body = route.request().postDataJSON();
    operation = { ...body, phase: 'waiting', reasons: ['Active turns'], error: null };
    await route.abort('failed');
  });
  await page.goto('/');
  const panel = await openRuntimeSettings(page);
  await expect(panel).toContainText('0.153.4');
  await panel.getByRole('button', { name: '空闲后应用已安装版本', exact: true }).click();
  await expect(panel).toContainText('请求结果未知');
  expect(posts).toBe(1);
  const pendingId = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find(name => name.startsWith('codex.runtime-maintenance:'));
    return key ? JSON.parse(sessionStorage.getItem(key)).id : null;
  });
  expect(pendingId).toBe(operation.id);
  await page.evaluate(() => { globalThis.__runtimeSettingsTest.render(); window.dispatchEvent(new Event('online')); });
  await expect(panel.getByRole('button', { name: '空闲后应用已安装版本', exact: true })).toBeDisabled();
  expect(posts).toBe(1);
  await panel.getByRole('button', { name: '刷新状态', exact: true }).click();
  await expect(panel).toContainText('等待任务结束');
  await expect(panel).toContainText('存在运行中的任务');
  await expect(panel.getByRole('button', { name: '取消预约', exact: true })).toBeVisible();
  expect(statusReads).toBe(2);
  expect(posts).toBe(1);
  expect(await page.evaluate(() => Object.keys(sessionStorage).some(name => name.startsWith('codex.runtime-maintenance:')))).toBe(false);
});

test('MCP reload preserves its pending and failed states across navigation and retries on click', async ({ page }, info) => {
  const firstReply = deferred();
  const methods = [];
  await page.route('**/api/runtime/status', route => route.fulfill({ json: installed }));
  await page.route('**/api/runtime/reload', async route => {
    methods.push(route.request().method());
    if (methods.length === 1) {
      await firstReply.promise;
      return route.fulfill({ status: 503, json: { message: 'Reload unavailable in fixture' } });
    }
    return route.fulfill({ json: { mcpServersReloaded: methods.length > 2 } });
  });
  await page.goto('/');
  const panel = await openRuntimeSettings(page);
  const reload = panel.locator('#runtime-reload-button');
  const feedback = panel.locator('#runtime-reload-status');
  await expect(reload).toBeEnabled();
  await reload.evaluate(button => {
    button.click();
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await expect.poll(() => methods.length).toBe(1);
  await expect(reload).toBeDisabled();
  await expect(reload).toHaveAttribute('aria-busy', 'true');
  await expect(feedback).toContainText('正在重新加载 MCP 配置');

  await page.evaluate(() => globalThis.__runtimeSettingsTest.showSessionList());
  await expect(panel).toHaveCount(0);
  await openRuntimeSettings(page);
  await expect(reload).toBeDisabled();
  await expect(reload).toHaveAttribute('aria-busy', 'true');
  await reload.dispatchEvent('click');
  expect(methods).toHaveLength(1);
  const conversation = {
    status: 'Turn running', statusTone: 'warn', error: 'Retained chat error',
    prompt: 'Retained draft', pendingTurn: true, turnId: 'fixture-turn',
  };
  await page.evaluate(value => Object.assign(globalThis.__runtimeSettingsTest.state, value), conversation);
  firstReply.resolve();
  await expect(feedback).toHaveText('无法重新加载 MCP 配置。请重试。');
  await expect(reload).toBeEnabled();
  await expect(reload).not.toHaveAttribute('aria-busy', 'true');

  await page.evaluate(() => globalThis.__runtimeSettingsTest.render());
  await expect(feedback).toHaveText('无法重新加载 MCP 配置。请重试。');
  expect(methods).toHaveLength(1);
  await reload.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('mcp-reload-retry.png'), animations: 'disabled' });
  await reload.click();
  await expect(feedback).toHaveText('此服务器暂不支持重新加载 MCP 配置。');
  await reload.click();
  await expect(feedback).toHaveText('已重新加载 MCP 配置。');
  expect(methods).toEqual(['POST', 'POST', 'POST']);
  expect(await page.evaluate(keys => {
    const { state } = globalThis.__runtimeSettingsTest;
    return Object.fromEntries(keys.map(key => [key, state[key]]));
  }, Object.keys(conversation))).toEqual(conversation);
});

test('an old MCP reload 401 cannot affect a different identity reloading MCP', async ({ page }) => {
  const firstReply = deferred();
  const secondReply = deferred();
  const authorization = [];
  await page.route('**/api/runtime/status', route => route.fulfill({ json: installed }));
  await page.route('**/api/runtime/reload', async route => {
    authorization.push(route.request().headers().authorization);
    if (authorization.length === 1) {
      await firstReply.promise;
      return route.fulfill({ status: 401, json: { error: 'unauthorized' } });
    }
    await secondReply.promise;
    return route.fulfill({ json: { mcpServersReloaded: true } });
  });
  await page.goto('/');
  const panel = await openRuntimeSettings(page);
  const reload = panel.locator('#runtime-reload-button');
  const feedback = panel.locator('#runtime-reload-status');
  await reload.click();
  await expect.poll(() => authorization.length).toBe(1);
  await page.evaluate(() => globalThis.__runtimeSettingsTest.switchIdentity());
  await expect(panel).toHaveCount(0);
  await openRuntimeSettings(page);
  await expect(reload).toBeEnabled();
  await expect(feedback).toBeEmpty();
  await reload.click();
  await expect.poll(() => authorization.length).toBe(2);
  const staleResponse = page.waitForResponse(response => response.url().endsWith('/api/runtime/reload') && response.status() === 401);
  firstReply.resolve();
  await (await staleResponse).finished();
  await expect(reload).toBeDisabled();
  await expect(feedback).toContainText('正在重新加载 MCP 配置');
  secondReply.resolve();
  await expect(feedback).toHaveText('已重新加载 MCP 配置。');
  await expect(reload).toBeEnabled();
  expect(authorization).toEqual(['Bearer runtime-settings-fixture', 'Bearer runtime-second-user']);
  expect(await page.evaluate(() => globalThis.__runtimeSettingsTest.state.authSession?.id)).toBe('runtime-second-session');
});

test('a failed versioned runtime asset load has a local retry on the same page', async ({ page }) => {
  const assetRequests = [];
  let reloads = 0;
  await page.route('**/runtime-settings.js*', route => {
    assetRequests.push(new URL(route.request().url()));
    return assetRequests.length === 1 ? route.abort('failed') : route.continue();
  });
  await page.route('**/api/runtime/status', route => route.fulfill({ json: installed }));
  await page.route('**/api/runtime/reload', route => {
    reloads++;
    return route.fulfill({ json: { mcpServersReloaded: true } });
  });
  await page.goto('/');
  const panel = await openRuntimeSettings(page);
  const reload = panel.locator('#runtime-reload-button');
  const retry = panel.locator('#retry-runtime-settings');
  await expect(retry).toHaveText('重试');
  await expect(reload).toBeDisabled();
  await page.evaluate(() => {
    globalThis.__runtimePanel = document.querySelector('#runtime-version-settings');
    globalThis.__runtimeSettingsTest.render();
    globalThis.__runtimeSettingsTest.render();
  });
  expect(assetRequests).toHaveLength(1);
  await retry.click();
  await expect(reload).toBeEnabled();
  await expect(panel).toContainText('0.153.4');
  await expect(retry).toHaveCount(0);
  expect(await page.evaluate(() => document.querySelector('#runtime-version-settings') === globalThis.__runtimePanel)).toBe(true);
  expect(assetRequests).toHaveLength(2);
  expect(assetRequests[0].searchParams.get('v')).toBeTruthy();
  expect(assetRequests[1].searchParams.get('v')).toBe(assetRequests[0].searchParams.get('v'));
  expect(assetRequests[1].searchParams.get('attempt')).toBe('2');
  expect(reloads).toBe(0);
});
