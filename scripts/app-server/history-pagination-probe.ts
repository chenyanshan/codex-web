// Opt-in official history pagination checks with an owned app-server and synthetic threads.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { CodexAppClient } from '../../packages/codex-native-api/src/codex_app_client.js';
import { isUnsupportedMethod } from '../../packages/codex-native-api/src/app_server/capabilities.js';
import type { ThreadItem } from '../../packages/codex-native-api/src/app_server/generated/stable/v2/ThreadItem.js';
import type { ThreadItemEntry } from '../../packages/codex-native-api/src/app_server/generated/stable/v2/ThreadItemEntry.js';
import type { Turn } from '../../packages/codex-native-api/src/app_server/generated/stable/v2/Turn.js';
import type { ThreadItemsListParams } from '../../packages/codex-native-api/src/app_server/generated/stable/v2/ThreadItemsListParams.js';
import type { ThreadLoadedListResponse } from '../../packages/codex-native-api/src/app_server/generated/stable/v2/ThreadLoadedListResponse.js';
import type { ThreadTurnsListParams } from '../../packages/codex-native-api/src/app_server/generated/stable/v2/ThreadTurnsListParams.js';
import { isolatedEnvironment } from './support.js';

type Page<T> = { data: T[]; nextCursor: string | null; backwardsCursor: string | null };
type ProbeDetails = Record<string, string | number | boolean | null>;
const { values } = parseArgs({ options: { 'codex-bin': { type: 'string' }, stage: { type: 'string', default: 'empty' } } });
const stage = values.stage;
assert.ok(values['codex-bin'] && path.isAbsolute(values['codex-bin']), 'Pass an absolute --codex-bin path');
assert.ok(stage === 'empty' || stage === 'fixture', 'Use --stage=empty or --stage=fixture');
const bin = fs.realpathSync(values['codex-bin']);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-history-page-probe-'));
const probeHome = path.join(temp, 'home');
const project = path.join(temp, 'project');
const env = isolatedEnvironment(probeHome);
const checks: Array<ProbeDetails> = [];
const model = 'gpt-6-astra';
const requestedTurns = 3;
const readTimeout = { timeoutMs: 4_000 };
let checked = 'version';
let version = '';
let initializedVersion: string | null = null;
let providerRequests = 0;
let ownedProcessGroup: number | undefined;
let provider: http.Server | undefined;
let client: CodexAppClient | undefined;
let failure: ProbeDetails | null = null;

function rpcCode(error: unknown): number | null {
  return error && typeof error === 'object' && 'rpcCode' in error && typeof error.rpcCode === 'number' ? error.rpcCode : null;
}

async function record(name: string, block: () => Promise<ProbeDetails>) {
  checked = name;
  const start = performance.now();
  const details = await block();
  checks.push({ check: name, ms: Number((performance.now() - start).toFixed(3)), ...details });
}

function asPage<T>(response: unknown, limit: number): Page<T> {
  const page = response as Partial<Page<T>> | undefined;
  assert.ok(Array.isArray(page?.data) && page.data.length <= limit);
  assert.ok(page.nextCursor === null || typeof page.nextCursor === 'string' && page.nextCursor);
  assert.ok(page.backwardsCursor === null || typeof page.backwardsCursor === 'string' && page.backwardsCursor);
  return page as Page<T>;
}

async function walk<T>(read: (cursor: string | null) => Promise<Page<T>>, start: string | null = null) {
  const seen = new Set<string>();
  const items: T[] = [];
  let page: Page<T> | undefined;
  let cursor = start;
  do {
    if (seen.size >= 16 || (cursor !== null && seen.has(cursor))) {
      throw Object.assign(new Error('Pagination cursor did not advance'), { code: 'paginated_cursor_cycle' });
    }
    if (cursor) seen.add(cursor);
    page = await read(cursor);
    items.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor);
  return { items, pages: seen.size + Number(start === null), backwards: page.backwardsCursor };
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, child]) => [key, stable(child)]));
  return value;
}

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
}

function flatten(turns: Turn[]) {
  return turns.flatMap(turn => turn.items.map(item => ({ turnId: turn.id, item })));
}

function replyFixture(response: http.ServerResponse, turn: number) {
  const phases = turn === 2 ? ['commentary', 'final_answer'] : ['final_answer'];
  const output = phases.map((phase, index) => ({
    id: `message-probe-${turn}-${index}`, type: 'message', role: 'assistant', phase, status: 'completed',
    content: [{ type: 'output_text', text: `FIXTURE_REPLY_${turn}_${index}`, annotations: [] }],
  }));
  const base = {
    id: `response-probe-${turn}`, object: 'response', created_at: 1_790_000_000 + turn, model,
    error: null, incomplete_details: null, tools: [], parallel_tool_calls: false, tool_choice: 'auto',
  };
  response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  const emit = (type: string, payload: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ ...payload, type })}\n\n`);
  emit('response.created', { response: { ...base, status: 'in_progress', output: [] } });
  for (const [output_index, item] of output.entries()) {
    emit('response.output_item.added', { output_index, item: { ...item, status: 'in_progress', content: [] } });
    emit('response.output_text.delta', { output_index, content_index: 0, item_id: item.id, delta: item.content[0].text });
    emit('response.output_item.done', { output_index, item });
  }
  emit('response.completed', { response: { ...base, status: 'completed', output, usage: {
    input_tokens: 1, output_tokens: 1, total_tokens: 2, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 },
  } } });
  response.end();
}

async function startIsolatedClient() {
  // Also use the isolated provider for the empty check. A turn must never leave this process group.
  provider = http.createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/responses') {
      response.writeHead(404).end();
      return;
    }
    request.resume();
    request.once('end', () => {
      providerRequests++;
      if (stage !== 'fixture' || providerRequests > requestedTurns) {
        response.writeHead(429).end();
        return;
      }
      replyFixture(response, providerRequests);
    });
  });
  await new Promise<void>(resolve => provider!.listen(0, '127.0.0.1', resolve));
  const address = provider.address();
  assert.ok(address && typeof address === 'object');
  fs.writeFileSync(path.join(probeHome, 'config.toml'), [
    `model = "${model}"`,
    'model_provider = "history_fixture"',
    '[model_providers.history_fixture]',
    'name = "Isolated history fixture"',
    `base_url = "http://127.0.0.1:${address.port}/v1"`,
    'wire_api = "responses"',
    'requires_openai_auth = false',
    '',
  ].join('\n'), { mode: 0o600 });
  client = new CodexAppClient({ codexCliBin: bin,
    spawnImpl: ((command: string, args: string[], options) => {
      const child = spawn(command, args, { ...options, env, cwd: project, detached: process.platform !== 'win32' });
      if (process.platform !== 'win32') ownedProcessGroup = child.pid;
      return child;
    }) as typeof spawn,
  });
  await client.start();
  return client;
}

async function stopIsolatedClient(app: CodexAppClient | undefined) {
  const group = ownedProcessGroup;
  ownedProcessGroup = undefined;
  try {
    await app?.stop();
  } finally {
    if (group) {
      try { process.kill(-group, 'SIGKILL'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
    }
  }
}

async function emptyThread(app: CodexAppClient, threadId: string) {
  await record('empty thread metadata', async () => {
    const { thread } = await app.request('thread/read', { threadId, includeTurns: false }, readTimeout);
    assert.equal(thread.id, threadId);
    assert.equal(thread.turns.length, 0);
    return { status: 'passed', calls: 1, turns: 0, rolloutPathPresent: Boolean(thread.path) };
  });
  for (const method of ['thread/turns/list', 'thread/items/list'] as const) {
    await record(`empty ${method}`, async () => {
      try {
        const page = asPage(await app.request(method, { threadId, limit: 1 }, readTimeout), 1);
        assert.equal(page.data.length, 0);
        assert.equal(page.nextCursor, null);
        assert.equal(page.backwardsCursor, null);
        return { status: 'empty', calls: 1, items: 0 };
      } catch (error) {
        if (isUnsupportedMethod(error)) return { status: 'method_not_found_for_empty_thread', calls: 1, rpcCode: rpcCode(error) };
        // A newly started thread has no persisted rollout until its first turn.
        // Keep this distinct from both an accepted empty page and a missing method.
        if ([-32600, -32602].includes(rpcCode(error) ?? 0) && error instanceof Error
          && /materializ|rollout|not (?:yet )?(?:found|persist)|no (?:record|rollout)/iu.test(error.message)) {
          return { status: 'not_materialized', calls: 1, rpcCode: rpcCode(error) };
        }
        throw error;
      }
    });
  }
}

async function inspectFixture(app: CodexAppClient, threadId: string) {
  const turns = async (params: Omit<ThreadTurnsListParams, 'threadId'>) =>
    asPage<Turn>(await app.request('thread/turns/list', { threadId, ...params }, readTimeout), params.limit!);
  const items = async (params: Omit<ThreadItemsListParams, 'threadId'>) =>
    asPage<ThreadItemEntry>(await app.request('thread/items/list', { threadId, ...params }, readTimeout), params.limit!);

  for (let turn = 1; turn <= requestedTurns; turn++) await record('loopback fixture turn', async () => {
    const result = await app.startTurn({
      threadId, cwd: project, inputText: `FIXTURE_PROMPT_${turn}`, model, effort: 'low',
      sandboxMode: 'read-only', approvalPolicy: 'never', timeoutMs: 12_000,
    });
    assert.equal(result.status, 'completed');
    assert.match(result.outputText, new RegExp(`FIXTURE_REPLY_${turn}_`));
    return { status: 'passed', outputHash: digest(result.outputText) };
  });

  let complete: Turn[];
  await record('official full history', async () => {
    const { thread } = await app.request('thread/read', { threadId, includeTurns: true }, readTimeout);
    complete = thread.turns;
    assert.equal(complete.length, requestedTurns);
    assert.ok(complete.every(turn => turn.status === 'completed' && turn.items.length > 1));
    const all = flatten(complete);
    const commentary = all.filter(({ item }) => item.type === 'agentMessage' && item.phase === 'commentary').length;
    const finalAnswers = all.filter(({ item }) => item.type === 'agentMessage' && item.phase === 'final_answer').length;
    assert.equal(commentary, 1);
    assert.equal(finalAnswers, requestedTurns);
    return { status: 'passed', turns: complete.length, items: all.length, commentary, finalAnswers, fullHash: digest(all) };
  });
  await record('turn pages and reverse', async () => {
    const older = await walk(cursor => turns({ cursor, limit: 1, itemsView: 'full' }));
    assert.deepEqual(older.items.map(turn => turn.id), complete.map(turn => turn.id).reverse());
    assert.equal(digest(flatten(older.items.slice().reverse())), digest(flatten(complete)));
    assert.ok(older.backwards);
    const newer = await walk(cursor => turns({ cursor, limit: 1, sortDirection: 'asc', itemsView: 'full' }), older.backwards);
    assert.deepEqual(newer.items.map(turn => turn.id), complete.map(turn => turn.id));
    const summary = await turns({ limit: 1 });
    assert.notEqual(summary.data[0]?.itemsView, 'full');
    return { status: 'passed', turns: older.items.length, descendingPages: older.pages, ascendingPages: newer.pages,
      fullHash: digest(flatten(older.items.slice().reverse())), reversedHash: digest(flatten(newer.items)),
      summaryItems: summary.data[0]?.items.length ?? 0 };
  });
  await record('item pages, reverse and exclusive anchors', async () => {
    const full = flatten(complete);
    const equivalent = ({ turnId, item }: { turnId: string; item: ThreadItem }) => ({ turnId, item });
    const forward = await walk(cursor => items({ cursor, limit: 2 }));
    assert.equal(digest(forward.items.map(equivalent)), digest(full));
    const fromTail = await items({ limit: 1, sortDirection: 'desc', cursor: forward.backwards });
    // An opposite-direction cursor includes the addressed item. Use a 1-item
    // reverse page to check the starting point, then traverse until exhausted.
    assert.equal(fromTail.data[0]?.item.id, full.at(-1)?.item.id);
    assert.ok(forward.backwards);
    const reverse = await walk(cursor => items({ cursor, limit: 2, sortDirection: 'desc' }), forward.backwards);
    assert.equal(digest(reverse.items.map(equivalent)), digest(full.slice().reverse()));
    const anchorTurn = complete.find(turn => turn.items.length >= 3);
    assert.ok(anchorTurn);
    const anchor = { type: 'item', itemId: anchorTurn.items[1].id } as const;
    const before = await items({ turnId: anchorTurn.id, cursor: anchor, sortDirection: 'desc', limit: 4 });
    const after = await items({ turnId: anchorTurn.id, cursor: anchor, limit: 4 });
    assert.deepEqual(before.data.map(entry => entry.item.id), anchorTurn.items.slice(0, 1).reverse().map(item => item.id));
    assert.deepEqual(after.data.map(entry => entry.item.id), anchorTurn.items.slice(2).map(item => item.id));
    return { status: 'passed', items: forward.items.length, ascendingPages: forward.pages, descendingPages: reverse.pages,
      fullHash: digest(forward.items.map(equivalent)), reverseHash: digest(reverse.items.slice().reverse().map(equivalent)),
      beforeAnchor: before.data.length, afterAnchor: after.data.length };
  });
  await record('first persisted pages on a new app-server process', async () => {
    const loaded = async () => ((await app.request('thread/loaded/list', { limit: 5 }, readTimeout)) as ThreadLoadedListResponse).data.includes(threadId);
    const loadedBefore = await loaded();
    const unsubscribe = await app.unsubscribeThread(threadId);
    const stillLoadedAfterUnsubscribe = await loaded();
    await stopIsolatedClient(app);
    await app.start();
    const loadedAfterRestart = await loaded();
    assert.equal(loadedAfterRestart, false);
    const lastTurn = complete.at(-1)!;
    const turn = await turns({ limit: 1, itemsView: 'full' });
    const item = await items({ limit: 1, sortDirection: 'desc' });
    assert.equal(digest(flatten(turn.data)), digest(flatten([lastTurn])));
    assert.equal(digest(item.data[0]?.item), digest(lastTurn.items.at(-1)));
    return { status: 'passed', calls: 6, loadedBefore, stillLoadedAfterUnsubscribe, loadedAfterRestart, unsubscribe,
      latestTurnHash: digest(flatten(turn.data)), latestItemHash: digest(item.data[0].item) };
  });
}

function mockClient(reply: (method: string) => Record<string, unknown>) {
  const mock = new CodexAppClient({ codexCliBin: '/fixture-only' });
  const calls: string[] = [];
  mock.connected = true;
  mock.socket = { readyState: 1, send(raw: string) {
    const { id, method } = JSON.parse(raw);
    calls.push(method);
    queueMicrotask(() => mock.handleMessage(JSON.stringify({ jsonrpc: '2.0', id, ...reply(method) })));
  } } as WebSocket;
  return { mock, calls };
}

async function verifyFallbackContracts() {
  // This policy belongs to the probe. Production history continues to use its existing full-read facade.
  async function readWithLegacyFallback(app: CodexAppClient, knownMaterialized: boolean, method: 'thread/turns/list' | 'thread/items/list' = 'thread/turns/list') {
    try {
      return await app.request(method, { threadId: 'fixture', limit: 1 }, readTimeout);
    } catch (error) {
      if (!knownMaterialized || !isUnsupportedMethod(error)) throw error;
      return app.request('thread/read', { threadId: 'fixture', includeTurns: true }, readTimeout);
    }
  }
  await record('mock method-not-found fallback', async () => {
    const { mock, calls } = mockClient(method => method === 'thread/turns/list'
      ? { error: { code: -32601, message: 'fixture method not found' } }
      : { result: { thread: { id: 'fixture', turns: [{ id: 'turn-fixture', status: 'completed', items: [] }] } } });
    const result = await readWithLegacyFallback(mock, true) as { thread: { turns: unknown[] } };
    assert.equal(result.thread.turns.length, 1);
    assert.deepEqual(calls, ['thread/turns/list', 'thread/read']);
    assert.equal(mock.pending.size, 0);
    return { status: 'passed', pageReads: 1, fallbackReads: 1, injectedRpcCode: -32601 };
  });
  await record('mock empty method-not-found does not disable later reads', async () => {
    let reads = 0;
    const { mock, calls } = mockClient(() => ++reads === 1
      ? { error: { code: -32601, message: 'fixture method not found' } }
      : { result: { data: [{ turnId: 'turn-fixture' }], nextCursor: null, backwardsCursor: 'one' } });
    await assert.rejects(readWithLegacyFallback(mock, false, 'thread/items/list'), { rpcCode: -32601 });
    assert.equal(mock.pending.size, 0);
    assert.equal(asPage(await readWithLegacyFallback(mock, true, 'thread/items/list'), 1).data.length, 1);
    assert.deepEqual(calls, ['thread/items/list', 'thread/items/list']);
    return { status: 'passed', pageReads: 2, fallbackReads: 0, injectedRpcCode: -32601 };
  });
  await record('mock transient failure and subsequent retry', async () => {
    let failures = 0;
    const { mock, calls } = mockClient(() => ++failures === 1
      ? { error: { code: -32000, message: 'fixture temporary failure' } }
      : { result: { data: [], nextCursor: null, backwardsCursor: null } });
    await assert.rejects(readWithLegacyFallback(mock, true), { rpcCode: -32000 });
    assert.equal(mock.pending.size, 0);
    const result = asPage(await readWithLegacyFallback(mock, true), 1);
    assert.equal(result.data.length, 0);
    assert.deepEqual(calls, ['thread/turns/list', 'thread/turns/list']);
    assert.equal(mock.pending.size, 0);
    return { status: 'passed', pageReads: calls.length, fallbackReads: 0, pending: 0, injectedRpcCode: -32000 };
  });
  await record('mock repeated cursor stops', async () => {
    const { mock, calls } = mockClient(() => ({ result: { data: [], nextCursor: 'repeated', backwardsCursor: null } }));
    await assert.rejects(walk(async cursor => asPage(await mock.request(
      'thread/items/list', { threadId: 'fixture', cursor, limit: 1 }, readTimeout,
    ), 1)), { code: 'paginated_cursor_cycle' });
    assert.equal(mock.pending.size, 0);
    assert.equal(calls.length, 2);
    return { status: 'passed', pageReads: calls.length, pending: 0, code: 'paginated_cursor_cycle' };
  });
}

try {
  fs.mkdirSync(probeHome);
  fs.mkdirSync(project);
  version = execFileSync(bin, ['--version'], { env, encoding: 'utf8', timeout: 5_000 }).trim();
  checked = 'initialize';
  const app = await startIsolatedClient();
  initializedVersion = app.diagnostics().server?.version ?? null;
  const { thread } = await app.request('thread/start', { cwd: project, approvalPolicy: 'never', sandbox: 'read-only', ephemeral: false }, readTimeout);
  await emptyThread(app, thread.id);
  assert.equal(providerRequests, 0);
  if (stage === 'fixture') {
    await inspectFixture(app, thread.id);
    assert.equal(providerRequests, requestedTurns);
    await verifyFallbackContracts();
  }
} catch (error) {
  failure = { check: checked, type: error instanceof Error ? error.name : 'Error', rpcCode: rpcCode(error),
    code: error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : null };
  process.exitCode = 1;
} finally {
  try {
    await stopIsolatedClient(client);
  } catch (error) {
    failure ??= { check: 'cleanup', type: error instanceof Error ? error.name : 'Error', rpcCode: rpcCode(error) };
    process.exitCode = 1;
  } finally {
    if (provider) {
      provider.closeAllConnections();
      await new Promise<void>(resolve => provider!.close(() => resolve()));
    }
    fs.rmSync(temp, { recursive: true, force: true });
  }
  process.stdout.write(JSON.stringify({ version, initializedVersion, stage, status: failure ? 'failed' : 'passed', providerRequests, checks, failure }, null, 2) + '\n');
}
