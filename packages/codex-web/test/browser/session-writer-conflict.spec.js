import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

for (const [status, label] of [['inProgress', '状态待同步'], ['interrupted', '已停止']]) {
test(`${status}: a lost observer warns and a rejected writer receipt exits automatic confirmation`, async ({ page }, info) => {
  const id = 'session_browser_history';
  const session = { id, title: '恢复发送状态', cwd: '/fixture', settings: {}, activeTurnId: null,
    latestTurn: { id: 'old-turn', status } };
  const items = [{ id: 'prior', kind: 'message', role: 'assistant', label: 'Assistant', text: '已保留的进度内容' }];
  let submissionId = '', posts = 0, probes = 0;
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'writer-fixture');
    localStorage.setItem('codexWebLanguage', 'zh-CN');
  });
  await page.route('**/app.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__writerTest = { state, drainSubmissionOutbox };` });
  });
  await page.route(new RegExp(`/api/sessions/${id}/(?:status|timeline)(?:\\?|$)`, 'u'), route => route.fulfill({ json:
    new URL(route.request().url()).pathname.endsWith('/status') ? { session } : { session, items } }));
  await page.route(`**/api/sessions/${id}/turns`, route => {
    posts++;
    submissionId = route.request().postDataJSON().submissionId;
    return route.fulfill({ status: 503, json: { error: 'submission_failed', message: 'Previous server lost the response', outcomeUnknown: true } });
  });
  await page.route('**/api/session-submissions/*', route => {
    probes++;
    return route.fulfill({ json: { submission: { id: submissionId, sessionId: id, status: 'failed', error: {
      code: 'thread_writer_conflict', message: 'This session is still in use by another Codex process. Wait for it to finish, then retry.',
      retryable: true, outcomeUnknown: false, manualRetryRequired: true,
    } } } });
  });
  await page.goto('/');
  await page.locator(`button[data-session-id="${id}"]`).click();
  await expect(page.locator('.composer-status')).toContainText(label);
  await expect(page.locator('#timeline')).toContainText('已保留的进度内容');
  await page.locator('#prompt-input').fill('继续，为什么断掉了没有提醒');
  await page.locator('#send-button').click();
  await expect(page.locator('#timeline .submission-confirmation')).toContainText('正在自动确认');
  await page.evaluate(() => globalThis.__writerTest.drainSubmissionOutbox({ force: true }));
  await expect(page.locator('#timeline .submission-confirmation')).toContainText('此会话仍被另一个 Codex 进程占用');
  await expect(page.locator('#timeline')).not.toContainText('正在自动确认');
  await expect(page.locator('#timeline .message-card.user')).toHaveCount(1);
  await expect(page.locator('[data-submission-retry-id]')).toBeVisible();
  await page.evaluate(() => globalThis.__writerTest.drainSubmissionOutbox({ force: true }));
  expect(posts).toBe(1);
  expect(probes).toBe(1);
  await page.screenshot({ path: info.outputPath('writer-conflict.png'), animations: 'disabled' });
});
}
