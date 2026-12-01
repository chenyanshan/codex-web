import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { ProviderThreadSummary } from '@codex-mobile-web-app/codex-native-api';
import { CanonicalTimelineStore } from '../src/canonical_timeline.js';
import { CodexWebRuntime, type CodexWebRuntimeClient } from '../src/runtime.js';

function historyThread(threadId = 'history', length = 5): ProviderThreadSummary {
  return {
    threadId, cwd: '/project', title: 'Original title', updatedAt: 1, preview: 'Original preview',
    runtimeStatus: { type: 'idle', activeFlags: [] },
    turns: [{
      id: 'completed', status: 'completed', error: null,
      items: Array.from({ length }, (_, index) => ({
        id: `native-${index}`, type: 'agentMessage', role: 'assistant', phase: 'final_answer',
        text: `Message ${index}`, raw: { content: [{ text: `Message ${index}` }] },
      })),
    }],
  };
}

function client(readThread: CodexWebRuntimeClient['readThread'], patch: Partial<CodexWebRuntimeClient> = {}): CodexWebRuntimeClient {
  return {
    readThread, listModels: async () => [], readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'new', cwd: '/project', title: null }),
    writeConfigValue: async () => {}, startTurn: async () => { throw new Error('Unexpected turn'); },
    interruptTurn: async () => {}, respondToApproval: async () => {}, ...patch,
  };
}

test('repeated and coalesced reads reuse a complete projection without listing canonical messages', async (t) => {
  const list = t.mock.method(CanonicalTimelineStore.prototype, 'list');
  const source = historyThread('history', 800);
  for (const index of [0, 750]) {
    const item = source.turns![0]!.items[index]!;
    Object.assign(item, { type: 'userMessage', role: 'user', phase: null });
  }
  let fullReads = 0;
  const runtime = new CodexWebRuntime({ client: client(async (_id, includeTurns) => {
    if (includeTurns) fullReads += 1;
    return includeTurns ? source : { ...source, turns: [] };
  }) });
  t.after(() => runtime.stop());

  const [first, second] = await Promise.all([runtime.readSessionTimeline('history'), runtime.readSessionTimeline('history')]);
  assert.ok(first && second);
  assert.notStrictEqual(first, second);
  assert.strictEqual(first.timeline, second.timeline);
  assert.strictEqual(first.thread.turns, second.thread.turns);
  assert.notStrictEqual(first.thread.turns, source.turns);
  assert.equal(first.timeline.length, 800);

  first.thread.title = 'Caller title';
  first.thread.runtimeStatus!.activeFlags.push('caller flag');
  first.settings.metadata!.caller = true;
  first.timelineCheckpoint!.revision = -1;
  assert.equal(second.thread.title, 'Original title');
  assert.deepEqual(second.thread.runtimeStatus!.activeFlags, []);
  assert.equal(second.settings.metadata!.caller, undefined);
  assert.ok(second.timelineCheckpoint!.revision > 0);
  assert.throws(() => first.timeline.pop(), TypeError);
  assert.throws(() => { first.timeline[0]!.text = 'changed by caller'; }, TypeError);
  assert.throws(() => first.timeline[0]!.timeline!.aliases.push('foreign'), TypeError);
  const rawContent = first.thread.turns![0]!.items[0]!.raw!.content as { text: string }[];
  assert.throws(() => { rawContent[0]!.text = 'changed by caller'; }, TypeError);

  for (let index = 0; index < 8; index += 1) {
    const cached = await runtime.readSessionTimeline('history');
    assert.strictEqual(cached?.timeline, second.timeline);
    assert.strictEqual(cached?.thread.turns, second.thread.turns);
    assert.equal(cached?.timeline.at(-1)?.text, 'Message 799');
    assert.equal(cached?.firstUserInput, 'Message 0');
    assert.equal(cached?.lastUserInput, 'Message 750');
  }
  assert.equal(fullReads, 1);
  assert.equal(list.mock.callCount(), 0);
  assert.deepEqual(runtime.diagnostics().history, {
    historyBuilds: 1, historyHits: 8, historyOverlays: 0, historySubscriberRejections: 0, retainedSessions: 1,
    coldReads: { active: 0, queued: 0, rejected: 0 },
  });
});

test('live revisions update aliases once and preserve native history beyond the persistence tail', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'runtime-history-projection-'));
  const canonicalPath = join(directory, 'timeline.sqlite');
  const list = t.mock.method(CanonicalTimelineStore.prototype, 'list');
  const source = historyThread();
  let fullReads = 0;
  const runtime = new CodexWebRuntime({ canonicalTimelinePath: canonicalPath, canonicalTimelineMaxEntriesPerSession: 2,
    client: client(async (_id, includeTurns) => {
      if (includeTurns) fullReads += 1;
      return includeTurns ? source : { ...source, turns: [] };
    }),
  });
  const store = new CanonicalTimelineStore({ path: canonicalPath, maxEntriesPerSession: 2 });
  t.after(async () => {
    store.close();
    await runtime.stop();
    rmSync(directory, { recursive: true, force: true });
  });

  const first = (await runtime.readSessionTimeline('history'))!;
  const previous = store.projectionState('history')!;
  const live = store.upsert('history', { ...first.timeline.at(-1)!, id: 'live-alias', text: 'Updated live' });
  const refreshed = (await runtime.readSessionTimeline('history'))!;
  assert.equal(refreshed.timeline.length, 5);
  assert.strictEqual(refreshed.timeline[0], first.timeline[0]);
  assert.equal(first.timeline.at(-1)?.text, 'Message 4');
  assert.equal(refreshed.timeline.at(-1)?.text, 'Updated live');
  assert.equal(refreshed.timeline.at(-1)?.id, live.id);
  assert.ok(refreshed.timeline.at(-1)?.timeline?.aliases.includes('live-alias'));
  assert.equal(refreshed.timelineCheckpoint!.generation, previous.generation);
  assert.ok(refreshed.timelineCheckpoint!.revision > previous.revision);
  assert.strictEqual((await runtime.readSessionTimeline('history'))?.timeline, refreshed.timeline);
  assert.equal(list.mock.callCount(), 1);
  assert.equal(fullReads, 1);

  source.turns![0]!.items[0]!.text = 'Corrected outside the retention tail';
  store.reconcile('history', first.timeline.map((item, i) => i === 0
    ? { ...item, text: 'Corrected outside the retention tail' }
    : item));
  const changed = store.projectionState('history')!;
  assert.equal(changed.generation, refreshed.timelineCheckpoint!.generation);
  assert.notEqual(changed.historyDigest, previous.historyDigest);
  const corrected = (await runtime.readSessionTimeline('history'))!;
  assert.equal(corrected.timeline[0]?.text, 'Corrected outside the retention tail');
  assert.equal(corrected.timeline.length, 5);
  assert.equal(fullReads, 2);
  assert.equal(list.mock.callCount(), 1);

  source.turns![0]!.items.shift();
  store.delete('history');
  assert.equal(store.projectionState('history'), undefined);
  const rebuilt = (await runtime.readSessionTimeline('history'))!;
  assert.notEqual(rebuilt.timelineCheckpoint!.generation, corrected.timelineCheckpoint!.generation);
  assert.equal(rebuilt.timeline.length, 4);
  assert.equal(rebuilt.timeline[0]?.text, 'Message 1');
  assert.equal(fullReads, 3);
});

test('warm reads still revalidate provider metadata during sustained access', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let source = historyThread();
  const calls: boolean[] = [];
  const runtime = new CodexWebRuntime({ client: client(async (_id, includeTurns) => {
    calls.push(Boolean(includeTurns));
    return includeTurns ? source : { ...source, turns: [] };
  }) });
  t.after(() => runtime.stop());

  const first = (await runtime.readSessionTimeline('history'))!;
  source = { ...source, title: 'Renamed externally' };
  for (let index = 0; index < 2; index += 1) {
    t.mock.timers.tick(2_000);
    assert.equal((await runtime.readSessionTimeline('history'))?.title, 'Original title');
  }
  t.mock.timers.tick(2_000);
  const renamed = (await runtime.readSessionTimeline('history'))!;
  assert.equal(renamed.title, 'Renamed externally');
  assert.equal(renamed.thread.title, 'Renamed externally');
  assert.strictEqual(renamed.timeline, first.timeline);
  assert.deepEqual(calls, [false, true, false]);

  source = historyThread();
  source.updatedAt = 2;
  source.turns![0]!.items[0]!.text = 'New provider snapshot';
  t.mock.timers.tick(6_000);
  const updated = (await runtime.readSessionTimeline('history'))!;
  assert.equal(updated.timeline[0]?.text, 'New provider snapshot');
  assert.deepEqual(calls, [false, true, false, false, true]);
});

test('overlapping provider reads cannot republish older visibility data with the same checkpoint', async (t) => {
  let source = historyThread();
  const readingGoal = Promise.withResolvers<void>();
  const releaseGoal = Promise.withResolvers<void>();
  let goalReads = 0;
  let fullReads = 0;
  const runtime = new CodexWebRuntime({ client: client(async (_id, includeTurns) => {
    if (includeTurns) fullReads += 1;
    return includeTurns ? source : { ...source, turns: [] };
  }, {
    getThreadGoal: async () => {
      if (++goalReads === 1) {
        readingGoal.resolve();
        await releaseGoal.promise;
      }
      return null;
    },
  }) });
  t.after(async () => { releaseGoal.resolve(); await runtime.stop(); });

  const inFlight = runtime.readSessionTimeline('history');
  await readingGoal.promise;
  const checkpoint = runtime.getTimelineCheckpoint('history');
  source = structuredClone(source);
  source.turns![0]!.items[0]!.type = 'agentToolOutput';
  const external = (await runtime.readSession('history'))!;
  assert.deepEqual(external.timelineCheckpoint, checkpoint);
  releaseGoal.resolve();
  assert.equal((await inFlight)?.thread.turns![0]?.items[0]?.type, 'agentMessage');

  const current = (await runtime.readSessionTimeline('history'))!;
  assert.equal(current.thread.turns![0]?.items[0]?.type, 'agentToolOutput');
  assert.strictEqual((await runtime.readSessionTimeline('history'))?.timeline, current.timeline);
  assert.equal(fullReads, 3);
});

test('the projection cache retains at most 32 sessions', async (t) => {
  let fullReads = 0;
  const runtime = new CodexWebRuntime({ client: client(async (id, includeTurns) => {
    if (includeTurns) fullReads += 1;
    return historyThread(id, 1);
  }) });
  t.after(() => runtime.stop());

  for (let index = 0; index < 33; index += 1) await runtime.readSessionTimeline(`thread-${index}`);
  assert.equal(fullReads, 33);
  assert.equal((runtime.diagnostics().history as { retainedSessions: number }).retainedSessions, 32);
  await runtime.readSessionTimeline('thread-32');
  assert.equal(fullReads, 33);
  await runtime.readSessionTimeline('thread-0');
  assert.equal(fullReads, 34);
});

test('a new event epoch cannot join a previous history read', async (t) => {
  let source = historyThread();
  const readingGoal = Promise.withResolvers<void>();
  const releaseGoal = Promise.withResolvers<void>();
  let goalReads = 0;
  const runtime = new CodexWebRuntime({ client: client(async (_id, includeTurns) => includeTurns ? source : { ...source, turns: [] }, {
    getThreadGoal: async () => {
      if (++goalReads === 1) {
        readingGoal.resolve();
        await releaseGoal.promise;
      }
      return null;
    },
  }) });
  t.after(async () => { releaseGoal.resolve(); await runtime.stop(); });

  const oldRead = runtime.readSessionTimeline('history');
  const discarded = assert.rejects(oldRead, /runtime changed while reading session history/u);
  await readingGoal.promise;
  runtime.eventBus.resetEpoch();
  source = structuredClone(source);
  source.turns![0]!.items[0]!.text = 'New epoch';
  const current = (await runtime.readSessionTimeline('history'))!;
  assert.equal(current.timeline[0]?.text, 'New epoch');
  releaseGoal.resolve();
  await discarded;
  assert.strictEqual((await runtime.readSessionTimeline('history'))?.timeline, current.timeline);
  assert.equal(goalReads, 2);
});
