import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import type { TimelineIdentity } from '../src/canonical_timeline.js';
import { paginateSessionTimeline } from '../src/session_timeline_page.js';

const source = await readFile(new URL('../public/session-history-window.js', import.meta.url), 'utf8');
type Direction = 'before' | 'after';
type Item = { id: string; text: string; timeline?: TimelineIdentity };
type Page = { items: Item[]; nextBefore: string | null; nextAfter: string | null; generation?: string; resetRequired?: boolean; anchorFound?: boolean };
type Snapshot = Omit<Page, 'items' | 'generation'> & { items: readonly Item[]; generation: string | null; pageCount: number; textBytes: number; overBudget: boolean };
type Window = {
  replace: (page: Page) => boolean;
  extend: (page: Page, request: { direction: Direction; cursor: string | null; anchors?: string[] }) => boolean;
  snapshot: () => Snapshot;
  reset: () => void;
};

function createWindow(options?: { maxPages?: number; maxTextBytes?: number }): Window {
  const context = vm.createContext({});
  vm.runInContext(source, context);
  return context.CodexWebSessionHistoryWindow.createWindow(options);
}

function timelineFixture({ count = 20, limit = 2, legacy = false, text = (index: number) => `message ${index}` } = {}) {
  const all: Item[] = Array.from({ length: count }, (_, index) => ({
    id: `item_${index}`,
    text: text(index),
    // Sparse positions also exercise a visibility-filtered canonical timeline.
    ...(!legacy ? { timeline: { id: `canonical_${index}`, position: index * 3 + 1, version: 1,
      revision: 1, generation: 'first', aliases: [`native_${index}`] } } : {}),
  }));
  function read(query: Record<string, string> = {}, generation = 'first'): Page {
    const url = new URL('http://fixture/timeline');
    url.search = new URLSearchParams({ limit: String(limit), ...query }).toString();
    const page = paginateSessionTimeline(all, url, items => items, {
      sessionId: 'one', scope: 'user:workspace', checkpoint: { generation, revision: 1 },
    });
    return { ...page, items: page.items as Item[], generation: page.timelineCheckpoint?.generation };
  }
  return { all, read };
}

function step(window: Window, read: ReturnType<typeof timelineFixture>['read'], direction: Direction, anchors?: string[]) {
  const { nextBefore, nextAfter } = window.snapshot();
  const cursor = direction === 'before' ? nextBefore : nextAfter;
  assert.ok(cursor);
  const page = read({ [direction]: cursor });
  assert.equal(window.extend(page, { direction, cursor, anchors }), true);
  return page;
}

function ids(items: readonly Item[]) {
  return Array.from(items, item => item.id);
}

test('walks the full canonical timeline in both directions with a bounded page count', () => {
  const { all, read } = timelineFixture({ count: 625, limit: 25 });
  const window = createWindow();
  const latest = read();
  assert.equal(window.replace(latest), true);

  function traverse(direction: Direction) {
    const visited = new Set(ids(window.snapshot().items));
    for (let fetches = 0; direction === 'before' ? window.snapshot().nextBefore : window.snapshot().nextAfter; fetches++) {
      assert.ok(fetches < 25);
      const page = step(window, read, direction);
      for (const item of page.items) visited.add(item.id);
      const snapshot = window.snapshot();
      const start = all.indexOf(snapshot.items[0]);
      assert.deepEqual(ids(snapshot.items), ids(all.slice(start, start + snapshot.items.length)));
      assert.ok(snapshot.pageCount <= 6);
      assert.equal(snapshot.overBudget, false);
      assert.equal(window.snapshot(), snapshot);
    }
    assert.deepEqual([...visited].sort(), ids(all).sort());
  }

  traverse('before');
  assert.equal(window.snapshot().items[0], all[0]);
  assert.match(window.snapshot().nextAfter!, /^tl1\./);
  traverse('after');
  assert.equal(window.snapshot().items.at(-1), latest.items.at(-1));
  assert.match(window.snapshot().nextBefore!, /^tl1\./);
});

test('evicts entire pages for the text budget and can refetch them by the surviving opaque cursor', () => {
  const { read } = timelineFixture({ text: index => index % 2 ? 'ab' : '世界😀' });
  const window = createWindow({ maxPages: 6, maxTextBytes: 20 });
  const latest = read();
  window.replace(latest);
  const older = step(window, read, 'before');
  assert.deepEqual(ids(window.snapshot().items), ids(older.items));
  assert.equal(window.snapshot().pageCount, 1);
  assert.equal(window.snapshot().textBytes, 12);
  assert.deepEqual(ids(step(window, read, 'after').items), ids(latest.items));
  assert.deepEqual(ids(window.snapshot().items), ids(latest.items));
  assert.equal(window.snapshot().overBudget, false);
});

test('retains an oversized current and anchored page without shortening any text', () => {
  const longText = '超'.repeat(4 * 1024 * 1024 + 1);
  const { all, read } = timelineFixture({ count: 6, limit: 1, text: index => index === 5 ? longText : `message ${index}` });
  const window = createWindow();
  window.replace(read());
  assert.equal(window.snapshot().overBudget, true);
  assert.equal(window.snapshot().textBytes, longText.length * 2);
  assert.equal(window.snapshot().items[0].text, longText);
  step(window, read, 'before', ['unknown', 'native_5']);
  assert.equal(window.snapshot().pageCount, 2);
  assert.equal(window.snapshot().items.at(-1), all[5]);
  assert.equal(window.snapshot().overBudget, true);

  step(window, read, 'before', ['canonical_4']);
  assert.deepEqual(ids(window.snapshot().items), ['item_3', 'item_4']);
  assert.equal(window.snapshot().overBudget, false);
  assert.equal(step(window, read, 'after', ['item_4']).items[0].text, longText);
  assert.deepEqual(ids(window.snapshot().items), ['item_4', 'item_5']);
  assert.equal(window.snapshot().overBudget, true);
});

test('leaves a distant reading anchor intact when an edge attachment cannot fit', () => {
  const { read } = timelineFixture({ count: 20, limit: 2 });
  const window = createWindow({ maxPages: 2 });
  window.replace(read());
  step(window, read, 'before');
  const reading = window.snapshot();
  const cursor = reading.nextBefore!;
  const page = read({ before: cursor });
  assert.equal(window.extend(page, { direction: 'before', cursor, anchors: ['native_18'] }), false);
  assert.equal(window.snapshot(), reading);
  assert.equal(window.extend(page, { direction: 'before', cursor, anchors: ['native_16'] }), true);
  assert.equal(window.snapshot().pageCount, 2);
  assert.deepEqual(ids(window.snapshot().items), ['item_14', 'item_15', 'item_16', 'item_17']);
});

test('requires a matching boundary and generation, and never joins a deep anchor to an unrelated latest page', () => {
  const { read } = timelineFixture({ count: 50, limit: 5 });
  const window = createWindow();
  assert.equal(window.replace(read({ anchor: 'native_20' })), true);
  const deep = window.snapshot();
  const latest = read();
  assert.equal(window.extend(latest, { direction: 'after', cursor: null }), false);
  assert.equal(window.extend(latest, { direction: 'after', cursor: deep.nextBefore }), false);
  assert.equal(window.replace(read({ anchor: 'unknown' })), false);

  const cursor = deep.nextAfter!;
  const reset = read({ after: cursor }, 'second');
  assert.equal(reset.resetRequired, true);
  assert.equal(window.extend(reset, { direction: 'after', cursor }), false);
  assert.equal(window.extend({ ...read({ after: cursor }), generation: 'second' }, { direction: 'after', cursor }), false);
  assert.equal(window.extend({ ...read({ after: cursor }), nextAfter: cursor }, { direction: 'after', cursor }), false);
  assert.equal(window.snapshot(), deep);

  const restored = read({ anchor: 'native_20' }, 'second');
  assert.equal(window.replace(restored), true);
  assert.equal(window.snapshot().generation, 'second');
  assert.deepEqual(ids(window.snapshot().items), ids(restored.items));
  assert.equal(window.replace(latest), true);
  assert.deepEqual(ids(window.snapshot().items), ids(latest.items));
  assert.equal(window.snapshot().nextAfter, null);
  window.reset();
  assert.equal(window.extend(restored, { direction: 'after', cursor }), false);
  assert.equal(window.snapshot().items.length, 0);
  assert.equal(window.snapshot().pageCount, 0);
});

test('retains legacy pages when their only refetch boundary is an index', () => {
  const { read } = timelineFixture({ legacy: true });
  const window = createWindow({ maxPages: 1 });
  const latest = read();
  window.replace(latest);
  const older = step(window, read, 'before');
  assert.match(older.nextAfter!, /^\d+$/);
  assert.deepEqual(ids(window.snapshot().items), ids([...older.items, ...latest.items]));
  assert.equal(window.snapshot().overBudget, true);
});

test('owns the page and snapshot arrays while sharing unchanged message records', () => {
  const { read } = timelineFixture();
  const window = createWindow();
  const latest = read();
  const last = latest.items.at(-1);
  window.replace(latest);
  const firstSnapshot = window.snapshot();
  latest.items.pop();
  assert.equal(firstSnapshot.items.at(-1), last);
  step(window, read, 'before');
  assert.notEqual(window.snapshot(), firstSnapshot);
  assert.equal(window.snapshot().items.at(-1), last);
  assert.equal(firstSnapshot.items.at(-1), last);
});
