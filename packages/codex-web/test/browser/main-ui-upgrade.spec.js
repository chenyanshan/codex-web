import { test, expect } from '@playwright/test';
import { expectRunningStop } from './helpers/turn-controls.js';

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'main-upgrade-fixture');
    localStorage.setItem('codexWebLanguage', 'en');
  });
  await page.route('**/app.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__upgrade = {state, render, applyTheme, setSessionLayout, syncComposerStatusDisplay, syncReadingControls};` });
  });
  await page.goto('/');
  await page.locator('button[data-session-id="session_browser_fixture"]').click();
  await expect(page.locator('#prompt-input')).toBeVisible();
});

test('desktop Stop follows the running turn beside More without moving the draft or menu', async ({ page }, info) => {
  test.skip(info.project.use.isMobile);
  // Finish the fixture's initial status read and event replay before simulating another turn.
  await expect(page.locator('#timeline .approval-card')).toBeVisible();
  const prompt = page.locator('#prompt-input');
  const more = page.locator('#settings-toggle');
  const stop = page.locator('#visible-stop-button');
  await expectRunningStop(page);
  await prompt.fill('Continue checking');
  const before = await more.boundingBox();
  const editor = await prompt.boundingBox();
  const changeTurn = turnId => page.evaluate(turnId => {
    const ui = globalThis.__upgrade;
    ui.state.pendingTurn = Boolean(turnId);
    ui.state.turnId = turnId;
    ui.syncComposerStatusDisplay();
  }, turnId);
  await stop.focus();
  await page.keyboard.press('Tab');
  await expect(more).toBeFocused();
  await stop.focus();
  await changeTurn(null);
  await expect(stop).toBeHidden();
  await expect(more).toBeFocused();
  expect(await more.boundingBox()).toEqual(before);
  await prompt.focus();
  await changeTurn('next-desktop-turn');
  await expectRunningStop(page);
  await expect(prompt).toBeFocused();
  await expect(prompt).toHaveValue('Continue checking');
  expect(await prompt.boundingBox()).toEqual(editor);
  const calls = [];
  await page.route('**/api/turns/*/interrupt', route => {
    calls.push(new URL(route.request().url()).pathname);
    return route.fulfill({ json: { ok: true } });
  });
  await stop.click();
  await expect.poll(() => calls).toEqual(['/api/turns/next-desktop-turn/interrupt']);
  await expect(prompt).toHaveValue('Continue checking');
});

test('mobile keeps Send in place and only offers Stop inside the session menu', async ({ page }, info) => {
  test.skip(!info.project.use.isMobile);
  const prompt = page.locator('#prompt-input');
  const send = page.locator('#send-button');
  const stop = page.locator('.settings-drawer #stop-button');
  let interrupts = 0;
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/turns/turn_browser_active/interrupt', async route => {
    interrupts++;
    expect(route.request().method()).toBe('POST');
    await held;
    return route.fulfill({ json: { ok: true } });
  });
  for (const layout of ['current', 'console']) {
    await page.evaluate(layout => globalThis.__upgrade.setSessionLayout(layout), layout);
    await expect(prompt).toBeEditable();
    await expect(send).toBeVisible();
    await expect(send).toHaveAccessibleName('Send');
    await expect(page.locator('#visible-stop-button, #stop-button')).toHaveCount(0);
    const before = await prompt.boundingBox();
    await send.tap();
    await prompt.fill('继续');
    await expect(send).toBeVisible();
    await expect(prompt).toBeFocused();
    expect((await prompt.boundingBox()).width).toBe(before.width);
    expect((await send.boundingBox()).width).toBeGreaterThanOrEqual(44);
    await expectRunningStop(page);
    await expect(prompt).toHaveValue('继续');
    await prompt.fill('  ');
    await expect(send).toBeVisible();
    await expect(page.locator('#visible-stop-button, #stop-button')).toHaveCount(0);
    await prompt.fill('');
  }
  expect(interrupts).toBe(0);
  const draft = '继续检查\n'.repeat(6);
  await prompt.fill(draft);
  await page.locator('#composer-expand-button').tap();
  await expect(page.locator('#composer-form')).toHaveClass(/is-expanded/);
  await page.locator('#settings-toggle').tap();
  await expect(stop).toBeInViewport();
  await stop.tap();
  await expect(stop).toBeDisabled();
  await expect(stop).toHaveAttribute('aria-busy', 'true');
  await page.locator('#settings-drawer-close').tap();
  await page.locator('#settings-toggle').tap();
  await expect(stop).toBeDisabled();
  await expect.poll(() => interrupts).toBe(1);
  release();
  await expect(stop).toBeEnabled();
  await expect(prompt).toHaveValue(draft);
  expect(interrupts).toBe(1);
});

test('the open mobile menu follows turn changes without replacing the draft or sending a stale interrupt', async ({ page }, info) => {
  test.skip(!info.project.use.isMobile);
  await expect(page.locator('#timeline .approval-card')).toBeVisible();
  const stop = page.locator('.settings-drawer #stop-button');
  await page.locator('#prompt-input').fill('Keep the draft');
  await page.locator('#settings-toggle').tap();
  await expect(stop).toBeInViewport();
  await stop.focus();
  const changeTurn = turnId => page.evaluate(turnId => {
    const ui = globalThis.__upgrade;
    ui.state.pendingTurn = Boolean(turnId);
    ui.state.turnId = turnId;
    ui.syncComposerStatusDisplay();
  }, turnId);
  await changeTurn(null);
  await expect(stop).toHaveCount(0);
  await expect(page.locator('.settings-stop-row')).toContainText('Current session is idle');
  await expect(page.locator('#settings-drawer-close')).toBeFocused();
  await changeTurn('replacement');
  await expect(stop).toBeEnabled();
  await expect(page.locator('.settings-stop-row')).toContainText('Current session is running');
  const calls = [];
  await page.route('**/api/turns/*/interrupt', route => {
    calls.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 503, json: { message: 'Try again' } });
  });
  await stop.tap();
  await expect.poll(() => calls).toEqual(['/api/turns/replacement/interrupt']);
  await expect(page.locator('.composer-error')).toContainText('Try again');
  await expect(stop).toBeEnabled();
  await expect(page.locator('#prompt-input')).toHaveValue('Keep the draft');
  await page.evaluate(() => {
    document.querySelector('#settings-drawer-close').click();
    document.querySelector('#prompt-input').focus();
    return new Promise(resolve => requestAnimationFrame(() => resolve()));
  });
  await expect(page.locator('#prompt-input')).toBeFocused();
});

async function attachNotes(page) {
  await page.route('**/api/sessions/session_browser_fixture/attachments', route => route.fulfill({ status: 201, json: {
    items: [{ id: 'live-file', kind: 'file', fileName: 'notes.txt', mimeType: 'text/plain', localPath: '/state/notes.txt', storage: 'state', sizeBytes: 5 }],
  } }));
  await expect(page.locator('#attach-button')).toBeEnabled();
  await page.locator('#attachment-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') });
  await expect(page.locator('.attachment-status')).toHaveText('Saved');
}

test('mobile session menu stays reachable above an expanded draft with attachments and newer messages', async ({ page }, info) => {
  test.skip(!info.project.use.isMobile);
  await attachNotes(page);
  const draft = 'Continue reviewing the file\n'.repeat(10);
  for (const layout of ['current', 'console']) {
    await page.evaluate(layout => {
      const ui = globalThis.__upgrade;
      ui.setSessionLayout(layout);
      ui.state.currentSession.timelineHasNewer = true;
      ui.syncReadingControls();
    }, layout);
    await page.locator('#prompt-input').fill(draft);
    await page.locator('#composer-expand-button').tap();
    await expect(page.locator('#composer-form')).toHaveClass(/is-expanded/);
    await expect(page.locator('#prompt-input')).toBeFocused();
    const latest = page.locator('#timeline-jump-latest');
    await expect(latest).toBeVisible();
    await expect.poll(() => latest.evaluate(el => {
      const arrow = el.getBoundingClientRect();
      return arrow.top >= document.querySelector('.chat-topbar').getBoundingClientRect().bottom
        && arrow.bottom <= document.querySelector('.composer-wrap').getBoundingClientRect().top;
    })).toBe(true);
    await expect(page.locator('.attachment-chip')).toBeInViewport({ ratio: 1 });
    const collapse = await page.locator('#composer-expand-button').boundingBox();
    expect((await page.locator('#prompt-input').boundingBox()).y).toBeGreaterThanOrEqual(collapse.y + collapse.height);
    await page.locator('#settings-toggle').tap();
    await expect(page.locator('#stop-button')).toBeInViewport({ ratio: 1 });
    await page.locator('#settings-drawer-close').tap();
    await expect(page.locator('#prompt-input')).toHaveValue(draft);
    await expect(page.locator('.attachment-chip')).toContainText('notes.txt');
  }
});

test('running uploads steer with files; slash commands and rejected steer preserve drafts', async ({ page }) => {
  const requests = [];
  let reject = false;
  await page.route('**/api/sessions/session_browser_fixture/turns', route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    return route.fulfill(reject ? { status: 409, json: { error: 'active_turn_not_steerable' } } : { status: 202, json: {
      submission: { id: body.submissionId, sessionId: 'session_browser_fixture', turnId: 'turn_browser_active', status: 'submitted' },
    } });
  });
  await attachNotes(page);
  await expectRunningStop(page);
  await expect(page.locator('#composer-form .composer-trailing-controls #send-button')).toBeVisible();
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
  await expectRunningStop(page);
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
    : ['attach-button', 'send-button'];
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
    await expectRunningStop(page);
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
