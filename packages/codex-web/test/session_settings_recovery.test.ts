import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

async function harness() {
  const source = await readFile(new URL('../public/settings-ui.js', import.meta.url), 'utf8');
  const timers = new Map<number, () => void>(); let nextTimer = 0;
  const sandbox = { document: { querySelector: () => ({}) }, setTimeout(fn: () => void, ms: number) { assert.equal(ms, 3000); timers.set(++nextTimer, fn); return nextTimer; }, clearTimeout(id: number) { timers.delete(id); } };
  vm.runInNewContext(source, sandbox);
  let active = { identity: 0, owner: '0:a:1', sessionId: 'a' };
  const requests: any[] = [], saved: any[] = [];
  let retry: (() => void) | null = null;
  let authErrors = 0, missing = 0;
  const saver = (sandbox as any).CodexWebSettingsUI.createSessionSettingsSaver({
    current: () => active,
    apiFetch: (path: string, options: unknown) => new Promise((resolve, reject) => requests.push({ path, options, resolve, reject })),
    upsertSession: (session: unknown) => saved.push(session),
    render() {}, t: (text: string) => text, escapeHtml: (text: string) => text,
    listen: (_node: unknown, _type: string, handler: () => void) => { retry = handler; },
    onAuthError: () => { authErrors++; }, onMissing: () => { missing++; return false; },
  });
  return { saver, requests, saved, expire: () => { for (const fn of timers.values()) fn(); timers.clear(); }, navigate: (value: typeof active) => { active = value; },
    counts: () => ({ authErrors, missing }), retry: () => { saver.bind(); retry?.(); } };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('rapid settings edits serialize the newest snapshot and never issue an overlapping write', async () => {
  const h = await harness();
  const first = h.saver.save({ model: 'first' });
  const second = h.saver.save({ model: 'second' });
  const latest = h.saver.save({ model: 'latest' });
  assert.equal(first, second); assert.equal(first, latest);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].options.timeoutMs, 30000);
  h.requests[0].resolve({ session: { id: 'a', settings: { model: 'first' } } });
  await tick();
  assert.equal(h.saved.length, 0, 'a superseded response cannot replace the optimistic selection');
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].options.body.model, 'latest');
  h.requests[1].resolve({ session: { id: 'a', settings: { model: 'latest' } } });
  await first;
  assert.equal(h.saved[0].settings.model, 'latest');
  assert.match(h.saver.renderFeedback(), /Settings saved/u);
});

test('uncertain settings writes stop the queue, retain the latest intent and require an explicit retry', async () => {
  const h = await harness();
  const pending = h.saver.save({ model: 'first' });
  h.saver.save({ model: 'latest' });
  h.requests[0].reject(Object.assign(new Error('Timeout'), { name: 'TimeoutError' }));
  await pending; await tick();
  assert.equal(h.requests.length, 1);
  assert.match(h.saver.renderFeedback(), /Settings were not saved/u);
  h.retry();
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].options.body.model, 'latest');
  h.requests[1].resolve({ session: { id: 'a', settings: { model: 'latest' } } });
  await tick();
  assert.match(h.saver.renderFeedback(), /Settings saved/u);
  assert.doesNotMatch(h.saver.renderFeedback(), /Retry/u);
});

test('identity changes drop queued settings and late failures cannot act on a new view', async () => {
  const h = await harness();
  const pending = h.saver.save({ model: 'first' });
  h.saver.save({ model: 'queued' });
  h.navigate({ identity: 1, owner: '1:a:2', sessionId: 'a' });
  h.requests[0].reject(Object.assign(new Error('Expired'), { status: 401 }));
  await pending;
  assert.equal(h.requests.length, 1);
  assert.deepEqual(h.counts(), { authErrors: 0, missing: 0 });
  assert.equal(h.saver.renderFeedback(), '');
  assert.deepEqual(h.saved, []);
});

test('settings operation capacity is released after settled requests', async () => {
  const h = await harness();
  const tasks = [];
  for (let index = 0; index < 33; index++) {
    h.navigate({ identity: 0, owner: `0:${index}`, sessionId: String(index) });
    tasks.push(h.saver.save({ model: 'bounded' }));
  }
  assert.equal(h.requests.length, 32);
  assert.match(h.saver.renderFeedback(), /not saved/u);
  h.requests.forEach((request, index) => request.resolve({ session: { id: String(index) } }));
  await Promise.all(tasks);
  const next = h.saver.save({ model: 'new' });
  assert.equal(h.requests.length, 33);
  h.requests[32].resolve({ session: { id: '32' } });
  await next;
  assert.match(h.saver.renderFeedback(), /Settings saved/u);
});

test('leave-return queued edits do not transfer an older request failure to the new navigation', async () => {
  const h = await harness();
  const pending = h.saver.save({ model: 'old-navigation' });
  h.navigate({ identity: 0, owner: '0:b:2', sessionId: 'b' });
  h.navigate({ identity: 0, owner: '0:a:3', sessionId: 'a' });
  h.saver.save({ model: 'new-navigation' });
  h.requests[0].reject(Object.assign(new Error('Not found'), { status: 404 }));
  await pending;
  assert.equal(h.requests.length, 1);
  assert.deepEqual(h.counts(), { authErrors: 0, missing: 0 });
  assert.match(h.saver.renderFeedback(), /Settings were not saved/u);
  h.retry();
  assert.equal(h.requests[1].options.body.model, 'new-navigation');
  h.requests[1].resolve({ session: { id: 'a', settings: { model: 'new-navigation' } } });
  await tick();
  assert.match(h.saver.renderFeedback(), /Settings saved/u);
});

test('saved feedback expires after three seconds without clearing a later save or failure', async () => {
  const h = await harness();
  const saved = h.saver.save({ model: 'one' }); h.requests[0].resolve({ session: { id: 'a' } }); await saved;
  assert.match(h.saver.renderFeedback(), /Settings saved/); h.expire(); assert.equal(h.saver.renderFeedback(), '');
  const next = h.saver.save({ model: 'two' }); h.requests[1].resolve({ session: { id: 'a' } }); await next;
  const failed = h.saver.save({ model: 'three' }); h.requests[2].reject(Error('failed')); await failed;
  h.expire(); assert.match(h.saver.renderFeedback(), /Settings were not saved/);
});
