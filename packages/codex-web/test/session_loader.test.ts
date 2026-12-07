import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const tick = () => new Promise(resolve => setImmediate(resolve));
async function fixture() {
  const context: any = { AbortController, structuredClone };
  vm.runInNewContext(await readFile(process.env.SESSION_LOADER_SOURCE || new URL('../public/session-loader.js', import.meta.url), 'utf8'), context);
  let owner = 'alice:1';
  const calls: any[] = [];
  const load = context.CodexWebSessionLoader.createLoader({
    state: { timelineCache: new Map() }, getOwner: () => owner,
    apiFetch: (path: string, options: any) => new Promise((resolve, reject) => calls.push({ path, ...options, resolve, reject })),
    isFatalSessionOpenError: (error: any) => error.status === 403,
    timelinesHaveStableOverlap: () => false, mergeLatestTimelineHistory: (_: any, items: any) => items,
  });
  const fulfill = (call: any) => call.resolve(call.path.includes('/timeline')
    ? { session: { id: 'one' }, items: [{ id: 'message', text: 'history' }], hasMore: true, nextBefore: 'older' }
    : { session: { id: 'one', activeTurnId: 'running' }, turnSnapshot: { turnId: 'running', events: [{ type: 'assistant.delta', text: 'shared text' }] } });
  return { load, calls, fulfill, setOwner: (next: string) => { owner = next; } };
}

test('89 overlapping reads share one pair, preserving each caller summary and progress', async () => {
  const { load, calls, fulfill } = await fixture();
  const stages: any[][] = Array.from({ length: 89 }, () => []);
  const reads = stages.map((progress, i) => load({ id: 'one', title: `caller ${i}` }, { onProgress: (value: any) => progress.push(value) }));
  assert.equal(calls.length, 2);
  fulfill(calls[0]); await tick();
  assert.ok(stages.every(progress => progress.length === 1 && progress[0].historyPending));
  fulfill(calls[1]);
  const results = await Promise.all(reads);
  assert.ok(stages.every(progress => progress.length === 2));
  results[0].turnSnapshot.events[0].timelineRecoveryRequired = true;
  assert.equal(results[1].turnSnapshot.events[0].timelineRecoveryRequired, undefined);
  assert.equal(stages[0][0].turnSnapshot.events[0].timelineRecoveryRequired, undefined);
  results.forEach((result, i) => {
    assert.equal(result.session.title, `caller ${i}`);
    assert.equal(result.session.timelineNextBefore, 'older');
  });
  const next = load({ id: 'one' });
  assert.equal(calls.length, 4);
  calls.slice(2).forEach(fulfill); await next;
});

test('progress reentry reuses settled status while history remains pending', async () => {
  const { load, calls, fulfill } = await fixture();
  let reentry: Promise<any> | undefined;
  const opening = load({ id: 'one' }, { onProgress: () => { reentry ||= load({ id: 'one' }); } });
  fulfill(calls[0]); await tick();
  assert.equal(calls.length, 2);
  fulfill(calls[1]); await opening; await reentry;
});

test('scoped history and status reads share their corresponding transport and keep independent cancellation', async () => {
  const { load, calls, fulfill } = await fixture();
  const summary = { id: 'one' };
  const anchors = [{ id: 'message alias' }];
  const controller = new AbortController();
  const opening = load(summary, { anchors });
  const canceled = assert.rejects(load(summary, { resource: 'status', signal: controller.signal }), { name: 'AbortError' });
  const status = load(summary, { resource: 'status' });
  const history = load(summary, { resource: 'history', anchors });
  assert.deepEqual(calls.map(call => call.path), ['/api/sessions/one/status', '/api/sessions/one/timeline?limit=50&anchor=message%20alias']);
  assert.equal(calls[1].headers['X-Codex-Include-Turn-Snapshot'], 'false');
  controller.abort(); await canceled;
  assert.ok(calls.every(call => !call.signal.aborted));
  fulfill(calls[0]);
  const statusResult = await status;
  assert.equal(statusResult.turnSnapshot.turnId, 'running');
  assert.equal(statusResult.hasTimelineData, false);
  assert.equal(statusResult.historyPending, false);
  assert.equal(statusResult.timelinePage, null);
  fulfill(calls[1]);
  const historyResult = await history;
  assert.equal(historyResult.hasStatusData, false);
  assert.equal(historyResult.statusPending, false);
  assert.equal(historyResult.timelinePage.nextBefore, 'older');
  assert.equal(historyResult.turnSnapshot, null);
  assert.equal((await opening).session.activeTurnId, 'running');
});

test('each failed lane can retry while the original successful sibling remains in flight', async () => {
  for (const [resource, failedIndex] of [['status', 0], ['history', 1]] as const) {
    const { load, calls, fulfill } = await fixture();
    const stages: any[] = [];
    const opening = load({ id: 'one' }, { onProgress: (payload: any) => stages.push(payload) });
    const failed = calls[failedIndex], sibling = calls[1 - failedIndex];
    failed.reject({ status: 503 });
    await tick();
    assert.equal(stages.length, 1);
    assert.ok(stages[0][`${resource}Error`]);
    const retry = load({ id: 'one' }, { resource });
    assert.equal(calls.length, 3);
    assert.equal(calls[2].path, failed.path);
    fulfill(calls[2]);
    assert.equal((await retry)[`${resource}Error`], '');
    assert.equal(sibling.signal.aborted, false);
    fulfill(sibling);
    assert.equal((await opening)[`${resource}Error`], stages[0][`${resource}Error`]);
  }
});

test('an unsupported scoped read rejects without requesting a legacy combined detail', async () => {
  for (const resource of ['status', 'history']) {
    const { load, calls } = await fixture();
    const failed = assert.rejects(load({ id: 'one' }, { resource }), { status: 404 });
    calls[0].reject({ status: 404 });
    await failed;
    assert.equal(calls.length, 1);
  }
});

test('raw page boundaries and ownership remain independent of a joined cached preview', async () => {
  const context: any = { AbortController, structuredClone };
  vm.runInNewContext(await readFile(new URL('../public/session-loader.js', import.meta.url), 'utf8'), context);
  const rawItem = { id: 'fresh', text: 'authoritative', timeline: { id: 'fresh', aliases: ['optimistic'] }, attachments: [{ path: '/fixture/a.txt' }] };
  const payload = { session: { id: 'one' }, items: [rawItem], hasMore: true, nextBefore: 'tl1.before', hasNewer: false,
    nextAfter: 'legacy-tail-marker', timelineCheckpoint: { generation: 'generation-a', revision: 2 }, anchorFound: false, resetRequired: true };
  const load = context.CodexWebSessionLoader.createLoader({
    state: { timelineCache: new Map([['one', { history: [{ id: 'cached', text: 'preview' }] }]]) },
    apiFetch: async (path: string) => path.includes('/timeline') ? payload : { session: { id: 'one' } },
    isFatalSessionOpenError: () => false, timelinesHaveStableOverlap: () => true,
    mergeLatestTimelineHistory: (cache: any[], items: any[]) => [...cache, ...items],
  });
  const [first, second] = await Promise.all([load({ id: 'one' }), load({ id: 'one' })]);
  assert.equal(first.session.timeline.length, 2);
  assert.equal(first.timelinePage.items.length, 1);
  assert.equal(first.timelinePage.nextBefore, 'tl1.before');
  assert.equal(first.timelinePage.nextAfter, null);
  assert.equal(first.timelinePage.generation, 'generation-a');
  assert.equal(first.timelinePage.anchorFound, false);
  assert.equal(first.timelinePage.resetRequired, true);
  first.timelinePage.items[0].text = 'caller-owned';
  first.timelinePage.items[0].timeline.aliases.push('another');
  first.timelinePage.items[0].attachments[0].path = '/changed';
  assert.equal(second.timelinePage.items[0].text, 'authoritative');
  assert.equal(second.timelinePage.items[0].timeline.aliases.length, 1);
  assert.equal(second.timelinePage.items[0].attachments[0].path, '/fixture/a.txt');
  assert.equal(rawItem.text, 'authoritative');
});

test('latest and different history anchors do not share timeline semantics', async () => {
  const { load, calls, fulfill } = await fixture();
  const reads = [load({ id: 'one' }), load({ id: 'one' }, { latest: true }),
    load({ id: 'one' }, { anchors: [{ id: 'anchor-a' }] }), load({ id: 'one' }, { anchors: [{ id: 'anchor-b' }] })];
  assert.equal(calls.filter(call => call.path.endsWith('/status')).length, 1);
  assert.equal(calls.filter(call => call.path.includes('/timeline')).length, 4);
  calls.forEach(fulfill); await Promise.all(reads);
});

test('standalone status shares an open read with isolated data and independent cancellation', async () => {
  const { load, calls, fulfill } = await fixture();
  const background = new AbortController();
  const opening = load({ id: 'one' });
  const polling = load.readStatus('one', { signal: background.signal, trackConnection: false });
  const cancelled = assert.rejects(polling, { name: 'AbortError' });
  const status = load.readStatus('one');
  assert.deepEqual(calls.map(call => call.path), ['/api/sessions/one/status', '/api/sessions/one/timeline?limit=50']);
  assert.equal(calls[0].trackConnection, undefined);
  background.abort();
  await cancelled;
  assert.equal(calls[0].signal.aborted, false);
  const summary = { id: 'one', settings: { metadata: { favorite: true } } };
  calls[0].resolve({ session: summary });
  (await status).settings.metadata.favorite = false;
  fulfill(calls[1]);
  assert.equal((await opening).session.settings.metadata.favorite, true);
  assert.equal(summary.settings.metadata.favorite, true);
});

test('approval status shares the existing status request and projects only a matching published decision', async () => {
  const { load, calls } = await fixture();
  const approval = load.readApprovalStatus('one', { approvalId: 'current', turnId: 'running' });
  const summary = load.readStatus('one');
  const otherTurn = load.readApprovalStatus('one', { approvalId: 'current', turnId: 'old' });
  assert.deepEqual(calls.map(call => call.path), ['/api/sessions/one/status']);
  calls[0].resolve({ session: { id: 'one', activeTurnId: 'running' }, turnSnapshot: {
    turnId: 'running', events: [
      { type: 'approval.resolved', turnId: 'old', approvalId: 'current', decision: 'denied' },
      { type: 'approval.resolved', turnId: 'running', approvalId: 'different', decision: 'denied' },
      { type: 'approval.resolved', turnId: 'running', approvalId: 'current', decision: 'accepted' },
    ],
  } });
  const result = await approval;
  assert.equal(result.decision, 'accepted');
  assert.equal(result.turnSnapshot, undefined);
  result.session.activeTurnId = 'subscriber-only';
  assert.equal((await summary).activeTurnId, 'running');
  assert.equal((await otherTurn).decision, '');
});

test('approval status falls back to an older status route without tracking a global connection error', async () => {
  const { load, calls } = await fixture();
  const approval = load.readApprovalStatus('one', { approvalId: 'current', turnId: 'running' });
  assert.equal(calls[0].trackConnection, false);
  calls[0].reject({ status: 404 });
  await tick();
  assert.deepEqual(calls.map(call => call.path), ['/api/sessions/one/status', '/api/sessions/one']);
  assert.equal(calls[1].trackConnection, false);
  calls[1].resolve({ session: { id: 'one' } });
  assert.equal((await approval).decision, '');
});

test('single-message reads share matching anchors with independent cancellation and payloads', async () => {
  const { load, calls } = await fixture();
  const client = new AbortController(), remaining = new AbortController();
  const anchors = ['canonical-id', 'old alias'];
  const canceled = load.readMessage('one', anchors, { signal: client.signal });
  const rejected = assert.rejects(canceled, { name: 'AbortError' });
  const first = load.readMessage('one', anchors, { signal: remaining.signal });
  const second = load.readMessage('one', anchors, { signal: remaining.signal });
  const observed = load.readMessage('one', anchors, { signal: remaining.signal, observed: true });
  assert.deepEqual(calls.map(call => call.path), [
    '/api/sessions/one/timeline?limit=1&anchor=canonical-id&anchor=old%20alias',
    '/api/admin/sessions/one/timeline?limit=1&anchor=canonical-id&anchor=old%20alias',
  ]);
  client.abort();
  await rejected;
  assert.ok(calls.every(call => !call.signal.aborted));
  const payload = { anchorFound: true, items: [{ id: 'canonical-id', text: 'full', timeline: { aliases: ['old alias'] }, attachments: [{ id: 'one' }] }] };
  calls.forEach(call => call.resolve(payload));
  const [result, other] = await Promise.all([first, second, observed]);
  result.items[0].timeline.aliases.push('changed');
  result.items[0].attachments[0].id = 'changed';
  assert.deepEqual(Array.from(other.items[0].timeline.aliases), ['old alias']);
  assert.equal(other.items[0].attachments[0].id, 'one');
});

test('cached anchor calibration shares an overlapping session-open history read', async () => {
  const { load, calls, fulfill } = await fixture();
  const controller = new AbortController();
  const calibration = load.readAnchoredTimeline('one', ['stable'], { signal: controller.signal });
  const opening = load({ id: 'one' }, { anchors: [{ id: 'stable' }] });
  assert.deepEqual(calls.map(call => call.path), ['/api/sessions/one/timeline?limit=50&anchor=stable', '/api/sessions/one/status']);
  calls.forEach(fulfill);
  assert.equal((await calibration).items[0].id, 'message');
  assert.equal((await opening).timelinePage.items[0].id, 'message');
});

test('one cancelled subscriber cannot abort another; all cancellations abort transport', async () => {
  const { load, calls, fulfill } = await fixture();
  const first = new AbortController(), second = new AbortController();
  const a = load({ id: 'one' }, { signal: first.signal });
  const rejected = assert.rejects(a, { name: 'AbortError' });
  const b = load({ id: 'one' }, { signal: second.signal });
  first.abort(); await rejected;
  assert.ok(calls.every(call => !call.signal.aborted));
  calls.forEach(fulfill); await b;
  const cancel = new AbortController();
  const c = load({ id: 'one' }, { signal: cancel.signal });
  const cancelled = assert.rejects(c, { name: 'AbortError' });
  cancel.abort(); await cancelled;
  assert.ok(calls.slice(2).every(call => call.signal.aborted));
});

test('navigation cancellation and changed identities settle stale non-cooperative reads', async () => {
  const { load, calls, fulfill, setOwner } = await fixture();
  let staleProgress = 0;
  const a = load({ id: 'one' }, { onProgress: () => staleProgress++ });
  const rejected = assert.rejects(a, { name: 'AbortError' });
  setOwner('bob:2');
  const b = load({ id: 'one' });
  await rejected;
  assert.ok(calls.slice(0, 2).every(call => call.signal.aborted));
  calls.forEach(fulfill); await b;
  assert.equal(staleProgress, 0);
  const c = load({ id: 'two' });
  const cancelled = assert.rejects(c, { name: 'AbortError' });
  load.cancel(); await cancelled;
});

test('background partial failures back off per owner without delaying manual reads', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('function reconcileCurrentSessionInBackground(');
  const end = source.indexOf('\nfunction scheduleStreamReconnect(', start);
  let now = 1000, calls = 0, owner = 'alice:one';
  const state: any = { authSession: {}, sessionId: 'one', sessionHistoryError: 'partial' };
  const context: any = { state, AbortController, Date: { now: () => now },
    isShareContext: () => false, recoveryOwnerKey: () => owner,
    scheduleNetworkTimer: () => 1, clearNetworkTimer: () => {}, SESSION_RECONCILE_TIMEOUT_MS: 12000,
    refreshCurrentSessionMetadata: async () => { calls++; return { id: state.sessionId }; } };
  vm.runInNewContext(`let sessionReconcilePromise = null, sessionReconcileKey = '', sessionReconcileForceDetail = false;
    let sessionReconcileRetry = { owner: '', failures: 0, after: 0 };\n${source.slice(start, end)}`, context);
  const refresh = context.reconcileCurrentSessionInBackground;
  await refresh(); await refresh(); assert.equal(calls, 1);
  now += 1000; await refresh(); assert.equal(calls, 2);
  now += 1000; await refresh(); assert.equal(calls, 2);
  now += 1000; state.sessionHistoryError = ''; await refresh(); await refresh(); assert.equal(calls, 4);
  state.sessionHistoryError = 'partial'; await refresh();
  owner = 'bob:two'; state.sessionId = 'two'; await refresh(); assert.equal(calls, 6);
});

test('partial failure stays usable, fatal failures cancel siblings, and settled failures are retried', async () => {
  const { load, calls, fulfill } = await fixture();
  const first = load({ id: 'one' });
  calls[0].reject({ status: 503 }); fulfill(calls[1]);
  const partial = await first;
  assert.equal(partial.hasTimelineData, true);
  assert.equal(partial.statusError, 'Execution status could not be refreshed.');
  const second = load({ id: 'one' });
  const denied = assert.rejects(second, { status: 403 });
  calls[2].reject({ status: 403 }); await denied;
  assert.equal(calls[3].signal.aborted, true);
  const third = load({ id: 'one' });
  calls.slice(4).forEach(fulfill); await third;
  assert.equal(calls.length, 6);
});

test('legacy fallback is shared and progress remains delivered to every subscriber', async () => {
  const { load, calls } = await fixture();
  const stages = [[], []] as any[][];
  const reads = stages.map(progress => load({ id: 'one' }, { onProgress: (payload: any) => progress.push(payload) }));
  assert.equal(calls.length, 2);
  calls.forEach(call => call.reject({ status: 404 })); await tick();
  assert.equal(calls.length, 3);
  calls[2].resolve({ session: { id: 'one', timeline: [{ id: 'legacy' }] } });
  const results = await Promise.all(reads);
  assert.ok(results.every(result => result.session.timeline[0].id === 'legacy'));
  results[0].session.timeline[0].id = 'changed';
  assert.equal(results[1].session.timeline[0].id, 'legacy');
  assert.ok(stages.every(progress => progress.length === 1));
});

test('a synchronous transport hook can reenter without observing an uninitialized shared promise', async () => {
  const context: any = { AbortController, structuredClone };
  vm.runInNewContext(await readFile(new URL('../public/session-loader.js', import.meta.url), 'utf8'), context);
  let reentry: Promise<any> | undefined, calls = 0;
  const load = context.CodexWebSessionLoader.createLoader({ state: { timelineCache: new Map() },
    apiFetch: (path: string) => {
      if (++calls === 1) reentry = load({ id: 'one' });
      return Promise.resolve(path.endsWith('/status') ? { session: { id: 'one' } } : { session: { id: 'one' }, items: [] });
    }, isFatalSessionOpenError: () => false, timelinesHaveStableOverlap: () => false, mergeLatestTimelineHistory: () => [] });
  await load({ id: 'one' });
  const result = await reentry;
  assert.equal(calls, 2);
  assert.equal(result.statusError, '');
});

test('background rejected refresh backs off and detail waiters coalesce without following a changed owner', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('function reconcileCurrentSessionInBackground(');
  const end = source.indexOf('\nfunction scheduleStreamReconnect(', start);
  let now = 1000, owner = 'alice:one';
  const pending: any[] = [];
  const state: any = { authSession: {}, sessionId: 'one' };
  const context: any = { state, AbortController, Date: { now: () => now },
    isShareContext: () => false, recoveryOwnerKey: () => owner,
    scheduleNetworkTimer: () => 1, clearNetworkTimer: () => {}, SESSION_RECONCILE_TIMEOUT_MS: 12000,
    refreshCurrentSessionMetadata: (options: any) => new Promise((resolve, reject) => pending.push({ options, resolve, reject })) };
  vm.runInNewContext(`let sessionReconcilePromise = null, sessionReconcileKey = '', sessionReconcileForceDetail = false;
    let sessionReconcileRetry = { owner: '', failures: 0, after: 0 };\n${source.slice(start, end)}`, context);
  const refresh = context.reconcileCurrentSessionInBackground;
  const rejected = refresh(); pending[0].reject(new Error('render failed'));
  assert.equal(await rejected, null); await refresh(); assert.equal(pending.length, 1);
  now += 1000;
  const compact = refresh();
  const details = Array.from({ length: 20 }, () => refresh({ forceDetail: true }));
  pending[1].resolve({ id: 'one' }); await tick();
  assert.equal(pending.length, 3); assert.equal(pending[2].options.forceDetail, true);
  pending[2].resolve({ id: 'one' }); await Promise.all([compact, ...details]);
  const old = refresh(); const queued = refresh({ forceDetail: true });
  owner = 'bob:two'; pending[3].resolve({ id: 'one' });
  await old; assert.equal(await queued, null); assert.equal(pending.length, 4);
});

test('shared loads isolate nested timeline, attachment, checkpoint, status and replay payloads', async () => {
  const { load, calls } = await fixture();
  const stages: any[] = [];
  const a = load({ id: 'one' }, { onProgress: payload => stages.push(payload) });
  const b = load({ id: 'one' });
  const status = { session: { id: 'one', activeTurnId: 'turn', latestTurn: { id: 'turn', status: 'running' }, settings: { metadata: { name: 'original' } } },
    turnSnapshot: { turnId: 'turn', events: [{ type: 'batch.updated', summary: { files: ['original'] } }] } };
  calls[0].resolve(status); await tick();
  stages[0].session.settings.metadata.name = 'progress mutation';
  stages[0].turnSnapshot.events[0].summary.files.push('progress mutation');
  const page = { session: { id: 'one' }, timelineCheckpoint: { generation: 'g', revision: 1 },
    items: [{ id: 'message', timeline: { id: 'canonical', aliases: ['alias'] }, attachments: [{ fileName: 'original' }] }] };
  calls[1].resolve(page);
  const [first, second] = await Promise.all([a, b]);
  first.session.timeline[0].timeline.aliases.push('mutated');
  first.session.timeline[0].attachments[0].fileName = 'mutated';
  first.session.timelineCheckpoint.revision = 9;
  first.session.latestTurn.status = 'mutated';
  assert.deepEqual(structuredClone(second.session.timeline[0]), page.items[0]);
  assert.deepEqual(structuredClone(first.timelinePage.items[0]), page.items[0]);
  assert.equal(second.session.timelineCheckpoint.revision, 1);
  assert.equal(second.session.latestTurn.status, 'running');
  assert.equal(first.session.settings.metadata.name, 'original');
  assert.deepEqual(first.turnSnapshot.events[0].summary.files, ['original']);
  assert.equal(status.session.settings.metadata.name, 'original');
  assert.deepEqual(status.turnSnapshot.events[0].summary.files, ['original']);
  assert.equal(first, stages.at(-1), 'final delivery reuses the last completed build');
});

test('snapshot-free status reads coalesce with each other but cannot swallow an approval snapshot', async () => {
  const { load, calls, fulfill } = await fixture();
  const one = load.readStatus('one'), two = load.readStatus('one');
  const approval = load.readApprovalStatus('one', { approvalId: 'a', turnId: 'running' });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers['X-Codex-Include-Turn-Snapshot'], 'false');
  assert.equal(calls[1].headers?.['X-Codex-Include-Turn-Snapshot'], undefined);
  calls.forEach(fulfill); await Promise.all([one, two, approval]);
});
