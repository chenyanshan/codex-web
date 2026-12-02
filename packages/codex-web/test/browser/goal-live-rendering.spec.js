import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('goal instructions stay single while empty reasoning and status updates arrive', async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  const sessionId = 'session_browser_history', turnId = 'goal-live-turn', generation = 'goal-generation';
  const goalText = 'Research the training communities\n' + 'Keep all source evidence and community rules.\n'.repeat(58);
  const row = (id, text, role, position) => ({ id, kind: 'message', role, text,
    label: role === 'system' ? '/goal' : role === 'user' ? 'You' : 'Assistant', meta: role === 'system' ? 'set' : 'command',
    timeline: { id, generation, position, version: 1, revision: 1, aliases: [] } });
  const items = [row('goal-prompt', `/goal ${goalText}`, 'user', 1), row('goal-confirmation', `Goal set: ${goalText}`, 'system', 2)];
  const session = { id: sessionId, title: 'Goal rendering', cwd: '/fixture', settings: {}, timelineCheckpoint: { generation, revision: 1 } };
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'goal-fixture');
    localStorage.setItem('codexWebLanguage', 'zh-CN');
  });
  await page.route('**/app.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__goalRendering = { state, applyTurnEvent, render, refreshChatDynamicUi, handleCommandResult };` });
  });
  await page.route(new RegExp(`/api/sessions/${sessionId}/(?:status|timeline)(?:\\?|$)`, 'u'), route => route.fulfill({ json:
    new URL(route.request().url()).pathname.endsWith('/status') ? { session } : { session, items, timelineCheckpoint: session.timelineCheckpoint } }));
  await page.goto('/');
  await page.locator(`button[data-session-id="${sessionId}"]`).click();
  await expect(page.locator('#timeline .goal-message')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => globalThis.__goalRendering.state.sessionStatusPending)).toBe(false);
  await page.locator('#prompt-input').fill('Keep this unsent draft');
  const duplicates = await page.evaluate(async ({ turnId, generation }) => {
    const { state, applyTurnEvent, render } = globalThis.__goalRendering;
    state.turnId = turnId;
    state.pendingTurn = true;
    const duplicates = [];
    for (let i = 0; i < 60; i++) {
      const itemId = `reasoning-${i}`;
      for (const eventType of ['started', 'completed']) {
        applyTurnEvent({ type: 'assistant.delta', turnId, itemId, phase: 'reasoning_summary', eventType, text: '',
          timeline: { id: itemId, generation, position: i + 3, version: eventType === 'started' ? 1 : 2, revision: i * 2 + 2, aliases: [] },
          timelineCheckpoint: { generation, revision: i * 2 + 2 } }, null);
        render();
        await new Promise(requestAnimationFrame);
        const count = document.querySelectorAll('#timeline .goal-message').length;
        if (count !== 1) duplicates.push({ i, eventType, count });
      }
    }
    return duplicates;
  }, { turnId, generation });
  expect(duplicates).toEqual([]);
  await expect(page.locator('#timeline .message-card.user')).toHaveCount(1);
  await expect(page.locator('#prompt-input')).toHaveValue('Keep this unsent draft');
  await page.screenshot({ path: info.outputPath('goal-live.png'), animations: 'disabled' });
});

test('replayed compact goal acknowledgements replace their own confirmation', async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
  await page.addInitScript(() => { localStorage.setItem('codexWebToken', 'goal-fixture'); });
  await page.route('**/app.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__commandReceipt = { state, handleCommandResult };` });
  });
  await page.goto('/');
  await page.locator('button[data-session-id="session_browser_history"]').click();
  await page.evaluate(async () => {
    const { handleCommandResult } = globalThis.__commandReceipt;
    const receipt = { type: 'command', turnId: 'goal-turn', command: { name: 'goal', action: 'set', message: 'Goal set: Retain source evidence' } };
    for (let i = 0; i < 40; i++) {
      handleCommandResult(receipt, 'accepted-goal-submission');
      await new Promise(resolve => setTimeout(resolve, 2));
    }
    handleCommandResult({ ...receipt, turnId: 'second-goal-turn' }, 'second-goal-submission');
  });
  await expect(page.locator('#timeline .goal-message').filter({ hasText: 'Retain source evidence' })).toHaveCount(2);
});
