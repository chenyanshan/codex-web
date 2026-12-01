import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

async function network(overrides = {}) {
  const context: any = { AbortController, setTimeout, clearTimeout, ...overrides };
  vm.runInNewContext(await readFile(new URL('../public/network-recovery.js', import.meta.url), 'utf8'), context);
  return context.CodexWebNetworkRecovery;
}

test('edge proxy 5xx failures recover without classifying authentication or input errors as retryable', async () => {
  const api = await network();
  for (const status of [408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 599]) {
    assert.equal(api.retryable({ status }), true, `HTTP ${status} must preserve the running turn`);
  }
  for (const status of [400, 401, 403, 404, 409, 422, 501, 505, 600]) assert.equal(api.retryable({ status }), false);
});

test('ordinary request deadlines and caller cancellation settle non-cooperative requests', async () => {
  const api = await network();
  let signal: AbortSignal | null = null;
  await assert.rejects(api.bounded((value: AbortSignal) => { signal = value; return new Promise(() => {}); }, { timeoutMs: 5 }), { name: 'TimeoutError' });
  assert.equal(signal!.aborted, true);
  const caller = new AbortController();
  const request = api.bounded(() => new Promise(() => {}), { signal: caller.signal, timeoutMs: 1000 });
  caller.abort();
  await assert.rejects(request, { name: 'AbortError' });
  assert.equal(await api.bounded(async () => 'ready', { timeoutMs: 5 }), 'ready');
});

async function connectionHarness(overrides: Record<string, any> = {}) {
  const api = await network();
  const state = { error: '', pendingTurn: false };
  const connection = api.createConnectionState({
    state, owner: () => 'device', changed() {}, request: async () => ({ ok: true }),
    canCheck: () => true, recover: async () => true, ...overrides,
  });
  return { connection, state };
}

test('connection presentation separates transient sync, prolonged delay and offline without changing execution', async () => {
  let now = 1000;
  const navigator = { onLine: true };
  const api = await network({ Date: { now: () => now }, navigator });
  const state: any = { sessionId: 'session_1', pendingTurn: true, turnId: 'turn_1', streamConnection: 'connected' };
  const connection = api.createConnectionState({ state, owner: () => 'user', changed() {},
    request: async () => ({}), canCheck: () => true, recover: async () => false });
  connection.failed('api:/api/sessions/session_1/status', { status: 502 });
  assert.equal(connection.label(), 'Syncing');
  assert.equal(connection.presentation().tone, 'muted');
  assert.equal(connection.presentation().detail, 'HTTP 502');
  now += 29000;
  connection.failed('api:/api/sessions/session_1/status', { status: 503 });
  assert.equal(connection.label(), 'Syncing');
  now += 1000;
  assert.equal(connection.label(), 'Sync delayed', 'repeat failures do not restart the grace period');
  assert.equal(connection.presentation().tone, 'warn');
  await connection.check();
  assert.equal(connection.label(), 'Sync delayed', 'health alone cannot clear delayed session synchronization');
  navigator.onLine = false;
  assert.equal(connection.label(), 'Network offline');
  assert.equal(state.pendingTurn, true);
  assert.equal(state.turnId, 'turn_1');
  navigator.onLine = true;
  connection.succeeded('api:/api/sessions/session_1/status', connection.ticket());
  assert.equal(connection.label(), '');
  connection.failed('api:/api/sessions/session_1/status', { status: 502 });
  assert.equal(connection.presentation().tone, 'muted', 'a new outage starts a new grace period');
});

test('EOF, handshake and observation recovery use the same neutral sync feedback', async () => {
  let now = 0;
  const api = await network({ Date: { now: () => now } });
  const state: any = { sessionId: 'one', pendingTurn: true, turnId: 'turn', streamConnection: 'reconnecting' };
  const connection = api.createConnectionState({ state, owner: () => 'user', changed() {} });
  assert.equal(connection.label(), 'Syncing');
  state.streamConnection = 'connecting';
  now = 31000;
  assert.equal(connection.label(), 'Sync delayed');
  state.streamConnection = 'connected';
  assert.equal(connection.label(), '');
  state.currentSession = { turnActivity: { turnId: 'turn', observation: 'disconnected' } };
  assert.equal(connection.label(), 'Syncing');
  state.currentSession.turnActivity.turnId = 'obsolete';
  assert.equal(connection.label(), '');
  state.pendingTurn = false;
  state.streamConnection = 'reconnecting';
  assert.equal(connection.label(), '', 'a finished turn does not need a stream');
});

test('other session and auxiliary API failures do not label the current session as disconnected', async () => {
  const state: any = { sessionId: 'one.+', pendingTurn: true };
  const { connection } = await connectionHarness({ state });
  for (const scope of ['api:/api/models', 'api:/api/sessions/other/status', 'api:/api/sessions/one.+/attachments']) {
    connection.failed(scope, { status: 503 });
  }
  assert.equal(connection.label(), '');
  connection.failed('api:/api/sessions/one.%2B/status', { status: 502 });
  assert.equal(connection.label(), 'Syncing');
  assert.equal(connection.presentation().detail, 'HTTP 502');
  connection.failed('stream', { status: 504 });
  state.sessionId = 'new';
  assert.equal(connection.label(), '', 'the previous session stream failure does not follow navigation');
});

test('connection failures retain HTTP codes across unrelated successes and ignore obsolete successes', async () => {
  const { connection, state } = await connectionHarness();
  const earlier = connection.ticket();
  connection.failed('status', { status: 502, message: 'HTTP 502' }, earlier);
  connection.succeeded('models', connection.ticket());
  connection.succeeded('status', earlier);
  assert.match(connection.presentation().detail, /HTTP 502/u);
  connection.failed('files', { status: 503 });
  connection.failed('status', { status: 504, message: 'HTTP 504' });
  assert.match(connection.presentation().detail, /HTTP 504/u, 'the newest failure wins even when an existing scope is updated');
  state.error = 'HTTP 504';
  connection.succeeded('status', connection.ticket());
  assert.equal(state.error, '');
  assert.match(connection.presentation().detail, /HTTP 503/u);
  connection.succeeded('files', connection.ticket());
  assert.equal(connection.label(), '');
  for (const error of [{ name: 'AbortError', message: 'Request cancelled' }, { status: 401 }, { status: 403 }]) connection.failed('status', error);
  assert.equal(connection.label(), '');
});

test('recovery requires a confirmed session and keeps an active stream failure until its handshake succeeds', async () => {
  let confirmed = false;
  const { connection, state } = await connectionHarness({ recover: async () => confirmed });
  state.pendingTurn = true;
  connection.failed('stream', { status: 502, message: 'HTTP 502' });
  connection.failed('status', { status: 502, message: 'HTTP 502' });
  await connection.check();
  assert.match(connection.presentation().detail, /HTTP 502/u);
  confirmed = true;
  await connection.check();
  assert.match(connection.presentation().detail, /HTTP 502/u, 'an available API does not prove the active stream recovered');
  assert.equal(state.pendingTurn, true);
  connection.succeeded('stream', connection.ticket());
  assert.equal(connection.label(), '');

  connection.failed('stream', { status: 502, message: 'HTTP 502' });
  state.pendingTurn = false;
  await connection.check();
  assert.equal(connection.label(), '', 'an authoritative terminal session no longer needs a stream');
});

test('a verified recovery rejects old failures but preserves new failures arriving during a probe', async () => {
  let resolveHealth!: () => void;
  const { connection } = await connectionHarness({ request: () => new Promise<void>(resolve => { resolveHealth = resolve; }) });
  const stale = connection.ticket();
  connection.failed('status', { status: 502 });
  const recovering = connection.check();
  assert.equal(connection.check(), recovering, 'concurrent checks share one probe');
  connection.failed('files', { status: 503 });
  resolveHealth(); await recovering;
  assert.match(connection.presentation().detail, /HTTP 503/u);
  const confirmed = connection.check(); resolveHealth(); await confirmed;
  assert.equal(connection.label(), '');
  connection.failed('status', { status: 502 }, stale);
  assert.equal(connection.label(), '');
  connection.failed('status', { status: 504 }, connection.ticket());
  assert.match(connection.presentation().detail, /HTTP 504/u);
});

test('changing accounts isolates failure state and never waits for the old account probe', async () => {
  let owner = 'old';
  const probes: Array<() => void> = [];
  const { connection } = await connectionHarness({ owner: () => owner, request: () => new Promise<void>(resolve => probes.push(resolve)) });
  const oldTicket = connection.ticket();
  connection.failed('status', { status: 502 });
  const oldProbe = connection.check();
  owner = 'new';
  assert.equal(connection.label(), '');
  connection.failed('status', { status: 504 });
  const newProbe = connection.check();
  assert.equal(probes.length, 2);
  probes[0](); await oldProbe;
  assert.match(connection.presentation().detail, /HTTP 504/u);
  probes[1](); await newProbe;
  connection.failed('status', { status: 502 }, oldTicket);
  assert.equal(connection.label(), '');
});

test('automatic probes back off after partial recovery without delaying a manual check', async () => {
  let now = 0;
  let probes = 0;
  let recovered = false;
  const api = await network({ Date: { now: () => now } });
  const connection = api.createConnectionState({
    owner: () => 'device', state: { error: '', pendingTurn: false }, changed() {},
    request: async () => { probes++; },
    canCheck: () => true, recover: async () => recovered,
  });
  connection.failed('status', { status: 503 });
  await connection.check({ automatic: true });
  now = 999;
  await connection.check({ automatic: true });
  assert.equal(probes, 1);
  assert.match(connection.presentation().detail, /HTTP 503/u);
  now = 1000;
  await connection.check({ automatic: true });
  now = 2999;
  await connection.check({ automatic: true });
  assert.equal(probes, 2);
  recovered = true;
  await connection.check();
  assert.equal(probes, 3);
  assert.equal(connection.label(), '');
});

test('API transport retains gateway status from HTML and preserves request, auth and rename behavior', async () => {
  let gateway = true;
  const calls: any[] = [];
  const failures: any[] = [];
  const successes: any[] = [];
  const api = await network({ fetch: async (path: string, options: any) => {
    calls.push({ path, ...options });
    return gateway
      ? { ok: false, status: 502, json: async () => { throw new SyntaxError('HTML'); } }
      : { ok: true, status: options.method === 'DELETE' ? 204 : 200, json: async () => ({ name: 'server title' }) };
  } });
  const client = api.createApiClient({ state: { token: 'test-token' },
    rename: { capture: () => 'request-title', reconcile: (payload: any, title: string) => ({ ...payload, title }) },
    connection: { ticket: () => 'ticket', failed: (...args: any[]) => failures.push(args), succeeded: (...args: any[]) => successes.push(args) },
  });
  await assert.rejects(client.request('/api/sessions?limit=10'), { status: 502, message: 'HTTP 502' });
  assert.equal(failures[0][0], 'api:/api/sessions');
  await assert.rejects(client.request('/api/health', { trackConnection: false }), { status: 502 });
  assert.equal(failures.length, 1);
  gateway = false;
  const result = await client.request('/api/sessions', { method: 'POST', body: { name: 'new' } });
  assert.equal(result.title, 'request-title');
  assert.equal(calls.at(-1).headers.Authorization, 'Bearer test-token');
  assert.equal(calls.at(-1).headers['Content-Type'], 'application/json');
  assert.equal(calls.at(-1).body, '{"name":"new"}');
  assert.equal(successes[0][0], 'api:/api/sessions');
  assert.equal(await client.request('/api/session', { method: 'DELETE', skipAuth: true }), null);
  assert.equal(calls.at(-1).headers.Authorization, undefined);
});

test('SSE recovery uses HTTP status independently of gateway response bodies and rejects permission failures', async () => {
  const api = await network();
  for (const status of [408, 425, 429, 500, 502, 503, 504]) assert.equal(api.retryable({ status, message: '<html>Gateway failure</html>' }), true);
  for (const status of [400, 401, 403, 404, 409, 501, 505]) assert.equal(api.retryable({ status, message: 'network error' }), false);
});

test('compact history/status arrive independently and confirmed status beats a late timeline snapshot', async () => {
  const context: any = { AbortController, structuredClone };
  vm.runInNewContext(await readFile(new URL('../public/session-loader.js', import.meta.url), 'utf8'), context);
  for (const first of ['status', 'timeline']) {
    const resolve: Record<string, (value: unknown) => void> = {};
    const stages: any[] = [];
    const load = context.CodexWebSessionLoader.createLoader({
      state: { timelineCache: new Map() }, apiFetch: (path: string) => new Promise((done) => { resolve[path.includes('/status') ? 'status' : 'timeline'] = done; }),
      isFatalSessionOpenError: () => false, timelinesHaveStableOverlap: () => false, mergeLatestTimelineHistory: (_cached: unknown[], items: unknown[]) => items,
    });
    const loading = load({ id: 'one' }, { onProgress: (payload: unknown) => stages.push(payload) });
    const payloads = {
      status: { session: { id: 'one', activeTurnId: 'active', activityState: 'running' } },
      timeline: { session: { id: 'one', activeTurnId: null, activityState: 'idle' }, items: [{ id: 'message', text: 'Already here' }], hasMore: false },
    };
    resolve[first](payloads[first]);
    await new Promise((done) => setImmediate(done));
    assert.equal(stages.length, 1);
    assert.equal(stages[0].statusError, ''); assert.equal(stages[0].historyError, '');
    assert.equal(stages[0].statusPending, first === 'timeline');
    assert.equal(stages[0].historyPending, first === 'status');
    resolve[first === 'status' ? 'timeline' : 'status'](payloads[first === 'status' ? 'timeline' : 'status']);
    const result = await loading;
    assert.equal(result.session.activeTurnId, 'active');
    assert.equal(result.session.timeline[0].text, 'Already here');
    assert.equal(stages.length, 2);
  }
});

test('execution summaries prefer freshness and otherwise retain an active turn from either compact source', async () => {
  const context: any = { AbortController, structuredClone };
  vm.runInNewContext(await readFile(new URL('../public/session-loader.js', import.meta.url), 'utf8'), context);
  const active = { activeTurnId: 'running', activityState: 'running' };
  const idle = { activeTurnId: null, activityState: 'idle' };
  for (const [status, timeline, expected] of [
    [active, idle, 'running'], [idle, active, 'running'],
    [{ ...active, updatedAt: 2 }, { ...idle, updatedAt: 1 }, 'running'],
    [{ ...idle, updatedAt: 1 }, { ...active, updatedAt: 2 }, 'running'],
    [{ ...idle, lastBusinessActivityAt: 3 }, { ...active, lastBusinessActivityAt: 2 }, null],
    [{ ...active, updatedAt: 2 }, { ...idle, updatedAt: 3 }, null],
  ] as const) {
    const load = context.CodexWebSessionLoader.createLoader({ state: { timelineCache: new Map() },
      apiFetch: async (path: string) => path.includes('/status') ? { session: { id: 'one', ...status }, turnSnapshot: { turnId: 'wrong' } } : { session: { id: 'one', ...timeline }, items: [], turnSnapshot: { turnId: 'running' } },
      isFatalSessionOpenError: () => false, timelinesHaveStableOverlap: () => false, mergeLatestTimelineHistory: (_cached: unknown[], items: unknown[]) => items });
    const result = await load({ id: 'one' });
    assert.equal(result.session.activeTurnId, expected);
    assert.equal(result.turnSnapshot?.turnId || null, expected);
  }
});

test('late models fill untouched defaults while preserving explicit draft reasoning and permissions', async () => {
  const api = await network();
  for (const edited of [false, true]) {
    const state: any = { token: 'owner', sessionId: null, model: 'fallback', reasoningEffort: 'ultra', permissionPreset: 'full-access', draftSettingsEdited: {} };
    let deliver!: (value: any) => void;
    const request = new Promise((resolve) => { deliver = resolve; });
    const recovery = api.createAuthRecovery({ state, getGeneration: () => 1, isAuthRequestCurrent: () => true, render() {},
      initializeDefaultThreadSettingsFromCodex: (defaults: any) => { state.defaults = defaults; },
      applyDefaultSettings: () => { state.model = state.defaults.model; state.reasoningEffort = state.defaults.reasoningEffort; state.permissionPreset = 'full-access'; },
    });
    const loading = recovery.loadModels(request);
    if (edited) {
      state.reasoningEffort = 'low'; state.permissionPreset = 'read-only';
      state.draftSettingsEdited = { reasoningEffort: true, permissionPreset: true };
    }
    deliver({ items: [], defaults: { model: 'new-default-model', reasoningEffort: 'high' } });
    await loading;
    assert.equal(state.model, 'new-default-model');
    assert.equal(state.reasoningEffort, edited ? 'low' : 'high');
    assert.equal(state.permissionPreset, edited ? 'read-only' : 'full-access');
  }
});

test('auth restore failure owns its feedback and repeated automatic triggers share a backed-off attempt', async () => {
  let now = 0;
  let attempts = 0;
  let failAuth = true;
  let failList = false;
  let queue: { fn: () => void; delay: number } | null = null;
  const api = await network({
    Date: { now: () => now },
    setTimeout(fn: () => void, delay: number) { queue = { fn, delay }; return 1; },
    clearTimeout() { queue = null; },
  });
  const state: any = { token: 'owner', authSession: { id: 'cached' }, error: 'Draft storage error', sessionsError: 'List feedback' };
  const handled: unknown[] = [];
  const listConfirmations: boolean[] = [];
  const recovery = api.createAuthRecovery({
    state, getGeneration: () => 1, isAuthRequestCurrent: () => true, render() {},
    apiFetch: async (path: string) => {
      if (path !== '/api/auth/me') return { items: [] };
      attempts++;
      if (failAuth) throw Object.assign(new Error('Network unavailable'), { status: 503 });
      return { session: { id: 'new-session' } };
    },
    refreshSessionsList: async ({ confirmation, scope }: { confirmation: Promise<boolean>; scope: string }) => {
      assert.equal(scope, 'favorites');
      listConfirmations.push(await confirmation);
      if (failList) throw Object.assign(new Error('List unavailable'), { status: 503 });
    },
    currentSessionScope: () => 'favorites',
    isCachedAuthPrincipalPending: () => true,
    replayActiveTurnAfterPrincipalConfirmation() {},
    resolvePendingWorkDetailsPolicy() {},
    refreshProjectsList: async () => [],
    applyGlobalSettingsPayload() {},
    initializeDefaultThreadSettingsFromCodex() {},
    restoreWorkspaceStateFromCache() {},
    applyDefaultSettings() {},
    drainSubmissionOutbox() {},
    handleApiError: (error: unknown) => handled.push(error),
  });
  assert.equal(await recovery.restore(), false);
  assert.equal(recovery.restoreFeedback().failed, true);
  assert.equal(state.sessionsError, 'List feedback');
  assert.equal(state.error, 'Draft storage error');
  assert.equal(state.authSession.id, 'cached');
  const retry = recovery.restore({ automatic: true });
  assert.equal(recovery.restore({ automatic: true }), retry);
  assert.equal(queue!.delay, 1000);
  assert.equal(attempts, 1);
  now = 1000;
  queue!.fn();
  assert.equal(await retry, false);
  assert.equal(attempts, 2);
  const deferred = recovery.restore({ automatic: true });
  assert.equal(queue!.delay, 2000);
  failAuth = false;
  failList = true;
  const manual = recovery.restore();
  assert.equal(recovery.restore({ automatic: true }), manual);
  assert.equal(await deferred, false);
  assert.equal(await manual, true);
  assert.equal(attempts, 3);
  assert.deepEqual(listConfirmations, [false, false, true]);
  assert.equal(recovery.needsRecovery(), false);
  assert.equal(recovery.restoreFeedback().failed, false);
  assert.equal(handled.length, 0);
  assert.equal(state.error, 'Draft storage error');
  assert.equal(state.sessionsError, 'List feedback');
});

test('activity watchdog calibrates once after ten minutes of unchanged progress without treating a wait as failure', async () => {
  let now = 600000, calls = 0;
  const api = await network({ Date: { now: () => now } });
  const state = { pendingTurn: true, turnId: 'turn', currentSession: { turnActivity: { lastProgressAt: 1 } } };
  const recovery = api.createObservationRecovery({ getState: () => state, getOwner: () => 'owner', eligible: () => true,
    refresh: async () => { calls++; return state.currentSession; } });
  await recovery.check(); assert.equal(calls, 0);
  now += 1; await recovery.check(); await recovery.check(); assert.equal(calls, 1);
  now += 600000; await recovery.check(); assert.equal(calls, 1);
  state.currentSession.turnActivity.lastProgressAt = now;
  now += 600000; await recovery.check(); assert.equal(calls, 2);
  assert.equal(state.pendingTurn, true);
});

test('oversized snapshot invalidation retries after throttle and cannot start parallel calibration', async () => {
  let now = 1000000, calls = 0, owner = 'a';
  let complete: (value: any) => void = () => {};
  const api = await network({ Date: { now: () => now } });
  const state = { pendingTurn: true, turnId: 'turn', currentSession: { turnActivity: { lastProgressAt: now } } };
  const recovery = api.createObservationRecovery({ getState: () => state, getOwner: () => owner, eligible: () => true,
    refresh: () => { calls++; return new Promise(resolve => { complete = resolve; }); } });
  recovery.invalidate();
  const first = recovery.check(true);
  now += 30001; await recovery.check(); assert.equal(calls, 1);
  complete(null); await first; assert.equal(recovery.isPending(), true);
  const retry = recovery.check(); assert.equal(calls, 2);
  complete(state.currentSession); await retry; assert.equal(recovery.isPending(), false);
  recovery.invalidate(); await recovery.check(true); assert.equal(calls, 2);
  now += 30001;
  const later = recovery.check(); assert.equal(calls, 3);
  owner = 'b'; assert.equal(recovery.isPending(), false);
  complete(state.currentSession); await later; assert.equal(recovery.isPending(), false);
});
