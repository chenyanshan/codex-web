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
      stringify(value: { sessionId: string }) {
        encoded.push(value.sessionId);
        return JSON.stringify(value);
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
