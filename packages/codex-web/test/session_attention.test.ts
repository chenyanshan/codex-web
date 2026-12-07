import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

test('unread results survive reload and missing summaries, and reading is scoped to each account', async () => {
  const source = await readFile(new URL('../public/session-attention.js', import.meta.url), 'utf8');
  const context: any = {};
  vm.runInNewContext(source, context);
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key), setItem: (key: string, value: string) => values.set(key, value) };
  let owner = 'alice';
  const create = () => context.CodexWebSessionAttention.createController({ storage, owner: () => owner });
  let attention = create();
  const session = { id: 'session', latestTurn: { id: 'result_1', status: 'completed' } };
  assert.equal(attention.unread(session), true);
  attention = create();
  assert.equal(attention.unread({ id: 'session', latestTurn: null }), true);
  attention.markRead(session);
  assert.equal(create().unread(session), false);
  assert.equal(attention.unread({ ...session, title: 'Renamed session' }), false);
  owner = 'bob';
  assert.equal(attention.unread(session), true);
  owner = 'alice';
  assert.equal(attention.unread(session), false);
  assert.equal(attention.unread({ ...session, latestTurn: { id: 'result_2', status: 'completed' } }), true);
  assert.equal(attention.unread({ ...session, latestTurn: { id: 'result_2', status: 'inProgress' } }), true);
  assert.equal(attention.unread({ ...session, latestTurn: { id: 'result_3', status: 'inProgress' } }), false);
  assert.equal(attention.unread({ ...session, latestTurn: { id: 'result_3', status: 'failed' } }), false);
});

test('server read markers synchronize completed results across devices', async () => {
  const source = await readFile(new URL('../public/session-attention.js', import.meta.url), 'utf8');
  const context: any = {};
  vm.runInNewContext(source, context);
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key), setItem: (key: string, value: string) => values.set(key, value) };
  const reads: Array<{ id: string; turnId: string }> = [];
  const create = () => context.CodexWebSessionAttention.createController({
    storage,
    owner: () => 'alice',
    onRead: ({ session, turnId }: any) => { reads.push({ id: session.id, turnId }); },
  });
  const unread = { id: 'session', latestTurn: { id: 'turn_2', status: 'completed' }, readTurnId: 'turn_1' };
  assert.equal(create().unread(unread), true);
  const alreadyRead = { ...unread, readTurnId: 'turn_2' };
  assert.equal(create().unread(alreadyRead), false);
  const attention = create();
  assert.equal(attention.markRead(unread), true);
  assert.deepEqual(reads, [{ id: 'session', turnId: 'turn_2' }]);
  assert.equal(create().unread({ ...unread, readTurnId: 'turn_2' }), false);
});

test('local fallback remains immediate when the receipt request fails', async () => {
  const source = await readFile(new URL('../public/session-attention.js', import.meta.url), 'utf8');
  const context: any = {};
  vm.runInNewContext(source, context);
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key), setItem: (key: string, value: string) => values.set(key, value) };
  const attention = context.CodexWebSessionAttention.createController({
    storage,
    owner: () => 'alice',
    onRead: async () => { throw new Error('offline'); },
  });
  const session = { id: 'session', latestTurn: { id: 'turn_1', status: 'completed' }, readTurnId: null };
  assert.equal(attention.unread(session), true);
  assert.equal(attention.markRead(session), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attention.unread(session), false);
});

test('attention batches writes, flushes before changing owner, and persists on page exit', async () => {
  const source = await readFile(new URL('../public/session-attention.js', import.meta.url), 'utf8');
  const tasks: Array<() => void> = [], listeners = new Map<string, () => void>();
  const context: any = { queueMicrotask: task => tasks.push(task), addEventListener: (type, task) => listeners.set(type, task) };
  vm.runInNewContext(source, context);
  const values = new Map<string, string>();
  let writes = 0, owner = 'alice';
  const attention = context.CodexWebSessionAttention.createController({ owner: () => owner,
    storage: { getItem: key => values.get(key), setItem: (key, value) => { writes++; values.set(key, value); } } });
  for (let index = 0; index < 50; index++) attention.unread({ id: `s_${index}`, latestTurn: { id: 'done', status: 'completed' } });
  assert.equal(writes, 0); assert.equal(tasks.length, 1);
  owner = 'bob'; attention.unread({ id: 'bob_session', latestTurn: { id: 'done', status: 'completed' } });
  assert.equal(writes, 1);
  assert.equal(Object.keys(JSON.parse(values.get('codexWebSessionRead:alice')!)).length, 50);
  listeners.get('pagehide')!();
  assert.equal(writes, 2);
  assert.deepEqual(Object.keys(JSON.parse(values.get('codexWebSessionRead:bob')!)), ['bob_session']);
  tasks.shift()!(); assert.equal(writes, 2);
});
