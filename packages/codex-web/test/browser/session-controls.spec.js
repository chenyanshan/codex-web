import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('compact running header and circular latest control remain usable with long metadata', async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait', 'mobile-compact'].includes(info.project.name));
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => { localStorage.setItem('codexWebToken', 'browser-controls-token'); localStorage.setItem('codexWebLanguage', 'en'); });
  const id = 'session_browser_history', turnId = 'controls_turn';
  const session = { id, title: 'Review session rendering, navigation and weak-network recovery across every layout',
    cwd: '/Users/test/workspaces/a-very-long-production-project-directory-name',
    goal: { objective: 'Verify that the session remains readable throughout the running goal', status: 'active' },
    activeTurnId: turnId, activityState: 'running', turnStartedAt: Date.now() - 38000, lastBusinessActivityAt: Date.now() - 5000,
    settings: {},
  };
  const items = Array.from({ length: 12 }, (_, i) => ({ id: `controls_${i}`, kind: 'message', role: i % 2 ? 'assistant' : 'user',
    turnId, meta: i % 2 ? 'commentary' : 'history', text: `Review step ${i}\n\n${'Keep the current reading position during network and layout updates.\n\n'.repeat(5)}` }));
  await page.route(new RegExp(`/api/sessions/${id}(?:[/?]|$)`), route => {
    const url = new URL(route.request().url());
    return route.fulfill({ json: url.pathname.endsWith('/status') ? { session } : url.pathname.endsWith('/timeline')
      ? { session, items, hasMore: false } : { session: { ...session, timeline: items, timelineComplete: true } } });
  });
  await page.route(`**/api/turns/${turnId}/events*`, route => route.fulfill({ contentType: 'text/event-stream', body: ': waiting\n\n' }));
  let interrupts = 0;
  await page.route(`**/api/turns/${turnId}/interrupt`, route => { interrupts++; expect(route.request().method()).toBe('POST'); return route.fulfill({ json: { ok: true } }); });
  await page.goto('/'); await page.locator(`[data-session-id="${id}"]`).click();
  await expect(page.locator('#timeline')).toContainText('Review step 11');
  const mobile = info.project.use.isMobile;
  const stop = page.getByRole('button', { name: mobile ? 'Stop current turn' : 'Stop', exact: true });
  const primary = mobile ? page.locator('#send-button') : stop;
  await expect(primary).toBeVisible();
  await expect(primary.locator('svg')).toBeVisible();
  if (mobile) await expect(page.locator('#visible-stop-button, #stop-button')).toHaveCount(0);
  await page.locator('#timeline').evaluate(el => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')); });
  const latest = page.getByRole('button', { name: 'Back to latest', exact: true });
  await expect(latest).toBeVisible();
  await expect(latest).toHaveCSS('border-radius', '50%');
  expect(await latest.textContent()).toBe('');
  for (const width of info.project.name === 'desktop' ? [1440, 980] : [info.project.use.viewport.width]) {
    await page.setViewportSize({ width, height: info.project.use.viewport.height });
    const header = await page.locator('.chat-topbar').boundingBox(), actions = await page.locator('.chat-header-actions').boundingBox();
    const title = await page.locator('.chat-title-stack').boundingBox(), arrow = await latest.boundingBox();
    const composer = await page.locator('.composer-wrap').boundingBox();
    expect(header.height).toBeLessThanOrEqual(60);
    expect(title.x + title.width).toBeLessThanOrEqual(actions.x);
    expect(arrow.width).toBe(44); expect(arrow.height).toBe(44);
    expect(arrow.y + arrow.height).toBeLessThanOrEqual(composer.y);
    if (mobile) expect((await primary.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `docs/audits/2026-09-25-session-polish-evidence/session-controls-${info.project.name}-${width}.png` });
  }
  await latest.focus(); await page.keyboard.press('Enter');
  await expect.poll(() => page.locator('#timeline').evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(2);
  await expect(latest).toBeHidden();
  if (mobile) {
    await page.locator('#settings-toggle').tap();
    await expect(stop).toBeInViewport();
    expect((await stop.boundingBox()).height).toBeGreaterThanOrEqual(44);
  }
  await expect(stop).toBeVisible();
  expect(await stop.textContent()).toBe('Stop');
  await stop.focus(); await page.keyboard.press('Enter');
  await expect.poll(() => interrupts).toBe(1);
  expect(errors).toEqual([]);
});

test('pending Stop stays with the requested turn when a different session opens', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'browser-stop-navigation');
    localStorage.setItem('codexWebLanguage', 'en');
  });
  let finish;
  const held = new Promise(resolve => { finish = resolve; });
  let requests = 0;
  const interrupt = '/api/turns/turn_browser_active/interrupt';
  await page.route(`**${interrupt}`, async route => {
    requests++;
    if (requests === 1) {
      await held;
      return route.fulfill({ status: 503, json: { message: 'Previous turn interruption failed' } });
    }
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/');
  const running = page.locator('button[data-session-id="session_browser_fixture"]');
  const idle = page.locator('button[data-session-id="session_browser_idle"]');
  await running.click();
  const stop = page.locator('#visible-stop-button');
  await stop.click();
  await expect(stop).toBeDisabled();
  await expect(stop).toHaveAttribute('aria-busy', 'true');
  await expect.poll(() => requests).toBe(1);

  await idle.click();
  await expect(page.locator('.chat-title-stack')).toContainText('Idle quality gate fixture');
  await expect(stop).toBeHidden();
  const response = page.waitForResponse(result => result.url().endsWith(interrupt));
  finish();
  expect((await response).status()).toBe(503);
  await expect(page.locator('.composer-error')).toHaveCount(0);
  await expect(page.locator('.composer-status')).not.toContainText('HTTP 503');

  await running.click();
  await expect(stop).toBeEnabled();
  await stop.click();
  await expect.poll(() => requests).toBe(2);
  await expect(page.locator('.composer-error')).toHaveCount(0);
});
