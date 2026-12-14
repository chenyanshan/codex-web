import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../public/timeline-model.js', import.meta.url), 'utf8');

function fixture() {
  const encoded: string[] = [];
  const context = vm.createContext({
    Map,
    JSON: {
      stringify(value: { sessionId: string }, replacer?: (key: string, value: unknown) => unknown) {
        if (value.sessionId) encoded.push(value.sessionId);
        return JSON.stringify(value, replacer);
      },
    },
    CodexWebTimelineReconciliation: { transientDuplicate: () => false },
  });
  vm.runInContext(source, context);
  const model = context.CodexWebTimelineModel.createModel({
    MAX_TIMELINE_CACHE_ITEMS: 80,
    MAX_TIMELINE_CACHE_MAP_ITEMS: 24,
    MAX_TIMELINE_ITEM_TEXT: 12000,
    MAX_TIMELINE_SUMMARY_TEXT: 4000,
    MAX_TIMELINE_SUMMARY_ARRAY_ITEMS: 24,
    MAX_TIMELINE_SUMMARY_OBJECT_KEYS: 32,
    MAX_TIMELINE_SUMMARY_DEPTH: 4,
    normalizeStreamCursor: (cursor: unknown) => cursor,
  });
  return { model, encoded };
}

test('timeline cache bounds retained serialization and ties it to the owning map', () => {
  const { model, encoded } = fixture();
  const large = Array.from({ length: 45 }, (_, index) => ({ id: `id_${index}`, text: 'a'.repeat(12000) }));
  const cache = new Map([
    ['large', { timeline: large }],
    ['small', { timeline: [{ id: 'small', text: 'still available' }] }],
  ]);
  const first = model.serializeTimelineCache(cache, 3);
  assert.deepEqual(encoded, ['large', 'small']);
  assert.equal(JSON.parse(first).entries[0].timeline[44].text.length, 12000);
  encoded.length = 0;
  assert.equal(model.serializeTimelineCache(cache, 3), first);
  assert.deepEqual(encoded, ['large']);
  encoded.length = 0;
  assert.equal(model.serializeTimelineCache(new Map(cache), 3), first);
  assert.deepEqual(encoded, ['large', 'small']);
});

test('timeline cache work snapshots respond to a content revision even when the map stays the same', () => {
  const { model } = fixture();
  const work = new Map([['batch', { status: 'running', text: 'x'.repeat(5000) }]]);
  const first = model.takeWorkCacheSnapshot(work, 1);
  assert.equal(first.get('batch').text.length, 4000);
  assert.equal(model.takeWorkCacheSnapshot(work, 1), first);
  work.set('batch', { status: 'completed', text: 'finished' });
  const next = model.takeWorkCacheSnapshot(work, 2);
  assert.equal(first.get('batch').status, 'running');
  assert.equal(next.get('batch').status, 'completed');
  assert.notEqual(next, first);
});

test('unmarked clipped v3 messages recover as previews without a complete stream cursor', () => {
  const { model } = fixture();
  const text = `${'x'.repeat(12000)}...`;
  const timeline = [{ id: 'legacy', kind: 'message', role: 'assistant', meta: 'final', text }];
  const { value } = model.deserializeTimelineCacheEntry({ sessionId: 'legacy', timeline, history: timeline,
    historyComplete: true, checkpointComplete: true, streamCursor: { turnId: 'turn', sequence: 5 } });
  assert.equal(value.timeline[0].contentPreview, true);
  assert.equal(value.timeline[0].text, text);
  assert.equal(value.historyComplete, false);
  assert.equal(value.checkpointComplete, false);
  assert.equal(value.streamCursor, undefined);
});

test('timeline cache bounds work records before publishing loaded v3 entries', () => {
  const { model } = fixture();
  const batches = Array.from({ length: 30 }, (_, index) => [`batch_${index}`, { summary: 'x'.repeat(4100) }]);
  const { value } = model.deserializeTimelineCacheEntry({ sessionId: 'loaded', timeline: [], history: [], batches });
  assert.equal(value.batches.size, 24);
  assert.equal(value.batches.has('batch_0'), false);
  assert.equal(value.batches.get('batch_29').summary.length, 4000);
});

test('oversized entries retain bounded record memoization, and work-only writes reuse unchanged message arrays', () => {
  const { model } = fixture();
  let inspected = 0;
  const large = Array.from({ length: 45 }, (_, index) => ({ id: `large_${index}`, get text() { inspected++; return 'x'.repeat(12000); } }));
  const cache = new Map<string, any>([['large', { timeline: large, history: large }]]);
  const first = model.serializeTimelineCache(cache, 3);
  inspected = 0;
  assert.equal(model.serializeTimelineCache(cache, 3), first);
  assert.ok(inspected < 5, `large entries should reuse their bounded prefix, inspected ${inspected} records`);
  let smallReads = 0;
  const timeline = [{ id: 'small', get text() { smallReads++; return 'preserved'; } }];
  const small = new Map<string, any>([['small', { timeline, history: timeline }]]);
  model.serializeTimelineCache(small, 3);
  smallReads = 0;
  small.set('small', { ...small.get('small'), batches: new Map([['b', { status: 'completed' }]]), approvals: new Map([['a', { resolved: true }]]) });
  const output = JSON.parse(model.serializeTimelineCache(small, 3)).entries[0];
  assert.equal(smallReads, 0);
  assert.equal(output.timeline[0].text, 'preserved');
  assert.equal(output.history[0].text, 'preserved');
  assert.equal(output.batches[0][1].status, 'completed');
  assert.equal(output.approvals[0][1].resolved, true);
  small.set('small', { ...small.get('small'), timeline: [{ id: 'small', text: 'changed' }] });
  assert.equal(JSON.parse(model.serializeTimelineCache(small, 3)).entries[0].timeline[0].text, 'changed');
});

test('canonical matching preserves forward preference and fallback for repeated and out-of-order text', () => {
  const sandbox = vm.createContext({});
  vm.runInContext(source, sandbox);
  const model = sandbox.CodexWebTimelineModel.createModel({
    sessionTurns: session => session.turns, restrictedFinalAssistantItemsForTurn: () => [],
    timelineRoleForThreadItem: item => item.role, normalizeAssistantProjectionPhase: () => '',
    assistantTimelineEntryId: (turn, item) => `${turn}:${item}`, assistantProjectionMeta: () => 'history',
  });
  const texts = ['same', 'other', 'same', 'tail'];
  const session = { turns: texts.map((text, index) => ({ id: `turn_${index}`, items: [{ role: 'user', text }] })) };
  const entries = ['other', 'same', 'same', 'missing', 'tail', 'same'].map((text, index) => ({ id: `stored_${index}`, kind: 'message', role: 'user', text }));
  const result = model.canonicalizeStoredTimelineEntries(entries, session);
  assert.deepEqual(Array.from(result, item => item.turnId), ['turn_1', 'turn_2', 'turn_0', undefined, 'turn_3', undefined]);
  assert.equal(result[3], entries[3]);
  assert.equal(result[5], entries[5]);
  let scanned = 0;
  vm.runInContext(`const findIndex = Array.prototype.findIndex; Array.prototype.findIndex = function (fn) { globalThis.scanned = (globalThis.scanned || 0) + this.length; return findIndex.call(this, fn); };`, sandbox);
  const many = Array.from({ length: 2000 }, (_, index) => ({ kind: 'message', role: 'user', text: `text_${index}` }));
  const matched = model.canonicalizeStoredTimelineEntries(many, { turns: many.map((item, index) => ({ id: `turn_${index}`, items: [item] })) });
  scanned = sandbox.scanned || 0;
  assert.equal(matched[1999].turnId, 'turn_1999');
  assert.equal(scanned, 0, 'matching must not repeatedly scan the candidate array');
});

test('incremental streaming snapshots reuse unchanged cloned items and avoid full-text dedup keys on canonical rows', () => {
  const stringifiedIds: string[] = [];
  const context = vm.createContext({
    Map,
    JSON: {
      stringify(value: any, replacer?: (key: string, value: unknown) => unknown) {
        if (value && typeof value === 'object' && typeof value.id === 'string') stringifiedIds.push(value.id);
        return JSON.stringify(value, replacer);
      },
    },
    CodexWebTimelineReconciliation: {
      preferVersion: (_prev: unknown, next: unknown) => next,
      transientDuplicate: () => false,
    },
  });
  vm.runInContext(source, context);
  const model = context.CodexWebTimelineModel.createModel({
    MAX_TIMELINE_CACHE_ITEMS: 80,
    MAX_TIMELINE_CACHE_MAP_ITEMS: 24,
    MAX_TIMELINE_ITEM_TEXT: 12000,
    MAX_TIMELINE_SUMMARY_TEXT: 4000,
    MAX_TIMELINE_SUMMARY_ARRAY_ITEMS: 24,
    MAX_TIMELINE_SUMMARY_OBJECT_KEYS: 32,
    MAX_TIMELINE_SUMMARY_DEPTH: 4,
    normalizeStreamCursor: (cursor: unknown) => cursor,
    isTurnInterruptTimeoutMessage: () => false,
  });
  const items = Array.from({ length: 40 }, (_, index) => ({
    id: `msg_${index}`,
    kind: 'message',
    role: 'assistant',
    meta: 'final',
    text: `content_${index}`,
    timeline: { id: `canon_${index}`, generation: 'g1', position: index, version: 1 },
  }));
  const cache = new Map();
  const snap1 = model.takeTimelineCacheSnapshot(items, 1);
  cache.set('s1', { timeline: snap1.timeline, history: snap1.timeline });
  model.serializeTimelineCache(cache, 3);
  stringifiedIds.length = 0;

  // Update only the last streaming message; the 39 unchanged items must reuse fragments.
  const nextItems = [...items.slice(0, -1), { ...items[39], text: 'content_39_updated', streaming: true }];
  const snap2 = model.takeTimelineCacheSnapshot(nextItems, 2);
  cache.set('s1', { timeline: snap2.timeline, history: snap2.timeline });
  const serialized = JSON.parse(model.serializeTimelineCache(cache, 3));
  assert.equal(serialized.entries[0].timeline[39].text, 'content_39_updated');
  assert.deepEqual(stringifiedIds, ['msg_39'], `expected only changed item to stringify, got ${stringifiedIds.length} items`);

  let textReads = 0;
  const canonicalWithGetter = [{
    id: 'canon_getter',
    kind: 'message',
    role: 'assistant',
    meta: 'final',
    timeline: { id: 'canon_getter', generation: 'g1', position: 0, version: 1 },
    get text() { textReads++; return 'huge'; },
  }];
  model.dedupeTimelineProjectionEntries(canonicalWithGetter, { shareRecords: true });
  assert.equal(textReads, 0, 'canonical deduplication must not read full message text');
});

test('pruneWorkMaps bounds oversized completed batches even inside a single protected active turn', () => {
  const { model } = fixture();
  const batches = new Map();
  const approvals = new Map();
  for (let index = 0; index < 150; index++) {
    batches.set(`b_${index}`, {
      batchId: `b_${index}`,
      turnId: 'live',
      status: 'completed',
      summary: { output: 'x'.repeat(40_000) },
    });
    approvals.set(`a_${index}`, { turnId: 'live', resolved: true });
  }
  batches.set('b_running', { batchId: 'b_running', turnId: 'live', status: 'running', summary: { output: 'active' } });
  approvals.set('a_pending', { turnId: 'live', resolved: false });

  const removed = model.pruneWorkMaps(batches, approvals, new Set(['live']), new Set());
  assert.ok(removed && removed.size > 0);
  assert.ok(batches.size <= 120, `expected <= 120 batches, got ${batches.size}`);
  const retainedBytes = [...batches.values()].reduce((sum, batch) => sum + (batch.summary?.output?.length || 0) * 2, 0);
  assert.ok(retainedBytes <= 4 * 1024 * 1024, `expected <= 4 MiB retained work, got ${retainedBytes}`);
  assert.ok(batches.has('b_running'), 'running batch must survive');
  assert.ok(approvals.size <= 120 && approvals.has('a_pending'), 'resolved approvals bounded while pending survives');
});
