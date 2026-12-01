import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const sessionId = 'session_browser_history';
const otherSessionId = 'session_browser_idle';
const messageId = 'cached_long_answer';
const previewText = 'The saved snippet ends here.\n\n```sh\nprintf preview\n';
const fullText = 'The saved snippet ends here.\n\n```sh\nprintf preview\nprintf whole_message\n```\n\nFull message verified.';
const responseItem = {
  id: 'canonical_answer', kind: 'message', role: 'assistant', meta: 'final', text: fullText,
  timeline: { id: 'canonical_answer', generation: 'preview_generation', revision: 1, position: 2, version: 1, aliases: [messageId] },
};

async function openPreviewFixture(page, readMessage) {
  const preview = { ...responseItem, id: messageId, contentPreview: true, text: previewText };
  const rows = [
    { id: 'earlier_message', kind: 'message', role: 'user', text: 'Earlier question\n'.repeat(28) },
    preview,
    { id: 'later_message', kind: 'message', role: 'user', text: 'Later question\n'.repeat(32) },
  ];
  await page.addInitScript(({ sessionId, otherSessionId, rows, preview }) => {
    localStorage.setItem('codexWebToken', 'message-preview-fixture');
    localStorage.setItem('codexWebLanguage', 'en');
    localStorage.setItem('codexWebTimelineCache', JSON.stringify({ version: 3, entries: [
      { sessionId, timeline: rows, history: rows, historyComplete: false, checkpointComplete: false, batches: [], approvals: [] },
      { sessionId: otherSessionId, timeline: [{ ...preview, text: 'Other session saved preview.' }], history: [], historyComplete: false, checkpointComplete: false, batches: [], approvals: [] },
    ] }));
  }, { sessionId, otherSessionId, rows, preview });
  await page.route(new RegExp(`/api/sessions/(?:${sessionId}|${otherSessionId})/timeline(?:\\?|$)`, 'u'), route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('limit') === '1') return readMessage(route, url);
    return route.fulfill({ status: 503, json: { error: 'fixture_history_temporarily_unavailable' } });
  });
  await page.goto('/');
  await selectSession(page, sessionId);
}

async function selectSession(page, id) {
  const card = page.locator(`button[data-session-id="${id}"]`);
  if (!await card.isVisible() && await page.locator('#back-to-list-button').isVisible()) await page.locator('#back-to-list-button').click();
  await card.click();
}

function messageCard(page) {
  return page.locator(`[data-timeline-id="${messageId}"]`);
}

function fixtureMessageResponse() {
  return { session: { id: sessionId }, anchorFound: true, items: [responseItem] };
}

test('a saved message stays readable through failure and offline retry, then expands in place', async ({ page }) => {
  let reads = 0;
  await openPreviewFixture(page, (route, url) => {
    expect(url.searchParams.getAll('anchor')).toEqual(['canonical_answer', messageId]);
    reads++;
    return reads === 1
      ? route.fulfill({ status: 503, json: { error: 'fixture_full_read_failed' } })
      : route.fulfill({ json: fixtureMessageResponse() });
  });
  const card = messageCard(page);
  await expect(card.getByText('Saved message preview')).toBeVisible();
  await expect(page.locator('.history-load-error')).toContainText('History could not be synchronized. Cached messages are shown.');
  const draft = page.locator('#prompt-input');
  await draft.fill('Keep this draft across the preview action');
  const earlier = page.locator('[data-timeline-id="earlier_message"]');
  const earlierElement = await earlier.elementHandle();
  await card.getByRole('button', { name: 'Load full message' }).click();
  await expect(card.getByText('Could not load the full message.')).toBeVisible();
  await expect(card.getByText('printf preview')).toBeVisible();
  await expect(card.getByText('Saved message preview')).toBeVisible();

  await page.context().setOffline(true);
  await card.getByRole('button', { name: 'Retry loading full message' }).click();
  await expect(card.getByText('Full message unavailable offline.')).toBeVisible();
  expect(reads).toBe(1);

  await page.context().setOffline(false);
  const fullButton = card.getByRole('button', { name: 'Load full message' });
  await fullButton.scrollIntoViewIfNeeded();
  const offset = () => card.evaluate(node => node.getBoundingClientRect().top - node.closest('#timeline').getBoundingClientRect().top);
  const originalOffset = await offset();
  await fullButton.click();
  await expect(card.getByText('Full message verified.')).toBeVisible();
  await expect(card.getByText('Saved message preview')).toHaveCount(0);
  await expect(draft).toHaveValue('Keep this draft across the preview action');
  await expect.poll(offset).toBeCloseTo(originalOffset, 0);
  expect(await earlier.evaluate((node, previous) => node === previous, earlierElement)).toBe(true);
  await earlierElement.dispose();
  expect(reads).toBe(2);
});

test('a delayed full read cannot change another session with the same preview id', async ({ page }) => {
  let release;
  let finish;
  const gate = new Promise(resolve => { release = resolve; });
  const finished = new Promise(resolve => { finish = resolve; });
  let reads = 0;
  await openPreviewFixture(page, async route => {
    reads++;
    await gate;
    try { await route.fulfill({ json: fixtureMessageResponse() }); } catch { /* Navigation can abort the read. */ }
    finally { finish(); }
  });
  try {
    await messageCard(page).getByRole('button', { name: 'Load full message' }).click();
    await expect.poll(() => reads).toBe(1);
    await selectSession(page, otherSessionId);
    await expect(messageCard(page).getByText('Other session saved preview.')).toBeVisible();
    await page.locator('#prompt-input').fill('Draft in the other session');
    release();
    await finished;
    await expect(page.locator('#timeline')).not.toContainText('Full message verified.');
    await expect(messageCard(page).getByRole('button', { name: 'Load full message' })).toBeEnabled();
    await expect(page.locator('#prompt-input')).toHaveValue('Draft in the other session');
    await selectSession(page, sessionId);
    await expect(messageCard(page).getByText('Saved message preview')).toBeVisible();
    await expect(messageCard(page)).not.toContainText('Full message verified.');
  } finally { release(); }
});

test('revoked full-read access removes the cached preview and persists the draft', async ({ page }) => {
  await openPreviewFixture(page, route => route.fulfill({ status: 403, json: { error: 'forbidden' } }));
  await page.locator('#prompt-input').fill('Draft before the access change');
  await messageCard(page).getByRole('button', { name: 'Load full message' }).click();
  await expect(messageCard(page)).toHaveCount(0);
  const persisted = await page.evaluate(id => ({
    cachedIds: JSON.parse(localStorage.getItem('codexWebTimelineCache') || '{"entries":[]}').entries.map(item => item.sessionId),
    draft: Object.keys(localStorage).filter(key => key.startsWith('codexWebPromptDrafts:'))
      .map(key => JSON.parse(localStorage.getItem(key)))
      .some(drafts => drafts[id]?.text === 'Draft before the access change' || drafts[id]?.prompt === 'Draft before the access change'),
  }), sessionId);
  expect(persisted.cachedIds).not.toContain(sessionId);
  expect(persisted.draft).toBe(true);
});
