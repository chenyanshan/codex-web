import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { paginateSessionList } from '../src/session_list_page.js';

const tick = () => new Promise(resolve => setImmediate(resolve));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

async function harness(apiFetch: (path: string, options: any) => any, overrides = {}, hooks = {}) {
  const context: any = { AbortController, setTimeout, clearTimeout, structuredClone, URLSearchParams, ...overrides };
  for (const file of ['network-recovery', 'session-pagination']) {
    vm.runInNewContext(await readFile(new URL(`../public/${file}.js`, import.meta.url), 'utf8'), context);
  }
  const state = {
    ...context.CodexWebSessionPagination.createState(),
    token: 'owner',
    sortMode: 'time',
    selectedProjectId: '',
  };
  let generation = 1;
  const unauthorized: unknown[] = [];
  let persisted = 0;
  const controller = context.CodexWebSessionPagination.createController({
    state, apiFetch,
    getAuthRequestGeneration: () => generation,
    isAuthRequestCurrent: (value: number) => value === generation,
    normalizeSessionsForScope: (payload: any) => payload.items,
    restoreSessionsFromCacheForScope() {},
    discardSupersededFailedSubmissions() {},
    syncCurrentWorkDetailsAccessFromSessions() {},
    enforceKnownWorkDetailsAccess() {},
    persistSessionsCache() { persisted++; },
    currentSessionScope: () => state.sortMode === 'favorites' ? 'favorites' : 'all',
    syncCurrentSessionFromList() {},
    mergeSessionSummary: (left: object, right: object) => ({ ...left, ...right }),
    sessionSummaryOnly: (session: object) => session,
    render() {},
    translate: (copy: string) => copy,
    escapeHtml: (copy: string) => copy,
    icon: () => '',
    onUnauthorized: (error: unknown) => unauthorized.push(error),
    ...hooks,
  });
  return { controller, state, context, unauthorized, persisted: () => persisted, nextOwner() { generation++; } };
}

const ids = (sessions: Array<{ id: string }>) => Array.from(sessions, session => session.id);
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

test('overlapping list reads share a verified range and one caller can cancel independently', async () => {
  const head = deferred<{ items: object[]; nextCursor: string }>();
  const confirmation = deferred<boolean>();
  const requests: Array<{ path: string; signal: AbortSignal; trackConnection: boolean }> = [];
  const { controller, state, persisted } = await harness((path, options) => {
    requests.push({ path, ...options });
    if (path === '/api/sessions') return head.promise;
    return { items: [{ id: 'older' }], nextCursor: null };
  });
  state.sessionsByScope.all = [{ id: 'before' }, { id: 'revoked' }];
  state.sessionsQueryByScope.all = '/api/sessions';
  const cancelled = new AbortController();
  const auth = controller.refreshSessionsList({ confirmation: confirmation.promise });
  const background = controller.refreshSessionsList({ background: true });
  const caller = controller.refreshSessionsList({ signal: cancelled.signal });
  await tick();
  cancelled.abort();
  await assert.rejects(caller, { name: 'AbortError' });
  assert.equal(requests[0]!.signal.aborted, false);
  head.resolve({ items: [{ id: 'before', settings: { metadata: { favorite: true } }, goal: { status: 'active' } }], nextCursor: 'next' });
  await tick();
  assert.deepEqual(requests.map(request => request.path), ['/api/sessions', '/api/sessions?cursor=next']);
  assert.ok(requests.every(request => request.trackConnection === false));
  assert.equal(persisted(), 0);
  assert.deepEqual(ids(state.sessions), ['before', 'revoked']);
  confirmation.resolve(true);
  const [initial, shared] = await Promise.all([auth, background]);
  initial[0].id = 'caller mutation';
  initial[0].settings.metadata.favorite = false;
  initial[0].goal.status = 'completed';
  assert.deepEqual(ids(shared), ['before', 'older']);
  assert.equal(shared[0].settings.metadata.favorite, true);
  assert.equal(shared[0].goal.status, 'active');
  assert.deepEqual(ids(state.sessions), ['before', 'older']);
  assert.equal(state.sessions[0].settings.metadata.favorite, true);
  assert.equal(state.sessions[0].goal.status, 'active');
  assert.equal(persisted(), 1);
});

test('losing the last list subscriber or changing project releases the previous request', async () => {
  const requests: Array<{ path: string; signal: AbortSignal; reply: ReturnType<typeof deferred<unknown>> }> = [];
  const { controller, state } = await harness((path, { signal }) => {
    const reply = deferred<unknown>();
    requests.push({ path, signal, reply });
    return reply.promise;
  });
  const caller = new AbortController();
  const subscribing = controller.refreshSessionsList({ signal: caller.signal });
  await tick();
  caller.abort();
  await assert.rejects(subscribing, { name: 'AbortError' });
  assert.equal(requests[0]!.signal.aborted, true);
  assert.equal(state.sessionsLoading, false);

  const previous = controller.refreshSessionsList();
  await tick();
  state.selectedProjectId = 'new';
  controller.syncSelection();
  const next = controller.refreshSessionsList();
  await tick();
  assert.equal(requests[1]!.signal.aborted, true);
  assert.equal(requests[2]!.path, '/api/sessions?projectId=new');
  assert.deepEqual(ids(await previous), []);
  assert.equal(state.sessionsLoading, true);
  requests[2]!.reply.resolve({ items: [{ id: 'new' }] });
  await next;
  requests[1]!.reply.resolve({ items: [{ id: 'old' }] });
  await tick();
  assert.deepEqual(ids(state.sessions), ['new']);
  assert.equal(state.sessionsLoading, false);
});

test('a same-query background refresh clears its error while a failed next page remains retryable', async () => {
  let failHead = false;
  let failOlder = true;
  const { controller, state } = await harness(async path => {
    if (path.includes('cursor=')) {
      if (failOlder) throw httpError(503);
      return { items: [{ id: 'older' }] };
    }
    if (failHead) throw httpError(503);
    return { items: [{ id: 'head' }], nextCursor: 'next' };
  });
  await controller.refreshSessionsList();
  await assert.rejects(controller.loadMoreSessions(), { status: 503 });
  assert.doesNotMatch(controller.renderPagination(), /load-more-sessions-button/u);
  failHead = true;
  await assert.rejects(controller.refreshSessionsList(), { status: 503 });
  assert.equal(controller.errorFor('refresh').transient, true);
  assert.equal(controller.errorFor('more').cursor, 'next');
  assert.deepEqual(ids(state.sessions), ['head']);
  failHead = false;
  await controller.refreshSessionsList({ background: true });
  assert.equal(controller.errorFor('refresh'), null);
  assert.equal(controller.errorFor('more').cursor, 'next');
  failOlder = false;
  await controller.loadMoreSessions();
  assert.equal(controller.errorFor('more'), null);
  assert.deepEqual(ids(state.sessions), ['head', 'older']);
});

test('a partial directory replaces an unverified tail and backs off without clearing a full-range error', async () => {
  let payload: any = httpError(503);
  let delay = 0;
  let poll: (() => void) | undefined;
  let now = 0;
  const paths: string[] = [];
  const { controller, state } = await harness(async path => {
    paths.push(path);
    if (path.includes('cursor=')) return { items: [{ id: 'verified older' }] };
    if (payload instanceof Error) throw payload;
    return payload;
  }, {
    Date: { now: () => now },
    setTimeout(fn: () => void, ms: number) { poll = () => { poll = undefined; fn(); }; delay = ms; return 1; },
    clearTimeout(timer?: number) { if (timer) poll = undefined; },
  });
  state.sessionsByScope.all = [{ id: 'cached head' }, { id: 'old tail' }];
  state.sessionsQueryByScope.all = '/api/sessions';
  await assert.rejects(controller.refreshSessionsList(), { status: 503 });
  payload = { items: [{ id: 'verified preview' }], directoryComplete: false };
  await controller.refreshSessionsList();
  assert.deepEqual(ids(state.sessions), ['verified preview']);
  assert.equal(controller.errorFor('refresh').transient, true);
  assert.equal(delay, 1000);
  now += 1000;
  poll!();
  await tick();
  assert.equal(delay, 2000);
  payload = { items: [{ id: 'verified preview' }], nextCursor: 'next' };
  now += 2000;
  poll!();
  await tick();
  assert.deepEqual(paths, Array(4).fill('/api/sessions'));
  assert.deepEqual(ids(state.sessions), ['verified preview']);
  assert.equal(state.sessionsNextCursorByScope.all, 'next');
  assert.equal(state.sessionsIndexing, false);
  assert.equal(controller.errorFor('refresh').transient, true);
  await controller.loadMoreSessions();
  assert.equal(paths.at(-1), '/api/sessions?cursor=next');
  assert.deepEqual(ids(state.sessions), ['verified preview', 'verified older']);
  await controller.refreshSessionsList();
  assert.deepEqual(paths.slice(-2), ['/api/sessions', '/api/sessions?cursor=next']);
  assert.equal(poll, undefined);
  assert.equal(state.sessionsIndexing, false);
  assert.equal(controller.errorFor('refresh'), null);
  assert.deepEqual(ids(state.sessions), ['verified preview', 'verified older']);
});

test('a forbidden list removes its cached summaries and only an unauthorized response invokes login handling', async () => {
  let status = 403;
  const { controller, state, unauthorized } = await harness(async () => { throw httpError(status); });
  state.sessionsByScope.all = [{ id: 'cached' }];
  state.sessionsQueryByScope.all = '/api/sessions';
  await assert.rejects(controller.refreshSessionsList(), { status: 403 });
  assert.deepEqual(ids(state.sessions), []);
  assert.deepEqual(ids(state.sessionsByScope.all), []);
  assert.equal(controller.errorFor('refresh').transient, false);
  assert.equal(controller.errorFor('refresh').status, 403);
  assert.equal(unauthorized.length, 0);
  status = 401;
  await assert.rejects(controller.refreshSessionsList(), { status: 401 });
  assert.equal(unauthorized.length, 1);
});

function rows(count: number) {
  return Array.from({ length: count }, (_, index) => ({ id: `session-${index + 1}`, listOrderAt: count - index }));
}

function directoryPage(path: string, items: Array<{ id: string; listOrderAt: number }>) {
  const query = new URL(path, 'https://fixture.invalid').searchParams;
  return paginateSessionList(items, {
    scope: query.get('projectId') || 'all', principalId: 'user',
    windowCursor: query.get('window'), limit: query.get('limit'), cursor: query.get('cursor'),
    anchorId: query.get('anchor'), anchorOffset: query.get('anchorOffset'),
  });
}

test('directory navigation replaces a bounded window and can retrieve every evicted summary in either direction', async () => {
  const catalog = rows(600);
  const paths: string[] = [];
  const { controller, state } = await harness(async path => {
    paths.push(path);
    return directoryPage(path, catalog);
  });
  await controller.refreshSessionsList();
  assert.equal(state.sessions.length, 30);
  const encountered = new Set(ids(state.sessions));
  for (let step = 0; state.sessionsNextCursorByScope.all; step++) {
    assert.ok(step < 21, 'older cursor progresses');
    const requests = paths.length;
    await controller.loadMoreSessions();
    assert.equal(paths.length - requests, 1);
    assert.ok(state.sessions.length <= 90);
    assert.deepEqual(ids(state.sessions), ids(state.sessionsByScope.all));
    for (const id of ids(state.sessions)) encountered.add(id);
  }
  assert.equal(encountered.size, 600);
  assert.equal(state.sessions.at(-1)?.id, 'session-600');
  assert.ok(!state.sessions.some(row => row.id === 'session-1'));
  for (let step = 0; state.sessions[0]?.id !== 'session-1'; step++) {
    assert.ok(step < 21, 'newer cursor terminates at the head');
    const requests = paths.length;
    await controller.loadNewerSessions();
    assert.equal(paths.length - requests, 1);
    assert.ok(state.sessions.length <= 90);
  }
  assert.equal(state.sessions.length, 90);
  await controller.loadLatestSessions();
  assert.equal(state.sessions.length, 30);
});

test('an anchored directory refresh removes revoked rows and clears other cached scope revisions', async () => {
  let catalog = rows(180);
  let revision = 'before';
  let anchor: { id: string; offset: number; scrolled: boolean } | null = null;
  const paths: string[] = [];
  const { controller, state } = await harness(async path => {
    paths.push(path);
    return { ...directoryPage(path, catalog), accessRevision: revision };
  }, {}, { captureAnchor: () => anchor });
  await controller.refreshSessionsList();
  await controller.loadMoreSessions();
  await controller.loadMoreSessions();
  await controller.loadMoreSessions();
  assert.equal(state.sessions[0]?.id, 'session-31');
  state.sessionsByScope.favorites = [state.sessions[2]!];
  anchor = { id: 'session-43', offset: 12, scrolled: true };
  catalog = catalog.filter(row => !['session-32', 'session-33'].includes(row.id));
  revision = 'after';
  const before = paths.length;
  await controller.refreshSessionsList();
  assert.equal(paths.length - before, 1);
  assert.match(paths.at(-1)!, /anchor=session-43&anchorOffset=12/u);
  assert.equal(state.sessions[12]?.id, anchor.id);
  assert.ok(!state.sessions.some(row => ['session-32', 'session-33'].includes(row.id)));
  assert.deepEqual(ids(state.sessionsByScope.favorites), []);
});

test('a failed modern boundary keeps the window and a late response cannot overwrite a new project', async () => {
  const catalog = rows(180);
  let failure = false;
  let pause: ReturnType<typeof deferred<void>> | null = null;
  let signal: AbortSignal | undefined;
  const { controller, state } = await harness(async (path, options) => {
    if (failure) throw httpError(503);
    if (pause) {
      signal = options.signal;
      await pause.promise;
    }
    return directoryPage(path, path.includes('projectId=other') ? [{ id: 'other', listOrderAt: 1 }] : catalog);
  });
  await controller.refreshSessionsList();
  failure = true;
  await assert.rejects(controller.loadMoreSessions(), { status: 503 });
  assert.equal(controller.errorFor('more').status, 503);
  assert.equal(state.sessions.length, 30);
  failure = false;
  await controller.loadMoreSessions();
  assert.equal(state.sessions.length, 60);
  assert.equal(controller.errorFor('more'), null);
  const delayed = deferred<void>();
  pause = delayed;
  const stale = controller.loadMoreSessions();
  await tick();
  pause = null;
  state.selectedProjectId = 'other';
  controller.syncSelection();
  assert.ok(signal?.aborted);
  await controller.refreshSessionsList();
  delayed.resolve();
  await stale;
  assert.deepEqual(ids(state.sessions), ['other']);
  assert.equal(controller.errorFor('more'), null);
});

test('a delayed response from a previously selected managed scope cannot reset the current scope', async () => {
  let delay: ReturnType<typeof deferred<unknown>> | null = null;
  let signal: AbortSignal | undefined;
  const { controller, state } = await harness(async (path, options) => {
    if (path.includes('favorite=true')) return {
      ...directoryPage(path, [{ id: 'favorite-current', listOrderAt: 1 }]), accessRevision: 'current',
    };
    if (delay) {
      signal = options.signal;
      return delay.promise;
    }
    return { ...directoryPage(path, rows(40)), accessRevision: 'current' };
  }, {}, { isManaged: () => true });
  await controller.refreshSessionsList();
  const later = deferred<unknown>();
  delay = later;
  const stale = controller.refreshSessionsList();
  await tick();
  state.sortMode = 'favorites';
  controller.syncSelection();
  assert.equal(signal?.aborted, true);
  await controller.refreshSessionsList({ scope: 'favorites' });
  later.resolve({ ...directoryPage('/api/sessions', rows(40)), accessRevision: 'different' });
  assert.deepEqual(ids(await stale), []);
  assert.deepEqual(ids(state.sessions), ['favorite-current']);
  assert.deepEqual(ids(state.sessionsByScope.favorites), ['favorite-current']);
});

test('local or late summaries stay within a loaded directory window and the all-scope cap', async () => {
  const catalog = rows(200);
  const { controller, state } = await harness(async path => directoryPage(path, catalog));
  const compare = (a: { listOrderAt: number }, b: { listOrderAt: number }) => b.listOrderAt - a.listOrderAt;
  await controller.refreshSessionsList();
  const newer = { id: 'newer', listOrderAt: 201 };
  controller.upsertRows('all', state.sessions, newer, compare);
  assert.equal(state.sessions.length, 30);
  assert.equal(state.sessions[0]?.id, newer.id);
  await controller.loadMoreSessions();
  await controller.loadMoreSessions();
  await controller.loadMoreSessions();
  assert.equal(state.sessions[0]?.id, 'session-31');
  controller.upsertRows('all', state.sessions, newer, compare);
  controller.upsertRows('all', state.sessions, catalog.at(-1), compare);
  assert.equal(state.sessions.length, 90);
  assert.ok(!state.sessions.some(row => row.id === newer.id || row.id === 'session-200'));
  for (const row of catalog) controller.upsertRows('archived', state.sessionsByScope.archived, row, compare);
  assert.equal(state.sessionsByScope.archived.length, 90);
});

test('an old list response can reach the full catalog with a bounded local page', async () => {
  const catalog = rows(125);
  const { controller, state } = await harness(async path => {
    const offset = Number(new URL(path, 'https://fixture.invalid').searchParams.get('cursor') || 0);
    return { items: catalog.slice(offset, offset + 30), nextCursor: offset + 30 < catalog.length ? String(offset + 30) : null };
  });
  await controller.refreshSessionsList();
  const seen = new Set(ids(state.sessions));
  while (state.sessionsNextCursorByScope.all) {
    await controller.loadMoreSessions();
    assert.ok(state.sessions.length <= 90);
    ids(state.sessions).forEach(id => seen.add(id));
  }
  assert.equal(seen.size, catalog.length);
  await controller.loadLatestSessions();
  assert.deepEqual(ids(state.sessions), ids(catalog.slice(0, 30)));
});

test('an invalid modern cursor keeps its range until an authorized anchor retry', async () => {
  let catalog = rows(180);
  let invalid = false;
  const paths: string[] = [];
  const { controller, state } = await harness(async path => {
    paths.push(path);
    if (invalid) throw Object.assign(httpError(400), { payload: { error: 'invalid_cursor' } });
    return directoryPage(path, catalog);
  });
  await controller.refreshSessionsList();
  for (let count = 0; count < 3; count++) await controller.loadMoreSessions();
  assert.equal(state.sessions[0]?.id, 'session-31');
  invalid = true;
  const before = paths.length;
  await assert.rejects(controller.loadNewerSessions(), { status: 400 });
  assert.equal(paths.length - before, 1);
  assert.equal(state.sessions[0]?.id, 'session-31');
  assert.equal(controller.errorFor('newer').cursorInvalid, true);
  invalid = false;
  catalog = catalog.filter(row => row.id !== 'session-31');
  await controller.loadNewerSessions();
  assert.match(paths.at(-1)!, /window=head&limit=90&anchor=session-31/u);
  assert.ok(!state.sessions.some(row => row.id === 'session-31'));
  assert.equal(controller.errorFor('newer'), null);
  assert.match(controller.renderPagination('newer'), /The original position is unavailable/u);
});
