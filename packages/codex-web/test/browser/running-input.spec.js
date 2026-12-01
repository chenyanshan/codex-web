import { expect, test } from '@playwright/test';
import fs from 'node:fs/promises';

test.use({ serviceWorkers: 'block' });

for (const scenario of ['missing turn ID', 'rejected input']) {
  test(`running input stays in the conversation: ${scenario}`, async ({ page }, info) => {
    test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
    const errors = [], submissions = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('codexWebToken', 'browser-running-input');
      localStorage.setItem('codexWebLanguage', 'zh-CN');
    });
    await page.route('**/app.js*', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__runningInputTest = { state };` });
    });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/api/sessions/session_browser_fixture/turns', async route => {
      const body = route.request().postDataJSON();
      submissions.push(body);
      if (submissions.length === 1) await gate;
      if (scenario === 'rejected input' && submissions.length === 1) return route.fulfill({
        status: 409, json: { error: 'active_turn_not_steerable', message: 'The current turn cannot accept input yet.' },
      });
      return route.fulfill({ status: 202, json: { submission: { id: body.submissionId,
        status: 'submitted', sessionId: 'session_browser_fixture', turnId: 'turn_browser_active' } } });
    });
    await page.goto('/');
    await page.locator('button[data-session-id="session_browser_fixture"]').click();
    await expect(page.locator('#prompt-input')).toBeVisible();
    await expect.poll(() => page.evaluate(() => globalThis.__runningInputTest.state.pendingTurn)).toBe(true);
    if (scenario === 'missing turn ID') await page.evaluate(() => { globalThis.__runningInputTest.state.turnId = null; });
    const text = '工作中追加：请把移动端交互也一起处理。';
    await page.locator('#prompt-input').fill(text);
    await page.locator('#composer-form [type="submit"]').click();
    await expect.poll(() => submissions.length).toBe(1);
    await expect(page.locator('#timeline')).toContainText(text);
    await expect(page.locator('#timeline .submission-confirmation')).toContainText('正在发送');
    await expect(page.locator('.queued-message-row')).toHaveCount(0);
    await page.locator('#prompt-input').fill('发送期间继续写下一个草稿');
    release();
    if (scenario === 'rejected input') {
      await expect(page.locator('#timeline')).toContainText('暂时无法追加到当前任务，内容已保留，可以重试。');
      await expect(page.locator('.composer-error')).toHaveCount(0);
      await expect(page.locator('.queued-message-row')).toHaveCount(0);
      await fs.mkdir('artifacts/connection-input-2026-12-01', { recursive: true });
      await page.screenshot({ path: `artifacts/connection-input-2026-12-01/input-retry-${info.project.name}.png` });
      await page.locator('#timeline [data-submission-retry-id]').click();
      await expect.poll(() => submissions.length).toBe(2);
      expect(submissions[1].submissionId).toBe(submissions[0].submissionId);
    }
    await expect.poll(() => page.evaluate(() => globalThis.__runningInputTest.state.submissionOutbox.size)).toBe(0);
    await expect(page.locator('#timeline .message-text').filter({ hasText: text })).toHaveCount(1);
    await expect(page.locator('#prompt-input')).toHaveValue('发送期间继续写下一个草稿');
    await expect(page.locator('.queued-message-row')).toHaveCount(0);
    expect(await page.evaluate(() => globalThis.__runningInputTest.state.pendingTurn)).toBe(true);
    expect(errors).toEqual([]);
  });
}
