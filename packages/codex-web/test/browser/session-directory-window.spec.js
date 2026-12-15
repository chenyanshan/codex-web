import fs from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { paginateSessionList } from '../../src/session_list_page.ts';

test.use({ serviceWorkers: 'block' });

const rowId = (number) => `directory-${number}`;
const sessionCount = 173;
const rowSelector = 'button[data-session-id]';

async function openDirectory(page) {
  const fixture = {
    rows: Array.from({ length: sessionCount }, (_item, index) => ({
      id: rowId(index + 1), projectId: 'project_browser_fixture', cwd: '/Users/test/yanshan_quant',
      title: `工程会话 ${index + 1}`, firstUserInput: `验证分页和恢复的会话 ${index + 1}`,
      listOrderAt: 1_790_000_000_000 - index * 60_000, updatedAt: 1_790_000_000_000 - index * 60_000,
      settings: {},
    })),
    reads: [],
    revision: 'grants-before',
    pause: null,
    invalid: false,
  };
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'browser-fixture-token');
    localStorage.setItem('codexWebLanguage', 'zh-CN');
  });
  await page.route('**/app.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__directoryTest = { state, refreshSessionsList };` });
  });
  await page.route(/\/api\/sessions(?:\?|$)/, async route => {
    const query = new URL(route.request().url()).searchParams;
    fixture.reads.push({ width: Number(query.get('limit') || 30), window: query.has('window'), cursor: query.has('cursor'), anchor: query.get('anchor') });
    const wait = fixture.pause;
    fixture.pause = null;
    if (wait) await wait;
    if (fixture.invalid) {
      fixture.invalid = false;
      return route.fulfill({ status: 400, json: { error: 'invalid_cursor' } });
    }
    const page = paginateSessionList(fixture.rows, {
      scope: 'all', principalId: 'browser-fixture', windowCursor: query.get('window'), cursor: query.get('cursor'),
      limit: query.get('limit'), anchorId: query.get('anchor'), anchorOffset: query.get('anchorOffset'),
    });
    return route.fulfill({ json: { ...page, accessRevision: fixture.revision, totalCount: fixture.rows.length, projectCounts: [] } });
  });
  await page.route(/\/api\/sessions\/directory-\d+(?:\/status|\/timeline)?(?:\?|$)/, async route => {
    const { pathname } = new URL(route.request().url());
    const session = fixture.rows.find(row => row.id === pathname.split('/')[3]);
    if (!session) return route.fulfill({ status: 404, json: { error: 'session_not_found' } });
    const items = [
      { id: 'asked', kind: 'message', role: 'user', turnId: 'finished', label: 'You', meta: 'history', text: 'Question' },
      { id: 'newest', kind: 'message', role: 'assistant', turnId: 'finished', label: 'Assistant', meta: 'final', text: 'Newest response', phase: 'final_answer' },
    ];
    return route.fulfill({ json: pathname.endsWith('/status') ? { session, turnSnapshot: null }
      : pathname.endsWith('/timeline') ? { session, items, hasMore: false, nextBefore: null }
        : { session: { ...session, timeline: items, timelineComplete: true, thread: { turns: [] } } } });
  });
  await page.goto('/');
  await expect(page.locator(`.session-list ${rowSelector}`)).toHaveCount(30);
  await expect(page.locator('.session-list')).toHaveAttribute('aria-busy', 'false');
  return fixture;
}

function list(page) { return page.locator('.session-list'); }

async function ids(page) {
  return list(page).locator(rowSelector).evaluateAll((buttons) => buttons.map(button => button.dataset.sessionId));
}

async function expectRange(page, first, last) {
  await expect(list(page).locator(rowSelector).first()).toHaveAttribute('data-session-id', rowId(first));
  await expect(list(page).locator(rowSelector).last()).toHaveAttribute('data-session-id', rowId(last));
  await expect(list(page)).toHaveAttribute('aria-busy', 'false');
}

async function older(page, first, last) {
  await page.locator('#load-more-sessions-button').click();
  await expectRange(page, first, last);
}

async function moveToOldRange(page) {
  await older(page, 1, 60);
  await older(page, 1, 90);
  await older(page, 31, 120);
}

async function readAt(page, id) {
  return list(page).evaluate((element, id) => {
    const row = [...element.querySelectorAll('button[data-session-id]')].find(button => button.dataset.sessionId === id);
    const bounds = element.getBoundingClientRect();
    element.scrollTop += row.getBoundingClientRect().top - bounds.top - 1;
    return row.getBoundingClientRect().top - element.getBoundingClientRect().top;
  }, id);
}

async function expectPosition(page, id, offset) {
  await expect.poll(() => list(page).evaluate((element, { id, offset }) => {
    const row = [...element.querySelectorAll('button[data-session-id]')].find(button => button.dataset.sessionId === id);
    return row ? Math.abs(row.getBoundingClientRect().top - element.getBoundingClientRect().top - offset) : 1000;
  }, { id, offset })).toBeLessThanOrEqual(2);
}

test('directory reaches all rows, retrieves evicted newer rows and returns focus at the head', async ({ page }, info) => {
  const fixture = await openDirectory(page);
  const seen = new Set(await ids(page));
  const maximums = { DOM: 30, scopes: 30, persisted: 30 };
  for (const [first, last] of [[1, 60], [1, 90], [31, 120], [61, 150], [84, 173]]) {
    const requests = fixture.reads.length;
    await older(page, first, last);
    expect(fixture.reads.length - requests).toBe(1);
    const visible = await ids(page);
    visible.forEach(id => seen.add(id));
    maximums.DOM = Math.max(maximums.DOM, visible.length);
    const [scopeMax, cacheMax] = await page.evaluate(() => {
      const app = globalThis.__directoryTest.state.sessionsByScope;
      const cache = JSON.parse(localStorage.getItem('codexWebSessionsCache')).scopes;
      return [Math.max(...Object.values(app).map(rows => rows.length)), Math.max(...Object.values(cache).map(rows => rows.length))];
    });
    maximums.scopes = Math.max(maximums.scopes, scopeMax);
    maximums.persisted = Math.max(maximums.persisted, cacheMax);
  }
  expect(seen.size).toBe(sessionCount);
  expect(maximums).toEqual({ DOM: 90, scopes: 90, persisted: 90 });
  await expect(page.locator('#load-more-sessions-button')).toHaveCount(0);

  await list(page).evaluate(element => { element.scrollTop = 0; });
  const navigation = page.locator('.session-list-pagination-newer');
  await expect(navigation).toBeVisible();
  const controls = await navigation.locator('button').evaluateAll(buttons => buttons.map(button => {
    const rect = button.getBoundingClientRect();
    return { height: rect.height, left: rect.left, right: rect.right, viewport: innerWidth };
  }));
  expect(controls).toHaveLength(2);
  expect(controls.every(control => control.height >= 44 && control.left >= 0 && control.right <= control.viewport)).toBe(true);
  await page.screenshot({ path: info.outputPath('bounded-directory.png'), animations: 'disabled' });

  for (const [first, last] of [[54, 143], [24, 113], [1, 90]]) {
    const requests = fixture.reads.length;
    await page.locator('#load-newer-sessions-button').focus();
    await page.keyboard.press('Enter');
    await expectRange(page, first, last);
    expect(fixture.reads.length - requests).toBe(1);
  }
  await expect(page.locator('#load-newer-sessions-button')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.matches('.session-list button[data-session-id]'))).toBe(true);
  await older(page, 31, 120);
  await page.locator('#load-latest-sessions-button').click();
  await expectRange(page, 1, 30);
  await expect.poll(() => list(page).evaluate(element => element.scrollTop)).toBe(0);
  await fs.writeFile(info.outputPath('measurements.json'), JSON.stringify({ traversed: seen.size, maximums, reads: fixture.reads }, null, 2));
});

test('scrolling away from a pending boundary wins and a refresh removes revoked rows', async ({ page }, info) => {
  const fixture = await openDirectory(page);
  await older(page, 1, 60);
  await older(page, 1, 90);
  for (const number of [12, 1]) {
    let release;
    fixture.pause = new Promise(resolve => { release = resolve; });
    const before = fixture.reads.length;
    await page.locator('#load-more-sessions-button').click();
    await expect.poll(() => fixture.reads.length).toBe(before + 1);
    const offset = number === 1 ? await list(page).evaluate(element => {
      element.scrollTop = 0;
      return element.querySelector('button[data-session-id]').getBoundingClientRect().top - element.getBoundingClientRect().top;
    }) : await readAt(page, rowId(number));
    release();
    await expectRange(page, 1, 90);
    await expectPosition(page, rowId(number), offset);
    expect(fixture.reads.length - before).toBe(2);
    expect(fixture.reads.at(-1).anchor).toBe(rowId(number));
  }

  await older(page, 31, 120);
  const anchorOffset = await readAt(page, rowId(54));
  fixture.rows = fixture.rows.filter(row => row.id !== rowId(112));
  fixture.revision = 'grants-after';
  const refreshBefore = fixture.reads.length;
  await page.evaluate(() => globalThis.__directoryTest.refreshSessionsList());
  expect(fixture.reads.length - refreshBefore).toBe(1);
  await expect(list(page).locator(`[data-session-id="${rowId(112)}"]`)).toHaveCount(0);
  await expectPosition(page, rowId(54), anchorOffset);
  const read = fixture.reads.at(-1);
  // The preceding row may still have a pixel in the viewport.
  expect([rowId(53), rowId(54)]).toContain(read.anchor);

  fixture.rows = fixture.rows.filter(row => row.id !== read.anchor);
  fixture.revision = 'grants-after-anchor';
  await page.evaluate(() => globalThis.__directoryTest.refreshSessionsList());
  await expect(page.locator('.session-list-position-note')).toContainText('原位置暂不可用，已显示当前范围。');
  await expect(list(page).locator(`[data-session-id="${read.anchor}"]`)).toHaveCount(0);
  await list(page).evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: info.outputPath('removed-anchor.png'), animations: 'disabled' });
});

test('an invalid newer cursor leaves the window readable until an explicit retry', async ({ page }, info) => {
  const fixture = await openDirectory(page);
  await moveToOldRange(page);
  const before = await ids(page);
  fixture.invalid = true;
  const earlierReads = fixture.reads.length;
  await page.locator('#load-newer-sessions-button').click();
  await expect(page.locator('#retry-sessions-newer-button')).toBeFocused();
  await expect(page.locator('.session-list-error')).toContainText('会话列表位置已变化。');
  expect(fixture.reads.length - earlierReads).toBe(1);
  expect(await ids(page)).toEqual(before);
  await page.screenshot({ path: info.outputPath('cursor-retry.png'), animations: 'disabled' });

  await page.keyboard.press('Enter');
  await expect(page.locator('#retry-sessions-newer-button')).toHaveCount(0);
  expect(fixture.reads.at(-1)).toMatchObject({ window: true, anchor: rowId(31) });
  await expectRange(page, 31, 120);
  const offset = await readAt(page, rowId(54));
  const target = await list(page).locator(`[data-session-id="${rowId(54)}"]`).boundingBox();
  expect(target).toBeTruthy();
  await page.mouse.click(target.x + target.width / 2, target.y + target.height / 2);
  await expect(page.locator('#timeline')).toContainText('Newest response');
  if (info.project.name.startsWith('mobile') || info.project.name === 'desktop-portrait') {
    await expect(list(page)).toBeHidden();
    await page.locator('#back-to-list-button').click();
  }
  await expect(list(page)).toBeVisible();
  await expectPosition(page, rowId(54), offset);
  await page.locator('#load-latest-sessions-button').click();
  await expectRange(page, 1, 30);
  if (info.project.name === 'desktop') {
    await expect(page.locator('#timeline')).toContainText('Newest response');
    expect(await page.evaluate(() => globalThis.__directoryTest.state.sessionId)).toBe(rowId(54));
  }
});
