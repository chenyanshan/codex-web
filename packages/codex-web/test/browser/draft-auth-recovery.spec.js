import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('a draft rejected by storage survives forced same-account login in the same document', async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  const sessionId = 'session_browser_history';
  const storedDraftKey = 'codexWebPromptDrafts:single';
  const auth = { id: 'draft-recovery-device', principal: { mode: 'single', isAdmin: false } };
  await page.addInitScript(draftKey => {
    localStorage.setItem('codexWebToken', 'test-draft-owner');
    const schedule = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay, ...args) => {
      if (window.holdDraftSave && delay === 300) {
        window.heldDraftSaves = (window.heldDraftSaves || 0) + 1;
        return schedule(callback, 30_000, ...args);
      }
      return schedule(callback, delay, ...args);
    };
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (window.denyDraftWrites && key === draftKey) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      return write.call(this, key, value);
    };
  }, storedDraftKey);
  await page.route('**/api/auth/me', route => route.fulfill({ json: { session: auth } }));
  let signIns = 0;
  await page.route('**/api/auth/login', route => {
    signIns++;
    return route.fulfill({ json: { token: 'test-draft-owner-renewed', session: auth } });
  });
  let expire = false;
  await page.route(`**/api/sessions/${sessionId}/status`, route => {
    if (!expire) return route.continue();
    expire = false;
    return route.fulfill({ status: 401, json: { error: 'invalid_session' } });
  });
  await page.goto('/');
  const row = page.locator(`button[data-session-id="${sessionId}"]`);
  await row.click();
  const prompt = page.locator('#prompt-input');
  await prompt.fill('Earlier saved draft');
  const readDraft = () => page.evaluate(({ draftKey, sessionId }) => JSON.parse(localStorage.getItem(draftKey) || '{}')[sessionId]?.prompt,
    { draftKey: storedDraftKey, sessionId });
  await expect.poll(readDraft).toBe('Earlier saved draft');
  await page.evaluate(() => { window.holdDraftSave = true; window.denyDraftWrites = true; window.draftDocument = 'same-document'; });
  await prompt.fill('Earlier saved draft with the latest edit');
  await expect.poll(() => page.evaluate(() => window.heldDraftSaves || 0)).toBeGreaterThan(0);
  expect(await readDraft()).toBe('Earlier saved draft');
  await page.locator('#settings-toggle').click();
  expire = true;
  await page.locator('#refresh-session-button').click();
  await expect(page.locator('#login-form')).toBeVisible();
  await expect(prompt).toHaveCount(0);
  expect(await readDraft()).toBe('Earlier saved draft');
  await page.locator('#password').fill('fixture-password');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await row.click();
  await expect(prompt).toHaveValue('Earlier saved draft with the latest edit');
  expect(signIns).toBe(1);
  expect(await page.evaluate(() => window.draftDocument)).toBe('same-document');
});
