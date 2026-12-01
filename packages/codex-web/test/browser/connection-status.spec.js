import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';

test('connection feedback distinguishes brief sync, delay and offline while retaining content and drafts', async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'restart-fixture-token');
    localStorage.setItem('codexWebLanguage', 'zh-CN');
  });
  const now = Date.now();
  await page.clock.setFixedTime(now);
  let unavailable = false;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (unavailable && (path === '/api/health' || path.endsWith('/status'))) {
      return route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>502 Bad Gateway</h1>' });
    }
    if (path === '/api/health') return route.fulfill({ json: { ok: true } });
    return route.continue();
  });
  await page.goto('/');
  await page.locator('[data-session-id="session_browser_history"]').click();
  await expect(page.locator('#timeline')).toContainText('Latest browser answer');
  await page.locator('#prompt-input').fill('重启期间保留我的草稿');
  unavailable = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.composer-status')).toContainText('正在同步');
  await expect(page.locator('.composer-status')).toHaveAttribute('data-tone', 'muted');
  await expect(page.locator('.composer-status')).toHaveAttribute('title', 'HTTP 502');
  await expect(page.locator('.composer-status')).not.toContainText(/连接中断|HTTP|重连/u);
  if (info.project.name === 'desktop') await expect(page.locator('.runtime-feedback')).toHaveAttribute('title', 'HTTP 502');
  else await expect(page.locator('.chat-topbar .runtime-feedback')).toHaveCount(0);
  await page.setViewportSize({ width: info.project.use.viewport.width, height: info.project.use.viewport.height - 32 });
  await expect(page.locator('.composer-status')).toContainText('正在同步');
  await expect(page.locator('.composer-status')).not.toContainText('就绪');
  await expect(page.locator('#timeline')).toContainText('Latest browser answer');
  await expect(page.locator('#prompt-input')).toHaveValue('重启期间保留我的草稿');
  const evidence = 'artifacts/connection-input-2026-12-01';
  await fs.mkdir(evidence, { recursive: true });
  await page.screenshot({ path: `${evidence}/syncing-${info.project.name}.png` });
  await page.clock.setFixedTime(now + 31000);
  await expect(page.locator('.composer-status')).toContainText('同步稍有延迟');
  await expect(page.locator('.composer-status')).toHaveAttribute('data-tone', 'warn');
  await page.evaluate(() => { window.__connectionStatus = document.querySelector('.composer-status'); });
  await page.waitForTimeout(2200);
  expect(await page.evaluate(() => window.__connectionStatus === document.querySelector('.composer-status'))).toBe(true);
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 979, height: 900 });
  await page.screenshot({ path: `${evidence}/delayed-${info.project.name}.png` });
  await page.context().setOffline(true);
  await expect(page.locator('.composer-status')).toContainText('网络离线');
  await expect(page.locator('#prompt-input')).toHaveValue('重启期间保留我的草稿');
  await page.context().setOffline(false);
  unavailable = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.composer-status')).not.toContainText('502');
  await expect(page.locator('.composer-status')).toContainText('就绪');
  await expect(page.locator('#prompt-input')).toHaveValue('重启期间保留我的草稿');
});
