import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type {
  ProviderApprovalRequest,
  ProviderThreadListResult,
  ProviderThreadGoal,
  ProviderThreadStartResult,
  ProviderThreadSummary,
  ProviderTurnResult,
  ProviderUsageReport,
} from '../../codex-native-api/src/index.js';
import { CodexWebEventBus } from '../src/event_bus.js';
import { CodexWebRuntime, type CodexWebRuntimeClient } from '../src/runtime.js';
import { FileSessionTimelineStore } from '../src/session_timeline_store.js';

function createThread(threadId = 'thread_1'): ProviderThreadSummary {
  return {
    threadId,
    cwd: '/workspace',
    title: 'Thread',
    updatedAt: 1,
    preview: 'Preview',
    turns: [],
  };
}

function createThreadListClient(
  listThreads: CodexWebRuntimeClient['listThreads'],
): CodexWebRuntimeClient {
  return {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads,
    startThread: async () => ({ threadId: 'thread_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async (threadId) => createThread(threadId),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_1',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
}

test('resume writer conflict is a definite rejection before a new turn is sent', async () => {
  for (const explicit of [true, false]) {
    const client = createThreadListClient(async () => ({ items: [], nextCursor: null }));
    const failure = Object.assign(new Error('thread thread_1 already has an active writer'),
      explicit ? { rpcCode: -32600 } : { code: 'app_server_response_uncertain' });
    let starts = 0;
    client.resumeThread = async () => { throw failure; };
    client.startTurn = async () => { starts++; throw new Error('must not start'); };
    const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });
    await assert.rejects(runtime.startTurn('thread_1', { text: 'continue' }), (error: any) =>
      error.code === (explicit ? 'thread_writer_conflict' : 'app_server_response_uncertain'));
    assert.equal(starts, 0);
    await runtime.stop();
  }
});

test('session summary extracts user inputs from turns and project name from cwd', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('thread_summary')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_summary', cwd: '/Users/alice/project', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_summary'),
      cwd: '/Users/alice/project',
      updatedAt: 123,
      preview: 'Preview fallback',
      turns: [
        {
          id: 'turn_1',
          status: 'completed',
          error: null,
          items: [
            { type: 'message', role: 'assistant', phase: null, text: 'Assistant preface' },
            { type: 'message', role: 'user', phase: null, text: 'First user request' },
          ],
        },
        {
          id: 'turn_2',
          status: 'completed',
          error: null,
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Latest user request' },
          ],
        },
      ],
    }),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_summary',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const session = await runtime.readSession('thread_summary');

  assert.equal(session?.projectName, 'alice/project');
  assert.equal(session?.firstUserInput, 'First user request');
  assert.equal(session?.lastUserInput, 'Latest user request');
  assert.equal(session?.lastInputAt, 123);
});

test('session summary falls back to preview when turns have no user input', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('thread_preview')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_preview', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_preview'),
      cwd: '/single',
      updatedAt: 456,
      preview: 'Preview fallback text',
      turns: [],
    }),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_preview',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const session = await runtime.readSession('thread_preview');

  assert.equal(session?.projectName, 'single');
  assert.equal(session?.firstUserInput, 'Preview fallback text');
  assert.equal(session?.lastUserInput, 'Preview fallback text');
  assert.equal(session?.lastInputAt, 456);
});

test('runtime reads a turn snapshot without resuming or observing execution', async () => {
  const calls: Array<{ threadId: string; includeTurns: boolean | undefined }> = [];
  let resumeCalls = 0;
  const client: CodexWebRuntimeClient = {
    ...createThreadListClient(async () => ({ items: [], nextCursor: null })),
    readThread: async (threadId, includeTurns) => {
      calls.push({ threadId, includeTurns });
      return {
        ...createThread(threadId),
        turns: [{
          id: 'turn_target',
          status: 'completed',
          error: null,
          items: [{ type: 'message', role: 'assistant', phase: 'final_answer', text: 'done' }],
        }],
      };
    },
    resumeThread: async () => {
      resumeCalls += 1;
    },
  };
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });

  const snapshot = await runtime.readTurnSnapshot('thread_target', 'turn_target');

  assert.deepEqual(calls, [{ threadId: 'thread_target', includeTurns: true }]);
  assert.equal(resumeCalls, 0);
  assert.equal(snapshot?.status, 'completed');
  assert.equal(snapshot?.items[0]?.text, 'done');
  assert.equal(await runtime.readTurnSnapshot('thread_target', 'turn_missing'), null);
  assert.equal(resumeCalls, 0);
});

test('runtime reads the matching final answer output_text from a rollout snapshot', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-web-turn-snapshot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rolloutPath = path.join(dir, 'rollout.jsonl');
  fs.writeFileSync(rolloutPath, [
    {
      type: 'event_msg',
      payload: { type: 'task_started', turn_id: 'turn_target' },
    },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        phase: 'commentary',
        content: [{ type: 'output_text', text: 'Target progress' }],
        internal_chat_message_metadata_passthrough: { turn_id: 'turn_target' },
      },
    },
    {
      type: 'response_item',
      payload: {
        type: 'function_call_output',
        output: 'Target tool output',
        internal_chat_message_metadata_passthrough: { turn_id: 'turn_target' },
      },
    },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        phase: 'final_answer',
        content: [{ type: 'output_text', text: 'Real final response' }],
        internal_chat_message_metadata_passthrough: { turn_id: 'turn_target' },
      },
    },
    {
      type: 'event_msg',
      payload: { type: 'task_complete', turn_id: 'turn_target' },
    },
    {
      type: 'event_msg',
      payload: { type: 'task_started', turn_id: 'turn_other' },
    },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        phase: 'final_answer',
        content: [{ type: 'output_text', text: 'Wrong turn final response' }],
        internal_chat_message_metadata_passthrough: { turn_id: 'turn_other' },
      },
    },
  ].map((entry) => JSON.stringify(entry)).join('\n'));
  const client: CodexWebRuntimeClient = {
    ...createThreadListClient(async () => ({ items: [], nextCursor: null })),
    readThread: async (threadId) => ({
      ...createThread(threadId),
      path: rolloutPath,
      turns: [{
        id: 'turn_target',
        status: 'completed',
        error: null,
        items: [],
      }, {
        id: 'turn_other',
        status: 'completed',
        error: null,
        items: [],
      }],
    }),
  };
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });

  const snapshot = await runtime.readTurnSnapshot('thread_target', 'turn_target');

  assert.equal(snapshot?.id, 'turn_target');
  assert.deepEqual(snapshot?.items.map((item) => [item.type, item.role, item.phase, item.text]), [
    ['message', 'assistant', 'final_answer', 'Real final response'],
  ]);
  assert.equal(JSON.stringify(snapshot).includes('Wrong turn final response'), false);
  assert.equal(JSON.stringify(snapshot).includes('Target progress'), false);
  assert.equal(JSON.stringify(snapshot).includes('Target tool output'), false);
});

test('runtime uses the outer rollout turn when response metadata has an internal child turn id', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-web-turn-boundary-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rolloutPath = path.join(dir, 'rollout.jsonl');
  fs.writeFileSync(rolloutPath, [
    {
      type: 'event_msg',
      payload: { type: 'task_started', turn_id: 'turn_outer' },
    },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        phase: 'final_answer',
        content: [{ type: 'output_text', text: 'Outer turn final response' }],
        internal_chat_message_metadata_passthrough: { turn_id: 'turn_internal_child' },
      },
    },
    {
      type: 'event_msg',
      payload: { type: 'task_complete', turn_id: 'turn_outer' },
    },
    {
      type: 'event_msg',
      payload: { type: 'task_started', turn_id: 'turn_other' },
    },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        phase: 'final_answer',
        content: [{ type: 'output_text', text: 'Other turn final response' }],
        internal_chat_message_metadata_passthrough: { turn_id: 'turn_other' },
      },
    },
  ].map((entry) => JSON.stringify(entry)).join('\n'));
  const client: CodexWebRuntimeClient = {
    ...createThreadListClient(async () => ({ items: [], nextCursor: null })),
    readThread: async (threadId) => ({
      ...createThread(threadId),
      path: rolloutPath,
      turns: [],
    }),
  };
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });

  const snapshot = await runtime.readTurnSnapshot('thread_target', 'turn_outer');

  assert.equal(snapshot?.status, 'completed');
  assert.equal(snapshot?.items[0]?.text, 'Outer turn final response');
  assert.equal(JSON.stringify(snapshot).includes('Other turn final response'), false);
});

test('runtime recovers a completed turn from rollout before thread turns are materialized', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-web-turn-rollout-only-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rolloutPath = path.join(dir, 'rollout.jsonl');
  fs.writeFileSync(rolloutPath, [
    {
      type: 'event_msg',
      payload: { type: 'task_started', turn_id: 'turn_rollout_only' },
    },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        phase: 'final_answer',
        content: [{ type: 'output_text', text: 'Rollout-only final response' }],
      },
    },
    {
      type: 'event_msg',
      payload: { type: 'task_complete', turn_id: 'turn_rollout_only' },
    },
  ].map((entry) => JSON.stringify(entry)).join('\n'));
  const client: CodexWebRuntimeClient = {
    ...createThreadListClient(async () => ({ items: [], nextCursor: null })),
    readThread: async (threadId) => ({
      ...createThread(threadId),
      path: rolloutPath,
      turns: [],
    }),
  };
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });

  const snapshot = await runtime.readTurnSnapshot('thread_target', 'turn_rollout_only');

  assert.deepEqual(snapshot, {
    id: 'turn_rollout_only',
    status: 'completed',
    error: null,
    items: [{
      id: null,
      type: 'message',
      role: 'assistant',
      phase: 'final_answer',
      text: 'Rollout-only final response',
      content: [{ type: 'output_text', text: 'Rollout-only final response' }],
    }],
  });
});

test('runtime gives steered user messages stable privacy-preserving client identities', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_steer_history', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_steer_history'),
      turns: [{
        id: 'turn_steer_history',
        status: 'in_progress',
        error: null,
        items: [
          { id: 'item_1', type: 'userMessage', role: 'user', phase: null, text: 'Repeat', raw: { clientId: 'steer:first' } },
          { id: 'item_2', type: 'userMessage', role: 'user', phase: null, text: 'Repeat', raw: { clientId: 'steer:second' } },
        ],
      }],
    }),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_unused',
      threadId: 'thread_steer_history',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
  });

  const session = await runtime.readSession('thread_steer_history');
  const userMessages = session?.timeline.filter((item) => item.role === 'user') ?? [];

  assert.equal(userMessages.length, 2);
  assert.match(userMessages[0]?.clientMessageId ?? '', /^[0-9a-f]{24}$/u);
  assert.match(userMessages[1]?.clientMessageId ?? '', /^[0-9a-f]{24}$/u);
  assert.notEqual(userMessages[0]?.clientMessageId, userMessages[1]?.clientMessageId);
  assert.equal(JSON.stringify(userMessages).includes('steer:first'), false);
});

test('runtime lists sessions from thread summaries without hydrating every thread', async () => {
  let readThreadCalls = 0;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({
      items: [
        {
          ...createThread('thread_fast_1'),
          cwd: '/workspace/one',
          updatedAt: 30,
          preview: 'Fast preview one',
          runtimeStatus: { type: 'active', activeFlags: ['waitingOnApproval'] },
        },
        {
          ...createThread('thread_fast_2'),
          cwd: '/workspace/two',
          updatedAt: 20,
          preview: 'Fast preview two',
          runtimeStatus: { type: 'active', activeFlags: [] },
        },
      ],
      nextCursor: null,
    }),
    startThread: async () => ({ threadId: 'thread_fast_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => {
      readThreadCalls += 1;
      return createThread('thread_fast_1');
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_fast_1',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const sessions = await runtime.listSessions();

  assert.equal(readThreadCalls, 0);
  assert.deepEqual(sessions.map((session) => session.id), ['thread_fast_1', 'thread_fast_2']);
  assert.equal(sessions[0]?.firstUserInput, 'Fast preview one');
  assert.equal(sessions[0]?.activityState, 'waiting_approval');
  assert.equal(sessions[1]?.activityState, 'running');
});

test('session summaries expose terminal results and do not revive a completed provider turn', async () => {
  const stale = { ...createThread('thread_1'), runtimeStatus: { type: 'active', activeFlags: [] },
    turns: [{ id: 'turn_result', status: 'inProgress', error: null, items: [] }] };
  let started = false;
  const client = createThreadListClient(async () => ({ items: started ? [stale] : [createThread()], nextCursor: null }));
  client.readThread = async () => started ? stale : createThread();
  client.startTurn = async args => {
    await args.onTurnStarted?.({ threadId: 'thread_1', turnId: 'turn_result' });
    started = true;
    return { threadId: 'thread_1', turnId: 'turn_result', status: 'completed', outputText: 'Final answer' };
  };
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });
  try {
    await runtime.startTurn('thread_1', { text: 'Run task' });
    await new Promise(resolve => setTimeout(resolve, 0));
    const sessions = await runtime.listSessions();
    assert.equal(sessions[0]?.activeTurnId, null);
    assert.equal(sessions[0]?.activityState, null);
    assert.deepEqual(sessions[0]?.latestTurn, { id: 'turn_result', status: 'completed' });
    const detail = await runtime.readSession('thread_1');
    assert.equal(detail?.activeTurnId, null);
    assert.deepEqual(detail?.latestTurn, { id: 'turn_result', status: 'completed' });
    stale.turns = [{ id: 'turn_older', status: 'completed', error: null, items: [] }];
    assert.deepEqual((await runtime.readSession('thread_1'))?.latestTurn, { id: 'turn_result', status: 'completed' });
  } finally { await runtime.stop(); }
});

test('runtime follows thread list cursors until every session is collected', async () => {
  const cursors: Array<string | null | undefined> = [];
  const client = createThreadListClient(async (args) => {
    cursors.push(args?.cursor);
    if (!args?.cursor) {
      return {
        items: [createThread('thread_recent')],
        nextCursor: 'older-page',
      };
    }
    assert.equal(args.cursor, 'older-page');
    return {
      items: [createThread('thread_infrequent')],
      nextCursor: null,
    };
  });
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
  });

  const sessions = await runtime.listSessions();

  assert.deepEqual(cursors, [null, 'older-page']);
  assert.deepEqual(sessions.map((session) => session.id), ['thread_recent', 'thread_infrequent']);
});

test('runtime never publishes a partial thread snapshot when a later page fails', async () => {
  const client = createThreadListClient(async (args) => {
    if (!args?.cursor) {
      return {
        items: [createThread('thread_partial')],
        nextCursor: 'failing-page',
      };
    }
    throw new Error('page unavailable');
  });
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
  });

  await assert.rejects(() => runtime.listSessions(), /page unavailable/u);
  assert.equal((runtime as any).threadListSnapshots.has('active'), false);
});

test('runtime keeps the previous complete thread snapshot when refresh fails', async () => {
  let failRefresh = false;
  const client = createThreadListClient(async () => {
    if (failRefresh) {
      throw new Error('refresh unavailable');
    }
    return {
      items: [createThread('thread_stable')],
      nextCursor: null,
    };
  });
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
  });
  assert.deepEqual((await runtime.listSessions()).map((session) => session.id), ['thread_stable']);
  (runtime as any).threadListSnapshots.get('active').cachedAt = 0;
  failRefresh = true;

  assert.deepEqual((await runtime.listSessions()).map((session) => session.id), ['thread_stable']);
});

test('runtime session lists bulk-load settings once and never read timeline state', async () => {
  let settingsListCalls = 0;
  let settingsGetCalls = 0;
  let timelineListCalls = 0;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({
      items: [createThread('thread_summary_a'), createThread('thread_summary_b')],
      nextCursor: null,
    }),
    startThread: async () => ({ threadId: 'thread_summary_a', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_summary_a'),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_summary_a',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    settingsStore: {
      list: () => {
        settingsListCalls += 1;
        return [
          ['thread_summary_a', { bridgeSessionId: 'thread_summary_a', favorite: true, metadata: {} }],
          ['thread_summary_b', { bridgeSessionId: 'thread_summary_b', favorite: false, metadata: {} }],
        ] as any;
      },
      get: () => {
        settingsGetCalls += 1;
        return null;
      },
      set: () => {},
      delete: () => {},
    },
    timelineStore: {
      list: () => {
        timelineListCalls += 1;
        return [];
      },
      append: () => {},
      replace: () => {},
      delete: () => {},
    },
  });

  const sessions = await runtime.listSessions();

  assert.equal(settingsListCalls, 1);
  assert.equal(settingsGetCalls, 0);
  assert.equal(timelineListCalls, 0);
  assert.equal(sessions[0]?.favorite, true);
  assert.deepEqual(sessions.map((session) => session.thread.turns), [[], []]);
  assert.deepEqual(sessions.map((session) => session.timeline), [[], []]);
});

test('runtime reads lightweight session status without thread hydration, timeline, or goal RPCs', async () => {
  let readThreadCalls = 0;
  let readGoalCalls = 0;
  let timelineListCalls = 0;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({
      items: [{
        ...createThread('thread_status'),
        runtimeStatus: { type: 'active', activeFlags: [] },
        turns: [{ id: 'turn_status', status: 'running', error: null, items: [] }],
      }],
      nextCursor: null,
    }),
    startThread: async () => ({ threadId: 'thread_status', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => {
      readThreadCalls += 1;
      return createThread('thread_status');
    },
    getThreadGoal: async () => {
      readGoalCalls += 1;
      return null;
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_status',
      threadId: 'thread_status',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    timelineStore: {
      list: () => {
        timelineListCalls += 1;
        return [];
      },
      append: () => {},
      replace: () => {},
      delete: () => {},
    },
  });

  await runtime.listSessions();
  const status = await runtime.readSessionStatus('thread_status');

  assert.equal(readThreadCalls, 0);
  assert.equal(readGoalCalls, 0);
  assert.equal(timelineListCalls, 0);
  assert.equal(status?.activeTurnId, 'turn_status');
  assert.equal(status?.activityState, 'running');
  assert.equal(Object.prototype.hasOwnProperty.call(status, 'goal'), false);
  assert.deepEqual(status?.thread.turns, []);
  assert.deepEqual(status?.timeline, []);
});

test('runtime lightweight status uses a targeted turn-free read instead of scanning the first list page', async () => {
  let listCalls = 0;
  const readCalls: boolean[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => {
      listCalls += 1;
      return { items: [], nextCursor: 'next-page' };
    },
    startThread: async () => ({ threadId: 'thread_old', cwd: '/workspace', title: 'Thread' }),
    readThread: async (_threadId, includeTurns) => {
      readCalls.push(Boolean(includeTurns));
      return createThread('thread_old');
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_old',
      threadId: 'thread_old',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
  });

  const status = await runtime.readSessionStatus('thread_old');

  assert.equal(status?.id, 'thread_old');
  assert.equal(Object.prototype.hasOwnProperty.call(status, 'goal'), false);
  assert.equal(listCalls, 0);
  assert.deepEqual(readCalls, [false]);
  assert.deepEqual(status?.thread.turns, []);
});

test('runtime lightweight status resumes historical threads before retrying a turn-free read', async () => {
  const readCalls: boolean[] = [];
  let resumed = false;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_historical', cwd: '/workspace', title: 'Thread' }),
    readThread: async (_threadId, includeTurns) => {
      readCalls.push(Boolean(includeTurns));
      if (!resumed) {
        throw new Error('thread not loaded');
      }
      return createThread('thread_historical');
    },
    resumeThread: async ({ threadId }) => {
      assert.equal(threadId, 'thread_historical');
      resumed = true;
      return {};
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_historical',
      threadId: 'thread_historical',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
  });

  const status = await runtime.readSessionStatus('thread_historical');

  assert.equal(status?.id, 'thread_historical');
  assert.deepEqual(readCalls, [false, false]);
});

test('runtime lightweight status does not resurrect a stale cached thread after a confirmed miss', async () => {
  let readCalls = 0;
  let resumeCalls = 0;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({
      items: [{ ...createThread('thread_deleted'), title: 'Stale cached title' }],
      nextCursor: null,
    }),
    startThread: async () => ({ threadId: 'thread_deleted', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => {
      readCalls += 1;
      return null;
    },
    resumeThread: async () => {
      resumeCalls += 1;
      throw new Error('thread not found');
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_deleted',
      threadId: 'thread_deleted',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
  });

  assert.equal((await runtime.listSessions())[0]?.title, 'Stale cached title');
  (runtime as any).threadSummaryCachedAt.set('thread_deleted', 0);

  assert.equal(await runtime.readSessionStatus('thread_deleted'), null);
  assert.equal(readCalls, 1);
  assert.equal(resumeCalls, 1);
  assert.equal((runtime as any).threadSummaries.has('thread_deleted'), false);
});

test('runtime timeline preserves projection metadata and classifies historical assistant phases', async () => {
  const thread: ProviderThreadSummary = {
    ...createThread('thread_projection'),
    turns: [{
      id: 'turn_explicit',
      status: 'completed',
      error: null,
      items: [
        { id: 'item_user', type: 'message', role: 'user', phase: null, text: 'Question' },
        { id: 'item_reasoning', type: 'reasoning', role: 'assistant', phase: null, text: 'Reasoning summary' },
        { id: 'item_commentary', type: 'message', role: 'assistant', phase: 'commentary', text: 'Checking files' },
        {
          id: 'item_final',
          type: 'message',
          role: 'assistant',
          phase: 'final_answer',
          text: 'Explicit answer',
          raw: { secret: 'provider-private' },
        },
      ],
    }, {
      id: 'turn_legacy',
      status: 'success',
      error: null,
      items: [
        { id: 'item_legacy_early', type: 'message', role: 'assistant', phase: null, text: 'Legacy thought' },
        { id: 'item_legacy_final', type: 'message', role: 'assistant', phase: null, text: 'Legacy answer' },
        { id: 'item_legacy_reasoning', type: 'reasoning', role: 'assistant', phase: null, text: 'Legacy reasoning tail' },
      ],
    }, {
      id: 'turn_failed',
      status: 'failed',
      error: 'provider failed',
      items: [
        { id: 'item_failed', type: 'message', role: 'assistant', phase: null, text: 'Incomplete answer' },
      ],
    }],
  };
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [thread], nextCursor: null }),
    startThread: async () => ({ threadId: thread.threadId, cwd: thread.cwd, title: thread.title }),
    readThread: async () => thread,
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_unused',
      threadId: thread.threadId,
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });

  const session = await runtime.readSession(thread.threadId);
  const byText = new Map(session?.timeline.map((entry) => [entry.text, entry]));

  const question = byText.get('Question')!;
  assert.equal(question.id, question.timeline?.id);
  assert.ok(question.timeline?.aliases.includes('history_turn_explicit_0'));
  assert.equal(question.timeline?.position, 1);
  assert.deepEqual(question, {
    id: question.id,
    canonicalKey: 'initial-user',
    timelineAliases: ['history_turn_explicit_0'],
    timeline: question.timeline,
    kind: 'message',
    role: 'user',
    label: 'You',
    meta: 'history',
    text: 'Question',
    turnId: 'turn_explicit',
    itemId: 'item_user',
    projectionKey: 'turn_explicit\u0000item_user',
    lifecycle: 'completed',
  });
  assert.equal(byText.get('Reasoning summary')?.meta, 'reasoning-summary');
  assert.equal(byText.get('Reasoning summary')?.phase, 'reasoning_summary');
  assert.equal(byText.get('Checking files')?.meta, 'commentary');
  assert.equal(byText.get('Checking files')?.phase, 'commentary');
  assert.equal(byText.get('Explicit answer')?.meta, 'final');
  assert.equal(byText.get('Explicit answer')?.phase, 'final_answer');
  assert.equal(byText.get('Explicit answer')?.projectionKey, 'turn_explicit\u0000item_final');
  assert.equal(byText.get('Legacy thought')?.meta, 'commentary');
  assert.equal(byText.get('Legacy answer')?.meta, 'final');
  assert.equal(byText.get('Legacy answer')?.phase, 'final_answer');
  assert.equal(byText.get('Legacy reasoning tail')?.meta, 'reasoning-summary');
  assert.equal(byText.get('Legacy reasoning tail')?.phase, 'reasoning_summary');
  assert.equal(byText.get('Incomplete answer')?.meta, 'commentary');
  assert.equal(byText.get('Incomplete answer')?.lifecycle, 'completed');
  assert.equal(JSON.stringify(session?.timeline).includes('provider-private'), false);
  assert.equal(JSON.stringify(session?.timeline).includes('"raw"'), false);
});

test('runtime lists archived sessions from archived thread summaries', async () => {
  const listArgs: Array<{ archived?: boolean | null }> = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async (args) => {
      listArgs.push(args ?? {});
      return {
        items: [{
          ...createThread('thread_archived_list'),
          cwd: '/workspace/archived',
          updatedAt: 90,
          preview: 'Archived preview',
          path: '/Users/test/.codex/archived_sessions/rollout-thread_archived_list.jsonl',
        }],
        nextCursor: null,
      };
    },
    startThread: async () => ({ threadId: 'thread_archived_list', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_archived_list'),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_archived_list',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const sessions = await runtime.listSessions({ archived: true });

  assert.equal(listArgs.length, 1);
  assert.equal(listArgs[0]?.archived, true);
  assert.deepEqual(sessions.map((session) => session.id), ['thread_archived_list']);
  assert.equal(sessions[0]?.firstUserInput, 'Archived preview');
});

test('runtime reads archived sessions from Codex archived jsonl when live thread is unavailable', async () => {
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-web-runtime-archived-'));
  const archivedDir = path.join(codexHome, 'archived_sessions');
  fs.mkdirSync(archivedDir, { recursive: true });
  const threadId = 'thread_archived_read';
  const archivedPath = path.join(archivedDir, `rollout-${threadId}.jsonl`);
  fs.writeFileSync(archivedPath, [
    JSON.stringify({
      timestamp: '2026-06-01T00:00:00.000Z',
      type: 'session_meta',
      payload: {
        id: threadId,
        timestamp: '2026-06-01T00:00:00.000Z',
        cwd: '/Users/alice/archived-project',
      },
    }),
    JSON.stringify({
      timestamp: '2026-06-01T00:00:01.000Z',
      type: 'turn_context',
      payload: { turn_id: 'turn_archived_1' },
    }),
    JSON.stringify({
      timestamp: '2026-06-01T00:00:02.000Z',
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: 'Archived question' }],
      },
    }),
    JSON.stringify({
      timestamp: '2026-06-01T00:00:03.000Z',
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'Archived answer' }],
      },
    }),
    JSON.stringify({
      timestamp: '2026-06-01T00:00:04.000Z',
      type: 'event_msg',
      payload: { type: 'task_complete' },
    }),
  ].join('\n'));
  const previousCodexHome = process.env.CODEX_HOME;
  process.env.CODEX_HOME = codexHome;

  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId, cwd: '/workspace', title: 'Thread' }),
    readThread: async () => null,
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'unused',
      status: 'completed',
      turnId: 'turn_unused',
      threadId,
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  try {
    const runtime = new CodexWebRuntime({
      codexBin: 'codex',
      defaultCwd: '/workspace',
      client,
      eventBus: new CodexWebEventBus(),
    });

    const session = await runtime.readSession(threadId);

    assert.equal(await runtime.isSessionArchived(threadId), true);
    assert.equal(session?.id, threadId);
    assert.equal(session?.cwd, '/Users/alice/archived-project');
    assert.equal(session?.projectName, 'alice/archived-project');
    assert.equal(session?.firstUserInput, 'Archived question');
    assert.equal(session?.thread.path, archivedPath);
    assert.deepEqual(session?.thread.turns?.[0]?.items.map((item) => item.type === 'message' ? item.text : null), [
      'Archived question',
      'Archived answer',
    ]);
    fs.rmSync(archivedPath);
    assert.equal(await runtime.isSessionArchived(threadId), false);
  } finally {
    if (previousCodexHome === undefined) {
      delete process.env.CODEX_HOME;
    } else {
      process.env.CODEX_HOME = previousCodexHome;
    }
  }
});

test('runtime reloads MCP servers through the Codex app client', async () => {
  let reloadCalls = 0;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_1'),
    writeConfigValue: async () => {},
    reloadMcpServers: async () => {
      reloadCalls += 1;
    },
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_1',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const result = await runtime.reloadRuntime();

  assert.deepEqual(result, { mcpServersReloaded: true });
  assert.equal(reloadCalls, 1);
});

test('runtime marks thread settings that only come from defaults', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('thread_defaults_only')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_defaults_only', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_defaults_only'),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_defaults_only',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const session = await runtime.readSession('thread_defaults_only');

  assert.equal(session?.settings.metadata?.codexWebDefaultsOnly, true);
});

test('runtime falls back from includeTurns reads and updates settings without legacy profile writes', async () => {
  const writes: Array<{ keyPath: string; value: unknown }> = [];
  const readCalls: boolean[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async (): Promise<ProviderThreadListResult> => ({
      items: [createThread('thread-native-tools-1')],
      nextCursor: null,
    }),
    startThread: async (): Promise<ProviderThreadStartResult> => ({
      threadId: 'thread-native-tools-1',
      cwd: '/workspace',
      title: 'Thread',
    }),
    readThread: async (_threadId, includeTurns) => {
      readCalls.push(Boolean(includeTurns));
      if (includeTurns) {
        throw new Error('includeTurns is unavailable before first user message');
      }
      return createThread('thread-native-tools-1');
    },
    writeConfigValue: async ({ keyPath, value }) => {
      writes.push({ keyPath, value });
    },
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread-native-tools-1',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const sessions = await runtime.listSessions();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0]?.id, 'thread-native-tools-1');
  assert.equal(sessions[0]?.settings.model, null);
  assert.equal(sessions[0]?.settings.reasoningEffort, null);
  assert.equal(sessions[0]?.settings.accessPreset, 'full-access');
  assert.equal(sessions[0]?.settings.approvalPolicy, 'never');
  assert.equal(sessions[0]?.settings.sandboxMode, 'danger-full-access');

  const created = await runtime.createSession();
  assert.equal(created.id, 'thread-native-tools-1');

  const reread = await runtime.readSession('thread-native-tools-1');
  assert.equal(reread?.id, 'thread-native-tools-1');

  const updated = await runtime.updateSessionSettings('thread-native-tools-1', {
    model: 'gpt-5',
    reasoningEffort: 'high',
  });
  assert.equal(updated?.settings.model, 'gpt-5');
  assert.equal(updated?.settings.reasoningEffort, 'high');
  assert.deepEqual(readCalls, [true, false, true, false, true, false]);
  assert.equal(writes.length, 0);
});

test('runtime persists updated session settings locally without touching legacy profile config', async () => {
  const writes: Array<{ keyPath: string; value: Record<string, unknown> }> = [];
  const storedSettings: Array<{ sessionId: string; settings: any }> = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('thread_profile_config')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_profile_config', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_profile_config'),
    writeConfigValue: async ({ keyPath, value }) => {
      writes.push({ keyPath, value: value as Record<string, unknown> });
    },
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_profile_config',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    settingsStore: {
      get: () => null,
      set: (sessionId, settings) => {
        storedSettings.push({ sessionId, settings });
      },
      delete: () => {},
    },
  });

  const updated = await runtime.updateSessionSettings('thread_profile_config', {
    model: 'gpt-5',
    reasoningEffort: 'high',
  });

  assert.equal(updated?.settings.model, 'gpt-5');
  assert.equal(updated?.settings.reasoningEffort, 'high');
  assert.equal(writes.length, 0);
  assert.equal(storedSettings.length, 2); // Explicit settings update followed by the legacy order bootstrap.
  assert.equal(storedSettings[0]?.sessionId, 'thread_profile_config');
  assert.equal(storedSettings[0]?.settings.model, 'gpt-5');
  assert.equal(storedSettings[0]?.settings.reasoningEffort, 'high');
  assert.deepEqual(storedSettings[0]?.settings.metadata, { codexWebModelDefaultsVersion: 2 });
  assert.equal(storedSettings[1]?.settings.listOrderAt, 1);
  assert.equal(storedSettings[1]?.settings.model, 'gpt-5');
});

test('runtime switches session models without writing legacy Codex profiles config', async () => {
  const writes: Array<{ keyPath: string; value: unknown }> = [];
  const startTurnCalls: Array<{ model?: string | null; effort?: string | null }> = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('thread_model_switch')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_model_switch', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_model_switch'),
    writeConfigValue: async ({ keyPath, value }) => {
      writes.push({ keyPath, value });
      throw new Error('`profiles` contains legacy config profile tables and can no longer be written; use `--profile <…>`');
    },
    startTurn: async (args) => {
      startTurnCalls.push({ model: args.model, effort: args.effort });
      await args.onTurnStarted?.({ turnId: 'turn_model_switch', threadId: 'thread_model_switch' });
      return {
        outputText: 'done',
        status: 'completed',
        turnId: 'turn_model_switch',
        threadId: 'thread_model_switch',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const updated = await runtime.updateSessionSettings('thread_model_switch', {
    model: 'gpt-5-mini',
    reasoningEffort: 'low',
  });

  assert.equal(updated?.settings.model, 'gpt-5-mini');
  assert.equal(updated?.settings.reasoningEffort, 'low');
  assert.equal(writes.length, 0);

  await runtime.startTurn('thread_model_switch', {
    text: 'hello',
  });

  assert.deepEqual(startTurnCalls, [{
    model: 'gpt-5-mini',
    effort: 'low',
  }]);
});

test('runtime passes requested cwd and settings when creating a session', async () => {
  const startThreadCalls: Array<{
    cwd?: string | null;
    title?: string | null;
    model?: string | null;
    serviceTier?: string | null;
    sandboxMode?: string;
    approvalPolicy?: string;
    ephemeral?: boolean | null;
  }> = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async (args): Promise<ProviderThreadStartResult> => {
      const request = args ?? {};
      startThreadCalls.push(request);
      return {
        threadId: 'thread_custom_cwd',
        cwd: request.cwd ?? null,
        title: 'Thread',
      };
    },
    readThread: async () => ({
      ...createThread('thread_custom_cwd'),
      cwd: '/custom/workspace',
    }),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_custom_cwd',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/default/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const created = await runtime.createSession({
    cwd: '/custom/workspace',
    settings: {
      model: 'gpt-5.5',
      serviceTier: 'flex',
      sandboxMode: 'workspace-write',
      approvalPolicy: 'on-request',
    },
  });

  assert.equal(created.cwd, '/custom/workspace');
  assert.deepEqual(startThreadCalls, [{
    cwd: '/custom/workspace',
    title: null,
    model: 'gpt-5.5',
    serviceTier: 'flex',
    sandboxMode: 'workspace-write',
    approvalPolicy: 'on-request',
    ephemeral: false,
  }]);
});

test('runtime inherits Codex model defaults while preserving full-access and turn overrides', async () => {
  const storedSettings: Array<{ sessionId: string; settings: any }> = [];
  const startThreadCalls: Array<{
    model?: string | null;
    sandboxMode?: string;
    approvalPolicy?: string;
  }> = [];
  const startTurnCalls: Array<{
    model?: string | null;
    effort?: string | null;
    sandboxMode?: string;
    approvalPolicy?: string;
  }> = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('thread_defaults')], nextCursor: null }),
    startThread: async (args): Promise<ProviderThreadStartResult> => {
      startThreadCalls.push(args ?? {});
      return {
        threadId: 'thread_defaults',
        cwd: '/workspace',
        title: 'Thread',
        model: 'gpt-5.6-sol',
        reasoningEffort: 'ultra',
      };
    },
    readThread: async () => createThread('thread_defaults'),
    writeConfigValue: async () => {},
    startTurn: async (args) => {
      startTurnCalls.push(args);
      await args.onTurnStarted?.({ turnId: 'turn_defaults', threadId: 'thread_defaults' });
      return {
        outputText: 'done',
        status: 'completed',
        turnId: 'turn_defaults',
        threadId: 'thread_defaults',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    settingsStore: {
      get: () => null,
      set: (sessionId, settings) => {
        storedSettings.push({ sessionId, settings });
      },
      delete: () => {},
    },
  });

  const created = await runtime.createSession();
  assert.equal(created.settings.model, 'gpt-5.6-sol');
  assert.equal(created.settings.reasoningEffort, 'ultra');
  assert.equal(created.settings.accessPreset, 'full-access');
  assert.equal(created.settings.approvalPolicy, 'never');
  assert.equal(created.settings.sandboxMode, 'danger-full-access');
  assert.deepEqual(startThreadCalls, [{
    cwd: '/workspace',
    title: null,
    model: null,
    serviceTier: null,
    sandboxMode: 'danger-full-access',
    approvalPolicy: 'never',
    ephemeral: false,
  }]);

  await runtime.startTurn('thread_defaults', {
    text: 'hello',
    settings: {
      model: 'gpt-5.5',
      reasoningEffort: 'high',
      approvalPolicy: 'on-request',
      sandboxMode: 'workspace-write',
    },
  });

  assert.equal(startTurnCalls[0]?.model, 'gpt-5.5');
  assert.equal(startTurnCalls[0]?.effort, 'high');
  assert.equal(startTurnCalls[0]?.approvalPolicy, 'on-request');
  assert.equal(startTurnCalls[0]?.sandboxMode, 'workspace-write');
  assert.equal(storedSettings.at(-1)?.sessionId, 'thread_defaults');
  assert.equal(storedSettings.at(-1)?.settings.model, 'gpt-5.5');
  assert.equal(storedSettings.at(-1)?.settings.reasoningEffort, 'high');
});

test('runtime migrates the former hard-coded model defaults but preserves versioned explicit choices', async () => {
  const stored = new Map<string, any>([
    ['thread_legacy', {
      bridgeSessionId: 'thread_legacy',
      model: 'gpt-5.4',
      reasoningEffort: 'xhigh',
      collaborationMode: 'default',
      accessPreset: 'full-access',
      approvalPolicy: 'never',
      sandboxMode: 'danger-full-access',
      metadata: {},
    }],
    ['thread_explicit', {
      bridgeSessionId: 'thread_explicit',
      model: 'gpt-5.4',
      reasoningEffort: 'xhigh',
      collaborationMode: 'default',
      accessPreset: 'full-access',
      approvalPolicy: 'never',
      sandboxMode: 'danger-full-access',
      metadata: { codexWebModelDefaultsVersion: 2 },
    }],
  ]);
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'unused', cwd: '/workspace', title: null }),
    readThread: async (threadId) => createThread(threadId),
    writeConfigValue: async () => {},
    startTurn: async () => ({ outputText: '', status: 'completed', turnId: 'unused', threadId: 'unused' }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    settingsStore: {
      get: (sessionId) => stored.get(sessionId) ?? null,
      set: (sessionId, settings) => stored.set(sessionId, settings),
      delete: (sessionId) => stored.delete(sessionId),
    },
  });

  const legacy = await runtime.readSession('thread_legacy');
  const explicit = await runtime.readSession('thread_explicit');

  assert.equal(legacy?.settings.model, null);
  assert.equal(legacy?.settings.reasoningEffort, null);
  assert.equal(legacy?.settings.metadata?.codexWebModelDefaultsVersion, 2);
  assert.equal(explicit?.settings.model, 'gpt-5.4');
  assert.equal(explicit?.settings.reasoningEffort, 'xhigh');
});

test('runtime fills inherited session settings from thread resume before a plan turn', async () => {
  const startTurnCalls: any[] = [];
  const storedSettings: any[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_resume_defaults', cwd: '/workspace', title: null }),
    readThread: async () => createThread('thread_resume_defaults'),
    resumeThread: async () => ({ model: 'gpt-5.6-sol', reasoningEffort: 'ultra' }),
    writeConfigValue: async () => {},
    startTurn: async (args) => {
      startTurnCalls.push(args);
      await args.onTurnStarted?.({ turnId: 'turn_resume_defaults', threadId: 'thread_resume_defaults' });
      return {
        outputText: 'done',
        status: 'completed',
        turnId: 'turn_resume_defaults',
        threadId: 'thread_resume_defaults',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    settingsStore: {
      get: () => null,
      set: (_sessionId, settings) => storedSettings.push(settings),
      delete: () => {},
    },
  });

  await runtime.startTurn('thread_resume_defaults', {
    text: 'plan this',
    settings: { model: null, reasoningEffort: null, collaborationMode: 'plan' },
  });

  assert.equal(startTurnCalls[0]?.model, 'gpt-5.6-sol');
  assert.equal(startTurnCalls[0]?.effort, 'ultra');
  assert.equal(startTurnCalls[0]?.collaborationMode, 'plan');
  assert.equal(storedSettings.at(-1)?.model, 'gpt-5.6-sol');
  assert.equal(storedSettings.at(-1)?.reasoningEffort, 'ultra');
});

test('runtime passes uploaded files as local paths and images as localImage input', async () => {
  const startTurnCalls: any[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('thread_attachments')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_attachments', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_attachments'),
    writeConfigValue: async () => {},
    startTurn: async (args) => {
      startTurnCalls.push(args);
      await args.onTurnStarted?.({ turnId: 'turn_attachments', threadId: 'thread_attachments' });
      return {
        outputText: 'done',
        status: 'completed',
        turnId: 'turn_attachments',
        threadId: 'thread_attachments',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  await runtime.startTurn('thread_attachments', {
    text: 'Summarize these uploads.',
    attachments: [
      {
        id: 'att_file',
        kind: 'file',
        localPath: '/workspace/uploads/local-admin/att_file-notes.pdf',
        fileName: 'notes.pdf',
        mimeType: 'application/pdf',
      },
      {
        id: 'att_image',
        kind: 'image',
        localPath: '/workspace/uploads/local-admin/att_image-chart.png',
        fileName: 'chart.png',
        mimeType: 'image/png',
      },
    ],
  } as any);

  const input = startTurnCalls[0]?.input;
  assert.equal(input[0]?.type, 'text');
  assert.match(input[0]?.text, /Summarize these uploads\./u);
  assert.match(input[0]?.text, /Attachments:/u);
  assert.match(input[0]?.text, /path: \/workspace\/uploads\/local-admin\/att_file-notes\.pdf/u);
  assert.match(input[0]?.text, /filename: notes\.pdf/u);
  assert.match(input[0]?.text, /mime: application\/pdf/u);
  assert.deepEqual(input[1], {
    type: 'localImage',
    path: '/workspace/uploads/local-admin/att_image-chart.png',
  });
  const reopened = await runtime.readSession('thread_attachments');
  assert.equal(reopened?.timeline.find(item => item.role === 'user')?.text, input[0].text,
    'reopening before native history catches up must retain both attachment paths');
});

test('runtime forwards developer instructions to the native turn client', async () => {
  const startTurnCalls: any[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('thread_instructions')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_instructions', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_instructions'),
    writeConfigValue: async () => {},
    startTurn: async (args) => {
      startTurnCalls.push(args);
      await args.onTurnStarted?.({ turnId: 'turn_instructions', threadId: 'thread_instructions' });
      return {
        outputText: 'done',
        status: 'completed',
        turnId: 'turn_instructions',
        threadId: 'thread_instructions',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  await runtime.startTurn('thread_instructions', {
    text: 'hello',
    developerInstructions: 'Use the codex-web-user-context skill when needed.',
  } as any);

  assert.match(startTurnCalls[0]?.developerInstructions ?? '', /Use the codex-web-user-context skill when needed\./u);
  assert.match(startTurnCalls[0]?.developerInstructions ?? '', /prefer artifacts\//u);
});

test('runtime scopes local API environment to each resumed session and leaves ordinary sessions clean', async () => {
  const resumeCalls: any[] = [];
  const threads = [createThread('thread_context'), createThread('thread_new')];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: threads, nextCursor: null }),
    startThread: async () => ({ threadId: 'unused', cwd: '/workspace', title: 'Thread' }),
    readThread: async (threadId) => threads.find((thread) => thread.threadId === threadId) ?? null,
    resumeThread: async (args) => {
      resumeCalls.push(args);
      return {};
    },
    writeConfigValue: async () => {},
    startTurn: async (args) => {
      const turnId = `turn_${args.threadId}`;
      await args.onTurnStarted?.({ turnId, threadId: args.threadId });
      return { outputText: 'done', status: 'completed', turnId, threadId: args.threadId };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  await runtime.startTurn('thread_context', {
    text: 'read context',
    runtimeEnv: { CODEX_WEB_LOCAL_API_URL: 'http://127.0.0.1:43210' },
  });
  await runtime.startTurn('thread_new', { text: 'new session' });

  assert.deepEqual(resumeCalls.map((call) => ({
    threadId: call.threadId,
    runtimeEnv: call.runtimeEnv,
  })), [
    {
      threadId: 'thread_context',
      runtimeEnv: { CODEX_WEB_LOCAL_API_URL: 'http://127.0.0.1:43210' },
    },
    {
      threadId: 'thread_new',
      runtimeEnv: {},
    },
  ]);
});

test('runtime reports a user-context skill only when it is enabled in the current catalog', async () => {
  let enabled = false;
  const client = {
    listSkills: async () => ({
      cwd: '/workspace',
      skills: [{
        name: 'codex-web-user-context',
        description: '',
        enabled,
        path: '/skills/codex-web-user-context/SKILL.md',
        scope: 'user',
      }],
      errors: [],
    }),
  } as unknown as CodexWebRuntimeClient;
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });

  assert.equal(await runtime.hasAvailableSkill('codex-web-user-context', '/workspace'), false);
  enabled = true;
  assert.equal(await runtime.hasAvailableSkill('codex-web-user-context', '/workspace'), true);
});

test('runtime persists session favorite state and exposes it on session summaries', async () => {
  let storedSettings: any = null;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('thread_favorite')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_favorite', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_favorite'),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_favorite',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const settingsStore = {
    get: () => storedSettings,
    set: (_sessionId: string, settings: any) => {
      storedSettings = settings;
    },
    delete: () => {
      storedSettings = null;
    },
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    settingsStore,
  });

  const initial = await runtime.readSession('thread_favorite');
  assert.equal(initial?.favorite, false);

  const favorited = await runtime.updateSessionFavorite('thread_favorite', true);
  assert.equal(favorited?.favorite, true);
  assert.equal(storedSettings.favorite, true);
  assert.equal(storedSettings.favoriteOrder, 1);

  const reordered = await runtime.updateSessionFavorite('thread_favorite', true, 7);
  assert.equal(reordered?.favoriteOrder, 7);
  assert.equal(storedSettings.favoriteOrder, 7);

  const reloaded = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    settingsStore,
  });
  const listed = await reloaded.listSessions();
  assert.equal(listed[0]?.favorite, true);
  const favoriteListed = await reloaded.listSessions({ favorite: true });
  assert.equal(favoriteListed.length, 1);
  assert.equal(favoriteListed[0]?.id, 'thread_favorite');

  const unfavorited = await reloaded.updateSessionFavorite('thread_favorite', false);
  assert.equal(unfavorited?.favorite, false);
  assert.equal(storedSettings.favorite, false);
  assert.equal(storedSettings.favoriteOrder, null);
  const emptyFavoriteListed = await reloaded.listSessions({ favorite: true });
  assert.equal(emptyFavoriteListed.length, 0);
});

test('runtime reorders an existing favorite without hydrating its thread', async () => {
  const readCalls: Array<{ threadId: string; includeTurns: boolean | undefined }> = [];
  const store = new Map([
    ['thread_favorite', {
      bridgeSessionId: 'thread_favorite',
      favorite: true,
      favoriteOrder: 5,
      updatedAt: 10,
      metadata: {},
    }],
  ]);
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_favorite', cwd: '/workspace', title: 'Thread' }),
    readThread: async (threadId, includeTurns) => {
      readCalls.push({ threadId, includeTurns });
      throw new Error(`no rollout found for thread id ${threadId}`);
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_favorite',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    settingsStore: {
      get: (sessionId) => store.get(sessionId) as any,
      list: () => [...store.entries()] as any,
      set: (sessionId, settings) => {
        store.set(sessionId, settings as any);
      },
      delete: (sessionId) => {
        store.delete(sessionId);
      },
    },
  });

  const reordered = await runtime.updateSessionFavorite('thread_favorite', true, 1);

  assert.deepEqual(readCalls, []);
  assert.equal(reordered?.id, 'thread_favorite');
  assert.equal(reordered?.favorite, true);
  assert.equal(reordered?.favoriteOrder, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(reordered, 'goal'), false);
  assert.equal(store.get('thread_favorite')?.favoriteOrder, 1);
});

test('runtime lists favorite sessions by reading only favorite thread summaries', async () => {
  let listCalls = 0;
  const readCalls: string[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => {
      listCalls += 1;
      return {
        items: [
          createThread('thread_favorite_a'),
          createThread('thread_favorite_b'),
          createThread('thread_other'),
        ],
        nextCursor: null,
      };
    },
    startThread: async () => ({ threadId: 'thread_favorite_a', cwd: '/workspace', title: 'Thread' }),
    readThread: async (threadId, includeTurns) => {
      readCalls.push(threadId);
      assert.equal(includeTurns, false);
      return createThread(threadId);
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_favorite_a',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const store = new Map([
    ['thread_favorite_a', { bridgeSessionId: 'thread_favorite_a', favorite: true, favoriteOrder: 2, metadata: {} }],
    ['thread_favorite_b', { bridgeSessionId: 'thread_favorite_b', favorite: true, favoriteOrder: 1, metadata: {} }],
  ]);
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    settingsStore: {
      get: (sessionId) => store.get(sessionId) as any,
      list: () => [...store.entries()] as any,
      set: (sessionId, settings) => {
        store.set(sessionId, settings as any);
      },
      delete: (sessionId) => {
        store.delete(sessionId);
      },
    },
  });

  const favorites = await runtime.listSessions({ favorite: true });

  assert.deepEqual(favorites.map((session) => session.id), ['thread_favorite_b', 'thread_favorite_a']);
  assert.equal(listCalls, 0);
  assert.deepEqual(readCalls.sort(), ['thread_favorite_a', 'thread_favorite_b']);
});

test('runtime resumes favorite historical threads before hiding them', async () => {
  let resumed = false;
  const readCalls: string[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_favorite_history', cwd: '/workspace', title: 'Thread' }),
    readThread: async (threadId, includeTurns) => {
      assert.equal(includeTurns, false);
      readCalls.push(threadId);
      if (!resumed) {
        return null;
      }
      return createThread(threadId);
    },
    resumeThread: async ({ threadId }) => {
      assert.equal(threadId, 'thread_favorite_history');
      resumed = true;
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_favorite_history',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const store = new Map([
    ['thread_favorite_history', { bridgeSessionId: 'thread_favorite_history', favorite: true, favoriteOrder: 1, metadata: {} }],
  ]);
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    settingsStore: {
      get: (sessionId) => store.get(sessionId) as any,
      list: () => [...store.entries()] as any,
      set: (sessionId, settings) => {
        store.set(sessionId, settings as any);
      },
      delete: (sessionId) => {
        store.delete(sessionId);
      },
    },
  });

  const favorites = await runtime.listSessions({ favorite: true });

  assert.equal(resumed, true);
  assert.deepEqual(readCalls, ['thread_favorite_history', 'thread_favorite_history']);
  assert.deepEqual(favorites.map((session) => session.id), ['thread_favorite_history']);
});

test('runtime skips unavailable favorite threads without hiding readable favorites', async () => {
  const readCalls: string[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_favorite_visible', cwd: '/workspace', title: 'Thread' }),
    readThread: async (threadId, includeTurns) => {
      assert.equal(includeTurns, false);
      readCalls.push(threadId);
      if (threadId === 'thread_favorite_missing') {
        throw new Error(`thread not loaded: ${threadId}`);
      }
      return createThread(threadId);
    },
    resumeThread: async ({ threadId }) => {
      assert.equal(threadId, 'thread_favorite_missing');
      throw new Error(`thread not loaded: ${threadId}`);
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_favorite_visible',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const store = new Map([
    ['thread_favorite_missing', { bridgeSessionId: 'thread_favorite_missing', favorite: true, favoriteOrder: 1, metadata: {} }],
    ['thread_favorite_visible', { bridgeSessionId: 'thread_favorite_visible', favorite: true, favoriteOrder: 2, metadata: {} }],
  ]);
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    settingsStore: {
      get: (sessionId) => store.get(sessionId) as any,
      list: () => [...store.entries()] as any,
      set: (sessionId, settings) => {
        store.set(sessionId, settings as any);
      },
      delete: (sessionId) => {
        store.delete(sessionId);
      },
    },
  });

  const favorites = await runtime.listSessions({ favorite: true });

  assert.deepEqual(readCalls, ['thread_favorite_missing', 'thread_favorite_visible']);
  assert.deepEqual(favorites.map((session) => session.id), ['thread_favorite_visible']);
  assert.equal(favorites[0]?.title, 'Thread');
});

test('runtime returns no favorite sessions when every favorite thread is unavailable', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_favorite_a', cwd: '/workspace', title: 'Thread' }),
    readThread: async (threadId, includeTurns) => {
      assert.equal(includeTurns, false);
      throw new Error(`no rollout found for thread id ${threadId}`);
    },
    resumeThread: async ({ threadId }) => {
      throw new Error(`no rollout found for thread id ${threadId}`);
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_favorite_a',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const store = new Map([
    ['thread_favorite_a', {
      bridgeSessionId: 'thread_favorite_a',
      favorite: true,
      favoriteOrder: 2,
      updatedAt: 20,
      metadata: {},
    }],
    ['thread_favorite_b', {
      bridgeSessionId: 'thread_favorite_b',
      favorite: true,
      favoriteOrder: 1,
      updatedAt: 30,
      metadata: {},
    }],
  ]);
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    settingsStore: {
      get: (sessionId) => store.get(sessionId) as any,
      list: () => [...store.entries()] as any,
      set: (sessionId, settings) => {
        store.set(sessionId, settings as any);
      },
      delete: (sessionId) => {
        store.delete(sessionId);
      },
    },
  });

  const favorites = await runtime.listSessions({ favorite: true });

  assert.deepEqual(favorites, []);
});

test('runtime archives an unavailable favorite by removing local favorite settings', async () => {
  let archiveCalled = false;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_favorite_missing', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => {
      throw new Error('no rollout found for thread id thread_favorite_missing');
    },
    archiveThread: async () => {
      archiveCalled = true;
      throw new Error('archive should not be attempted for fallback-only favorite');
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_favorite_missing',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const store = new Map([
    ['thread_favorite_missing', {
      bridgeSessionId: 'thread_favorite_missing',
      favorite: true,
      favoriteOrder: 1,
      updatedAt: 20,
      metadata: {},
    }],
  ]);
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    settingsStore: {
      get: (sessionId) => store.get(sessionId) as any,
      list: () => [...store.entries()] as any,
      set: (sessionId, settings) => {
        store.set(sessionId, settings as any);
      },
      delete: (sessionId) => {
        store.delete(sessionId);
      },
    },
  });

  const archived = await runtime.archiveSession('thread_favorite_missing');
  const favorites = await runtime.listSessions({ favorite: true });

  assert.equal(archived, true);
  assert.equal(archiveCalled, false);
  assert.equal(store.has('thread_favorite_missing'), false);
  assert.deepEqual(favorites.map((item) => item.id), []);
});

test('runtime resumes historical threads before treating them as missing', async () => {
  let resumed = false;
  const readCalls: string[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('history_thread')], nextCursor: null }),
    startThread: async () => ({ threadId: 'history_thread', cwd: '/workspace', title: 'Thread' }),
    readThread: async (threadId) => {
      readCalls.push(threadId);
      if (!resumed) {
        throw new Error(`thread not found: ${threadId}`);
      }
      return createThread(threadId);
    },
    resumeThread: async ({ threadId }) => {
      assert.equal(threadId, 'history_thread');
      resumed = true;
    },
    writeConfigValue: async () => {},
    startTurn: async ({ onTurnStarted }) => {
      await onTurnStarted?.({ turnId: 'turn_history', threadId: 'history_thread' });
      return {
        outputText: 'done',
        status: 'completed',
        turnId: 'turn_history',
        threadId: 'history_thread',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const session = await runtime.readSession('history_thread');
  assert.equal(session?.id, 'history_thread');
  assert.equal(resumed, true);
  assert.deepEqual(readCalls, ['history_thread', 'history_thread']);
});

test('runtime resumes a readable historical thread before starting a turn', async () => {
  const calls: string[] = [];
  let resumed = false;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('turn_history_thread')], nextCursor: null }),
    startThread: async () => ({ threadId: 'turn_history_thread', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('turn_history_thread'),
    resumeThread: async ({ threadId, approvalPolicy, sandboxMode }) => {
      calls.push(`resume:${threadId}`);
      assert.equal(approvalPolicy, 'never');
      assert.equal(sandboxMode, 'danger-full-access');
      resumed = true;
    },
    writeConfigValue: async () => {},
    startTurn: async ({ threadId, onTurnStarted }) => {
      calls.push(`turn:${threadId}`);
      if (!resumed) {
        throw new Error(`thread not found: ${threadId}`);
      }
      await onTurnStarted?.({ turnId: 'turn_history_started', threadId });
      return {
        outputText: 'done',
        status: 'completed',
        turnId: 'turn_history_started',
        threadId,
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  await runtime.startTurn('turn_history_thread', { text: 'continue' });

  assert.deepEqual(calls, [
    'resume:turn_history_thread',
    'turn:turn_history_thread',
  ]);
});

test('runtime starts the first turn when a new thread has no rollout to resume', async () => {
  const calls: string[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('new_thread')], nextCursor: null }),
    startThread: async () => ({ threadId: 'new_thread', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('new_thread'),
    resumeThread: async ({ threadId }) => {
      calls.push(`resume:${threadId}`);
      throw new Error(`no rollout found for thread id ${threadId}`);
    },
    writeConfigValue: async () => {},
    startTurn: async ({ threadId, onTurnStarted }) => {
      calls.push(`turn:${threadId}`);
      await onTurnStarted?.({ turnId: 'turn_new_thread', threadId });
      return {
        outputText: 'done',
        status: 'completed',
        turnId: 'turn_new_thread',
        threadId,
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  await runtime.startTurn('new_thread', { text: 'first message' });

  assert.deepEqual(calls, [
    'resume:new_thread',
    'turn:new_thread',
  ]);
});

test('runtime treats empty rollout thread-store errors as a recoverable first-turn case', async () => {
  const calls: string[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('empty_rollout_thread')], nextCursor: null }),
    startThread: async () => ({ threadId: 'empty_rollout_thread', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('empty_rollout_thread'),
    resumeThread: async ({ threadId }) => {
      calls.push(`resume:${threadId}`);
      throw new Error(
        'failed to read thread: thread-store internal error: failed to read thread '
        + '/Users/test/.codex/sessions/2026/05/20/rollout-2026-05-20T14-51-03.jsonl: '
        + 'rollout at /Users/test/.codex/sessions/2026/05/20/rollout-2026-05-20T14-51-03.jsonl is empty',
      );
    },
    writeConfigValue: async () => {},
    startTurn: async ({ threadId, onTurnStarted }) => {
      calls.push(`turn:${threadId}`);
      await onTurnStarted?.({ turnId: 'turn_empty_rollout_thread', threadId });
      return {
        outputText: 'done',
        status: 'completed',
        turnId: 'turn_empty_rollout_thread',
        threadId,
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  await runtime.startTurn('empty_rollout_thread', { text: 'first message' });

  assert.deepEqual(calls, [
    'resume:empty_rollout_thread',
    'turn:empty_rollout_thread',
  ]);
});

test('runtime treats missing native threads as absent when opened or used', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('thread_missing')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => {
      throw new Error('Thread not found');
    },
    writeConfigValue: async () => {},
    startTurn: async () => {
      throw new Error('unused');
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  assert.equal(await runtime.readSession('thread_missing'), null);
  await assert.rejects(
    runtime.startTurn('thread_missing', { text: 'hi' }),
    /Unknown session: thread_missing/u,
  );
});

test('runtime starts managed turns for active goal commands and keeps other goal commands synchronous', async () => {
  let currentGoal: ProviderThreadGoal | null = null;
  let startTurnCalls = 0;
  const goalStartCalls: Array<{ objective: string | null; status: string | null }> = [];
  const goalSettings: Array<Parameters<NonNullable<CodexWebRuntimeClient['startThreadGoal']>>[0]['turnSettings']> = [];
  let goalTurnSequence = 0;
  const setCalls: Array<{
    threadId: string;
    objective?: string | null;
    status?: string | null;
    suppressAutoTurn?: boolean;
  }> = [];
  let clearCalls = 0;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_goal')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_goal', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_goal'),
    resumeThread: async () => ({ model: 'gpt-6-astra', reasoningEffort: 'high' }),
    writeConfigValue: async () => {},
    getThreadGoal: async () => currentGoal,
    setThreadGoal: async ({ threadId, origin, objective = null, status = null, suppressAutoTurn = false }) => {
      assert.equal(origin, 'user');
      setCalls.push({ threadId, objective, status, suppressAutoTurn });
      currentGoal = {
        threadId,
        objective: objective ?? currentGoal?.objective ?? '',
        status: status ?? currentGoal?.status ?? 'active',
        tokenBudget: null,
        tokensUsed: null,
        timeUsedSeconds: null,
      };
      return currentGoal;
    },
    startThreadGoal: async ({
      threadId,
      origin,
      objective = null,
      status = null,
      onGoalUpdated,
      onTurnStarted,
      turnSettings,
    }) => {
      assert.equal(origin, 'user');
      goalStartCalls.push({ objective, status });
      goalSettings.push(turnSettings);
      currentGoal = {
        threadId,
        objective: objective ?? currentGoal?.objective ?? '',
        status: status ?? currentGoal?.status ?? 'active',
        tokenBudget: null,
        tokensUsed: null,
        timeUsedSeconds: null,
      };
      const turnId = `turn_goal_${++goalTurnSequence}`;
      await onGoalUpdated?.(currentGoal);
      await onTurnStarted?.({ threadId, turnId });
      return {
        goal: currentGoal,
        turn: {
          outputText: 'Goal work completed',
          status: 'completed',
          turnId,
          threadId,
        },
      };
    },
    clearThreadGoal: async (threadId, origin) => {
      assert.equal(threadId, 'thread_goal');
      assert.equal(origin, 'user');
      clearCalls += 1;
      currentGoal = null;
      return true;
    },
    startTurn: async (): Promise<ProviderTurnResult> => {
      startTurnCalls += 1;
      return {
        outputText: 'should not run',
        status: 'completed',
        turnId: 'turn_unexpected',
        threadId: 'thread_goal',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const created = await runtime.startTurn('thread_goal', {
    text: '/goal improve benchmark coverage',
    settings: { model: 'gpt-6-astra', reasoningEffort: 'max', serviceTier: 'priority' },
    developerInstructions: 'Use this session context.',
  });
  assert.equal((created as any).type, 'command');
  assert.equal((created as any).command.name, 'goal');
  assert.match((created as any).command.message, /Goal set/u);
  assert.equal((created as any).command.goal.objective, 'improve benchmark coverage');
  assert.equal((created as any).command.goal.status, 'active');
  assert.equal((created as any).turnId, 'turn_goal_1');
  await new Promise((resolve) => setImmediate(resolve));

  const paused = await runtime.startTurn('thread_goal', { text: '/goal pause' });
  assert.equal((paused as any).command.goal.status, 'paused');

  const resumed = await runtime.startTurn('thread_goal', { text: '/goal resume', settings: { reasoningEffort: 'xhigh' } });
  assert.equal((resumed as any).command.goal.status, 'active');
  assert.equal((resumed as any).turnId, 'turn_goal_2');
  await new Promise((resolve) => setImmediate(resolve));

  currentGoal = {
    threadId: 'thread_goal',
    objective: 'improve benchmark coverage',
    status: 'complete',
    tokenBudget: null,
    tokensUsed: null,
    timeUsedSeconds: null,
  };
  const replaced = await runtime.startTurn('thread_goal', { text: '/goal improve product experience' });
  assert.equal((replaced as any).command.goal.objective, 'improve product experience');
  assert.equal((replaced as any).command.goal.status, 'active');
  assert.equal((replaced as any).turnId, 'turn_goal_3');
  await new Promise((resolve) => setImmediate(resolve));

  const reported = await runtime.startTurn('thread_goal', { text: '/goal' });
  assert.match((reported as any).command.message, /improve product experience/u);

  const cleared = await runtime.startTurn('thread_goal', { text: '/goal clear' });
  assert.equal((cleared as any).command.goal, null);
  assert.match((cleared as any).command.message, /Goal cleared/u);

  assert.equal(startTurnCalls, 0);
  assert.equal(clearCalls, 1);
  assert.deepEqual(setCalls, [
    {
      threadId: 'thread_goal',
      objective: null,
      status: 'paused',
      suppressAutoTurn: true,
    },
  ]);
  assert.deepEqual(goalStartCalls, [
    { objective: 'improve benchmark coverage', status: 'active' },
    { objective: null, status: 'active' },
    { objective: 'improve product experience', status: 'active' },
  ]);
  assert.deepEqual(goalSettings.map(settings => settings?.effort), ['max', 'xhigh', 'xhigh']);
  assert.equal(goalSettings[0]?.model, 'gpt-6-astra');
  assert.equal(goalSettings[0]?.serviceTier, 'priority');
  assert.match(goalSettings[0]?.developerInstructions ?? '', /Use this session context\./u);
  assert.match(goalSettings[0]?.developerInstructions ?? '', /prefer artifacts\//u);
  assert.equal((await runtime.readSession('thread_goal'))?.settings.reasoningEffort, 'xhigh');
});

test('runtime handles help slash command without starting a native turn', async () => {
  let startTurnCalls = 0;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_help')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_help', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_help'),
    writeConfigValue: async () => {},
    startTurn: async (): Promise<ProviderTurnResult> => {
      startTurnCalls += 1;
      return {
        outputText: 'should not run',
        status: 'completed',
        turnId: 'turn_unexpected',
        threadId: 'thread_help',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const beforeOrder = (await runtime.readSession('thread_help'))?.listOrderAt;
  const result = await runtime.startTurn('thread_help', { text: '/help' });
  assert.ok((await runtime.readSession('thread_help'))!.listOrderAt! > beforeOrder!);

  assert.equal((result as any).type, 'command');
  assert.equal((result as any).command.name, 'help');
  assert.equal((result as any).command.action, 'show');
  assert.match((result as any).command.message, /支持的命令/u);
  assert.match((result as any).command.message, /\/goal <objective>/u);
  assert.match((result as any).command.message, /\/goal set <objective>/u);
  assert.match((result as any).command.message, /\/goal edit <objective>/u);
  assert.match((result as any).command.message, /\/goal pause/u);
  assert.match((result as any).command.message, /\/goal resume/u);
  assert.match((result as any).command.message, /\/goal clear/u);
  assert.match((result as any).command.message, /\/goal/u);
  assert.match((result as any).command.message, /\/help/u);
  assert.doesNotMatch((result as any).command.message, /reports|帮助文档/iu);
  assert.equal(startTurnCalls, 0);
});

test('runtime readSession exposes backend-managed slash command timeline entries', async () => {
  const timelinePath = `/tmp/codex-web-runtime-timeline-${process.pid}-${Date.now()}.json`;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_goal')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_goal', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_goal'),
      turns: [
        {
          id: 'turn_1',
          status: 'completed',
          error: null,
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Earlier question' },
            { type: 'message', role: 'assistant', phase: null, text: 'Earlier answer' },
          ],
        },
      ],
    }),
    resumeThread: async () => {},
    getThreadGoal: async () => ({
      threadId: 'thread_goal',
      objective: 'ship slash goal support',
      status: 'active',
    }),
    setThreadGoal: async () => ({
      threadId: 'thread_goal',
      objective: 'ship slash goal support',
      status: 'active',
    }),
    startThreadGoal: async ({ threadId, onGoalUpdated, onTurnStarted }) => {
      const goal = {
        threadId,
        objective: 'ship slash goal support',
        status: 'active',
      };
      await onGoalUpdated?.(goal);
      await onTurnStarted?.({ threadId, turnId: 'turn_goal_resume' });
      return {
        goal,
        turn: {
          outputText: 'Goal work completed',
          status: 'completed',
          turnId: 'turn_goal_resume',
          threadId,
        },
      };
    },
    clearThreadGoal: async () => true,
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'should not run',
      status: 'completed',
      turnId: 'turn_unexpected',
      threadId: 'thread_goal',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    timelineStore: new FileSessionTimelineStore({ timelinePath }),
  });

  await runtime.startTurn('thread_goal', { text: '/goal resume' });
  const session = await runtime.readSession('thread_goal');

  assert.deepEqual(session?.timeline.map((item) => item.text), [
    'Earlier question',
    'Earlier answer',
    '/goal resume',
    'Goal resumed: ship slash goal support',
    'Goal work completed',
  ]);
});

test('goal command timeline stays anchored before auto-turn output when history windows slide', async (t) => {
  const timelinePath = `/tmp/codex-web-runtime-goal-anchor-${process.pid}-${Date.now()}.json`;
  t.after(() => fs.rmSync(timelinePath, { force: true }));
  let goalStarted = false;
  const anchorTurn = {
    id: 'turn_anchor',
    status: 'completed',
    error: null,
    items: [
      { type: 'message', role: 'user', phase: null, text: 'Anchor question' },
      { type: 'message', role: 'assistant', phase: null, text: 'Anchor answer' },
    ],
  };
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread('thread_goal_anchor')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_goal_anchor', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_goal_anchor'),
      turns: goalStarted
        ? [
            anchorTurn,
            {
              id: 'turn_goal_auto',
              status: 'completed',
              error: null,
              items: [
                { type: 'message', role: 'assistant', phase: null, text: 'Goal execution output' },
              ],
            },
          ]
        : [
            {
              id: 'turn_dropped',
              status: 'completed',
              error: null,
              items: [
                { type: 'message', role: 'user', phase: null, text: 'Dropped question' },
                { type: 'message', role: 'assistant', phase: null, text: 'Dropped answer' },
              ],
            },
            anchorTurn,
          ],
    }),
    resumeThread: async () => {},
    getThreadGoal: async () => ({
      threadId: 'thread_goal_anchor',
      objective: 'finish anchored work',
      status: 'active',
    }),
    setThreadGoal: async () => null,
    startThreadGoal: async ({ threadId, onGoalUpdated, onTurnStarted }) => {
      goalStarted = true;
      const goal = { threadId, objective: 'finish anchored work', status: 'active' };
      await onGoalUpdated?.(goal);
      await onTurnStarted?.({ threadId, turnId: 'turn_goal_auto' });
      return {
        goal,
        turn: {
          outputText: 'Goal execution output',
          status: 'completed',
          turnId: 'turn_goal_auto',
          threadId,
        },
      };
    },
    clearThreadGoal: async () => true,
    writeConfigValue: async () => {},
    startTurn: async () => {
      throw new Error('ordinary turn should not start');
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const timelineStore = new FileSessionTimelineStore({ timelinePath });
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    timelineStore,
  });

  await runtime.startTurn('thread_goal_anchor', { text: '/goal resume' });
  await new Promise((resolve) => setImmediate(resolve));
  const session = await runtime.readSession('thread_goal_anchor');

  assert.deepEqual(session?.timeline.map((item) => item.text), [
    'Anchor question',
    'Anchor answer',
    '/goal resume',
    'Goal resumed: finish anchored work',
    'Goal execution output',
  ]);
  assert.equal((await timelineStore.list('thread_goal_anchor')).every((item) => item.afterHistoryId === 'history_turn_anchor_1'), true);
});

test('runtime readSession exposes the current thread goal as session state', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_goal_state')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_goal_state', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_goal_state'),
    getThreadGoal: async () => ({
      threadId: 'thread_goal_state',
      objective: 'ship goal status indicator',
      status: 'paused',
      tokensUsed: 1200,
    }),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_goal_state',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
  });

  const session = await runtime.readSession('thread_goal_state');

  assert.deepEqual(session?.goal, {
    threadId: 'thread_goal_state',
    objective: 'ship goal status indicator',
    status: 'paused',
    tokensUsed: 1200,
  });
});

test('runtime readSession keeps archived sessions readable when goal metadata is unavailable', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_archived_goal_missing')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_archived_goal_missing', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_archived_goal_missing'),
    getThreadGoal: async () => {
      throw new Error('thread not found: thread_archived_goal_missing');
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_1',
      threadId: 'thread_archived_goal_missing',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
  });

  const session = await runtime.readSession('thread_archived_goal_missing');

  assert.equal(session?.id, 'thread_archived_goal_missing');
  assert.equal(session?.goal, null);
});

test('runtime readSession recovers provider-active turn state after a process restart', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_active_state')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_active_state', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_active_state'),
      turns: [
        {
          id: 'turn_active_state',
          status: 'in_progress',
          error: null,
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Still working' },
          ],
        },
      ],
    }),
    writeConfigValue: async () => {},
    startTurn: async (): Promise<ProviderTurnResult> => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_unexpected',
      threadId: 'thread_active_state',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  assert.equal((await runtime.readSession('thread_active_state'))?.activeTurnId, 'turn_active_state');
  assert.equal(runtime.threadIdForTurn('turn_active_state'), 'thread_active_state');
});

test('runtime rejects a new non-command turn when the provider reports an active turn', async () => {
  let startTurnCalls = 0;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_busy')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_busy', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_busy'),
      turns: [
        {
          id: 'turn_existing_active_1',
          status: 'in_progress',
          error: null,
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Still working' },
          ],
        },
        {
          id: 'turn_existing_active_2',
          status: 'in_progress',
          error: null,
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Still also working' },
          ],
        },
      ],
    }),
    writeConfigValue: async () => {},
    startTurn: async ({ onTurnStarted }): Promise<ProviderTurnResult> => {
      startTurnCalls += 1;
      await onTurnStarted?.({ turnId: 'turn_new', threadId: 'thread_busy' });
      return {
        outputText: 'started',
        status: 'completed',
        turnId: 'turn_new',
        threadId: 'thread_busy',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  await assert.rejects(
    runtime.startTurn('thread_busy', { text: 'new question' }),
    (error: unknown) => {
      assert.equal((error as Error & { code?: string }).code, 'turn_conflict');
      assert.equal((error as Error & { activeTurnId?: string }).activeTurnId, 'turn_existing_active_2');
      return true;
    },
  );
  assert.equal(startTurnCalls, 0);
});

test('runtime rejects overlapping non-command turns that are active in this process', async () => {
  let resolveFirstTurn: ((result: ProviderTurnResult) => void) | null = null;
  let startTurnCalls = 0;
  let providerTurnStarted = false;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_busy')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_busy', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_busy'),
      turns: providerTurnStarted ? [
        {
          id: 'turn_process_active',
          status: 'in_progress',
          error: null,
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Still working' },
          ],
        },
      ] : [],
    }),
    writeConfigValue: async () => {},
    startTurn: async ({ onTurnStarted }): Promise<ProviderTurnResult> => {
      startTurnCalls += 1;
      providerTurnStarted = true;
      await onTurnStarted?.({ turnId: 'turn_process_active', threadId: 'thread_busy' });
      return new Promise<ProviderTurnResult>((resolve) => {
        resolveFirstTurn = resolve;
      });
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  await runtime.startTurn('thread_busy', { text: 'first question' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await assert.rejects(
    runtime.startTurn('thread_busy', { text: 'second question' }),
    (error: unknown) => {
      assert.equal(error instanceof Error, true);
      assert.equal((error as Error & { code?: string }).code, 'turn_conflict');
      assert.equal((error as Error & { activeTurnId?: string }).activeTurnId, 'turn_process_active');
      assert.match((error as Error).message, /already has an active turn/u);
      return true;
    },
  );

  resolveFirstTurn?.({
    outputText: 'done',
    status: 'completed',
    turnId: 'turn_process_active',
    threadId: 'thread_busy',
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(startTurnCalls, 1);
});

test('runtime allows goal inspection but blocks another goal turn while thread history is active', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_busy_command')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_busy_command', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_busy_command'),
      turns: [
        {
          id: 'turn_existing_active_1',
          status: 'in_progress',
          error: null,
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Still working' },
          ],
        },
        {
          id: 'turn_existing_active_2',
          status: 'in_progress',
          error: null,
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Still also working' },
          ],
        },
      ],
    }),
    getThreadGoal: async () => ({
      threadId: 'thread_busy_command',
      objective: 'ship slash goal support',
      status: 'active',
    }),
    writeConfigValue: async () => {},
    startTurn: async (): Promise<ProviderTurnResult> => ({
      outputText: 'should not start',
      status: 'completed',
      turnId: 'turn_unexpected',
      threadId: 'thread_busy_command',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const result = await runtime.startTurn('thread_busy_command', { text: '/goal' });

  assert.equal(result.type, 'command');
  assert.equal(result.command.name, 'goal');
  assert.match(result.command.message, /ship slash goal support/u);
  await assert.rejects(
    runtime.startTurn('thread_busy_command', { text: '/goal resume' }),
    (error: unknown) => {
      assert.equal((error as Error & { code?: string }).code, 'turn_conflict');
      assert.equal(
        (error as Error & { activeTurnId?: string }).activeTurnId,
        'turn_existing_active_2',
      );
      return true;
    },
  );
});

test('runtime readSession exposes backend-managed turn failure timeline entries', async () => {
  const timelinePath = `/tmp/codex-web-runtime-timeline-${process.pid}-${Date.now()}-failed.json`;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_failed')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_failed', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_failed'),
      turns: [
        {
          id: 'turn_403',
          status: 'completed',
          error: null,
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Trigger auth failure' },
          ],
        },
      ],
    }),
    writeConfigValue: async () => {},
    startTurn: async ({ onTurnStarted }): Promise<ProviderTurnResult> => {
      await onTurnStarted?.({ turnId: 'turn_403', threadId: 'thread_failed' });
      throw new Error('unexpected status 403 Forbidden');
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    timelineStore: new FileSessionTimelineStore({ timelinePath }),
  });

  const started = await runtime.startTurn('thread_failed', { text: 'Trigger auth failure' });
  assert.equal(started.turnId, 'turn_403');
  await new Promise((resolve) => setTimeout(resolve, 0));

  const session = await runtime.readSession('thread_failed');
  assert.deepEqual(session?.timeline.map((item) => item.text), [
    'Trigger auth failure',
    'unexpected status 403 Forbidden',
  ]);
  const errorEntry = session?.timeline.find((item) => item.timeline?.aliases.includes('error_turn_403'));
  assert.equal(errorEntry?.severity, 'error');
});

test('runtime hides request timeout details behind a generic turn failure', async () => {
  const timelinePath = `/tmp/codex-web-runtime-timeline-${process.pid}-${Date.now()}-timeout.json`;
  const eventBus = new CodexWebEventBus();
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_timeout')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_timeout', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_timeout'),
      turns: [{
        id: 'turn_timeout',
        status: 'completed',
        error: null,
        items: [{ type: 'message', role: 'user', phase: null, text: 'Long task' }],
      }],
    }),
    writeConfigValue: async () => {},
    startTurn: async ({ onTurnStarted }): Promise<ProviderTurnResult> => {
      await onTurnStarted?.({ turnId: 'turn_timeout', threadId: 'thread_timeout' });
      throw new Error('request timed out');
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus,
    timelineStore: new FileSessionTimelineStore({ timelinePath }),
  });

  const started = await runtime.startTurn('thread_timeout', { text: 'Long task' });
  assert.equal(started.turnId, 'turn_timeout');
  await new Promise((resolve) => setTimeout(resolve, 0));

  const failedEvent = eventBus.list('turn_timeout').find((entry) => entry.event.type === 'turn.failed');
  assert.equal(failedEvent?.event.type === 'turn.failed' ? failedEvent.event.message : null, 'Turn failed');
  const session = await runtime.readSession('thread_timeout');
  assert.equal(session?.timeline.find((item) => item.timeline?.aliases.includes('error_turn_timeout'))?.text, 'Turn failed');
});

test('runtime anchors failed turn errors after the newly persisted user message', async () => {
  const timelinePath = `/tmp/codex-web-runtime-timeline-${process.pid}-${Date.now()}-failed-anchor.json`;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_failed_anchor')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_failed_anchor', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_failed_anchor'),
      turns: [
        {
          id: 'turn_old',
          status: 'completed',
          error: null,
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Earlier question' },
            { type: 'message', role: 'assistant', phase: null, text: 'Earlier answer' },
          ],
        },
        {
          id: 'turn_403',
          status: 'completed',
          error: null,
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Trigger auth failure' },
          ],
        },
      ],
    }),
    writeConfigValue: async () => {},
    startTurn: async ({ onTurnStarted }): Promise<ProviderTurnResult> => {
      await onTurnStarted?.({ turnId: 'turn_403', threadId: 'thread_failed_anchor' });
      throw new Error('unexpected status 403 Forbidden');
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    timelineStore: new FileSessionTimelineStore({ timelinePath }),
  });

  const started = await runtime.startTurn('thread_failed_anchor', { text: 'Trigger auth failure' });
  assert.equal(started.turnId, 'turn_403');
  await new Promise((resolve) => setTimeout(resolve, 0));

  const session = await runtime.readSession('thread_failed_anchor');
  assert.deepEqual(session?.timeline.map((item) => item.text), [
    'Earlier question',
    'Earlier answer',
    'Trigger auth failure',
    'unexpected status 403 Forbidden',
  ]);
});

test('runtime upserts backend-managed session timeline entries by id', async () => {
  const timelinePath = `/tmp/codex-web-runtime-timeline-${process.pid}-${Date.now()}-upsert.json`;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_timeline')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_timeline', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_timeline'),
      turns: [
        {
          id: 'turn_1',
          status: 'completed',
          error: null,
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Question' },
          ],
        },
      ],
    }),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'unused',
      status: 'completed',
      turnId: 'turn_unused',
      threadId: 'thread_timeline',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    timelineStore: new FileSessionTimelineStore({ timelinePath }),
  });

  const first = (await runtime.appendSessionTimelineEntry('thread_timeline', {
    id: 'error_turn_1',
    kind: 'message',
    role: 'system',
    label: 'Error',
    meta: 'failed',
    text: 'Load failed',
    severity: 'error',
  }));
  const second = (await runtime.appendSessionTimelineEntry('thread_timeline', {
    id: 'error_turn_1',
    kind: 'message',
    role: 'system',
    label: 'Error',
    meta: 'failed',
    text: 'Load failed again',
    severity: 'error',
  }));

  const session = await runtime.readSession('thread_timeline');

  assert.equal(first?.text, 'Load failed');
  assert.equal(second?.text, 'Load failed again');
  assert.deepEqual(session?.timeline.map((item) => item.text), [
    'Question',
    'Load failed again',
  ]);
});

test('runtime readSession deduplicates backend failure timeline entries already present in native thread history', async () => {
  const timelinePath = `/tmp/codex-web-runtime-timeline-${process.pid}-${Date.now()}-dedupe.json`;
  const timelineStore = new FileSessionTimelineStore({ timelinePath });
  (await timelineStore.append('thread_failed', {
    id: 'error_turn_403',
    kind: 'message',
    role: 'system',
    label: 'Error',
    meta: 'failed',
    text: 'unexpected status 403 Forbidden',
    severity: 'error',
  }));

  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_failed')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_failed', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_failed'),
      turns: [
        {
          id: 'turn_403',
          status: 'failed',
          error: 'unexpected status 403 Forbidden',
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Trigger auth failure' },
          ],
        },
      ],
    }),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'unused',
      status: 'completed',
      turnId: 'turn_unused',
      threadId: 'thread_failed',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    timelineStore,
  });

  const session = await runtime.readSession('thread_failed');
  assert.deepEqual(session?.timeline.map((item) => item.text), [
    'Trigger auth failure',
    'unexpected status 403 Forbidden',
  ]);
});

test('runtime archiveSession preserves backend-managed session timeline entries', async () => {
  const timelinePath = `/tmp/codex-web-runtime-timeline-${process.pid}-${Date.now()}-archive.json`;
  const timelineStore = new FileSessionTimelineStore({ timelinePath });
  (await timelineStore.append('thread_archived', {
    id: 'command_goal_1',
    kind: 'message',
    role: 'system',
    label: '/goal',
    meta: 'show',
    text: 'Goal (active): ship slash goal support',
  }));

  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_archived')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_archived', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_archived'),
    archiveThread: async () => {},
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'unused',
      status: 'completed',
      turnId: 'turn_unused',
      threadId: 'thread_archived',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    timelineStore,
  });

  assert.deepEqual((await timelineStore.list('thread_archived')).map((item) => item.text), [
    'Goal (active): ship slash goal support',
  ]);
  assert.equal(await runtime.archiveSession('thread_archived'), true);
  assert.deepEqual((await timelineStore.list('thread_archived')).map((item) => item.text), [
    'Goal (active): ship slash goal support',
  ]);
});

test('runtime unarchives an archived session through the native client', async () => {
  const calls: string[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_archived')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_archived', cwd: '/workspace', title: 'Thread' }),
    readThread: async (threadId: string) => {
      calls.push(`read:${threadId}`);
      return createThread(threadId);
    },
    archiveThread: async () => {},
    unarchiveThread: async (threadId: string) => {
      calls.push(`unarchive:${threadId}`);
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'unused',
      status: 'completed',
      turnId: 'turn_unused',
      threadId: 'thread_archived',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const session = await runtime.unarchiveSession('thread_archived');

  assert.equal(session?.id, 'thread_archived');
  assert.deepEqual(calls, ['read:thread_archived', 'unarchive:thread_archived', 'read:thread_archived']);
});

test('runtime emits normalized turn and approval events and maps approval decisions', async () => {
  const responded: Array<{ requestId: string; option: 1 | 2 | 3 }> = [];
  const approvalRequest: ProviderApprovalRequest = {
    requestId: 'approval_1',
    kind: 'command',
    threadId: 'thread_1',
    turnId: 'turn_1',
    itemId: 'item_1',
    reason: 'needs shell',
    command: 'npm test',
    cwd: '/workspace',
    availableDecisionKeys: ['accept', 'acceptForSession', 'decline'],
  };
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread()], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread(),
    writeConfigValue: async () => {},
    startTurn: async ({
      onTurnStarted,
      onProgress,
      onApprovalRequest,
    }): Promise<ProviderTurnResult> => {
      await onTurnStarted?.({ turnId: 'turn_1', threadId: 'thread_1' });
      await onProgress?.({ text: 'Hello', delta: 'He', outputKind: 'commentary' });
      await onApprovalRequest?.(approvalRequest);
      return {
        outputText: 'Final answer',
        status: 'completed',
        turnId: 'turn_1',
        threadId: 'thread_1',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async ({ requestId, option }) => {
      responded.push({ requestId, option });
    },
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const started = await runtime.startTurn('thread_1', { text: 'hi' });
  assert.equal(started.turnId, 'turn_1');

  await new Promise((resolve) => setTimeout(resolve, 0));
  const events = runtime.getTurnEvents('turn_1').map((entry) => entry.event.type);
  assert.deepEqual(events, [
    'user.message',
    'turn.started',
    'assistant.delta',
    'batch.started',
    'batch.updated',
    'approval.requested',
    'assistant.final',
    'turn.completed',
  ]);

  await runtime.resolveApproval('approval_1', 'accept_for_session');
  assert.deepEqual(responded, [{ requestId: 'approval_1', option: 2 }]);
  const resolvedTypes = runtime.getTurnEvents('turn_1').slice(-2).map((entry) => entry.event.type);
  assert.deepEqual(resolvedTypes, ['approval.resolved', 'batch.completed']);
});

test('runtime keeps assistant item identity through final completion and ignores late terminal events', async () => {
  let lateProgress: ((progress: any) => Promise<void> | void) | null = null;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread()], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread(),
    writeConfigValue: async () => {},
    startTurn: async ({ onTurnStarted, onProgress }) => {
      await onTurnStarted?.({ turnId: 'turn_items', threadId: 'thread_1' });
      await onProgress?.({
        itemId: 'item_final',
        eventType: 'started',
        text: '',
        delta: '',
        outputKind: 'final_answer',
      });
      await onProgress?.({
        itemId: 'item_final',
        eventType: 'completed',
        text: 'Done',
        delta: 'Done',
        outputKind: 'final_answer',
      });
      lateProgress = onProgress ?? null;
      return {
        outputText: 'Done',
        status: 'completed',
        turnId: 'turn_items',
        threadId: 'thread_1',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
  });

  await runtime.startTurn('thread_1', { text: 'finish' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const beforeLate = runtime.getTurnEvents('turn_items').map((entry) => entry.event);
  const assistantEvents = beforeLate.filter((event) => event.type === 'assistant.delta' || event.type === 'assistant.final');
  assert.deepEqual(assistantEvents.map((event) => event.itemId), ['item_final', 'item_final', 'item_final']);
  assert.equal(beforeLate.filter((event) => event.type === 'turn.completed').length, 1);

  await lateProgress?.({
    itemId: 'item_late',
    eventType: 'delta',
    text: 'late',
    delta: 'late',
    outputKind: 'commentary',
  });
  assert.equal(runtime.getTurnEvents('turn_items').length, beforeLate.length);
});

test('runtime appends command stream deltas into cumulative batch output', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [createThread()], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread(),
    writeConfigValue: async () => {},
    startTurn: async ({ onTurnStarted, onWorkEvent }) => {
      await onTurnStarted?.({ turnId: 'turn_output', threadId: 'thread_1' });
      await onWorkEvent?.({
        type: 'started',
        itemId: 'command_1',
        kind: 'command',
        summary: { command: 'npm test' },
      });
      await onWorkEvent?.({
        type: 'updated',
        itemId: 'command_1',
        kind: 'command',
        summary: { output: 'one ', outputDelta: 'one ', stdoutDelta: 'A', stderrDelta: 'E' },
      });
      await onWorkEvent?.({
        type: 'updated',
        itemId: 'command_1',
        kind: 'command',
        summary: { output: 'one two', outputDelta: 'two', stdoutDelta: 'B', stderrDelta: 'F' },
      });
      await onWorkEvent?.({
        type: 'completed',
        itemId: 'command_1',
        kind: 'command',
        status: 'completed',
        summary: { output: 'one two' },
      });
      return {
        outputText: 'Complete',
        status: 'completed',
        turnId: 'turn_output',
        threadId: 'thread_1',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
  });

  await runtime.startTurn('thread_1', { text: 'run tests' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const updates = runtime.getTurnEvents('turn_output')
    .map((entry) => entry.event)
    .filter((event) => event.type === 'batch.updated');
  const latestUpdate = updates.at(-1);
  assert.equal(latestUpdate?.type, 'batch.updated');
  assert.deepEqual(latestUpdate?.summary, {
    command: 'npm test',
    output: 'one two',
    stdout: 'AB',
    stderr: 'EF',
  });
  assert.deepEqual(updates.slice(1, 3).map((event) => event.summary), [
    { outputDelta: 'one ', stdoutDelta: 'A', stderrDelta: 'E' },
    { outputDelta: 'two', stdoutDelta: 'B', stderrDelta: 'F' },
  ]);
  const projectedUpdate = runtime.getTurnEventSnapshot('turn_output')
    .map((entry) => entry.event)
    .find((event) => event.type === 'batch.updated');
  assert.equal(projectedUpdate?.type, 'batch.updated');
  assert.deepEqual(projectedUpdate.summary, {
    command: 'npm test',
    output: 'one two',
    stdout: 'AB',
    stderr: 'EF',
  });
});

test('runtime replays a recovered old-turn approval and makes that turn visible', async () => {
  const approvalRequest: ProviderApprovalRequest = {
    requestId: 'approval_recovered',
    kind: 'command',
    threadId: 'thread_recovered',
    turnId: 'turn_waiting_approval',
    itemId: 'item_recovered',
    reason: 'needs shell access',
    command: 'npm test',
    cwd: '/workspace',
    availableDecisionKeys: ['accept', 'acceptForSession', 'decline'],
  };
  const responses: Array<{ requestId: string; option: 1 | 2 | 3 }> = [];
  let approvalListener: ((request: ProviderApprovalRequest) => Promise<void> | void) | null = null;
  let unsubscribed = false;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_recovered', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_recovered'),
      runtimeStatus: { type: 'active', activeFlags: ['waitingOnApproval'] },
      turns: [
        {
          id: 'turn_waiting_approval',
          status: 'in_progress',
          error: null,
          startedAt: 10,
          completedAt: null,
          items: [],
        },
        {
          id: 'turn_newer_but_not_waiting',
          status: 'in_progress',
          error: null,
          startedAt: 20,
          completedAt: null,
          items: [],
        },
      ],
    }),
    subscribeToApprovalRequests: (listener, options) => {
      assert.equal(options?.replayPending, true);
      approvalListener = listener;
      void listener(approvalRequest);
      return () => {
        unsubscribed = true;
      };
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'unused',
      status: 'completed',
      turnId: 'turn_unused',
      threadId: 'thread_recovered',
    }),
    interruptTurn: async () => {},
    respondToApproval: async ({ requestId, option }) => {
      responses.push({ requestId, option });
    },
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const session = await runtime.readSession('thread_recovered');

  assert.equal(session?.activeTurnId, 'turn_waiting_approval');
  assert.equal(runtime.threadIdForApproval('approval_recovered'), 'thread_recovered');
  assert.deepEqual(runtime.getTurnEvents('turn_waiting_approval').map((entry) => entry.event.type), [
    'batch.started',
    'batch.updated',
    'approval.requested',
  ]);

  await approvalListener?.(approvalRequest);
  assert.equal(runtime.getTurnEvents('turn_waiting_approval').length, 3);

  await runtime.resolveApprovalForThread('thread_recovered', 'approval_recovered', 'accept_for_session');
  assert.deepEqual(responses, [{ requestId: 'approval_recovered', option: 2 }]);
  await runtime.stop();
  assert.equal(unsubscribed, true);
});

test('runtime ignores historical in-progress turns when provider thread status is idle', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_idle', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_idle'),
      runtimeStatus: { type: 'idle', activeFlags: [] },
      turns: [{
        id: 'turn_orphaned',
        status: 'in_progress',
        error: null,
        startedAt: 10,
        completedAt: null,
        items: [],
      }],
    }),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'unused',
      status: 'completed',
      turnId: 'turn_unused',
      threadId: 'thread_idle',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const session = await runtime.readSession('thread_idle');

  assert.equal(session?.activeTurnId, null);
});

test('runtime observes an active provider turn recovered after restart', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async () => null,
    listThreads: async () => ({ items: [], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_observed', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_observed'),
      runtimeStatus: { type: 'active', activeFlags: [] },
      turns: [{
        id: 'turn_observed',
        status: 'in_progress',
        error: null,
        startedAt: 10,
        completedAt: null,
        items: [],
      }],
    }),
    waitForTurnResult: async ({ threadId, turnId, onProgress }) => {
      assert.equal(threadId, 'thread_observed');
      assert.equal(turnId, 'turn_observed');
      await onProgress?.({ text: 'Recovered', delta: 'Recovered', outputKind: 'commentary' });
      return {
        outputText: 'Recovered answer',
        status: 'completed',
        turnId,
        threadId,
        responseItems: [{
          id: 'item_recovered_commentary',
          type: 'message',
          role: 'assistant',
          phase: 'commentary',
          content: [{ type: 'output_text', text: 'Recovered' }],
        }, {
          id: 'item_recovered_final',
          type: 'message',
          role: 'assistant',
          phase: 'final_answer',
          content: [{ type: 'output_text', text: 'Recovered answer' }],
        }],
      };
    },
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'unused',
      status: 'completed',
      turnId: 'turn_unused',
      threadId: 'thread_observed',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const eventBus = new CodexWebEventBus({ epoch: 'epoch_recovered_runtime' });
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus,
  });

  assert.equal((await runtime.readSession('thread_observed'))?.activeTurnId, 'turn_observed');
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(runtime.getTurnEvents('turn_observed').map((entry) => entry.event.type), [
    'turn.started',
    'assistant.delta',
    'assistant.final',
    'turn.completed',
  ]);
  const recoveredFinal = runtime.getTurnEvents('turn_observed')
    .map((entry) => entry.event)
    .find((event) => event.type === 'assistant.final');
  assert.equal(recoveredFinal?.type, 'assistant.final');
  assert.equal(recoveredFinal?.itemId, 'item_recovered_final');
  assert.equal(
    runtime.getTurnEventReplay('turn_observed', null, 'epoch_recovered_runtime').snapshotComplete,
    false,
  );
  assert.equal(runtime.hasActiveTurn('turn_observed'), false);
});

test('runtime preserves raw turn failure details for UI display', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread()], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread(),
    writeConfigValue: async () => {},
    startTurn: async ({ onTurnStarted }): Promise<ProviderTurnResult> => {
      await onTurnStarted?.({ turnId: 'turn_429', threadId: 'thread_1' });
      const error = new Error('Codex request failed');
      (error as Error & { details?: string }).details = '429 Too Many Requests: model rate limit reached';
      throw error;
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const started = await runtime.startTurn('thread_1', { text: 'hi' });
  assert.equal(started.turnId, 'turn_429');

  await new Promise((resolve) => setTimeout(resolve, 0));
  const failed = runtime.getTurnEvents('turn_429').map((entry) => entry.event).find((event) => event.type === 'turn.failed');
  assert.equal(failed?.type, 'turn.failed');
  assert.equal((failed as any).message, 'Codex request failed');
  assert.equal((failed as any).details, '429 Too Many Requests: model rate limit reached');
});

test('runtime logs terminal turn diagnostics for failed native turns', async () => {
  const logs: string[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread()], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread(),
    writeConfigValue: async () => {},
    startTurn: async ({ onTurnStarted }): Promise<ProviderTurnResult> => {
      await onTurnStarted?.({ turnId: 'turn_403', threadId: 'thread_1' });
      throw new Error('unexpected status 403 Forbidden: invalid key');
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
    logger: {
      debug: (message) => {
        logs.push(message);
      },
    },
  });

  const started = await runtime.startTurn('thread_1', { text: 'hi' });
  assert.equal(started.turnId, 'turn_403');

  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.match(logs.join('\n'), /\[codex-web-runtime\] turn_error/u);
  assert.match(logs.join('\n'), /unexpected status 403 Forbidden/u);
  assert.match(logs.join('\n'), /\[codex-web-runtime\] event_append/u);
  assert.match(logs.join('\n'), /turn\.failed/u);
});

test('runtime uses completed turn id when start callback is missing', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread()], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread(),
    writeConfigValue: async () => {},
    startTurn: async (): Promise<ProviderTurnResult> => ({
      outputText: 'Final answer',
      status: 'completed',
      turnId: 'turn_late',
      threadId: 'thread_1',
    }),
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const started = await runtime.startTurn('thread_1', { text: 'hi' });
  assert.equal(started.turnId, 'turn_late');

  await new Promise((resolve) => setTimeout(resolve, 0));
  const events = runtime.getTurnEvents('turn_late').map((entry) => entry.event.type);
  assert.deepEqual(events, [
    'user.message',
    'turn.started',
    'assistant.final',
    'turn.completed',
  ]);
});

test('runtime keeps partial provider turn results active instead of completing them', async () => {
  let providerTurnStarted = false;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_partial')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_partial', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_partial'),
      turns: providerTurnStarted ? [
        {
          id: 'turn_partial',
          status: 'in_progress',
          error: null,
          items: [
            { type: 'message', role: 'user', phase: null, text: 'Keep working' },
          ],
        },
      ] : [],
    }),
    writeConfigValue: async () => {},
    startTurn: async ({ onTurnStarted }): Promise<ProviderTurnResult> => {
      providerTurnStarted = true;
      await onTurnStarted?.({ turnId: 'turn_partial', threadId: 'thread_partial' });
      return {
        outputText: '',
        outputState: 'partial',
        previewText: 'Still thinking',
        status: null,
        turnId: 'turn_partial',
        threadId: 'thread_partial',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const started = await runtime.startTurn('thread_partial', { text: 'hi' });
  assert.equal(started.turnId, 'turn_partial');

  await new Promise((resolve) => setTimeout(resolve, 0));
  const events = runtime.getTurnEvents('turn_partial').map((entry) => entry.event.type);
  assert.deepEqual(events, ['user.message', 'turn.started']);
  assert.equal((await runtime.readSession('thread_partial'))?.activeTurnId, 'turn_partial');
});

test('runtime emits command and file work events from native work callbacks', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread()], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread(),
    writeConfigValue: async () => {},
    startTurn: async ({
      onTurnStarted,
      onWorkEvent,
    }): Promise<ProviderTurnResult> => {
      await onTurnStarted?.({ turnId: 'turn_1', threadId: 'thread_1' });
      await onWorkEvent?.({
        type: 'started',
        itemId: 'cmd_1',
        kind: 'command',
        title: 'npm test',
        summary: {
          command: 'npm test',
          cwd: '/workspace',
        },
        raw: { method: 'item/started' },
      });
      await onWorkEvent?.({
        type: 'updated',
        itemId: 'cmd_1',
        kind: 'command',
        summary: {
          output: '42 passing',
          exitCode: 0,
        },
        raw: { method: 'item/completed' },
      });
      await onWorkEvent?.({
        type: 'started',
        itemId: 'edit_1',
        kind: 'file_change',
        title: 'Edited packages/codex-web/public/app.js',
        summary: {
          fileChanges: [{ path: 'packages/codex-web/public/app.js', action: 'modified' }],
        },
        raw: { method: 'item/started' },
      });
      await onWorkEvent?.({
        type: 'completed',
        itemId: 'edit_1',
        kind: 'file_change',
        status: 'completed',
        raw: { method: 'item/completed' },
      });
      return {
        outputText: 'Final answer',
        status: 'completed',
        turnId: 'turn_1',
        threadId: 'thread_1',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const started = await runtime.startTurn('thread_1', { text: 'hi' });
  assert.equal(started.turnId, 'turn_1');

  await new Promise((resolve) => setTimeout(resolve, 0));
  const events = runtime.getTurnEvents('turn_1').map((entry) => entry.event);

  assert.deepEqual(events.map((event) => event.type), [
    'user.message',
    'turn.started',
    'batch.started',
    'batch.updated',
    'batch.updated',
    'batch.started',
    'batch.updated',
    'batch.updated',
    'batch.completed',
    'assistant.final',
    'turn.completed',
  ]);
  assert.equal((events[2] as any).title, 'npm test');
  assert.deepEqual((events[3] as any).summary, {
    command: 'npm test',
    cwd: '/workspace',
  });
  assert.deepEqual((events[4] as any).summary, {
    output: '42 passing',
    exitCode: 0,
  });
  const projectedCommand = runtime.getTurnEventSnapshot('turn_1')
    .map((entry) => entry.event)
    .find((event) => event.type === 'batch.updated' && event.batchId === 'cmd_1');
  assert.equal(projectedCommand?.type, 'batch.updated');
  assert.deepEqual(projectedCommand.summary, {
    command: 'npm test',
    cwd: '/workspace',
    output: '42 passing',
    exitCode: 0,
  });
  assert.deepEqual((events[6] as any).summary.fileChanges, [
    { path: 'packages/codex-web/public/app.js', action: 'modified' },
  ]);
  assert.deepEqual((events[7] as any).summary.fileChanges, [
    { path: 'packages/codex-web/public/app.js', action: 'modified' },
  ]);
});

test('runtime forwards work events extracted from native polled turn items', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread()], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread(),
    writeConfigValue: async () => {},
    startTurn: async ({
      onTurnStarted,
      onWorkEvent,
    }): Promise<ProviderTurnResult> => {
      await onTurnStarted?.({ turnId: 'turn_1', threadId: 'thread_1' });
      await onWorkEvent?.({
        type: 'started',
        itemId: 'call_patch_1',
        kind: 'file_change',
        title: 'Edited packages/codex-web/public/app.js',
        summary: {
          fileChanges: [{ path: 'packages/codex-web/public/app.js', action: 'modified' }],
          diff: '*** Begin Patch\n*** Update File: packages/codex-web/public/app.js\n@@\n-old\n+new\n*** End Patch',
        },
        raw: {
          type: 'custom_tool_call',
          name: 'apply_patch',
          call_id: 'call_patch_1',
        },
      });
      await onWorkEvent?.({
        type: 'completed',
        itemId: 'call_patch_1',
        kind: 'file_change',
        status: 'completed',
        summary: {
          output: 'Success. Updated the following files:\nM packages/codex-web/public/app.js',
        },
        raw: {
          type: 'custom_tool_call_output',
          call_id: 'call_patch_1',
        },
      });
      return {
        outputText: 'Final answer',
        status: 'completed',
        turnId: 'turn_1',
        threadId: 'thread_1',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };

  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  const started = await runtime.startTurn('thread_1', { text: 'hi' });
  assert.equal(started.turnId, 'turn_1');

  await new Promise((resolve) => setTimeout(resolve, 0));
  const events = runtime.getTurnEvents('turn_1').map((entry) => entry.event);

  assert.deepEqual(events.map((event) => event.type), [
    'user.message',
    'turn.started',
    'batch.started',
    'batch.updated',
    'batch.updated',
    'batch.completed',
    'assistant.final',
    'turn.completed',
  ]);
  assert.equal((events[2] as any).kind, 'file_change');
  assert.deepEqual((events[3] as any).summary.fileChanges, [
    { path: 'packages/codex-web/public/app.js', action: 'modified' },
  ]);
  assert.match(String((events[3] as any).summary.diff), /Update File: packages\/codex-web\/public\/app\.js/u);
  assert.match(String((events[4] as any).summary.output), /Success/u);
  assert.deepEqual((events[4] as any).raw, {
    type: 'custom_tool_call_output',
    call_id: 'call_patch_1',
  });
});

test('runtime publishes live work update summaries to subscribers', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread()], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread(),
    writeConfigValue: async () => {},
    startTurn: async ({
      onTurnStarted,
      onWorkEvent,
    }): Promise<ProviderTurnResult> => {
      await onTurnStarted?.({ turnId: 'turn_1', threadId: 'thread_1' });
      await onWorkEvent?.({
        type: 'started',
        itemId: 'cmd_live',
        kind: 'command',
        title: 'rg TODO',
        summary: {
          command: 'rg TODO',
          cwd: '/workspace',
        },
      });
      await onWorkEvent?.({
        type: 'updated',
        itemId: 'cmd_live',
        kind: 'command',
        summary: {
          output: 'src/app.ts:12: TODO',
        },
      });
      await onWorkEvent?.({
        type: 'completed',
        itemId: 'cmd_live',
        kind: 'command',
        status: 'completed',
        summary: {
          exitCode: 0,
        },
      });
      return {
        outputText: 'Final answer',
        status: 'completed',
        turnId: 'turn_1',
        threadId: 'thread_1',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const eventBus = new CodexWebEventBus();
  const published: string[] = [];
  eventBus.subscribe('turn_1', (entry) => {
    if (entry.event.type === 'batch.updated') {
      published.push(JSON.stringify(entry.event.summary));
    }
  });
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus,
  });

  await runtime.startTurn('thread_1', { text: 'hi' });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(published, [
    JSON.stringify({ command: 'rg TODO', cwd: '/workspace' }),
    JSON.stringify({ output: 'src/app.ts:12: TODO' }),
    JSON.stringify({ command: 'rg TODO', cwd: '/workspace', output: 'src/app.ts:12: TODO', exitCode: 0 }),
  ]);
});

test('runtime does not carry work summaries across turns with reused item ids', async () => {
  let turnCount = 0;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_1')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_1', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_1'),
    writeConfigValue: async () => {},
    startTurn: async ({
      onTurnStarted,
      onWorkEvent,
    }): Promise<ProviderTurnResult> => {
      turnCount += 1;
      const turnId = `turn_${turnCount}`;
      await onTurnStarted?.({ turnId, threadId: 'thread_1' });
      await onWorkEvent?.({
        type: 'started',
        itemId: 'cmd_reused',
        kind: 'command',
        title: 'command',
        summary: {
          command: turnCount === 1 ? 'first command' : 'second command',
        },
      });
      if (turnCount === 1) {
        await onWorkEvent?.({
          type: 'updated',
          itemId: 'cmd_reused',
          kind: 'command',
          summary: {
            output: 'first command output',
          },
        });
      }
      return {
        outputText: `Final answer ${turnCount}`,
        status: 'completed',
        turnId,
        threadId: 'thread_1',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  await runtime.startTurn('thread_1', { text: 'first' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await runtime.startTurn('thread_1', { text: 'second' });
  await new Promise((resolve) => setTimeout(resolve, 0));

  const secondTurnSummaries = runtime.getTurnEvents('turn_2')
    .map((entry) => entry.event)
    .filter((event) => event.type === 'batch.updated')
    .map((event) => event.summary);

  assert.deepEqual(secondTurnSummaries, [{ command: 'second command' }]);
});

test('runtime exposes owning thread ids for active turns and approvals', async () => {
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_guard')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_guard', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_guard'),
    writeConfigValue: async () => {},
    startTurn: async ({ onTurnStarted, onApprovalRequest }): Promise<ProviderTurnResult> => {
      await onTurnStarted?.({ turnId: 'turn_guard', threadId: 'thread_guard' });
      await onApprovalRequest?.({
        requestId: 'approval_guard',
        turnId: 'turn_guard',
        itemId: 'approval_item',
        kind: 'command',
        command: 'npm test',
        reason: 'test',
        summary: {},
      } as ProviderApprovalRequest);
      return {
        outputText: 'Final answer',
        status: 'completed',
        turnId: 'turn_guard',
        threadId: 'thread_guard',
      };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  await runtime.startTurn('thread_guard', { text: 'hi' });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(runtime.threadIdForTurn('turn_guard'), 'thread_guard');
  assert.equal(runtime.threadIdForApproval('approval_guard'), 'thread_guard');
  assert.equal(runtime.threadIdForTurn('missing_turn'), null);
  assert.equal(runtime.threadIdForApproval('missing_approval'), null);
});

test('runtime guarded interrupt and approval helpers reject mismatched threads', async () => {
  const calls: string[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_guard')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_guard', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => createThread('thread_guard'),
    writeConfigValue: async () => {},
    startTurn: async ({ onTurnStarted, onApprovalRequest }): Promise<ProviderTurnResult> => {
      await onTurnStarted?.({ turnId: 'turn_guard', threadId: 'thread_guard' });
      await onApprovalRequest?.({
        requestId: 'approval_guard',
        turnId: 'turn_guard',
        itemId: 'approval_item',
        kind: 'command',
        command: 'npm test',
        reason: 'test',
        summary: {},
      } as ProviderApprovalRequest);
      return {
        outputText: 'Final answer',
        status: 'completed',
        turnId: 'turn_guard',
        threadId: 'thread_guard',
      };
    },
    interruptTurn: async ({ threadId, turnId }) => {
      calls.push(`interrupt:${threadId}:${turnId}`);
    },
    respondToApproval: async ({ requestId, option }) => {
      calls.push(`approval:${requestId}:${option}`);
    },
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });

  await runtime.startTurn('thread_guard', { text: 'hi' });
  await new Promise((resolve) => setTimeout(resolve, 0));

  await assert.rejects(
    runtime.interruptTurnForThread('thread_other', 'turn_guard'),
    /does not belong to thread/u,
  );
  await assert.rejects(
    runtime.resolveApprovalForThread('thread_other', 'approval_guard', 'accept'),
    /does not belong to thread/u,
  );

  await runtime.interruptTurnForThread('thread_guard', 'turn_guard');
  await runtime.resolveApprovalForThread('thread_guard', 'approval_guard', 'accept');

  assert.deepEqual(calls, [
    'interrupt:thread_guard:turn_guard',
    'approval:approval_guard:1',
  ]);
});

test('runtime steers text and attachment input through the owning active turn', async () => {
  const steerCalls: any[] = [];
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_steer')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_steer', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_steer'),
      runtimeStatus: { type: 'active', activeFlags: [] },
      turns: [{
        id: 'turn_steer',
        status: 'in_progress',
        error: null,
        items: [],
      }],
    }),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_unused',
      threadId: 'thread_steer',
    }),
    steerTurn: async (args) => {
      steerCalls.push(args);
      return { turnId: args.expectedTurnId };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const eventBus = new CodexWebEventBus();
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus,
  });
  await runtime.readSession('thread_steer');

  const result = await runtime.steerTurn('turn_steer', {
    text: 'Use these updated inputs.',
    attachments: [
      {
        kind: 'file',
        localPath: '/workspace/uploads/spec.pdf',
        fileName: 'spec.pdf',
        mimeType: 'application/pdf',
      },
      {
        kind: 'image',
        localPath: '/workspace/uploads/diagram.png',
        fileName: 'diagram.png',
        mimeType: 'image/png',
      },
    ],
  }, 'webhook:delivery_1');

  assert.deepEqual(result, { turnId: 'turn_steer' });
  assert.ok((await runtime.readSession('thread_steer'))!.listOrderAt! > 1);
  assert.equal(steerCalls.length, 1);
  assert.equal(steerCalls[0]?.threadId, 'thread_steer');
  assert.equal(steerCalls[0]?.expectedTurnId, 'turn_steer');
  assert.equal(steerCalls[0]?.clientUserMessageId, 'webhook:delivery_1');
  assert.match(steerCalls[0]?.input[0]?.text ?? '', /Use these updated inputs\./u);
  assert.match(steerCalls[0]?.input[0]?.text ?? '', /path: \/workspace\/uploads\/spec\.pdf/u);
  assert.deepEqual(steerCalls[0]?.input[1], {
    type: 'localImage',
    path: '/workspace/uploads/diagram.png',
  });
  const liveUser = eventBus.snapshot('turn_steer').map(entry => entry.event).find(event => event.type === 'user.message');
  assert.equal(liveUser?.type, 'user.message');
  if (liveUser?.type === 'user.message') assert.deepEqual(liveUser.attachments?.map(item => item.localPath), ['/workspace/uploads/spec.pdf', '/workspace/uploads/diagram.png']);
  const reopened = await runtime.readSession('thread_steer');
  assert.equal(reopened?.timeline.find(item => item.role === 'user')?.text, steerCalls[0].input[0].text,
    'steered attachments must survive a timeline reload');
});

test('runtime guarded steer rejects mismatched and unknown turn ownership before calling Codex', async () => {
  let steerCalls = 0;
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_owner')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_owner', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_owner'),
      runtimeStatus: { type: 'active', activeFlags: [] },
      turns: [{
        id: 'turn_owned',
        status: 'in_progress',
        error: null,
        items: [],
      }],
    }),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_unused',
      threadId: 'thread_owner',
    }),
    steerTurn: async ({ expectedTurnId }) => {
      steerCalls += 1;
      return { turnId: expectedTurnId };
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });
  await runtime.readSession('thread_owner');

  await assert.rejects(
    runtime.steerTurnForThread('thread_other', 'turn_owned', { text: 'wrong thread' }),
    /does not belong to thread thread_other/u,
  );
  await assert.rejects(
    runtime.steerTurnForThread('thread_owner', 'turn_unknown', { text: 'unknown turn' }),
    /does not belong to thread thread_owner/u,
  );
  assert.equal(steerCalls, 0);
});

test('runtime preserves structured active-turn-not-steerable errors from Codex', async () => {
  const codexError = Object.assign(new Error('cannot steer a review turn'), {
    code: 'active_turn_not_steerable',
    rpcCode: -32_000,
    data: {
      codexErrorInfo: {
        activeTurnNotSteerable: { turnKind: 'review' },
      },
    },
  });
  const client: CodexWebRuntimeClient = {
    listModels: async () => [],
    readUsage: async (): Promise<ProviderUsageReport | null> => null,
    listThreads: async () => ({ items: [createThread('thread_review')], nextCursor: null }),
    startThread: async () => ({ threadId: 'thread_review', cwd: '/workspace', title: 'Thread' }),
    readThread: async () => ({
      ...createThread('thread_review'),
      runtimeStatus: { type: 'active', activeFlags: [] },
      turns: [{
        id: 'turn_review',
        status: 'in_progress',
        error: null,
        items: [],
      }],
    }),
    writeConfigValue: async () => {},
    startTurn: async () => ({
      outputText: 'done',
      status: 'completed',
      turnId: 'turn_unused',
      threadId: 'thread_review',
    }),
    steerTurn: async () => {
      throw codexError;
    },
    interruptTurn: async () => {},
    respondToApproval: async () => {},
  };
  const runtime = new CodexWebRuntime({
    codexBin: 'codex',
    defaultCwd: '/workspace',
    client,
    eventBus: new CodexWebEventBus(),
  });
  await runtime.readSession('thread_review');

  await assert.rejects(
    runtime.steerTurn('turn_review', { text: 'continue after review' }),
    (error: any) => {
      assert.equal(error, codexError);
      assert.equal(error.code, 'active_turn_not_steerable');
      assert.equal(error.rpcCode, -32_000);
      assert.equal(error.data.codexErrorInfo.activeTurnNotSteerable.turnKind, 'review');
      return true;
    },
  );
});

test('renaming persists natively and updates lightweight directory/status caches without history or sorting changes', async () => {
  let thread = createThread();
  let fail = false;
  let reads = 0;
  const client = createThreadListClient(async () => ({ items: [thread], nextCursor: null }));
  client.readThread = async (_id, includeTurns) => { assert.equal(includeTurns, false); reads += 1; return { ...thread }; };
  client.setThreadName = async (id, name) => { assert.equal(id, thread.threadId); if (fail) throw new Error('offline'); thread = { ...thread, title: name }; };
  const runtime = new CodexWebRuntime({ client });
  try {
    const first = await runtime.listSessionDirectory({ complete: true });
    await runtime.listSessions();
    const renamed = await runtime.renameSession('thread_1', '  新名称  ');
    assert.equal(reads, 1);
    assert.equal(renamed?.title, '新名称');
    assert.equal(renamed?.updatedAt, first.items[0].updatedAt);
    const next = await runtime.listSessionDirectory({ complete: true });
    assert.notEqual(first.items, next.items);
    assert.equal(next.items[0].title, '新名称');
    assert.equal((await runtime.listSessions())[0].title, '新名称');
    assert.equal((await runtime.readSessionStatus('thread_1'))?.title, '新名称');
    fail = true;
    await assert.rejects(runtime.renameSession('thread_1', 'Failed name'), /offline/);
    assert.equal((await runtime.listSessionDirectory()).items[0].title, '新名称');
    assert.equal((await runtime.readSessionStatus('thread_1'))?.title, '新名称');
  } finally { await runtime.stop(); }
});

test('rename fences delayed provider pages and metadata but lets later native names win', async () => {
  let native = createThread();
  let releasePage!: () => void;
  let pageStarted!: () => void;
  const started = new Promise<void>((resolve) => { pageStarted = resolve; });
  const blocked = new Promise<void>((resolve) => { releasePage = resolve; });
  const client = createThreadListClient(async ({ cursor }) => {
    if (!cursor) return { items: [createThread('other')], nextCursor: 'later' };
    const captured = { ...native };
    pageStarted();
    await blocked;
    return { items: [captured], nextCursor: null };
  });
  client.readThread = async (_id, includeTurns) => { assert.equal(includeTurns, false); return { ...native }; };
  client.setThreadName = async (_id, name) => { native = { ...native, title: name }; };
  const runtime = new CodexWebRuntime({ client });
  try {
    await runtime.listSessionDirectory();
    await started;
    let releaseMetadata!: () => void;
    const old = { ...native };
    const metadataWait = new Promise<void>((resolve) => { releaseMetadata = resolve; });
    let first = true;
    client.readThread = async () => { if (first) { first = false; await metadataWait; return old; } return { ...native }; };
    const status = runtime.readSessionStatus('thread_1');
    await new Promise((resolve) => setImmediate(resolve));
    await runtime.renameSession('thread_1', 'New native name');
    releasePage(); releaseMetadata();
    assert.equal((await status)?.title, 'New native name');
    assert.equal((await runtime.listSessionDirectory({ complete: true })).items.find((item) => item.id === 'thread_1')?.title, 'New native name');
    native = { ...native, title: 'Changed later in Codex' };
    (runtime as any).threadSummaryCachedAt.set('thread_1', 0);
    assert.equal((await runtime.readSessionStatus('thread_1'))?.title, 'Changed later in Codex');
  } finally { releasePage(); await runtime.stop(); }
});

test('same-session renames serialize native writes and a failed rename cannot block its successor', async () => {
  let thread = createThread();
  let release!: () => void;
  let started!: () => void;
  const firstStarted = new Promise<void>((resolve) => { started = resolve; });
  const block = new Promise<void>((resolve) => { release = resolve; });
  const calls: string[] = [];
  const client = createThreadListClient(async () => ({ items: [thread], nextCursor: null }));
  client.readThread = async () => ({ ...thread });
  client.setThreadName = async (_id, name) => {
    calls.push(name);
    if (name === 'Failure') throw new Error('failed');
    thread = { ...thread, title: name };
    if (name === 'First') { started(); await block; }
  };
  const runtime = new CodexWebRuntime({ client });
  try {
    const first = runtime.renameSession('thread_1', 'First');
    await firstStarted;
    const second = runtime.renameSession('thread_1', 'Second');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, ['First']);
    release(); await Promise.all([first, second]);
    assert.equal(thread.title, 'Second');
    assert.equal((await runtime.readSessionStatus('thread_1'))?.title, 'Second');
    const failure = runtime.renameSession('thread_1', 'Failure');
    const retry = runtime.renameSession('thread_1', 'Retry');
    await assert.rejects(failure, /failed/);
    await retry;
    assert.equal((await runtime.readSessionStatus('thread_1'))?.title, 'Retry');
    assert.equal((runtime as any).renameWrites.size, 0);
  } finally { release(); await runtime.stop(); }
});

test('official final and tool-only snapshots do not import contradictory rollout output', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-web-official-snapshot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rolloutPath = path.join(dir, 'rollout.jsonl');
  fs.writeFileSync(rolloutPath, [
    { type: 'event_msg', payload: { type: 'task_started', turn_id: 'turn_official' } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Stale disk final' }] } },
  ].map((entry) => JSON.stringify(entry)).join('\n'));
  for (const item of [
    { id: 'official_final', type: 'agentMessage', role: null, phase: 'final_answer', text: 'Official final' },
    { id: 'official_tool', type: 'commandExecution', role: null, phase: null, text: '' },
  ]) {
    const client = createThreadListClient(async () => ({ items: [], nextCursor: null }));
    client.readThread = async () => ({ ...createThread(), path: rolloutPath, turns: [{ id: 'turn_official', status: 'completed', error: null, items: [item] }] });
    const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });
    const snapshot = await runtime.readTurnSnapshot('thread_1', 'turn_official');
    assert.equal(snapshot?.status, 'completed');
    assert.equal(snapshot?.items.length, 1);
    assert.equal(snapshot?.items[0]?.text, item.text);
    if (item.type === 'agentMessage') assert.deepEqual(snapshot?.items[0]?.content, [{ type: 'output_text', text: 'Official final' }]);
    assert.equal(JSON.stringify(snapshot).includes('Stale disk final'), false);
  }
});

for (const code of ['app_server_observation_interrupted', 'app_server_response_uncertain']) {
  test(`runtime retains a started turn without a failure event on ${code}`, async () => {
    const client = createThreadListClient(async () => ({ items: [], nextCursor: null }));
    client.startTurn = async ({ onTurnStarted }) => {
      await onTurnStarted?.({ threadId: 'thread_1', turnId: 'turn_uncertain' });
      throw Object.assign(new Error('transport stopped'), { code });
    };
    const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });
    assert.equal((await runtime.startTurn('thread_1', { text: 'hello' })).turnId, 'turn_uncertain');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(runtime.getTurnEvents('turn_uncertain').map((entry) => entry.event.type), ['user.message', 'turn.started', 'turn.observation_interrupted']);
    const status = await runtime.readSessionStatus('thread_1');
    assert.equal(status?.activityState, 'stale');
    assert.equal(status?.activeTurnId, 'turn_uncertain');
  });
}

test('recovered observation loss remains pending and repeated reads have a retry cooldown', async () => {
  const client = createThreadListClient(async () => ({ items: [], nextCursor: null }));
  client.readThread = async () => ({ ...createThread(), runtimeStatus: { type: 'active', activeFlags: [] }, turns: [{ id: 'turn_recover', status: 'inProgress', error: null, items: [] }] });
  let waits = 0;
  client.waitForTurnResult = async () => { waits++; throw Object.assign(new Error('connection lost'), { code: 'app_server_observation_interrupted' }); };
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });
  await runtime.readSession('thread_1');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal((await runtime.readSession('thread_1'))?.activityState, 'stale');
  await runtime.readSession('thread_1');
  assert.equal(waits, 1);
  assert.deepEqual(runtime.getTurnEvents('turn_recover').map((entry) => entry.event.type), ['turn.started', 'turn.observation_interrupted']);
});

test('concurrent identical approval decisions share one send and conflicting decisions are rejected', async () => {
  let finish!: () => void;
  const sent = new Promise<void>((resolve) => { finish = resolve; });
  let sends = 0;
  const client = createThreadListClient(async () => ({ items: [], nextCursor: null }));
  client.startTurn = async ({ onTurnStarted, onApprovalRequest }) => {
    await onTurnStarted?.({ threadId: 'thread_1', turnId: 'turn_approval' });
    await onApprovalRequest?.({ requestId: 'approval_once', kind: 'command', threadId: 'thread_1', turnId: 'turn_approval', itemId: 'item_once', availableDecisionKeys: ['accept', 'decline'] });
    return { outputText: '', status: 'running', threadId: 'thread_1', turnId: 'turn_approval' };
  };
  client.respondToApproval = async () => { sends++; await sent; };
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });
  await runtime.startTurn('thread_1', { text: 'hello' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const first = runtime.resolveApproval('approval_once', 'accept');
  const second = runtime.resolveApproval('approval_once', 'accept');
  assert.equal(first, second);
  await assert.rejects(runtime.resolveApproval('approval_once', 'deny'), /already being sent/);
  assert.equal(sends, 1);
  finish();
  await Promise.all([first, second]);
  assert.equal(runtime.getTurnEvents('turn_approval').filter((entry) => entry.event.type === 'approval.resolved').length, 1);
});

test('negotiated official history does not read rollout for empty or missing turns', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-web-official-empty-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rolloutPath = path.join(dir, 'rollout.jsonl');
  fs.writeFileSync(rolloutPath, JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id: 'turn_empty' } }));
  const client = createThreadListClient(async () => ({ items: [], nextCursor: null }));
  client.diagnostics = () => ({ legacyRolloutRecovery: false, server: { userAgent: 'codex/0.156.1' } });
  client.readThread = async () => ({ ...createThread(), path: rolloutPath, turns: [{ id: 'turn_empty', status: 'completed', error: null, items: [] }] });
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });
  assert.deepEqual(await runtime.readTurnSnapshot('thread_1', 'turn_empty'), { id: 'turn_empty', status: 'completed', error: null, items: [] });
  client.readThread = async () => ({ ...createThread(), path: rolloutPath, turns: [] });
  assert.equal(await runtime.readTurnSnapshot('thread_1', 'turn_empty'), null);
  assert.deepEqual(runtime.diagnostics().appServer, client.diagnostics());
});

test('expired approval identity reports a typed missing result without sending a decision', async () => {
  const client = createThreadListClient(async () => ({ items: [], nextCursor: null }));
  let sends = 0;
  client.respondToApproval = async () => { sends++; };
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });
  await assert.rejects(runtime.resolveApproval('expired', 'accept'), { code: 'approval_not_found', message: 'Unknown approval: expired' });
  assert.equal(sends, 0);
});

test('session list order survives status changes and restart, advances only for accepted instructions', async (t) => {
  const { FileSessionSettingsStore } = await import('../src/session_settings_store.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-web-runtime-order-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const settingsPath = path.join(dir, 'settings.json');
  let updatedAt = 123;
  let rejected = false;
  let historyReads = 0;
  const client = createThreadListClient(async () => ({ items: [{ ...createThread(), updatedAt }], nextCursor: null }));
  client.readThread = async (_id, options) => {
    if (options) historyReads += 1;
    return { ...createThread(), updatedAt };
  };
  client.startTurn = async () => {
    if (rejected) throw new Error('provider rejected input');
    return { turnId: 'turn_order', threadId: 'thread_1', status: 'completed', outputText: 'done' };
  };
  const makeRuntime = () => new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client,
    eventBus: new CodexWebEventBus(), settingsStore: new FileSessionSettingsStore({ settingsPath }) });
  const first = makeRuntime();
  assert.equal((await first.listSessions())[0]?.listOrderAt, 123);
  assert.equal(historyReads, 0, 'bootstrap does not read complete history');
  updatedAt = 999;
  const restarted = makeRuntime();
  assert.equal((await restarted.readSession('thread_1'))?.listOrderAt, 123);
  rejected = true;
  await assert.rejects(restarted.startTurn('thread_1', { text: 'rejected' }), /provider rejected/);
  assert.equal((await restarted.readSession('thread_1'))?.listOrderAt, 123);
  rejected = false;
  await restarted.startTurn('thread_1', { text: 'accepted' });
  const acceptedOrder = (await restarted.readSession('thread_1'))?.listOrderAt;
  assert.ok(acceptedOrder! > 123);
  updatedAt = Date.now() + 100_000;
  const again = makeRuntime();
  assert.equal((await again.readSession('thread_1'))?.listOrderAt, acceptedOrder);
  assert.equal((await again.readSession('thread_1'))?.updatedAt, updatedAt);
});

test('accepted turn remains accepted when persisting its list order fails', async () => {
  const settings = new Map<string, any>();
  const warnings: string[] = [];
  const client = createThreadListClient(async () => ({ items: [createThread()], nextCursor: null }));
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client,
    eventBus: new CodexWebEventBus(), logger: { warn: (message) => warnings.push(message) },
    settingsStore: {
      get: (id) => settings.get(id) ?? null,
      set: (id, value) => { settings.set(id, value); },
      delete: (id) => { settings.delete(id); },
      updateListOrder: async (id, value, at, initializeOnly) => {
        if (!initializeOnly) throw new Error('disk full');
        const stored = { ...value, listOrderAt: at };
        settings.set(id, stored);
        return stored;
      },
    } });
  const result = await runtime.startTurn('thread_1', { text: 'accepted once' });
  assert.equal(result.turnId, 'turn_1');
  assert.ok(warnings.some((message) => message.includes('ordering could not be persisted')));
});

test('legacy session with no timestamp keeps a zero order while recovered automatic turns change status', async () => {
  let thread: ProviderThreadSummary = { ...createThread(), updatedAt: null };
  const client = createThreadListClient(async () => ({ items: [thread], nextCursor: null }));
  client.readThread = async () => thread;
  const runtime = new CodexWebRuntime({ client });
  assert.equal((await runtime.readSession('thread_1'))?.listOrderAt, 0);
  thread = { ...thread, updatedAt: Date.now(), runtimeStatus: { type: 'active', activeFlags: [] },
    turns: [{ id: 'automatic_goal_turn', status: 'in_progress', error: null, items: [] }] };
  assert.equal((await runtime.readSession('thread_1'))?.listOrderAt, 0);
  thread = { ...thread, runtimeStatus: { type: 'idle', activeFlags: [] },
    turns: [{ id: 'automatic_goal_turn', status: 'completed', error: null,
      items: [{ type: 'message', role: 'assistant', phase: 'final_answer', text: 'Automatic continuation completed' }] }] };
  assert.equal((await runtime.readSession('thread_1'))?.listOrderAt, 0);
});

test('bootstrap persistence failure keeps lists readable and their in-memory order stable', async () => {
  let updatedAt = 12;
  const warnings: string[] = [];
  const client = createThreadListClient(async () => ({ items: [{ ...createThread(), updatedAt }], nextCursor: null }));
  client.readThread = async () => ({ ...createThread(), updatedAt });
  const runtime = new CodexWebRuntime({ client, logger: { warn: (message) => warnings.push(message) },
    settingsStore: { get: () => null, list: () => [], revision: async () => String(updatedAt),
      set: () => { throw new Error('disk full'); }, delete: () => {} } });
  const [listed, read] = await Promise.all([runtime.listSessions(), runtime.readSession('thread_1')]);
  assert.equal(listed[0]?.listOrderAt, 12);
  assert.equal(read?.listOrderAt, 12);
  updatedAt = 99;
  assert.equal((await runtime.listSessions())[0]?.listOrderAt, 12);
  assert.equal((await runtime.readSession('thread_1'))?.listOrderAt, 12);
  assert.ok(warnings.some((warning) => warning.includes('bootstrap could not be persisted')));
});

test('archive and restore retain order even when native operations update timestamps', async () => {
  let updatedAt = 12;
  const client = createThreadListClient(async () => ({ items: [{ ...createThread(), updatedAt }], nextCursor: null }));
  client.readThread = async () => ({ ...createThread(), updatedAt });
  client.archiveThread = async () => { updatedAt = 99; };
  client.unarchiveThread = async () => { updatedAt += 100; };
  const runtime = new CodexWebRuntime({ client });
  await runtime.archiveSession('thread_1');
  assert.equal((await runtime.unarchiveSession('thread_1'))?.listOrderAt, 12);
  const coldRuntime = new CodexWebRuntime({ client });
  assert.equal((await coldRuntime.unarchiveSession('thread_1'))?.listOrderAt, 199);
});

test('archive checks skip bodies after long metadata, preserve legacy fallback and see replacement files', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-archive-head-'));
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  const runtime = new CodexWebRuntime({ client: createThreadListClient(async () => ({ items: [], nextCursor: null })) });
  t.after(async () => {
    await runtime.stop();
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  });
  const directory = path.join(home, 'archived_sessions');
  fs.mkdirSync(directory);
  const file = path.join(directory, 'unrelated-name.jsonl');
  const content = (id: string) => [
    JSON.stringify({ type: 'session_meta', payload: { instructions: '🌊'.repeat(21000), id } }),
    JSON.stringify({ type: 'turn_context', payload: { turn_id: 'turn' } }),
  ].join('\n');
  fs.writeFileSync(file, content('old'));
  const read = t.mock.method(fs.promises, 'readFile');
  assert.equal(await runtime.isSessionArchived('active'), false);
  assert.equal(read.mock.calls.filter(call => call.arguments[0] === file).length, 0);
  fs.writeFileSync(file, content('active'));
  assert.equal(await runtime.isSessionArchived('active'), true);
  fs.writeFileSync(file, 'invalid legacy line\n' + content('legacy'));
  assert.equal(await runtime.isSessionArchived('legacy'), true);
  assert.equal(await runtime.isSessionArchived('active'), false);
});

test('refreshing long histories cannot evict the active stream owner or break canonical deltas', async () => {
  const client = createThreadListClient(async () => ({ items: [], nextCursor: null }));
  const done = Promise.withResolvers<ProviderTurnResult>();
  let emit!: (text: string) => Promise<void>;
  client.startTurn = async ({ onProgress, onTurnStarted }) => {
    emit = async text => { await onProgress?.({ text, delta: text.slice(-1), outputKind: 'final_answer', itemId: 'answer', eventType: 'delta' }); };
    await onTurnStarted?.({ threadId: 'thread_1', turnId: 'active' });
    return done.promise;
  };
  const runtime = new CodexWebRuntime({ codexBin: 'codex', defaultCwd: '/workspace', client });
  try {
    await runtime.startTurn('thread_1', { text: 'continue' });
    await emit('a');
    client.readThread = async id => ({ ...createThread(id), turns: Array.from({ length: 1200 },
      (_, i) => ({ id: 'past-' + i, status: 'completed', items: [], error: null })) });
    const refreshed = await runtime.readSession('thread_1');
    const anchor = refreshed.timeline?.find(item => item.itemId === 'answer')?.timeline;
    assert.ok(anchor);
    assert.equal(runtime.threadIdForTurn('active'), 'thread_1');
    assert.equal(runtime.threadIdForTurn('past-200'), null);
    assert.equal(runtime.threadIdForTurn('past-1199'), 'thread_1');
    await emit('ab');
    const deltas = runtime.getTurnEvents('active').map(entry => entry.event).filter(event => event.type === 'assistant.delta');
    assert.equal(deltas[0]!.deltaBaseVersion, 0);
    assert.ok(deltas[1]!.timeline);
    assert.equal(deltas[1]!.deltaBaseVersion, anchor.version);
    assert.equal(deltas[1]!.timeline.version, anchor.version + 1);
    assert.equal(deltas[1]!.timeline.generation, anchor.generation);
    assert.equal(runtime.getTurnEventSnapshot('active').find(entry => entry.event.type === 'assistant.delta')?.event.timeline?.version, deltas[1]!.timeline.version);
  } finally {
    done.resolve({ threadId: 'thread_1', turnId: 'active', outputText: 'ab', status: 'completed' });
    await runtime.stop();
  }
});
