import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { ProviderThreadSummary } from '../../codex-native-api/src/index.js';
import { loadServiceConfig } from '../src/config.js';
import type { CodexWebIdentityState } from '../src/identity_store.js';
import { CodexWebRuntime, type CodexWebRuntimeClient } from '../src/runtime.js';
import { createCodexWebServer } from '../src/server.js';
import type { CodexWebSessionSettingsStore } from '../src/session_settings_store.js';

function thread(threadId: string): ProviderThreadSummary {
  return { threadId, cwd: '/workspace', title: threadId, updatedAt: 1, turns: [] };
}

function setup(
  readThread: CodexWebRuntimeClient['readThread'],
  overrides: Partial<CodexWebRuntimeClient> = {},
  settingsStore?: CodexWebSessionSettingsStore,
) {
  return new CodexWebRuntime({
    codexBin: 'unused', defaultCwd: '/workspace', settingsStore,
    client: {
      readThread,
      listModels: async () => [],
      readUsage: async () => null,
      listThreads: async () => ({ items: [], nextCursor: null }),
      startThread: async () => { throw new Error('Unexpected thread creation'); },
      startTurn: async () => { throw new Error('Unexpected turn start'); },
      writeConfigValue: async () => {},
      interruptTurn: async () => {},
      respondToApproval: async () => {},
      ...overrides,
    },
  });
}

test('a timed-out PATCH and its retry through a session alias serialize before reading the thread', { timeout: 5000 }, async (t) => {
  const blockedRead = Promise.withResolvers<ProviderThreadSummary>();
  const oldReadStarted = Promise.withResolvers<void>();
  const retryAdmitted = Promise.withResolvers<void>();
  const reads: string[] = [];
  const runtime = setup(async id => {
    reads.push(id);
    if (reads.length === 1) {
      oldReadStarted.resolve();
      return blockedRead.promise;
    }
    return thread(id);
  });
  const writes: ReturnType<CodexWebRuntime['updateSessionSettings']>[] = [];
  const writeSettings = runtime.updateSessionSettings.bind(runtime);
  runtime.updateSessionSettings = (id, settings) => {
    const write = writeSettings(id, settings);
    writes.push(write);
    if (writes.length === 2) retryAdmitted.resolve();
    return write;
  };
  const dir = await mkdtemp(path.join(tmpdir(), 'codex-web-settings-write-'));
  const now = new Date(1).toISOString();
  const identity: CodexWebIdentityState = {
    settings: { multiUserEnabled: true, siteTitle: 'Codex Web' },
    users: [], roles: [], shares: [], userSessions: [], projects: [], webhookCredentials: [],
    sessions: ['a', 'b'].map(id => ({
      id: `app-${id}`, codexThreadId: id, projectId: 'project', ownerUserId: 'fixture',
      createdAt: now, updatedAt: now, archived: false, archivedAt: null, archivedByUserId: null, archiveSource: null,
    })),
  };
  const server = createCodexWebServer({
    config: { ...loadServiceConfig({ homeDir: dir, env: {} }), stateDir: dir, host: '127.0.0.1', port: 0 },
    runtime,
    staticFiles: {},
    identityStore: { readState: async () => identity, upsertSession: async session => session },
    auth: {
      isConfigured: async () => true,
      login: async () => { throw new Error('Unexpected login'); },
      logout: async () => {},
      verifyToken: async token => token === 'settings-fixture' ? {
        id: 'fixture-login', createdAt: now, lastSeenAt: now, deviceName: 'test',
        principal: { isAdmin: true, mode: 'multi', userId: 'fixture', username: 'fixture', roleIds: [] },
      } : null,
    },
  });
  const deadline = new AbortController();
  t.after(async () => {
    deadline.abort();
    blockedRead.resolve(thread('a'));
    await Promise.allSettled(writes);
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  });
  await server.start();
  const patch = (id: string, settings: object, signal = t.signal) => fetch(`${server.baseUrl}/api/sessions/${id}/settings`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer settings-fixture' },
    body: JSON.stringify(settings), signal,
  });
  const original = patch('app-a', {
    model: 'old-model', collaborationMode: 'plan', accessPreset: 'full-access',
  }, deadline.signal);
  const timedOut = assert.rejects(original, { name: 'TimeoutError' });
  await oldReadStarted.promise;
  deadline.abort(new DOMException('Settings request timed out', 'TimeoutError'));
  await timedOut;
  const retry = patch('a', { model: 'new-model', collaborationMode: 'default', accessPreset: 'read-only' });
  void retry.catch(() => {});
  await retryAdmitted.promise;
  const independent = await patch('app-b', { model: 'other-model' });
  assert.equal(independent.status, 200);
  assert.equal((await independent.json()).session.settings.model, 'other-model');
  assert.deepEqual(reads, ['a', 'b']);

  blockedRead.resolve(thread('a'));
  assert.equal((await writes[0])?.settings.model, 'old-model');
  const response = await retry;
  assert.equal(response.status, 200);
  const saved = (await response.json()).session;
  assert.equal(saved.id, 'app-a');
  assert.equal(saved.settings.model, 'new-model');
  assert.deepEqual(reads, ['a', 'b', 'a']);
  const authoritative = await runtime.readSessionMetadata('a');
  assert.equal(authoritative?.settings.model, 'new-model');
  assert.equal(authoritative?.settings.collaborationMode, 'default');
  assert.equal(authoritative?.settings.accessPreset, 'read-only');
});

test('the per-session settings queue is bounded and a provider failure frees its slot', async () => {
  const blockedRead = Promise.withResolvers<ProviderThreadSummary>();
  const firstStarted = Promise.withResolvers<void>();
  let reads = 0;
  const runtime = setup(async id => {
    if (++reads === 1) {
      firstStarted.resolve();
      return blockedRead.promise;
    }
    return thread(id);
  });
  const first = runtime.updateSessionSettings('a', { model: 'failed' });
  const rejected = assert.rejects(first, /Read failed/u);
  const queued = [1, 2, 3].map(index => runtime.updateSessionSettings('a', { model: `model-${index}` }));
  try {
    await firstStarted.promise;
    await assert.rejects(runtime.updateSessionSettings('a', { model: 'overflow' }), {
      statusCode: 503, code: 'session_settings_busy',
    });
    assert.equal(reads, 1);
    blockedRead.reject(new Error('Read failed'));
    await rejected;
    assert.deepEqual((await Promise.all(queued)).map(session => session?.settings.model), ['model-1', 'model-2', 'model-3']);
    assert.equal((await runtime.updateSessionSettings('a', { model: 'saved' }))?.settings.model, 'saved');
  } finally {
    blockedRead.reject(new Error('Read failed'));
    await Promise.allSettled([rejected, ...queued]);
    await runtime.stop();
  }
});

test('settings writes have a runtime-wide bound and release capacity when they finish', async () => {
  const blockedReads = Promise.withResolvers<void>();
  const runtime = setup(async id => {
    await blockedReads.promise;
    return thread(id);
  });
  const accepted = Array.from({ length: 32 }, (_, index) => runtime.updateSessionSettings(String(index), { model: 'accepted' }));
  try {
    await assert.rejects(runtime.updateSessionSettings('overflow', { model: 'pending' }), {
      statusCode: 503, code: 'session_settings_busy',
    });
    blockedReads.resolve();
    const saved = await Promise.all(accepted);
    assert.equal(saved.length, 32);
    assert.ok(saved.every(session => session?.settings.model === 'accepted'));
    assert.equal((await runtime.updateSessionSettings('overflow', { model: 'saved' }))?.settings.model, 'saved');
  } finally {
    blockedReads.resolve();
    await Promise.allSettled(accepted);
    await runtime.stop();
  }
});

test('stop drains settings writes, skips queued reads and blocks persistence from a late provider response', async () => {
  const blockedRead = Promise.withResolvers<ProviderThreadSummary>();
  const firstStarted = Promise.withResolvers<void>();
  const providerStopped = Promise.withResolvers<void>();
  const calls: string[] = [];
  const runtime = setup(async id => {
    calls.push(`read:${id}`);
    firstStarted.resolve();
    return blockedRead.promise;
  }, { stop: async () => { calls.push('stop'); providerStopped.resolve(); } }, {
    get: () => null,
    set: () => { calls.push('persist'); },
    delete: () => {},
    dispose: async () => { calls.push('dispose'); },
  });
  const active = runtime.updateSessionSettings('a', { model: 'active' });
  await firstStarted.promise;
  const waiting = runtime.updateSessionSettings('a', { model: 'queued' });
  const failures = Promise.all([assert.rejects(active, /runtime stopped/u), assert.rejects(waiting, /runtime stopped/u)]);
  const stop = runtime.stop();
  try {
    await providerStopped.promise;
    assert.deepEqual(calls, ['read:a', 'stop']);
    blockedRead.resolve(thread('a'));
    await failures;
    await stop;
    assert.deepEqual(calls, ['read:a', 'stop', 'dispose']);
    await assert.rejects(runtime.updateSessionSettings('a', { model: 'after-stop' }), /runtime stopped/u);
  } finally {
    blockedRead.resolve(thread('a'));
    await Promise.allSettled([stop, failures]);
  }
});

test('pending settings block runtime restart and provider replacement pauses new writes', async () => {
  const blockedRead = Promise.withResolvers<ProviderThreadSummary>();
  const readStarted = Promise.withResolvers<void>();
  const replacing = Promise.withResolvers<void>();
  const replaceGate = Promise.withResolvers<void>();
  let reads = 0;
  const runtime = setup(async id => {
    if (++reads === 1) {
      readStarted.resolve();
      return blockedRead.promise;
    }
    return thread(id);
  }, {
    request: async () => ({ data: [], nextCursor: null }),
    stop: async () => { replacing.resolve(); await replaceGate.promise; },
    start: async () => {},
  });
  const pending = runtime.updateSessionSettings('a', { model: 'old' });
  let restart: ReturnType<CodexWebRuntime['applyInstalledRuntime']> | undefined;
  try {
    await readStarted.promise;
    await assert.rejects(runtime.applyInstalledRuntime(), /Runtime is not idle/u);
    blockedRead.resolve(thread('a'));
    await pending;
    restart = runtime.applyInstalledRuntime();
    await replacing.promise;
    await assert.rejects(runtime.updateSessionSettings('a', { model: 'during-replacement' }), { statusCode: 503 });
    assert.equal(reads, 1);
    replaceGate.resolve();
    await restart;
    assert.equal((await runtime.updateSessionSettings('a', { model: 'after-restart' }))?.settings.model, 'after-restart');
  } finally {
    blockedRead.resolve(thread('a'));
    replaceGate.resolve();
    await Promise.allSettled([pending, restart]);
    await runtime.stop();
  }
});
