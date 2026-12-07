import assert from 'node:assert/strict';
import test from 'node:test';
import { coalesceLiveEvent, retainedEventSize, sliceUtf8ByBytes } from '../src/event_memory.js';
import { createStreamAuthorization } from '../src/sse_authorization.js';

const delta = (text: string, itemId = 'item') => ({ id: text, type: 'assistant.delta' as const, turnId: 'turn', itemId, phase: 'final_answer' as const, eventType: 'delta' as const, text: '', delta: text });
test('live coalescing preserves complete deltas, latest metadata and ordering boundaries', () => {
  const first = delta('a😀'), second = delta('漢b');
  assert.deepEqual(coalesceLiveEvent(first, second), { ...second, delta: 'a😀漢b' });
  assert.equal(first.delta, 'a😀');
  assert.equal(coalesceLiveEvent(first, delta('other', 'different')), null);
  assert.equal(coalesceLiveEvent(first, { ...second, eventType: 'completed' }), null);
  assert.equal(coalesceLiveEvent(first, { ...second, turnId: 'other' }), null);
  const batch = (summary: any) => ({ id: 'b', type: 'batch.updated' as const, turnId: 'turn', batchId: 'batch', summary });
  assert.deepEqual((coalesceLiveEvent(batch({ outputDelta: 'a', label: 'one' }), batch({ outputDelta: 'b', label: 'two' })) as any).summary, { outputDelta: 'ab', label: 'two' });
  assert.deepEqual((coalesceLiveEvent(batch({ output: 'full', outputDelta: 'old' }), batch({ outputDelta: ' tail' })) as any).summary, { output: 'full tail' });
  assert.deepEqual((coalesceLiveEvent(batch({ outputDelta: 'old' }), batch({ output: 'replacement' })) as any).summary, { output: 'replacement' });
});
test('UTF-8 byte slicing never cuts surrogate pairs at either end', () => {
  const text = '😀a漢🦊z';
  for (let budget = 0; budget < 20; budget++) for (const tail of [false, true]) {
    const result = sliceUtf8ByBytes(text, budget, tail);
    assert.ok(result.isWellFormed(), `${budget}: ${JSON.stringify(result)}`);
    assert.ok(Buffer.byteLength(result) <= budget);
    assert.ok(tail ? text.endsWith(result) : text.startsWith(result));
  }
  assert.equal(sliceUtf8ByBytes('😀', 3, false), '');
  assert.equal(sliceUtf8ByBytes('😀', 3, true), '');
  assert.equal(sliceUtf8ByBytes('😀', 4, true), '😀');
});
test('retained byte size serializes the same immutable event once', () => {
  let serializations = 0;
  const event = { ...delta('large'), toJSON() { serializations++; return { delta: this.delta }; } };
  const size = retainedEventSize(event);
  for (let index = 0; index < 10; index++) assert.equal(retainedEventSize(event), size);
  assert.equal(serializations, 1);
  assert.notEqual(retainedEventSize({ ...event, delta: 'larger' }), size);
});
test('authorization caches bursts for 500ms but revocation and expiry bypass the cache', async () => {
  let now = 1000, calls = 0, allowed = true;
  const cache = createStreamAuthorization(async () => { calls++; return allowed; }, 1700, () => now);
  assert.ok((await Promise.all(Array.from({ length: 100 }, () => cache.authorized()))).every(Boolean));
  assert.equal(calls, 1);
  now = 1499; assert.equal(await cache.authorized(), true); assert.equal(calls, 1);
  allowed = false; cache.invalidate(); assert.equal(await cache.authorized(), false); assert.equal(calls, 2);
  allowed = true; cache.invalidate(); assert.equal(await cache.authorized(), true);
  now = 1700; assert.equal(await cache.authorized(), false); assert.equal(calls, 3);
});
test('an authorization result started before invalidation cannot revive a revoked stream', async () => {
  let resolve!: (value: boolean) => void, calls = 0;
  const cache = createStreamAuthorization(() => ++calls === 1 ? new Promise(done => { resolve = done; }) : Promise.resolve(false));
  const stale = cache.authorized(); await Promise.resolve();
  cache.invalidate();
  const current = cache.authorized(); resolve(true);
  assert.equal(await stale, false); assert.equal(await current, false);
});

test('synchronous store revisions invalidate cached grants; unknown custom stores check every frame', async () => {
  let revision: string | undefined = 'one', allowed = true, checks = 0;
  const cache = createStreamAuthorization(async () => { checks++; return allowed; }, undefined, Date.now, () => revision);
  assert.equal(await cache.authorized(), true); assert.equal(await cache.authorized(), true); assert.equal(checks, 1);
  revision = 'revoked'; allowed = false;
  assert.equal(await cache.authorized(), false); assert.equal(checks, 2);
  revision = undefined; allowed = true;
  await cache.authorized(); await cache.authorized(); assert.equal(checks, 4);
});

test('committed identity writes invalidate cached SSE access before the next frame', async () => {
  const { FileIdentityStore } = await import('../src/identity_store.js');
  const fs = await import('node:fs/promises'), os = await import('node:os'), path = await import('node:path');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'stream-revision-'));
  try {
    const identity = new FileIdentityStore({ identityPath: path.join(dir, 'identity.json') });
    await identity.upsertRole({ id: 'role', name: 'Role', isAdmin: false, projectGrants: [{ projectId: 'p', canRead: true, canWrite: true, canCreate: true }] });
    let checks = 0;
    const cache = createStreamAuthorization(async () => { checks++; return Boolean((await identity.readSnapshot()).roles.find(role => role.id === 'role')?.projectGrants[0]?.canRead); }, undefined, Date.now, () => String(identity.authorizationRevision));
    assert.equal(await cache.authorized(), true); assert.equal(await cache.authorized(), true); assert.equal(checks, 1);
    await identity.upsertRole({ id: 'role', name: 'Role', isAdmin: false, projectGrants: [] });
    assert.equal(await cache.authorized(), false); assert.equal(checks, 2);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('coalesced delta size remains exact without serializing the accumulated prefix again', () => {
  let combined: any = delta('first');
  for (const text of ['\\', '"', '\n', '\uD83D', '\uDE00', '', '漢', 'end']) {
    combined = coalesceLiveEvent(combined, delta(text));
    assert.equal(retainedEventSize(combined), Buffer.byteLength(JSON.stringify(combined)));
  }
});
