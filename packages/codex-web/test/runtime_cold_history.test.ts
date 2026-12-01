import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import type { ProviderThreadGoal, ProviderThreadSummary } from '@codex-mobile-web-app/codex-native-api';
import { COLD_HISTORY_QUEUE_TIMEOUT_MS } from '../src/cold_history_admission.js';
import { loadServiceConfig } from '../src/config.js';
import { CodexWebRuntime, type CodexWebRuntimeClient } from '../src/runtime.js';
import { createCodexWebServer } from '../src/server.js';
import type { CodexWebSessionTimelineStore } from '../src/session_timeline_store.js';

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const busy = { statusCode: 503, code: 'session_history_busy', retryable: true };
const invalidated = { statusCode: 503, code: 'session_history_runtime_changed', retryable: true };
const aborted = { name: 'AbortError' };
type Deferred<T> = ReturnType<typeof Promise.withResolvers<T>>;

function fixture(t: TestContext, options: { timelineStore?: CodexWebSessionTimelineStore; warm?: string } = {}) {
  const full: string[] = [], metadata: string[] = [], goals: string[] = [];
  const pending = new Map<string, Deferred<ProviderThreadSummary>>();
  const goalGates = new Map<string, Deferred<ProviderThreadGoal | null>>();
  let peak = 0;
  const thread = (id: string): ProviderThreadSummary => ({
    threadId: id, cwd: '/fixture', title: 'Fixture', updatedAt: 1,
    runtimeStatus: { type: 'idle', activeFlags: [] },
    turns: [{ id: `${id}-turn`, status: 'completed', error: null, items: [0, 1, 2].map(index => ({
      id: `${id}-${index}`, type: 'agentMessage', role: 'assistant', phase: 'final_answer', text: `Message ${index}`,
    })) }],
  });
  const client: CodexWebRuntimeClient = {
    readThread: async (id, includeTurns) => {
      const source = thread(id);
      if (!includeTurns) { metadata.push(id); return { ...source, turns: [] }; }
      full.push(id);
      if (id === options.warm) return source;
      assert.equal(pending.has(id), false);
      const gate = Promise.withResolvers<ProviderThreadSummary>();
      pending.set(id, gate);
      peak = Math.max(peak, pending.size);
      try { return await gate.promise; } finally { pending.delete(id); }
    },
    getThreadGoal: async id => { goals.push(id); return await goalGates.get(id)?.promise ?? null; },
    request: async () => ({ data: [], nextCursor: null }),
    start: async () => {},
    stop: () => {
      for (const gate of pending.values()) gate.reject(new Error('Provider stopped'));
      for (const gate of goalGates.values()) gate.resolve(null);
    },
    listModels: async () => [], readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => { throw new Error('Unexpected start'); },
    startTurn: async () => { throw new Error('Unexpected turn'); },
    writeConfigValue: async () => {}, interruptTurn: async () => {}, respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({ codexBin: 'unused-codex', defaultCwd: '/fixture', client, timelineStore: options.timelineStore });
  const release = (id: string) => pending.get(id)!.resolve(thread(id));
  const reject = (id: string, error: string) => pending.get(id)!.reject(new Error(error));
  const counts = () => (runtime.diagnostics().history as { coldReads: { active: number; queued: number; rejected: number } }).coldReads;
  const settle = () => {
    for (const id of pending.keys()) release(id);
    for (const gate of goalGates.values()) gate.resolve(null);
  };
  t.after(async () => { settle(); await runtime.stop(); });
  return { runtime, client, full, metadata, goals, goalGates, pending, thread, release, reject, counts, peak: () => peak, settle };
}

test('cold admission is FIFO and holds two slots through projection, while hot history and status bypass it', async t => {
  const f = fixture(t, { warm: 'warm' });
  const warm = await f.runtime.readSessionTimeline('warm');
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const reads = ids.map(id => f.runtime.readSessionTimeline(id));
  const duplicate = f.runtime.readSessionTimeline('a');
  const outcomes = Promise.allSettled([...reads, duplicate]);
  await tick();
  assert.deepEqual(f.full, ['warm', 'a', 'b']);
  assert.deepEqual(f.counts(), { active: 2, queued: 4, rejected: 0 });
  assert.equal((await f.runtime.readSessionTimeline('warm'))?.timeline, warm?.timeline);
  assert.equal((await f.runtime.readSessionStatus('status-only'))?.id, 'status-only');
  await assert.rejects(f.runtime.readSessionTimeline('busy'), busy);
  assert.deepEqual(f.counts(), { active: 2, queued: 4, rejected: 1 });

  const goal = Promise.withResolvers<ProviderThreadGoal | null>();
  f.goalGates.set('a', goal);
  f.release('a');
  await tick();
  assert.ok(f.goals.includes('a'));
  assert.deepEqual(f.full, ['warm', 'a', 'b']);
  assert.equal(f.counts().active, 2);
  f.reject('b', 'Synthetic read failed');
  await assert.rejects(reads[1]!, /Synthetic read failed/u);
  await tick();
  assert.deepEqual(f.full, ['warm', 'a', 'b', 'c']);
  goal.resolve(null);
  await tick();
  assert.deepEqual(f.full, ['warm', 'a', 'b', 'c', 'd']);
  f.settle();
  await tick();
  assert.deepEqual(f.full, ['warm', 'a', 'b', 'c', 'd', 'e', 'f']);
  f.settle();
  assert.equal((await outcomes).filter(result => result.status === 'fulfilled').length, 6);
  assert.equal((await reads[0])?.timeline, (await duplicate)?.timeline);
  assert.equal(f.peak(), 2);
  const afterCapacity = f.runtime.readSessionTimeline('busy');
  await tick();
  f.release('busy');
  assert.deepEqual((await afterCapacity)?.timeline.map(item => item.text), ['Message 0', 'Message 1', 'Message 2']);
  assert.deepEqual(f.counts(), { active: 0, queued: 0, rejected: 1 });
});

test('queued history revalidates local versions and an expired wait never opens a provider read', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const revisions: string[] = [];
  let localRevision = 'old';
  const f = fixture(t, { timelineStore: {
    revision: async id => {
      if (id === 'fresh') revisions.push(localRevision);
      return localRevision;
    },
    list: () => [], append: () => {}, replace: () => {}, delete: () => {},
  } });
  const active = ['a', 'b'].map(id => f.runtime.readSessionTimeline(id));
  const expired = assert.rejects(f.runtime.readSessionTimeline('expired'), busy);
  await tick();
  assert.equal(f.counts().queued, 1);
  t.mock.timers.tick(COLD_HISTORY_QUEUE_TIMEOUT_MS);
  await expired;
  assert.equal(f.counts().queued, 0);
  assert.deepEqual(f.full, ['a', 'b']);
  const next = f.runtime.readSessionTimeline('fresh');
  await tick();
  assert.deepEqual(revisions, ['old']);
  localRevision = 'current';
  f.release('a');
  await tick();
  assert.deepEqual(revisions, ['old', 'current']);
  f.release('b');
  f.release('fresh');
  const fresh = await next;
  await Promise.all(active);
  assert.strictEqual((await f.runtime.readSessionTimeline('fresh'))?.timeline, fresh?.timeline);
  assert.deepEqual(f.full, ['a', 'b', 'fresh']);
});

test('only the final queued subscriber cancellation removes the build and active cancellation keeps the slot', async t => {
  const f = fixture(t);
  const activeController = new AbortController(), discardController = new AbortController();
  const active = assert.rejects(f.runtime.readSessionTimeline('a', { signal: activeController.signal }), aborted);
  const b = assert.rejects(f.runtime.readSessionTimeline('b', { signal: discardController.signal }), aborted);
  const first = new AbortController(), last = new AbortController();
  const discardFirst = assert.rejects(f.runtime.readSessionTimeline('same', { signal: first.signal }), aborted);
  const discardLast = assert.rejects(f.runtime.readSessionTimeline('same', { signal: last.signal }), aborted);
  await tick();
  assert.deepEqual(f.counts(), { active: 2, queued: 1, rejected: 0 });
  first.abort(); await discardFirst;
  assert.equal(f.counts().queued, 1);
  last.abort(); await discardLast;
  assert.equal(f.counts().queued, 0);
  const next = f.runtime.readSessionTimeline('same');
  activeController.abort(); await active;
  discardController.abort(); await b;
  await tick();
  assert.deepEqual(f.counts(), { active: 2, queued: 1, rejected: 0 });
  assert.deepEqual(f.full, ['a', 'b']);
  const rejoined = f.runtime.readSessionTimeline('a');
  f.release('a');
  await tick();
  assert.equal((await rejoined)?.timeline.length, 3);
  assert.deepEqual(f.full, ['a', 'b', 'same']);
  f.settle();
  assert.equal((await next)?.timeline.length, 3);
  assert.deepEqual(f.goals, ['a', 'same']);
  assert.deepEqual(f.counts(), { active: 0, queued: 0, rejected: 0 });
});

test('a 33rd subscriber is rejected without touching the shared queue or earlier callers', async t => {
  const f = fixture(t);
  const active = ['a', 'b'].map(id => f.runtime.readSessionTimeline(id));
  const first = new AbortController(), overflow = new AbortController();
  const abortedFirst = assert.rejects(f.runtime.readSessionTimeline('shared', { signal: first.signal }), aborted);
  const others = Array.from({ length: 31 }, () => f.runtime.readSessionTimeline('shared'));
  const outcomes = Promise.allSettled(others);
  await tick();
  assert.deepEqual(f.counts(), { active: 2, queued: 1, rejected: 0 });
  await assert.rejects(f.runtime.readSessionTimeline('shared', { signal: overflow.signal }), busy);
  assert.equal(getEventListeners(overflow.signal, 'abort').length, 0);
  overflow.abort();
  assert.deepEqual(f.counts(), { active: 2, queued: 1, rejected: 0 });
  first.abort();
  await abortedFirst;
  const replacement = f.runtime.readSessionTimeline('shared');
  f.release('a');
  await tick();
  assert.deepEqual(f.full, ['a', 'b', 'shared']);
  f.settle();
  const history = await replacement;
  assert.equal(history?.timeline.length, 3);
  for (const outcome of await outcomes) {
    assert.equal(outcome.status, 'fulfilled');
    assert.equal(outcome.value?.timeline, history?.timeline);
  }
  await Promise.all(active);
  const metrics = f.runtime.diagnostics().history as { historySubscriberRejections: number };
  assert.equal(metrics.historySubscriberRejections, 1);
});

test('resetting the epoch cancels waiting history and old active work holds its slot until the provider settles', async t => {
  const f = fixture(t);
  const first = assert.rejects(f.runtime.readSessionTimeline('a'), invalidated);
  const second = assert.rejects(f.runtime.readSessionTimeline('b'), invalidated);
  const queued = assert.rejects(f.runtime.readSessionTimeline('next'), invalidated);
  await tick();
  f.runtime.eventBus.resetEpoch();
  await queued;
  assert.deepEqual(f.counts(), { active: 2, queued: 0, rejected: 0 });
  const current = f.runtime.readSessionTimeline('next');
  await tick();
  assert.deepEqual(f.counts(), { active: 2, queued: 1, rejected: 0 });
  f.release('a');
  await first;
  await tick();
  assert.deepEqual(f.full, ['a', 'b', 'next']);
  f.release('b');
  await second;
  f.release('next');
  assert.equal((await current)?.timeline.length, 3);
  assert.deepEqual(f.goals, ['next']);
});

for (const replacement of [false, true]) {
  test(`${replacement ? 'provider replacement' : 'stop'} clears the queue before transport shutdown and blocks late provider work`, async t => {
    const f = fixture(t);
    const stopping = Promise.withResolvers<void>();
    const releaseStop = Promise.withResolvers<void>();
    f.client.stop = async () => { stopping.resolve(); await releaseStop.promise; };
    const failures = ['a', 'b', 'queued'].map(id => assert.rejects(f.runtime.readSessionTimeline(id), invalidated));
    await tick();
    assert.equal(f.counts().queued, 1);
    const epoch = f.runtime.eventBus.epoch;
    const before = f.runtime.getTimelineCheckpoint('a');
    const stop = replacement ? f.runtime.applyInstalledRuntime() : f.runtime.stop();
    try {
      await stopping.promise;
      await failures[2];
      assert.deepEqual(f.counts(), { active: 2, queued: 0, rejected: 0 });
      await assert.rejects(f.runtime.readSessionTimeline('during-shutdown'), invalidated);
      assert.deepEqual(f.metadata, ['a', 'b', 'queued']);
      f.release('a');
      f.reject('b', 'includeTurns is unavailable before first user message');
      releaseStop.resolve();
      await stop;
      await Promise.all(failures);
      assert.deepEqual(f.full, ['a', 'b']);
      assert.deepEqual(f.goals, []);
      assert.deepEqual(f.counts(), { active: 0, queued: 0, rejected: 0 });
      if (replacement) {
        assert.notEqual(f.runtime.eventBus.epoch, epoch);
        assert.deepEqual(f.runtime.getTimelineCheckpoint('a'), before);
        const current = f.runtime.readSessionTimeline('queued');
        await tick();
        f.release('queued');
        assert.equal((await current)?.timeline.length, 3);
      }
    } finally {
      releaseStop.resolve();
      f.settle();
      await Promise.allSettled([...failures, stop]);
    }
  });
}

test('a failed provider replacement still invalidates earlier history and releases waiting readers', async t => {
  const f = fixture(t);
  const originalStop = f.client.stop;
  f.client.stop = () => { throw new Error('Synthetic replacement failure'); };
  const a = assert.rejects(f.runtime.readSessionTimeline('a'), invalidated);
  const b = assert.rejects(f.runtime.readSessionTimeline('b'), invalidated);
  const queued = assert.rejects(f.runtime.readSessionTimeline('queued'), invalidated);
  await tick();
  await assert.rejects(f.runtime.applyInstalledRuntime(), /Synthetic replacement failure/u);
  f.client.stop = originalStop;
  await queued;
  assert.deepEqual(f.counts(), { active: 2, queued: 0, rejected: 0 });
  const current = f.runtime.readSessionTimeline('a');
  await tick();
  assert.equal(f.counts().queued, 1);
  f.release('a');
  f.release('b');
  await Promise.all([a, b]);
  await tick();
  assert.deepEqual(f.full, ['a', 'b', 'a']);
  f.release('a');
  assert.equal((await current)?.timeline.length, 3);
  assert.deepEqual(f.goals, ['a']);
});

test('a late turn-free fallback after resume cannot reconcile history or read the goal', async t => {
  const f = fixture(t);
  const started = Promise.withResolvers<void>();
  const fallback = Promise.withResolvers<ProviderThreadSummary>();
  let fullReads = 0, metadataReads = 0;
  f.client.readThread = async (id, includeTurns) => {
    if (includeTurns) {
      if (++fullReads === 1) return null;
      throw new Error('includeTurns is unavailable before first user message');
    }
    if (++metadataReads === 1) return { ...f.thread(id), turns: [] };
    started.resolve();
    return fallback.promise;
  };
  f.client.resumeThread = async () => {};
  const checkpoint = f.runtime.getTimelineCheckpoint('legacy');
  const reading = assert.rejects(f.runtime.readSessionTimeline('legacy'), invalidated);
  await started.promise;
  f.runtime.eventBus.resetEpoch();
  fallback.resolve(f.thread('legacy'));
  await reading;
  assert.deepEqual(f.runtime.getTimelineCheckpoint('legacy'), checkpoint);
  assert.deepEqual(f.goals, []);
  assert.deepEqual(f.counts(), { active: 0, queued: 0, rejected: 0 });
});

test('a superseded legacy catalog fallback makes no next-page provider request', async t => {
  const f = fixture(t);
  const started = Promise.withResolvers<void>();
  const firstPage = Promise.withResolvers<{ items: ProviderThreadSummary[]; nextCursor: string | null }>();
  const pages: Array<string | null> = [];
  const read = f.client.readThread;
  let metadataReads = 0;
  f.client.readThread = async (id, includeTurns) => {
    if (!includeTurns && ++metadataReads > 1) throw new Error('list_turns is not supported yet');
    return read(id, includeTurns);
  };
  f.client.listThreads = async options => {
    pages.push(options?.cursor ?? null);
    if (options?.cursor) return { items: [f.thread('legacy')], nextCursor: null };
    started.resolve();
    return firstPage.promise;
  };
  const checkpoint = f.runtime.getTimelineCheckpoint('legacy');
  const reading = assert.rejects(f.runtime.readSessionTimeline('legacy'), invalidated);
  await tick();
  f.reject('legacy', 'list_turns is not supported yet');
  await started.promise;
  f.runtime.eventBus.resetEpoch();
  firstPage.resolve({ items: [], nextCursor: 'obsolete-page' });
  await reading;
  assert.deepEqual(pages, [null]);
  assert.deepEqual(f.runtime.getTimelineCheckpoint('legacy'), checkpoint);
  assert.deepEqual(f.goals, []);
  assert.deepEqual(f.counts(), { active: 0, queued: 0, rejected: 0 });
});

test('an aborted HTTP navigation releases its queue position after the last subscriber leaves', { timeout: 5_000 }, async t => {
  const f = fixture(t);
  const stateDir = await mkdtemp(path.join(tmpdir(), 'cold-history-http-'));
  const config = loadServiceConfig({
    env: { CODEX_WEB_STATE_DIR: stateDir, CODEX_WEB_HOST: '127.0.0.1' },
    envPath: path.join(stateDir, 'no.env'),
  });
  config.port = 0;
  const token = 'cold-history-fixture';
  const server = createCodexWebServer({
    config, runtime: f.runtime, staticFiles: new Map(),
    auth: {
      isConfigured: async () => true,
      verifyToken: async value => value === token ? { id: 'fixture', deviceName: 'fixture', createdAt: '', lastSeenAt: '' } : null,
      login: async () => { throw new Error('Unexpected login'); }, logout: async () => {},
    },
  });
  const headers = { Authorization: `Bearer ${token}` };
  const timelineUrl = (id: string) => `${server.baseUrl}/api/sessions/${id}/timeline?limit=1`;
  const arrivals = new Map<string, Deferred<AbortSignal>>();
  const ignoringDisconnect = new Map<string, Deferred<null>>();
  const controllers = new Set<AbortController>();
  const writeHead = t.mock.method(ServerResponse.prototype, 'writeHead');
  const requestLogs = t.mock.method(process.stderr, 'write');
  const read = f.runtime.readSessionTimeline.bind(f.runtime);
  t.mock.method(f.runtime, 'readSessionTimeline', (id: string, options: { signal?: AbortSignal } = {}) => {
    assert.ok(options.signal);
    arrivals.get(id)?.resolve(options.signal);
    return ignoringDisconnect.get(id)?.promise ?? read(id, options);
  });
  const request = async (id: string) => {
    const attached = Promise.withResolvers<AbortSignal>();
    const control = new AbortController();
    controllers.add(control);
    arrivals.set(id, attached);
    const response = fetch(timelineUrl(id), { headers, signal: control.signal });
    void response.catch(() => {});
    const subscriber = await attached.promise;
    arrivals.delete(id);
    await tick();
    return { response, subscriber, control };
  };
  const abort = async ({ response, subscriber, control }: Awaited<ReturnType<typeof request>>) => {
    const closed = Promise.withResolvers<void>();
    subscriber.addEventListener('abort', () => closed.resolve(), { once: true });
    control.abort();
    await assert.rejects(response, aborted);
    await closed.promise;
    await tick();
  };
  await server.start();
  try {
    const unauthorized = await fetch(timelineUrl('private'));
    assert.equal(unauthorized.status, 401);
    await unauthorized.arrayBuffer();
    assert.deepEqual(f.metadata, []);
    const a = await request('a'), b = await request('b');
    const oldA = await request('old'), oldB = await request('old');
    const keep = [await request('q1'), await request('q2'), await request('q3')];
    assert.deepEqual(f.counts(), { active: 2, queued: 4, rejected: 0 });
    const overload = await fetch(timelineUrl('latest'), { headers });
    assert.equal(overload.status, 503);
    assert.equal(overload.headers.get('retry-after'), '1');
    assert.deepEqual(await overload.json(), { error: busy.code, message: 'Session history is busy. Try again.', retryable: true });
    await abort(oldA);
    assert.equal(f.counts().queued, 4);
    await abort(oldB);
    assert.equal(f.counts().queued, 3);
    const latest = await request('latest');
    assert.equal(f.counts().queued, 4);
    assert.deepEqual(f.full, ['a', 'b']);
    f.settle();
    await tick();
    assert.deepEqual(f.full, ['a', 'b', 'q1', 'q2']);
    f.settle();
    await tick();
    assert.deepEqual(f.full, ['a', 'b', 'q1', 'q2', 'q3', 'latest']);
    f.settle();
    for (const result of [a, b, ...keep, latest]) {
      const response = await result.response;
      assert.equal(response.status, 200);
      const page = await response.json() as { items: { text: string }[]; nextBefore: string };
      assert.deepEqual(page.items.map(item => item.text), ['Message 2']);
      assert.match(page.nextBefore, /^tl1\./u);
      assert.equal(result.subscriber.aborted, false);
    }
    for (const id of ['late-result', 'late-error']) {
      const late = Promise.withResolvers<null>();
      ignoringDisconnect.set(id, late);
      await abort(await request(id));
      if (id === 'late-error') late.reject(new Error('Late fixture failure'));
      else late.resolve(null);
      await tick();
    }
    const disconnected = /\/api\/sessions\/(?:old|late-result|late-error)\/timeline\b/u;
    const responded = writeHead.mock.calls.some(call => disconnected.test(call.this.req?.url ?? ''));
    const logged = requestLogs.mock.calls.some(call => disconnected.test(String(call.arguments[0])));
    assert.equal(responded, false);
    assert.equal(logged, false);
    const metrics = await fetch(`${server.baseUrl}/api/metrics`, { headers });
    assert.equal(metrics.status, 200);
    const report = await metrics.json() as any;
    assert.equal(report.http.routes.history.aborted, 4);
    assert.equal(report.http.routes.history.errors, 1);
    assert.deepEqual(report.runtime.history.coldReads, { active: 0, queued: 0, rejected: 1 });
  } finally {
    for (const controller of controllers) controller.abort();
    f.settle();
    await server.stop();
    await rm(stateDir, { recursive: true, force: true });
  }
});
