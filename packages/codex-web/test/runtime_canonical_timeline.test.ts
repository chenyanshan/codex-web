import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { CanonicalTimelineStore } from '../src/canonical_timeline.js';
import { CodexWebRuntime } from '../src/runtime.js';

test('accepted user and assistant stream rows hydrate to identical history identities and snapshot versions', async () => {
  let thread: any = { threadId: 'session', cwd: '/tmp', title: 'Test', turns: [], updatedAt: 1 };
  let resolveTurn!: (value: any) => void;
  let callbacks: any;
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/tmp', client: {
    listModels: async () => [], readUsage: async () => null,
    listThreads: async () => ({items:[thread],nextCursor:null}),
    readThread: async () => thread, startThread: async () => thread,
    resumeThread: async () => thread, writeConfigValue: async () => {},
    startTurn: async (args: any) => {
      callbacks = args;
      await args.onTurnStarted({threadId:'session',turnId:'turn'});
      return new Promise(resolve => { resolveTurn = resolve; });
    }, steerTurn: async () => ({ turnId: 'turn' }), interruptTurn: async () => {}, respondToApproval: async () => {},
  } as any });
  try {
    await runtime.startTurn('session', { text: 'question', clientMessageId: 'submission-hash' });
    const lagging = await runtime.readSessionTimeline('session');
    assert.equal(lagging?.timeline.filter(item => item.role === 'user').length, 1);
    await callbacks.onProgress({ text: 'answer', delta: 'answer', itemId: 'native-answer', outputKind: 'final_answer', eventType: 'delta' });
    const live = runtime.getTurnEvents('turn').map(entry => entry.event);
    const user = live.find(event => event.type === 'user.message')!;
    const assistant = live.find(event => event.type === 'assistant.delta')!;
    assert.ok(user.timeline);
    assert.ok(assistant.timeline);
    assert.ok(user.timeline!.position < assistant.timeline!.position);
    thread = { ...thread, updatedAt: 2, turns: [{ id: 'turn', status: 'completed', items: [
      { id: 'native-user', type: 'userMessage', role: 'user', text: 'question normalized by provider' },
      { id: 'native-answer', type: 'agentMessage', role: 'assistant', text: 'answer', phase: 'final_answer' },
    ] }] };
    const hydrated = await runtime.readSession('session');
    assert.deepEqual(hydrated!.timeline.map(item => item.id), [user.timeline!.id, assistant.timeline!.id]);
    assert.ok(hydrated!.timeline[0].timeline?.aliases.includes('submission-hash'));
    const projectedUser = runtime.getTurnEventSnapshot('turn').find(entry => entry.event.type === 'user.message')!;
    assert.equal((projectedUser.event as any).text, 'question normalized by provider');
    assert.deepEqual(projectedUser.event.timeline, hydrated!.timeline[0].timeline);
    const projected = runtime.getTurnEventSnapshot('turn').find(entry => entry.event.type === 'assistant.delta')!;
    assert.deepEqual(projected.event.timeline, hydrated!.timeline[1].timeline);
    assert.equal(projected.event.timelineCheckpoint?.revision, hydrated!.timelineCheckpoint?.revision);
    const rawClientId = 'raw-steer-submission';
    const hashedClientId = createHash('sha256').update(rawClientId).digest('hex').slice(0, 24);
    await runtime.steerTurnForThread('session', 'turn', { text: 'follow up', clientMessageId: hashedClientId }, rawClientId);
    const steer = runtime.getTurnEvents('turn').map(entry => entry.event).find(event => event.type === 'user.message' && event.clientMessageId === hashedClientId)!;
    assert.equal((steer as any).itemId, undefined);
    thread = { ...thread, updatedAt: 3, turns: [{ ...thread.turns[0], items: [...thread.turns[0].items,
      { id: 'native-steer', type: 'userMessage', role: 'user', text: 'follow up', raw: { clientId: rawClientId } },
    ] }] };
    const steeredHistory = await runtime.readSessionTimeline('session');
    assert.equal(steeredHistory?.timeline.filter(item => item.text === 'follow up').length, 1);
    assert.equal(steeredHistory?.timeline.find(item => item.text === 'follow up')?.id, steer.timeline?.id);
    resolveTurn({ turnId: 'turn', threadId: 'session', status: 'completed', outputText: 'answer' });
    await new Promise(resolve => setTimeout(resolve, 0));
  } finally { await runtime.stop(); }
});

test('durable write failure after provider acceptance reports uncertainty, never known failure', async () => {
  const original = CanonicalTimelineStore.prototype.upsert;
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/tmp', client: {
    listModels: async () => [], readUsage: async () => null,
    listThreads: async () => ({items:[],nextCursor:null}),
    readThread: async () => ({threadId:'s',cwd:'/tmp',title:'T',turns:[]}),
    resumeThread: async () => ({threadId:'s'}), writeConfigValue: async () => {},
    startTurn: async (args: any) => { await args.onTurnStarted({threadId:'s',turnId:'t'}); return {turnId:'t'}; },
  } as any });
  try {
    CanonicalTimelineStore.prototype.upsert = () => { throw new Error('disk full'); };
    await assert.rejects(runtime.startTurn('s', {text:'accepted'}), (error: any) => error.code === 'app_server_response_uncertain');
    assert.equal(runtime.getTurnEvents('t').some(entry => entry.event.type === 'turn.failed'), false);
    assert.equal(runtime.getTurnEvents('t').some(entry => entry.event.type === 'turn.observation_interrupted'), true);
  } finally { CanonicalTimelineStore.prototype.upsert = original; await runtime.stop(); }
});

test('the first steered user message in an automatic goal turn keeps its client identity', async () => {
  const rawClientId = 'goal-steer-submission';
  const clientMessageId = createHash('sha256').update(rawClientId).digest('hex').slice(0, 24);
  let thread: any = { threadId: 'goal-session', cwd: '/tmp', turns: [
    { id: 'goal-turn', status: 'inProgress', items: [
      { id: 'progress', type: 'agentMessage', role: 'assistant', text: 'Working on the goal', phase: 'commentary' },
    ] },
  ] };
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/tmp', client: {
    readThread: async () => thread, steerTurn: async () => ({ turnId: 'goal-turn' }),
  } as any });
  try {
    await runtime.readSession('goal-session');
    await runtime.steerTurnForThread('goal-session', 'goal-turn', { text: 'Use subagents', clientMessageId }, rawClientId);
    const live = runtime.getTurnEvents('goal-turn').map(entry => entry.event).find(event => event.type === 'user.message')!;
    thread = { ...thread, turns: [{ ...thread.turns[0], items: [...thread.turns[0].items,
      { id: 'steer-native', type: 'userMessage', role: 'user', text: 'Use subagents', raw: { clientId: rawClientId } },
    ] }] };
    const history = await runtime.readSessionTimeline('goal-session');
    const users = history!.timeline.filter(item => item.role === 'user');
    assert.equal(users.length, 1);
    assert.equal(users[0].id, live.timeline?.id);
    assert.ok(users[0].timeline?.aliases.includes(clientMessageId));
    const secondRawId = 'another-goal-steer';
    const secondClientId = createHash('sha256').update(secondRawId).digest('hex').slice(0, 24);
    await runtime.steerTurnForThread('goal-session', 'goal-turn', { text: 'Use subagents', clientMessageId: secondClientId }, secondRawId);
    thread = { ...thread, turns: [{ ...thread.turns[0], items: [...thread.turns[0].items,
      { id: 'second-steer', type: 'userMessage', role: 'user', text: 'Use subagents', raw: { clientId: secondRawId } },
    ] }] };
    for (let read = 0; read < 2; read++) {
      const repeated = await runtime.readSessionTimeline('goal-session');
      assert.equal(repeated!.timeline.filter(item => item.role === 'user').length, 2,
        'identical text from independent submissions must survive reconciliation');
    }
  } finally { await runtime.stop(); }
});

for (const text of ['/help', '/goal', '/goal build the app']) {
  test(`${text} persists the submission identity with the command echo`, async () => {
    let entries: any[] = [];
    const thread = { threadId: 'commands', cwd: '/tmp', turns: [] };
    const goal = { objective: 'build the app', status: 'active' };
    const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/tmp',
      timelineStore: {
        list: async () => entries, append: async (_id, entry) => { entries.push(entry); },
        replace: async (_id, next) => { entries = next; }, delete: async () => {},
      },
      client: {
        readThread: async () => thread, resumeThread: async () => thread, writeConfigValue: async () => {},
        getThreadGoal: async () => goal,
        startThreadGoal: async (args: any) => {
          await args.onGoalUpdated(goal);
          await args.onTurnStarted({ threadId: 'commands', turnId: 'goal' });
          return { goal, turn: { threadId: 'commands', turnId: 'goal', status: 'completed', outputText: '' } };
        },
      } as any,
    });
    try {
      await runtime.startTurn('commands', { text, clientMessageId: 'command-submission' });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(entries.find(entry => entry.role === 'user')?.clientMessageId, 'command-submission');
      const history = await runtime.readSessionTimeline('commands');
      const users = history!.timeline.filter(item => item.role === 'user');
      assert.equal(users.length, 1);
      assert.ok(users[0].timeline?.aliases.includes('command-submission'));
    } finally { await runtime.stop(); }
  });
}

test('runtime streams monotonic versions while SQLite waits for snapshot, terminal or stop', async () => {
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/tmp', client: {} as any });
  const internal = runtime as any, store = internal.canonicalTimeline;
  internal.rememberTurnThread('turn', 'session');
  let writes = 0;
  const persist = store.persist.bind(store);
  store.persist = (...args: any[]) => { writes++; return persist(...args); };
  const delta = (text: string) => internal.append('turn', { id: text, type: 'assistant.delta', turnId: 'turn', itemId: 'answer', phase: 'final_answer', eventType: 'delta', text, delta: text.slice(-1) });
  try {
    for (let i = 1; i <= 1000; i++) delta('x'.repeat(i));
    assert.equal(writes, 1);
    const events = runtime.getTurnEvents('turn');
    assert.ok(events.every((entry, i) => !i || entry.event.timeline!.version > events[i - 1].event.timeline!.version));
    assert.equal((runtime.getTurnEventSnapshot('turn')[0].event as any).text.length, 1000);
    assert.equal(writes, 2);
    delta('final tail');
    internal.append('turn', { id: 'done', type: 'turn.completed', turnId: 'turn', status: 'completed' });
    assert.equal(store.list('session')[0].text, 'final tail');
    assert.equal(store.pending.size, 0);
  } finally { await runtime.stop(); }
});
test('activity bursts retain the latest revision and emit health changes immediately; terminal turns stay quiet', async () => {
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/tmp', client: {} as any });
  const internal = runtime as any;
  const activity: any = { threadId: 's', turnId: 't', revision: 1, observedAt: 1, lastProgressAt: 1, health: { status: 'working' }, observation: 'connected', compaction: 'idle', plan: null, tools: [], agents: [], tokenUsage: null, diff: { available: false } };
  try {
    for (let i = 1; i <= 1000; i++) internal.onTurnActivity({ ...activity, revision: i });
    assert.equal(runtime.getTurnEvents('t').length, 1);
    internal.onTurnActivity({ ...activity, revision: 1001, health: { status: 'retrying' } });
    assert.equal(runtime.getTurnEvents('t').length, 2);
    internal.onTurnActivity({ ...activity, revision: 1002, health: { status: 'retrying' } });
    await new Promise(resolve => setTimeout(resolve, 280));
    assert.equal((runtime.getTurnEvents('t').at(-1)!.event as any).activity.revision, 1002);
    internal.append('t', { id: 'done', type: 'turn.completed', turnId: 't', status: 'completed' });
    const count = runtime.getTurnEvents('t').length;
    internal.onTurnActivity({ ...activity, revision: 1003 });
    assert.equal(runtime.getTurnEvents('t').length, count);
    assert.equal(internal.activityEmissions.size, 0);
  } finally { await runtime.stop(); }
});

test('an idle submission reads all provider turn ids afresh but builds the timeline only on the conflict check', async t => {
  const reconcile = t.mock.method(CanonicalTimelineStore.prototype, 'reconcile');
  let reads = 0;
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/tmp', client: {
    readThread: async (_id: string, include: boolean) => {
      assert.equal(include, true);
      reads++;
      return { threadId: 's', cwd: '/tmp', title: 'Test', updatedAt: 10, turns: [
        { id: 'old', status: 'completed', items: [] },
        { id: 'current', status: reads === 1 ? 'completed' : 'inProgress', items: [] },
      ] };
    },
    startTurn: async () => { throw new Error('must not submit into an active thread'); },
  } as any });
  try {
    const baseline = await runtime.readSession('s', { submissionBaseline: true });
    assert.deepEqual(baseline?.thread.turns?.map(turn => turn.id), ['old', 'current']);
    assert.equal(baseline?.activeTurnId, null);
    assert.equal(reconcile.mock.callCount(), 0);
    await assert.rejects(runtime.startTurn('s', { text: 'next' }), /already has an active turn/u);
    assert.equal(reads, 2);
    assert.equal(reconcile.mock.callCount(), 1);
  } finally { await runtime.stop(); }
});
