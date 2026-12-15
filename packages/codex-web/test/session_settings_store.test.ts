import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { FileSessionSettingsStore } from '../src/session_settings_store.js';

test('file session settings store persists session favorite flag', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-session-settings-'));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  const settingsPath = path.join(dir, 'session-settings.json');
  const store = new FileSessionSettingsStore({ settingsPath });

  (await store.set('thread_favorite', {
    bridgeSessionId: 'thread_favorite',
    model: null,
    reasoningEffort: null,
    serviceTier: null,
    collaborationMode: 'default',
    personality: 'pragmatic',
    accessPreset: 'full-access',
    approvalPolicy: 'never',
    sandboxMode: 'danger-full-access',
    locale: null,
    metadata: {},
    updatedAt: 1,
    favorite: true,
    favoriteOrder: 4,
  } as any));

  const reloaded = new FileSessionSettingsStore({ settingsPath });
  assert.equal(((await reloaded.get('thread_favorite')) as any)?.favorite, true);
  assert.equal(((await reloaded.get('thread_favorite')) as any)?.favoriteOrder, 4);
});

test('file session settings store re-reads state for every mutation', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-session-settings-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const settingsPath = path.join(dir, 'session-settings.json');
  const first = new FileSessionSettingsStore({ settingsPath });
  const previouslyLoaded = new FileSessionSettingsStore({ settingsPath });

  (await first.set('thread_one', createSettings('thread_one', 1)));
  assert.ok((await previouslyLoaded.get('thread_one')));
  (await first.set('thread_two', createSettings('thread_two', 2)));
  (await previouslyLoaded.set('thread_three', createSettings('thread_three', 3)));

  assert.deepEqual(
    (await new FileSessionSettingsStore({ settingsPath }).list()).map(([sessionId]) => sessionId).sort(),
    ['thread_one', 'thread_three', 'thread_two'],
  );
});

test('file session settings store serializes concurrent writers across processes', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-session-settings-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const settingsPath = path.join(dir, 'session-settings.json');

  await Promise.all(['alpha', 'beta', 'gamma'].map((prefix) => runSettingsWorker(settingsPath, prefix, 15)));

  const entries = (await new FileSessionSettingsStore({ settingsPath }).list());
  assert.equal(entries.length, 45);
  assert.equal(new Set(entries.map(([sessionId]) => sessionId)).size, 45);
});

test('file session settings store fails closed on corrupted state', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-session-settings-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const settingsPath = path.join(dir, 'session-settings.json');
  const corrupted = '{"version":1,"sessions":';
  await fs.writeFile(settingsPath, corrupted);
  const store = new FileSessionSettingsStore({ settingsPath });

  await assert.rejects(async () => (await store.get('thread_one')), SyntaxError);
  await assert.rejects(async () => (await store.set('thread_one', createSettings('thread_one', 1))), SyntaxError);
  assert.equal(await fs.readFile(settingsPath, 'utf8'), corrupted);
});

function createSettings(sessionId: string, updatedAt: number): any {
  return {
    bridgeSessionId: sessionId,
    model: null,
    reasoningEffort: null,
    serviceTier: null,
    collaborationMode: 'default',
    personality: 'pragmatic',
    accessPreset: 'full-access',
    approvalPolicy: 'never',
    sandboxMode: 'danger-full-access',
    locale: null,
    metadata: {},
    updatedAt,
  };
}

function runSettingsWorker(settingsPath: string, prefix: string, count: number): Promise<void> {
  const moduleUrl = new URL('../src/session_settings_store.ts', import.meta.url).href;
  const source = `
    import { FileSessionSettingsStore } from ${JSON.stringify(moduleUrl)};
    const store = new FileSessionSettingsStore({ settingsPath: process.env.SETTINGS_PATH });
    for (let index = 0; index < Number(process.env.ENTRY_COUNT); index += 1) {
      const sessionId = process.env.ENTRY_PREFIX + '_' + index;
      await store.set(sessionId, {
        bridgeSessionId: sessionId,
        model: null,
        reasoningEffort: null,
        serviceTier: null,
        collaborationMode: 'default',
        personality: 'pragmatic',
        accessPreset: 'full-access',
        approvalPolicy: 'never',
        sandboxMode: 'danger-full-access',
        locale: null,
        metadata: {},
        updatedAt: index,
      });
    }
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      '--conditions=development',
      '--import',
      'tsx',
      '--input-type=module',
      '--eval',
      source,
    ], {
      env: {
        ...process.env,
        SETTINGS_PATH: settingsPath,
        ENTRY_PREFIX: prefix,
        ENTRY_COUNT: String(count),
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`settings worker failed (${code ?? signal}): ${stderr}`));
    });
  });
}

test('list order initializes once and survives concurrent bootstrap and stale settings writes', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-order-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const settingsPath = path.join(dir, 'settings.json');
  const first = new FileSessionSettingsStore({ settingsPath });
  const second = new FileSessionSettingsStore({ settingsPath });
  const settings = createSettings('thread', 1);
  await first.updateListOrder('thread', settings, 10, true);
  await Promise.all([
    first.updateListOrder('thread', settings, 20, false),
    second.updateListOrder('thread', settings, 999, true),
    second.set('thread', { ...settings, favorite: true }),
  ]);
  assert.equal((await second.get('thread'))?.listOrderAt, 20);
  await first.set('thread', { ...settings, listOrderAt: 1 });
  const restarted = new FileSessionSettingsStore({ settingsPath });
  assert.equal((await restarted.get('thread'))?.listOrderAt, 20);
});

test('concurrent marker bootstrap drains its local mutation queue and persists every entry', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-order-queue-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const settingsPath = path.join(dir, 'settings.json');
  const store = new FileSessionSettingsStore({ settingsPath });
  await Promise.all(Array.from({ length: 100 }, (_, index) => {
    const id = `thread_${index}`;
    return store.updateListOrder(id, createSettings(id, index), index, true);
  }));
  await store.dispose();
  assert.equal((store as any).mutationTail, null);
  const restarted = new FileSessionSettingsStore({ settingsPath });
  const entries = await restarted.list();
  assert.equal(entries.length, 100);
  for (const [id, settings] of entries) assert.equal(settings.listOrderAt, Number(id.slice('thread_'.length)));
  await restarted.dispose();
});

test('a rejected mutation does not block subsequent settings writes', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-order-queue-retry-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const settingsPath = path.join(dir, 'settings.json');
  await fs.writeFile(settingsPath, 'invalid json');
  const store = new FileSessionSettingsStore({ settingsPath });
  await assert.rejects(store.set('first', createSettings('first', 1)), SyntaxError);
  await fs.unlink(settingsPath);
  await store.updateListOrder('second', createSettings('second', 2), 2, true);
  assert.equal((await store.get('second'))?.listOrderAt, 2);
  await store.dispose();
});

test('one directory page initializes order in one commit and respects queued mutations', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-page-order-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const settingsPath = path.join(dir, 'settings.json');
  const store = new FileSessionSettingsStore({ settingsPath });
  await store.list();
  const rename = t.mock.method(fs, 'rename');
  const page = Array.from({ length: 100 }, (_, i) => store.updateListOrder('id' + i, createSettings('id' + i, i), i, true));
  const initialized = await Promise.all(page);
  assert.deepEqual(initialized.map(entry => entry.listOrderAt), Array.from({ length: 100 }, (_, i) => i));
  assert.equal(rename.mock.calls.filter(call => call.arguments[1] === settingsPath + '.d/manifest.json').length, 1);
  const tasks = [
    store.updateListOrder('new', createSettings('new', 1), 10, true),
    store.set('new', { ...createSettings('new', 2), favorite: true }),
    store.updateListOrder('new', createSettings('new', 3), 30, false),
    store.updateListOrder('new', createSettings('new', 4), 40, true),
    store.updateListOrder('new', createSettings('new', 5), 50, true),
  ];
  const results = await Promise.all(tasks);
  assert.deepEqual(results.map(value => value?.listOrderAt), [10, undefined, 30, 30, 30]);
  await store.dispose();
  const restarted = new FileSessionSettingsStore({ settingsPath });
  assert.equal((await restarted.get('new'))?.favorite, true);
  assert.equal((await restarted.get('new'))?.listOrderAt, 30);
  assert.equal((await restarted.list()).length, 101);
  await restarted.dispose();
});

test('an unreadable shard and a failed write do not hide successful initializations in the same page', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-order-isolation-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const settingsPath = path.join(dir, 'settings.json');
  const initial = new FileSessionSettingsStore({ settingsPath });
  await initial.set('broken', createSettings('broken', 1));
  await initial.dispose();
  const manifest = JSON.parse(await fs.readFile(settingsPath + '.d/manifest.json', 'utf8'));
  const broken = path.join(settingsPath + '.d', manifest.sessions.broken.file);
  await fs.writeFile(broken, 'invalid JSON');
  const store = new FileSessionSettingsStore({ settingsPath });
  const write = fs.writeFile;
  t.mock.method(fs, 'writeFile', async (...args: Parameters<typeof write>) => {
    if (String(args[1]).includes('"bridgeSessionId":"unwritable"')) throw new Error('write failed');
    return write(...args);
  });
  const results = await Promise.allSettled(['first', 'broken', 'unwritable', 'last'].map((id, i) =>
    store.updateListOrder(id, createSettings(id, i), i, true)));
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected', 'rejected', 'fulfilled']);
  await store.dispose();
  const reloaded = new FileSessionSettingsStore({ settingsPath });
  assert.equal((await reloaded.get('first'))?.listOrderAt, 0);
  assert.equal((await reloaded.get('last'))?.listOrderAt, 3);
  assert.equal(await reloaded.get('unwritable'), null);
  await assert.rejects(reloaded.get('broken'), SyntaxError);
  assert.equal(await fs.readFile(broken, 'utf8'), 'invalid JSON');
  await reloaded.dispose();
});
