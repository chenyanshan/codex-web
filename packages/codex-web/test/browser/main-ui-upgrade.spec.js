import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'main-upgrade-fixture');
    localStorage.setItem('codexWebLanguage', 'en');
  });
  await page.route('**/app.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__upgrade = {state, render, applyTheme, setSessionLayout, syncComposerStatusDisplay};` });
  });
  await page.goto('/');
  await page.locator('button[data-session-id="session_browser_fixture"]').click();
  await expect(page.locator('#prompt-input')).toBeVisible();
});

test('running uploads steer with files; slash commands and rejected steer preserve drafts', async ({ page }) => {
  await page.route('**/api/sessions/session_browser_fixture/attachments', route => route.fulfill({ status: 201, json: {
    items: [{ id: 'live-file', kind: 'file', fileName: 'notes.txt', mimeType: 'text/plain', localPath: '/state/notes.txt', storage: 'state', sizeBytes: 5 }],
  } }));
  const requests = [];
  let reject = false;
  await page.route('**/api/sessions/session_browser_fixture/turns', route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    return route.fulfill(reject ? { status: 409, json: { error: 'active_turn_not_steerable' } } : { status: 202, json: {
      submission: { id: body.submissionId, sessionId: 'session_browser_fixture', turnId: 'turn_browser_active', status: 'submitted' },
    } });
  });
  await expect(page.locator('#attach-button')).toBeEnabled();
  await page.locator('#attachment-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') });
  await expect(page.locator('.attachment-status')).toHaveText('Saved');
  await expect(page.locator('#visible-stop-button')).toBeVisible();
  await expect(page.locator('.chat-header-actions #visible-stop-button')).toHaveCount(0);
  await page.locator('#prompt-input').fill('/help');
  await page.locator('#send-button').click();
  await expect(page.locator('.composer-error')).toHaveText('Wait for the current turn to finish before running slash commands.');
  await expect(page.locator('#prompt-input')).toHaveValue('/help');
  expect(requests).toHaveLength(0);
  await page.locator('#prompt-input').fill('Read these notes');
  reject = true;
  await page.locator('#send-button').click();
  await expect(page.locator('#prompt-input')).toHaveValue('Read these notes');
  await expect(page.locator('.attachment-chip')).toContainText('notes.txt');
  await expect(page.locator('.composer-error')).toHaveText('The current turn cannot be steered right now. Your draft is preserved.');
  await expect(page.locator('#visible-stop-button')).toBeVisible();
  await expect(page.locator('.queued-messages')).toHaveCount(0);
  reject = false;
  await page.locator('#send-button').click();
  await expect(page.locator('#prompt-input')).toHaveValue('');
  expect(requests).toHaveLength(2);
  expect(requests[1].attachmentIds).toEqual(['live-file']);
  expect(requests[1].attachments[0].localPath).toBe('/state/notes.txt');
  await expect(page.locator('#timeline')).toContainText('Read these notes');
});

test('composer picker persists selections, reports errors, and the full session drawer remains intact', async ({ page }, info) => {
  let offline = true;
  const writes = [];
  await page.route('**/api/sessions/session_browser_fixture/settings', route => {
    const settings = route.request().postDataJSON();
    writes.push(settings);
    return route.fulfill(offline ? { status: 503, json: { message: 'Offline' } } : { json: {
      session: { id: 'session_browser_fixture', cwd: '/Users/test/yanshan_quant', settings },
    } });
  });
  const isDesktop = info.project.name.startsWith('desktop');
  let effort = '';
  if (isDesktop) {
    const pill = page.locator('#composer-model-button');
    await pill.click();
    const picker = page.getByRole('dialog', { name: 'Model and thinking effort', exact: true });
    await expect(picker).toBeVisible();
    await expect(page.locator('#composer-model-select')).toBeFocused();
    const efforts = await page.locator('#composer-reasoning-select option').evaluateAll(nodes => nodes.map(node => node.value).filter(Boolean));
    effort = efforts.find(value => value !== 'ultra');
    expect(effort).toBeTruthy();
    await page.locator('#composer-reasoning-select').selectOption(effort);
    await expect(picker).toContainText('Settings were not saved. Retry.');
    offline = false;
    await picker.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(picker).toContainText('Settings saved');
    expect(writes.at(-1).reasoningEffort).toBe(effort);
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await expect(pill).toBeFocused();
  }
  await page.locator('#settings-toggle').click();
  const drawer = page.locator('.settings-drawer');
  await expect(drawer).toBeVisible();
  for (const id of ['share-session-button', 'refresh-session-button', 'rename-session-button', 'stop-button', 'model-select', 'reasoning-select']) await expect(drawer.locator(`#${id}`)).toBeVisible();
  for (const attr of ['data-session-favorite-id', 'data-session-archive-request-id', 'data-mode="default"', 'data-mode="plan"', 'data-permission-preset="read-only"', 'data-permission-preset="default"', 'data-permission-preset="full-access"']) await expect(drawer.locator(`[${attr}]`)).toBeVisible();
  if (isDesktop) {
    await expect(drawer.locator('#reasoning-select')).toHaveValue(effort);
  } else {
    const efforts = await drawer.locator('#reasoning-select option').evaluateAll(nodes => nodes.map(node => node.value).filter(Boolean));
    effort = efforts.find(value => value !== 'ultra');
    await drawer.locator('#reasoning-select').selectOption(effort);
    await expect(drawer).toContainText('Settings were not saved. Retry.');
    offline = false;
    await drawer.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(drawer).toContainText('Settings saved');
    expect(writes.at(-1).reasoningEffort).toBe(effort);
  }
});

test('five themes and console retain reachable composer controls and stable status nodes', async ({ page }, info) => {
  const isDesktop = info.project.name.startsWith('desktop');
  const expectedIds = isDesktop
    ? ['attach-button', 'composer-refresh-button', 'visible-stop-button', 'send-button', 'composer-model-button']
    : ['attach-button', 'visible-stop-button'];
  for (const layout of ['current', 'console']) for (const theme of ['default', 'fresh-light', 'terminal', 'dark-gold', 'oled-black']) {
    await page.evaluate(({ layout, theme }) => {
      const ui = globalThis.__upgrade;
      ui.setSessionLayout(layout); ui.applyTheme(theme); ui.render();
    }, { layout, theme });
    for (const id of expectedIds) {
      const control = page.locator(`#${id}`);
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual((await page.viewportSize()).width + 1);
      if (info.project.name.startsWith('mobile')) expect(box.height).toBeGreaterThanOrEqual(44);
    }
    if (!isDesktop && layout === 'current') {
      const composerHeight = (await page.locator('#composer-form').boundingBox()).height;
      expect(composerHeight).toBeLessThanOrEqual(64);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual((await page.viewportSize()).width);
  }
  expect(await page.evaluate(() => {
    const ui = globalThis.__upgrade, original = document.querySelector('.composer-status');
    ui.syncComposerStatusDisplay();
    ui.state.draftStorageFailed = true;
    ui.syncComposerStatusDisplay();
    return original === document.querySelector('.composer-status');
  })).toBe(true);
  await page.screenshot({ path: info.outputPath('composer-controls.png') });
});
