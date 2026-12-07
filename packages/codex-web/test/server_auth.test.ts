import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CodexWebEventBus } from '../src/event_bus.js';
import { FileIdentityStore } from '../src/identity_store.js';
import { createCodexWebServer } from '../src/server.js';

interface TestConfig {
  host: string;
  port: number;
  defaultCwd: string;
  codexBin: string;
  stateDir: string;
  authPath: string;
  reportsDir: string;
  reportIndexPath: string;
  envPath: string;
  debug: boolean;
  publicSharesEnabled: boolean;
  publicShareTtlSeconds: number;
  managedStorageMaxBytes?: number;
  projectUploadMaxBytes?: number;
  uploadTtlSeconds?: number;
  turnAttachmentTtlSeconds?: number;
  reportTtlSeconds?: number;
  runtimeContextTtlSeconds?: number;
  timelineMaxEntriesPerSession?: number;
  timelineMaxBytes?: number;
}

function createConfig(overrides: Partial<TestConfig> = {}): TestConfig {
  const stateDir = overrides.stateDir ?? '/tmp';
  return {
    host: '127.0.0.1',
    port: 0,
    defaultCwd: '/tmp',
    codexBin: 'codex',
    stateDir,
    authPath: path.join(stateDir, 'auth.json'),
    reportsDir: path.join(stateDir, 'reports'),
    reportIndexPath: path.join(stateDir, 'report-index.json'),
    envPath: '/tmp/service.env',
    debug: false,
    publicSharesEnabled: false,
    publicShareTtlSeconds: 86_400,
    ...overrides,
  };
}

function createAcceptingAuth() {
  return {
    isConfigured: async () => true,
    login: async () => ({
      token: 'cw_token',
      session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' },
      configuredNow: false,
    }),
    verifyToken: async (token: string | null | undefined) => token === 'cw_token'
      ? { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }
      : null,
    logout: async () => {},
  };
}

function createRuntimeStub() {
  return {
    listModels: async () => [],
    readUsage: async () => null,
    listSessions: async () => [],
    createSession: async () => ({ id: 'thread_1' }),
    readSession: async () => ({ id: 'thread_1' }),
    archiveSession: async () => true,
    updateSessionFavorite: async () => ({ id: 'thread_1', favorite: true }),
    updateSessionSettings: async () => ({ id: 'thread_1' }),
    reloadRuntime: async () => ({ mcpServersReloaded: true }),
    startTurn: async () => ({ turnId: 'turn_1' }),
    interruptTurn: async () => {},
    resolveApproval: async () => {},
    getTurnEvents: () => [],
    subscribeToTurn: () => () => {},
  };
}

function assertSecurityHeaders(response: Response): void {
  assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'self'/u);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
}

test('API routes reject missing bearer token', async () => {
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async () => null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/health`);
    assert.equal(response.status, 401);
  } finally {
    await server.stop();
  }
});

test('API routes accept valid bearer token', async () => {
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async (token) => token === 'cw_token'
        ? { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }
        : null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/health`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).ok, true);
  } finally {
    await server.stop();
  }
});

test('runtime version diagnostics stay behind administrator authentication', async (t) => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-runtime-diagnostics-'));
  const auth = {
    ...createAcceptingAuth(),
    verifyToken: async (token: string | null | undefined) => {
      if (token !== 'admin' && token !== 'member') return null;
      return {
        id: `session_${token}`, deviceName: 'test', createdAt: '', lastSeenAt: '',
        principal: { userId: token, username: token, roleId: token, roleName: token, mode: 'multi' as const, isAdmin: token === 'admin' },
      };
    },
  };
  const runtime = {
    ...createRuntimeStub(),
    diagnostics: () => ({ appServer: { version: '0.156.1', binaryPath: '/private/runtime/codex', connected: true } }),
  };
  const server = createCodexWebServer({ auth, runtime: runtime as any, config: createConfig({ stateDir }) });
  t.after(async () => { await server.stop(); await fs.rm(stateDir, { recursive: true, force: true }); });
  await server.start();
  for (const [token, expected] of [[null, 401], ['member', 403], ['admin', 200]] as const) {
    const response = await fetch(`${server.baseUrl}/api/metrics`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    assert.equal(response.status, expected);
    const payload = await response.json() as any;
    if (token === 'admin') {
      assert.equal(payload.runtime.appServer.version, '0.156.1');
      assert.equal(payload.runtime.appServer.binaryPath, '/private/runtime/codex');
    } else {
      assert.equal(JSON.stringify(payload).includes('/private/runtime'), false);
      assert.equal(JSON.stringify(payload).includes('0.156.1'), false);
    }
  }
});

test('expired approvals report 404 after authentication without replaying the decision', async (t) => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-expired-approval-'));
  let decisions = 0;
  const runtime = {
    ...createRuntimeStub(),
    resolveApproval: async () => {
      decisions += 1;
      throw Object.assign(new Error('Unknown approval request: prior-connection:41'), { code: 'approval_not_found' });
    },
  };
  const server = createCodexWebServer({ auth: createAcceptingAuth(), runtime: runtime as any, config: createConfig({ stateDir }) });
  t.after(async () => { await server.stop(); await fs.rm(stateDir, { recursive: true, force: true }); });
  await server.start();
  const url = `${server.baseUrl}/api/approvals/prior-connection%3A41/accept`;
  assert.equal((await fetch(url, { method: 'POST' })).status, 401);
  assert.equal(decisions, 0);
  const response = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer cw_token' } });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {
    error: 'approval_not_found', message: 'This approval is no longer available. Refresh the session.',
  });
  assert.equal(decisions, 1);
});

test('large JSON responses negotiate gzip compression', async () => {
  const runtime = {
    ...createRuntimeStub(),
    listModels: async () => Array.from({ length: 20 }, (_, index) => ({
      id: `model-${index}`,
      model: `model-${index}`,
      displayName: `Model ${index} with a deliberately descriptive display name`,
      isDefault: index === 0,
      supportedReasoningEfforts: ['low', 'medium', 'high'],
      defaultReasoningEffort: 'medium',
    })),
  };
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: runtime as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/models`, {
      headers: {
        Authorization: 'Bearer cw_token',
        'Accept-Encoding': 'gzip',
      },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-encoding'), 'gzip');
    assert.match(response.headers.get('vary') ?? '', /Accept-Encoding/iu);
    assert.equal(((await response.json()) as any).items.length, 20);
  } finally {
    await server.stop();
  }
});

test('static, API, and error responses use the common browser security policy', async () => {
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const [staticResponse, apiResponse, errorResponse, settingsResponse] = await Promise.all([
      fetch(`${server.baseUrl}/`),
      fetch(`${server.baseUrl}/api/health`, { headers: { Authorization: 'Bearer cw_token' } }),
      fetch(`${server.baseUrl}/api/health`),
      fetch(`${server.baseUrl}/api/settings`, { headers: { Authorization: 'Bearer cw_token' } }),
    ]);
    for (const response of [staticResponse, apiResponse, errorResponse, settingsResponse]) {
      assertSecurityHeaders(response);
    }
    assert.match(staticResponse.headers.get('content-security-policy') ?? '', /worker-src 'self'/u);
    assert.equal(errorResponse.status, 401);
    assert.equal(((await settingsResponse.json()) as any).features.publicSharesEnabled, false);
  } finally {
    await server.stop();
  }
});

test('authenticated settings expose the server-side public-share feature flag', async () => {
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: createRuntimeStub() as any,
    config: createConfig({ publicSharesEnabled: true }),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/settings`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(response.status, 200);
    const payload = await response.json() as any;
    assert.equal(payload.features.publicSharesEnabled, true);
  } finally {
    await server.stop();
  }
});

test('GET /api/models includes effective Codex config defaults in the existing response', async () => {
  const runtime = {
    ...createRuntimeStub(),
    listModels: async () => [{
      id: 'gpt-5.6-sol',
      model: 'gpt-5.6-sol',
      displayName: 'GPT-5.6-Sol',
      isDefault: true,
      supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
      defaultReasoningEffort: 'low',
    }],
    readConfigDefaults: async () => ({
      model: 'gpt-5.6-sol',
      reasoningEffort: 'ultra',
    }),
  };
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: runtime as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/models`, {
      headers: { Authorization: 'Bearer cw_token' },
    });

    assert.equal(response.status, 200);
    const payload = await response.json() as any;
    assert.equal(payload.items[0]?.defaultReasoningEffort, 'low');
    assert.deepEqual(payload.defaults, {
      model: 'gpt-5.6-sol',
      reasoningEffort: 'ultra',
    });
  } finally {
    await server.stop();
  }
});

test('POST /api/sessions/:sessionId/attachments stores uploads in the session project during a running turn', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-upload-state-'));
  const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-upload-project-'));
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      readSessionMetadata: async () => ({ id: 'thread_1', cwd: projectDir, activeTurnId: 'running_turn', activityState: 'running' }),
      readSession: async () => { throw new Error('Full history must not block uploads'); },
    } as any,
    config: createConfig({ stateDir }),
  });
  await server.start();
  try {
    const form = new FormData();
    form.append('files', new Blob(['hello upload'], { type: 'text/plain' }), 'notes.txt');

    const response = await fetch(`${server.baseUrl}/api/sessions/thread_1/attachments`, {
      method: 'POST',
      headers: { Authorization: 'Bearer cw_token' },
      body: form,
    });

    assert.equal(response.status, 201);
    const payload = await response.json() as any;
    assert.equal(payload.items.length, 1);
    assert.equal(payload.items[0].fileName, 'notes.txt');
    assert.equal(payload.items[0].mimeType, 'text/plain');
    assert.equal(payload.items[0].storage, 'project');
    assert.match(payload.items[0].localPath, /uploads\/local-admin\/att_/u);
    assert.equal(await fs.readFile(payload.items[0].localPath, 'utf8'), 'hello upload');
    assert.equal(await fs.readFile(path.join(projectDir, 'uploads', '.gitignore'), 'utf8'), '*\n!.gitignore\n');
  } finally {
    await server.stop();
    await fs.rm(stateDir, { recursive: true, force: true });
    await fs.rm(projectDir, { recursive: true, force: true });
  }
});

test('attachment IDs and legacy attachment details produce one snapshot per uploaded file', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-attachment-aliases-'));
  const projectDir = path.join(stateDir, 'project');
  await fs.mkdir(projectDir);
  const inputs: any[] = [];
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      readSession: async () => ({ id: 'thread_1', cwd: projectDir, thread: { turns: [] } }),
      startTurn: async (_id: string, input: any) => { inputs.push(input); return { turnId: `turn_${inputs.length}` }; },
    } as any,
    config: createConfig({ stateDir }),
  });
  await server.start();
  try {
    const form = new FormData();
    form.append('files', new Blob(['first image'], { type: 'image/png' }), 'image.png');
    form.append('files', new Blob(['different image'], { type: 'image/png' }), 'image.png');
    const upload = await fetch(`${server.baseUrl}/api/sessions/thread_1/attachments`, {
      method: 'POST', headers: { Authorization: 'Bearer cw_token' }, body: form,
    });
    assert.equal(upload.status, 201);
    const { items } = await upload.json() as any;
    for (const legacy of [true, false]) {
      const response = await fetch(`${server.baseUrl}/api/sessions/thread_1/turns`, {
        method: 'POST', headers: { Authorization: 'Bearer cw_token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Compare these images', submissionId: `attachment-alias-${legacy}`,
          attachmentIds: items.map((item: any) => item.id), ...(legacy ? { attachments: items } : {}) }),
      });
      assert.equal(response.status, 202);
      assert.equal(inputs.at(-1).attachments.length, 2, 'ID and path are aliases, while same-named different files remain distinct');
      assert.deepEqual(await Promise.all(inputs.at(-1).attachments.map((item: any) => fs.readFile(item.localPath, 'utf8'))), ['first image', 'different image']);
    }
    assert.equal((await fs.readdir(path.join(stateDir, 'turn-attachments', 'local-admin', 'thread_1'))).length, 4);
  } finally { await server.stop(); await fs.rm(stateDir, { recursive: true, force: true }); }
});

test('authenticated session detail and history pages repair old duplicate snapshot references', async t => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-history-duplicate-http-'));
  t.after(() => fs.rm(stateDir, { recursive: true, force: true }));
  const root = path.join(stateDir, 'turn-attachments', 'local-admin', 'thread_1');
  await fs.mkdir(root, { recursive: true });
  const paths = [0, 1].map(() => path.join(root, `${crypto.randomUUID()}-image.png`));
  await Promise.all(paths.map(filePath => fs.writeFile(filePath, 'identical screenshot')));
  const text = ['Inspect this image', '', 'Attachments:', ...paths.flatMap((filePath, i) => [
    `${i + 1}. image`, `   path: ${filePath}`, '   filename: image.png', '   mime: image/png', '   attached_as: localImage',
  ]), '', 'Use the local file paths above when you inspect these attachments.'].join('\n');
  const timeline = [{ id: 'original', kind: 'message', role: 'user', text, meta: 'history' }];
  const server = createCodexWebServer({ auth: createAcceptingAuth(), config: createConfig({ stateDir }), runtime: {
    ...createRuntimeStub(), readSession: async () => ({ id: 'thread_1', timeline }),
  } as any });
  await server.start();
  try {
    for (const suffix of ['', '/timeline?limit=50']) {
      assert.equal((await fetch(`${server.baseUrl}/api/sessions/thread_1${suffix}`)).status, 401);
      const response = await fetch(`${server.baseUrl}/api/sessions/thread_1${suffix}`, { headers: { Authorization: 'Bearer cw_token' } });
      assert.equal(response.status, 200);
      const payload = await response.json() as any;
      const messages = suffix ? payload.items : payload.session.timeline;
      assert.equal(messages[0].id, 'original');
      assert.equal(messages[0].text.match(/^   path:/gmu)?.length, 1);
      assert.ok(messages[0].text.includes(paths[0]));
    }
    assert.equal(timeline[0]!.text, text, 'only the response projection changes');
    assert.equal((await fs.readdir(root)).length, 2);
  } finally { await server.stop(); }
});

test('POST /api/sessions/:sessionId/attachments rejects files that exceed the project upload quota', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-upload-state-'));
  const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-upload-project-'));
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      readSession: async () => ({ id: 'thread_1', cwd: projectDir }),
    } as any,
    config: createConfig({ stateDir, projectUploadMaxBytes: 5 }),
  });
  await server.start();
  try {
    const form = new FormData();
    form.append('files', new Blob(['too large'], { type: 'text/plain' }), 'notes.txt');

    const response = await fetch(`${server.baseUrl}/api/sessions/thread_1/attachments`, {
      method: 'POST',
      headers: { Authorization: 'Bearer cw_token' },
      body: form,
    });

    assert.equal(response.status, 507);
    assert.deepEqual(await response.json(), {
      error: 'storage_quota_exceeded',
      message: 'Managed storage quota is full. Remove old managed files and try again.',
    });
  } finally {
    await server.stop();
    await fs.rm(stateDir, { recursive: true, force: true });
    await fs.rm(projectDir, { recursive: true, force: true });
  }
});

test('POST /api/sessions/:sessionId/attachments falls back to state storage when project storage is not writable', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-upload-state-'));
  const projectFile = path.join(stateDir, 'not-a-directory');
  await fs.writeFile(projectFile, 'project path is a file');
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      readSession: async () => ({ id: 'thread_1', cwd: projectFile }),
    } as any,
    config: createConfig({ stateDir }),
  });
  await server.start();
  try {
    const form = new FormData();
    form.append('files', new Blob(['fallback upload'], { type: 'application/pdf' }), 'brief.pdf');

    const response = await fetch(`${server.baseUrl}/api/sessions/thread_1/attachments`, {
      method: 'POST',
      headers: { Authorization: 'Bearer cw_token' },
      body: form,
    });

    assert.equal(response.status, 201);
    const payload = await response.json() as any;
    assert.equal(payload.items.length, 1);
    assert.equal(payload.items[0].storage, 'state');
    assert.equal(payload.items[0].fileName, 'brief.pdf');
    assert.match(payload.items[0].localPath, /uploads\/projects\/cwd-[a-f0-9]+\/local-admin\/att_/u);
    assert.equal(await fs.readFile(payload.items[0].localPath, 'utf8'), 'fallback upload');
  } finally {
    await server.stop();
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('POST /api/sessions/:sessionId/turns accepts attachments only from upload roots', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-turn-attachments-state-'));
  const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-turn-attachments-project-'));
  const uploadedPath = path.join(projectDir, 'uploads', 'local-admin', 'att_safe-notes.txt');
  await fs.mkdir(path.dirname(uploadedPath), { recursive: true });
  await fs.writeFile(uploadedPath, 'safe');
  const startTurnInputs: any[] = [];
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      readSession: async () => ({ id: 'thread_1', cwd: projectDir }),
      startTurn: async (_sessionId: string, input: any) => {
        startTurnInputs.push(input);
        return { turnId: 'turn_1' };
      },
    } as any,
    config: createConfig({ stateDir }),
  });
  await server.start();
  try {
    const accepted = await fetch(`${server.baseUrl}/api/sessions/thread_1/turns`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: 'Read the attachment',
        attachments: [{
          kind: 'file',
          localPath: uploadedPath,
          fileName: 'notes.txt',
          mimeType: 'text/plain',
        }],
      }),
    });
    assert.equal(accepted.status, 202);
    const snapshotPath = startTurnInputs[0]?.attachments[0]?.localPath;
    assert.notEqual(snapshotPath, uploadedPath);
    assert.match(snapshotPath, /turn-attachments\/local-admin\/thread_1\//u);
    assert.equal(await fs.readFile(snapshotPath, 'utf8'), 'safe');
    assert.equal((await fs.stat(snapshotPath)).mode & 0o777, 0o400);
    await fs.writeFile(uploadedPath, 'changed after validation');
    assert.equal(await fs.readFile(snapshotPath, 'utf8'), 'safe');

    const rejected = await fetch(`${server.baseUrl}/api/sessions/thread_1/turns`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: 'Read the attachment',
        attachments: [{
          kind: 'file',
          localPath: path.join(projectDir, 'secret.txt'),
          fileName: 'secret.txt',
          mimeType: 'text/plain',
        }],
      }),
    });
    assert.equal(rejected.status, 400);
    assert.deepEqual(await rejected.json(), {
      error: 'invalid_attachment',
      message: 'Attachment path is outside the allowed upload directories.',
    });

    const outsidePath = path.join(projectDir, 'outside-secret.txt');
    const symlinkPath = path.join(projectDir, 'uploads', 'local-admin', 'att_link.txt');
    await fs.writeFile(outsidePath, 'outside secret');
    await fs.symlink(outsidePath, symlinkPath);
    const symlinkRejected = await fetch(`${server.baseUrl}/api/sessions/thread_1/turns`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: 'Read the attachment',
        attachments: [{ kind: 'file', localPath: symlinkPath, fileName: 'link.txt' }],
      }),
    });
    assert.equal(symlinkRejected.status, 400);
    assert.deepEqual(await symlinkRejected.json(), {
      error: 'invalid_attachment',
      message: 'Attachment paths must not contain symbolic links.',
    });
  } finally {
    await server.stop();
    await fs.rm(stateDir, { recursive: true, force: true });
    await fs.rm(projectDir, { recursive: true, force: true });
  }
});

test('POST /api/auth/login is public', async () => {
  let called = false;
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async ({ password, deviceName }) => {
        called = true;
        assert.equal(password, 'secret-password');
        assert.equal(deviceName, 'iPhone Safari');
        return {
          token: 'cw_token',
          session: { id: 's1', deviceName: 'iPhone Safari', createdAt: '', lastSeenAt: '' },
          configuredNow: false,
        };
      },
      verifyToken: async () => null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: 'secret-password',
        deviceName: 'iPhone Safari',
      }),
    });
    assert.equal(response.status, 200);
    assert.equal(called, true);
    assert.match((await response.json()).token, /^cw_/);
  } finally {
    await server.stop();
  }
});

test('POST /api/auth/login returns 401 for invalid passwords', async () => {
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => {
        throw new Error('Invalid password');
      },
      verifyToken: async () => null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: 'bad-password',
        deviceName: 'iPhone Safari',
      }),
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      error: 'invalid_password',
      message: 'Invalid password',
    });
  } finally {
    await server.stop();
  }
});

test('POST /api/auth/login rate limits repeated attempts before password verification', async () => {
  let loginCalls = 0;
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => {
        loginCalls += 1;
        throw new Error('Invalid password');
      },
      verifyToken: async () => null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    for (let index = 0; index < 10; index += 1) {
      const response = await fetch(`${server.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: `bad-password-${index}`,
          deviceName: 'iPhone Safari',
        }),
      });
      assert.equal(response.status, 401);
    }

    const limited = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: 'bad-password-limited',
        deviceName: 'iPhone Safari',
      }),
    });
    assert.equal(limited.status, 429);
    const retryAfter = Number(limited.headers.get('retry-after'));
    assert.equal(Number.isInteger(retryAfter), true);
    assert.ok(retryAfter >= 1 && retryAfter <= 60);
    const payload = await limited.json();
    assert.equal(payload.error, 'rate_limited');
    assert.equal(payload.message, 'Too many login attempts. Try again later.');
    assert.equal(Number.isInteger(payload.retryAfterSeconds), true);
    assert.ok(payload.retryAfterSeconds >= 1 && payload.retryAfterSeconds <= 60);
    assert.deepEqual(Object.keys(payload).sort(), ['error', 'message', 'retryAfterSeconds']);
    assert.equal(loginCalls, 10);
  } finally {
    await server.stop();
  }
});

test('POST /api/auth/login does not trust spoofed forwarded headers for rate limits', async () => {
  let loginCalls = 0;
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => {
        loginCalls += 1;
        throw new Error('Invalid password');
      },
      verifyToken: async () => null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    for (let index = 0; index < 10; index += 1) {
      const response = await fetch(`${server.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `203.0.113.${index}`,
        },
        body: JSON.stringify({
          password: `bad-password-${index}`,
          deviceName: 'iPhone Safari',
        }),
      });
      assert.equal(response.status, 401);
    }

    const limited = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.250',
      },
      body: JSON.stringify({
        password: 'bad-password-limited',
        deviceName: 'iPhone Safari',
      }),
    });
    assert.equal(limited.status, 429);
    assert.equal(loginCalls, 10);
  } finally {
    await server.stop();
  }
});

test('POST /api/auth/login rejects oversized bodies before password verification', async () => {
  let loginCalled = false;
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => {
        loginCalled = true;
        throw new Error('unused');
      },
      verifyToken: async () => null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: 'x'.repeat(70 * 1024),
      }),
    });
    assert.equal(response.status, 413);
    assert.equal(loginCalled, false);
    assert.deepEqual(await response.json(), {
      error: 'payload_too_large',
      message: 'Request body is too large.',
    });
  } finally {
    await server.stop();
  }
});

test('POST /api/auth/login rejects malformed JSON with 400', async () => {
  let loginCalled = false;
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => {
        loginCalled = true;
        throw new Error('unused');
      },
      verifyToken: async () => null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"password":',
    });
    assert.equal(response.status, 400);
    assert.equal(loginCalled, false);
    assert.deepEqual(await response.json(), {
      error: 'invalid_json',
      message: 'Request body must be valid JSON.',
    });
  } finally {
    await server.stop();
  }
});

test('POST /api/auth/login rejects non-object JSON with 400', async () => {
  let loginCalled = false;
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => {
        loginCalled = true;
        throw new Error('unused');
      },
      verifyToken: async () => null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'null',
    });
    assert.equal(response.status, 400);
    assert.equal(loginCalled, false);
    assert.deepEqual(await response.json(), {
      error: 'invalid_json',
      message: 'Request body must be a JSON object.',
    });
  } finally {
    await server.stop();
  }
});

test('POST /api/auth/login returns setup_required when password is not configured', async () => {
  let loginCalled = false;
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => false,
      login: async () => {
        loginCalled = true;
        return {
          token: 'cw_token',
          session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' },
          configuredNow: false,
        };
      },
      verifyToken: async () => null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: 'secret-password',
        deviceName: 'iPhone Safari',
      }),
    });
    assert.equal(response.status, 503);
    assert.equal(loginCalled, false);
    assert.deepEqual(await response.json(), {
      error: 'setup_required',
      message: 'Password not configured. Run codex-web auth set-password.',
    });
  } finally {
    await server.stop();
  }
});

test('static root is public', async () => {
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async () => null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Codex Web/);
    assert.match(html, /app\.js/);
    assert.match(html, /styles\.css/);
    assert.match(response.headers.get('cache-control') ?? '', /stale-while-revalidate/u);

    const indexResponse = await fetch(`${server.baseUrl}/index.html`);
    assert.equal(indexResponse.status, 200);
    assert.equal(await indexResponse.text(), html);

    const shareResponse = await fetch(`${server.baseUrl}/share/cws_public_token`);
    assert.equal(shareResponse.status, 200);
    assert.equal(await shareResponse.text(), html);

    const scriptResponse = await fetch(`${server.baseUrl}/app.js`);
    assert.equal(scriptResponse.status, 200);
    assert.match(scriptResponse.headers.get('content-type') ?? '', /^application\/javascript\b/i);
    const script = await scriptResponse.text();
    assert.match(script, /localStorage|codexWebToken|fetch/u);
    const buildIdMatch = html.match(/\/app\.js\?v=([a-f0-9]{20})/u);
    assert.ok(buildIdMatch?.[1]);
    const buildId = buildIdMatch[1];
    assert.match(html, new RegExp(`/app\\.js\\?v=${buildId}`, 'u'));
    assert.match(html, new RegExp(`/styles\\.css\\?v=${buildId}`, 'u'));
    assert.match(html, new RegExp(`/theme-init\\.js\\?v=${buildId}`, 'u'));
    assert.match(html, new RegExp(`/ui-kit\\.js\\?v=${buildId}`, 'u'));
    assert.match(html, new RegExp(`/ui-copy\\.js\\?v=${buildId}`, 'u'));
    assert.match(html, new RegExp(`/attachment-utils\\.js\\?v=${buildId}`, 'u'));
    assert.match(html, new RegExp(`/markdown-renderer\\.js\\?v=${buildId}`, 'u'));
    assert.match(html, new RegExp(`/session-pagination\\.js\\?v=${buildId}`, 'u'));
    for (const match of html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="(\/[^"?]+\.(?:js|css))(?:\?[^"]*)?"/giu)) {
      const asset = await fetch(`${server.baseUrl}${match[1]}?v=${buildId}`);
      assert.equal(asset.status, 200, `${match[1]} must be registered by the real server`);
      await asset.arrayBuffer();
    }
    assert.equal(scriptResponse.headers.get('cache-control'), 'no-cache');

    assert.ok(script.includes(`const APP_BUILD_ID = '${buildId}';`));
    for (const name of ['boot-recovery.js', 'approval-ui.js', 'approval-ui.css', 'settings-ui.js', 'settings-ui.css', 'app-settings-view.js', 'admin-ui.js', 'admin-ui.css', 'admin-data.js', 'admin-editor.js', 'message-preview.js', 'session-file-viewer.css', 'submission-identity.js', 'timeline-model.js', 'lazy-feature.js']) {
      if (name.startsWith('admin-')) {
        assert.ok(script.includes('const adminAssetVersion = `?v=${encodeURIComponent(APP_BUILD_ID)}`;'));
        assert.ok(script.includes('/' + name + '${adminAssetVersion}'), `${name} must use the current build ID`);
        assert.ok(!html.includes('/' + name), `${name} loads when the admin view opens`);
      } else if (name === 'settings-ui.css' || name === 'app-settings-view.js') {
        assert.ok(script.includes('const adminAssetVersion = `?v=${encodeURIComponent(APP_BUILD_ID)}`;'));
        assert.ok(script.includes('/' + name + '${adminAssetVersion}'), `${name} must use the current build ID`);
        assert.ok(!html.includes('/' + name), `${name} loads when Settings opens`);
      } else if (name === 'message-preview.js') {
        assert.ok(script.includes('/message-preview.js?v=${encodeURIComponent(APP_BUILD_ID)}'));
        assert.ok(!html.includes('/message-preview.js'), 'full cached-message retrieval loads on demand');
      } else if (name === 'session-file-viewer.css') {
        assert.ok(script.includes('stylesheet: `/session-file-viewer.css?v=${encodeURIComponent(APP_BUILD_ID)}`'));
        assert.ok(!html.includes('/session-file-viewer.css'), 'file styles load when a file opens');
      } else {
        assert.ok(html.includes(`/${name}?v=${buildId}`), `${name} must use the current build ID`);
      }
      const assetUrl = `${server.baseUrl}/${name}`;
      const unversioned = await fetch(assetUrl);
      assert.equal(unversioned.status, 200, name);
      assert.equal(unversioned.headers.get('cache-control'), 'no-cache', name);
      const body = await unversioned.text();
      assert.ok(body.length > 0, name);
      for (const encoding of ['br', 'gzip']) {
        const headers = { 'Accept-Encoding': encoding };
        const asset = await fetch(`${assetUrl}?v=${buildId}`, { headers });
        assert.equal(asset.status, 200, name);
        assert.equal(asset.headers.get('content-type'), name.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8', name);
        assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable', name);
        assert.equal(asset.headers.get('content-encoding'), encoding, name);
        assert.match(asset.headers.get('vary') ?? '', /Accept-Encoding/iu);
        assert.equal(await asset.text(), body, name);
        const etag = asset.headers.get('etag');
        assert.ok(etag, name);
        const unchanged = await fetch(`${assetUrl}?v=${buildId}`, { headers: { ...headers, 'If-None-Match': etag } });
        assert.equal(unchanged.status, 304, name);
        assert.equal(await unchanged.text(), '', name);
      }
      const staleVersion = await fetch(`${assetUrl}?v=old-build`);
      assert.equal(staleVersion.headers.get('cache-control'), 'no-cache', name);
      await staleVersion.arrayBuffer();
    }

    const workViewResponse = await fetch(`${server.baseUrl}/work-details-view.js?v=${buildId}&attempt=2`);
    assert.equal(workViewResponse.status, 200);
    assert.match(workViewResponse.headers.get('content-type') ?? '', /^application\/javascript\b/iu);
    assert.equal(workViewResponse.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.match(await workViewResponse.text(), /CodexWebWorkView/u);
    assert.doesNotMatch(html, /<script[^>]+src="\/work-details-view\.js/u, 'work details stay outside the startup dependency graph');

    const versionedScriptResponse = await fetch(`${server.baseUrl}/app.js?v=${buildId}`, {
      headers: { 'Accept-Encoding': 'br' },
    });
    assert.equal(versionedScriptResponse.status, 200);
    assert.equal(versionedScriptResponse.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(versionedScriptResponse.headers.get('content-encoding'), 'br');
    assert.match(versionedScriptResponse.headers.get('vary') ?? '', /Accept-Encoding/iu);
    assert.match(await versionedScriptResponse.text(), /localStorage|codexWebToken|fetch/u);

    const styleResponse = await fetch(`${server.baseUrl}/styles.css`);
    assert.equal(styleResponse.status, 200);
    assert.match(styleResponse.headers.get('content-type') ?? '', /^text\/css\b/i);
    const style = await styleResponse.text();
    assert.match(style, /body|--bg|font-family/u);
    const gzipStyleResponse = await fetch(`${server.baseUrl}/styles.css?v=${buildId}`, {
      headers: { 'Accept-Encoding': 'gzip' },
    });
    assert.equal(gzipStyleResponse.headers.get('content-encoding'), 'gzip');
    assert.equal(gzipStyleResponse.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.match(await gzipStyleResponse.text(), /body|--bg|font-family/u);

    const themeInitResponse = await fetch(`${server.baseUrl}/theme-init.js`);
    assert.equal(themeInitResponse.status, 200);
    assert.match(themeInitResponse.headers.get('content-type') ?? '', /^application\/javascript\b/i);
    assert.match(await themeInitResponse.text(), /codexWebTheme|dataset\.theme/u);

    const attachmentUtilsResponse = await fetch(`${server.baseUrl}/attachment-utils.js?v=${buildId}`);
    assert.equal(attachmentUtilsResponse.status, 200);
    assert.equal(attachmentUtilsResponse.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.match(await attachmentUtilsResponse.text(), /CodexWebAttachments|parseAttachmentPromptText/u);

    const sessionPaginationResponse = await fetch(`${server.baseUrl}/session-pagination.js?v=${buildId}`);
    assert.equal(sessionPaginationResponse.status, 200);
    assert.equal(sessionPaginationResponse.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.match(await sessionPaginationResponse.text(), /CodexWebSessionPagination|createController/u);

    const manifestResponse = await fetch(`${server.baseUrl}/manifest.webmanifest`);
    assert.equal(manifestResponse.status, 200);
    assert.match(manifestResponse.headers.get('content-type') ?? '', /^application\/manifest\+json\b/i);
    const manifest = await manifestResponse.json() as any;
    assert.equal(manifest.display, 'standalone');
    assert.ok(manifest.icons.every((icon: any) => icon.src.endsWith(`?v=${buildId}`)));

    const versionResponse = await fetch(`${server.baseUrl}/version.json`);
    assert.equal(versionResponse.status, 200);
    assert.equal(versionResponse.headers.get('cache-control'), 'no-cache');
    assert.deepEqual(await versionResponse.json(), { buildId });
    const versionEtag = versionResponse.headers.get('etag');
    assert.ok(versionEtag);
    const unchangedVersionResponse = await fetch(`${server.baseUrl}/version.json`, {
      headers: { 'If-None-Match': versionEtag },
    });
    assert.equal(unchangedVersionResponse.status, 304);

    const serviceWorkerResponse = await fetch(`${server.baseUrl}/service-worker.js`);
    assert.equal(serviceWorkerResponse.status, 200);
    assert.match(serviceWorkerResponse.headers.get('content-type') ?? '', /^application\/javascript\b/i);
    const serviceWorker = await serviceWorkerResponse.text();
    assert.match(serviceWorker, /self\.addEventListener/u);
    assert.match(serviceWorker, new RegExp(`codex-web-static-${buildIdMatch?.[1]}`.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
    assert.doesNotMatch(serviceWorker, /__CODEX_WEB_BUILD_ID__/u);
    assert.equal(serviceWorkerResponse.headers.get('cache-control'), 'no-cache');

    const svgIconResponse = await fetch(`${server.baseUrl}/icon.svg?v=${buildId}`);
    assert.equal(svgIconResponse.status, 200);
    assert.match(svgIconResponse.headers.get('content-type') ?? '', /^image\/svg\+xml\b/i);
    assert.equal(svgIconResponse.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.match(await svgIconResponse.text(), /<svg\b/u);

    const iconResponse = await fetch(`${server.baseUrl}/icon-192.png`);
    assert.equal(iconResponse.status, 200);
    assert.match(iconResponse.headers.get('content-type') ?? '', /^image\/png\b/i);
  } finally {
    await server.stop();
  }
});

test('default static build id is stable across server restarts', async () => {
  const readBuildId = async (): Promise<string> => {
    const server = createCodexWebServer({
      auth: createAcceptingAuth(),
      runtime: createRuntimeStub() as any,
      config: createConfig(),
    });
    await server.start();
    try {
      const response = await fetch(`${server.baseUrl}/`);
      assert.equal(response.status, 200);
      return (await response.text()).match(/\/app\.js\?v=([a-f0-9]{20})/u)?.[1] ?? '';
    } finally {
      await server.stop();
    }
  };

  const first = await readBuildId();
  const second = await readBuildId();
  assert.match(first, /^[a-f0-9]{20}$/u);
  assert.equal(second, first);
});

test('static app shell exposes configured global title before login', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-title-state-'));
  const identityStore = new FileIdentityStore({ identityPath: path.join(stateDir, 'identity.json') });
  await identityStore.setSiteTitle('Team Codex');
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    identityStore,
    runtime: createRuntimeStub() as any,
    config: createConfig({ stateDir }),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<title>Team Codex<\/title>/u);
    assert.ok(html.includes('<script data-cfasync="false" type="application/json" id="codex-web-bootstrap">{"siteTitle":"Team Codex"}</script>'));

    const indexResponse = await fetch(`${server.baseUrl}/index.html`);
    assert.equal(await indexResponse.text(), html);
    const shareResponse = await fetch(`${server.baseUrl}/share/boot-opt-out-check`);
    assert.equal(await shareResponse.text(), html);
    for (const [script] of html.matchAll(/<script\b[^>]*>/gu)) {
      assert.match(script, /^<script data-cfasync="false" /u);
    }
    assert.ok(html.indexOf('id="codex-web-bootstrap"') < html.indexOf('type="module"'), 'bootstrap precedes the module entry');
  } finally {
    await server.stop();
  }
});

test('static asset resolvers are evaluated per request', async () => {
  let version = 'v1';
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: createRuntimeStub() as any,
    config: createConfig(),
    staticFiles: {
      '/': {
        body: '<!doctype html><script src="/app.js"></script>',
        contentType: 'text/html; charset=utf-8',
      },
      '/app.js': () => ({
        body: `console.log('${version}')`,
        contentType: 'application/javascript; charset=utf-8',
      }),
    },
  });
  await server.start();
  try {
    const first = await fetch(`${server.baseUrl}/app.js`);
    assert.equal(first.status, 200);
    assert.equal(await first.text(), "console.log('v1')");
    assert.equal(first.headers.get('cache-control'), 'no-store');

    version = 'v2';

    const second = await fetch(`${server.baseUrl}/app.js`);
    assert.equal(second.status, 200);
    assert.equal(await second.text(), "console.log('v2')");
  } finally {
    await server.stop();
  }
});

test('GET / shows setup-required page when password is not configured', async () => {
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => false,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async () => null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^text\/html\b/i);
    assert.match(await response.text(), /codex-web auth set-password/);
  } finally {
    await server.stop();
  }
});

test('protected API routes return setup_required when password is not configured', async () => {
  let verifyTokenCalled = false;
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => false,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async () => {
        verifyTokenCalled = true;
        return null;
      },
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/health`);
    assert.equal(response.status, 503);
    assert.equal(verifyTokenCalled, false);
    assert.deepEqual(await response.json(), {
      error: 'setup_required',
      message: 'Password not configured. Run codex-web auth set-password.',
    });
  } finally {
    await server.stop();
  }
});

test('SSE route rejects missing bearer token', async () => {
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async () => null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/turns/turn_1/events`);
    assert.equal(response.status, 401);
  } finally {
    await server.stop();
  }
});

test('POST /api/sessions/:id/turns returns 404 without starting a replacement session', async () => {
  const calls: string[] = [];
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async (token) => token === 'cw_token'
        ? { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }
        : null,
      logout: async () => {},
    },
    runtime: {
      ...createRuntimeStub(),
      createSession: async () => {
        calls.push('createSession');
        return { id: 'thread_recovered', cwd: '/tmp', settings: {}, thread: {} };
      },
      startTurn: async (sessionId: string) => {
        calls.push(`startTurn:${sessionId}`);
        if (sessionId === 'stale_thread') {
          throw new Error('Unknown session: stale_thread');
        }
        return { turnId: 'turn_recovered' };
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions/stale_thread/turns`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'hi' }),
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), {
      error: 'session_not_found',
      message: 'Selected session was not found.',
    });
    assert.deepEqual(calls, [
      'startTurn:stale_thread',
    ]);
  } finally {
    await server.stop();
  }
});

test('POST /api/sessions/:id/turns returns 409 when the session already has an active turn', async () => {
  const calls: string[] = [];
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      startTurn: async (sessionId: string) => {
        calls.push(`startTurn:${sessionId}`);
        const error = new Error('Session thread_busy already has an active turn (turn_active).');
        (error as Error & { code?: string }).code = 'turn_conflict';
        (error as Error & { activeTurnId?: string }).activeTurnId = 'turn_active';
        throw error;
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions/thread_busy/turns`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'hi' }),
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      error: 'turn_conflict',
      message: 'Session thread_busy already has an active turn (turn_active).',
      activeTurnId: 'turn_active',
    });
    assert.deepEqual(calls, [
      'startTurn:thread_busy',
    ]);
  } finally {
    await server.stop();
  }
});

test('POST /api/turns/:turnId/steer steers the active single-user turn without interrupting it', async () => {
  const calls: string[] = [];
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      threadIdForTurn: (turnId: string) => {
        calls.push(`lookup:${turnId}`);
        return turnId === 'turn_active' ? 'thread_1' : null;
      },
      steerTurnForThread: async (threadId: string, turnId: string, input: { text: string }) => {
        calls.push(`steer:${threadId}:${turnId}:${input.text}`);
        return { turnId };
      },
      interruptTurn: async (turnId: string) => {
        calls.push(`interrupt:${turnId}`);
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/turns/turn_active/steer`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Continue with this direction' }),
    });

    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { turnId: 'turn_active' });
    assert.deepEqual(calls, [
      'lookup:turn_active',
      'steer:thread_1:turn_active:Continue with this direction',
    ]);
  } finally {
    await server.stop();
  }
});

test('durable steer submissions retry without steering the active turn twice', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-durable-steer-'));
  const calls: string[] = [];
  const activeSession = {
    id: 'thread_1',
    cwd: '/tmp',
    activeTurnId: 'turn_active',
    thread: {
      turns: [{ id: 'turn_active', status: 'in_progress', error: null, items: [] }],
    },
    timeline: [],
  };
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      readSession: async () => activeSession,
      startTurn: async () => {
        calls.push('start');
        return { turnId: 'turn_new' };
      },
      steerTurnForThread: async (
        threadId: string,
        turnId: string,
        input: { text: string },
        clientUserMessageId: string,
      ) => {
        calls.push(`steer:${threadId}:${turnId}:${input.text}:${clientUserMessageId}`);
        return { turnId };
      },
      interruptTurn: async () => {
        calls.push('interrupt');
      },
    } as any,
    config: createConfig({ stateDir }),
  });
  await server.start();
  try {
    const request = () => fetch(`${server.baseUrl}/api/sessions/thread_1/turns`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        submissionId: 'steer:ui_message_1',
        text: 'Continue durably',
      }),
    });
    const first = await request();
    const retried = await request();

    assert.equal(first.status, 202);
    assert.equal(retried.status, 200);
    assert.equal((await first.json() as any).submission.turnId, 'turn_active');
    assert.equal((await retried.json() as any).submission.turnId, 'turn_active');
    assert.deepEqual(calls, [
      'steer:thread_1:turn_active:Continue durably:steer:ui_message_1',
    ]);
  } finally {
    await server.stop();
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('durable existing-session messages steer when the browser active-turn state is stale', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-stale-active-turn-'));
  const calls: string[] = [];
  const activeSession = {
    id: 'thread_1',
    cwd: '/tmp',
    activeTurnId: 'turn_active',
    thread: {
      turns: [{ id: 'turn_active', status: 'in_progress', error: null, items: [] }],
    },
    timeline: [],
  };
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      readSession: async () => activeSession,
      startTurn: async () => {
        calls.push('start');
        return { turnId: 'turn_new' };
      },
      steerTurnForThread: async (
        threadId: string,
        turnId: string,
        input: { text: string },
        clientUserMessageId: string,
      ) => {
        calls.push(`steer:${threadId}:${turnId}:${input.text}:${clientUserMessageId}`);
        return { turnId };
      },
    } as any,
    config: createConfig({ stateDir }),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions/thread_1/turns`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        submissionId: 'ui_message_from_stale_state',
        text: 'Continue even though the browser missed the active turn',
      }),
    });

    assert.equal(response.status, 202);
    assert.equal((await response.json() as any).submission.turnId, 'turn_active');
    assert.deepEqual(calls, [
      'steer:thread_1:turn_active:Continue even though the browser missed the active turn:ui_message_from_stale_state',
    ]);
  } finally {
    await server.stop();
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('POST /api/turns/:turnId/steer returns 409 for a non-steerable turn without interrupting it', async () => {
  const calls: string[] = [];
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      threadIdForTurn: (turnId: string) => {
        calls.push(`lookup:${turnId}`);
        return 'thread_1';
      },
      steerTurnForThread: async (threadId: string, turnId: string) => {
        calls.push(`steer:${threadId}:${turnId}`);
        const error = new Error('Cannot steer a review turn.');
        (error as Error & { code?: string }).code = 'activeTurnNotSteerable';
        throw error;
      },
      interruptTurn: async (turnId: string) => {
        calls.push(`interrupt:${turnId}`);
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/turns/turn_review/steer`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Follow up after review' }),
    });

    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      error: 'active_turn_not_steerable',
      message: 'Cannot steer a review turn.',
    });
    assert.deepEqual(calls, [
      'lookup:turn_review',
      'steer:thread_1:turn_review',
    ]);
  } finally {
    await server.stop();
  }
});

test('POST /api/sessions/:id/turns returns handled slash command results', async () => {
  const helpMessage = [
    '支持的命令：',
    '- `/help`',
    '- `/goal`',
  ].join('\n');
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      startTurn: async (sessionId: string, input: { text: string }) => ({
        type: 'command',
        command: {
          name: input.text === '/help' ? 'help' : 'goal',
          action: input.text === '/help' ? 'show' : 'set',
          message: input.text === '/help'
            ? helpMessage
            : `Goal set from ${sessionId}: ${input.text}`,
          goal: input.text === '/help'
            ? null
            : {
              threadId: sessionId,
              objective: 'ship goal commands',
              status: 'active',
            },
        },
        session: {
          id: sessionId,
          cwd: '/repo',
          title: 'Goal Thread',
          updatedAt: 1,
          preview: input.text,
          firstUserInput: input.text,
          lastUserInput: input.text,
          lastInputAt: 1,
          favorite: false,
          favoriteOrder: null,
          settings: {},
          thread: { threadId: sessionId, cwd: '/repo', title: 'Goal Thread', turns: [] },
          timeline: [
            { id: `command_user_${input.text === '/help' ? 'help' : 'goal'}`, kind: 'message', role: 'user', label: 'You', meta: 'command', text: input.text },
            {
              id: `command_system_${input.text === '/help' ? 'help' : 'goal'}`,
              kind: 'message',
              role: 'system',
              label: input.text === '/help' ? '/help' : '/goal',
              meta: input.text === '/help' ? 'show' : 'set',
              text: input.text === '/help'
                ? helpMessage
                : `Goal set from ${sessionId}: ${input.text}`,
            },
          ],
        },
      }),
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions/thread_goal/turns`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: '/goal ship goal commands' }),
    });
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), {
      type: 'command',
      command: {
        name: 'goal',
        action: 'set',
        message: 'Goal set from thread_goal: /goal ship goal commands',
        goal: {
          threadId: 'thread_goal',
          objective: 'ship goal commands',
          status: 'active',
        },
      },
      session: {
        id: 'thread_goal',
        cwd: '/repo',
        title: 'Goal Thread',
        updatedAt: 1,
        preview: '/goal ship goal commands',
        firstUserInput: '/goal ship goal commands',
        lastUserInput: '/goal ship goal commands',
        lastInputAt: 1,
        favorite: false,
        favoriteOrder: null,
        settings: {},
        thread: { threadId: 'thread_goal', cwd: '/repo', title: 'Goal Thread', turns: [] },
        timeline: [
          { id: 'command_user_goal', kind: 'message', role: 'user', label: 'You', meta: 'command', text: '/goal ship goal commands' },
          {
            id: 'command_system_goal',
            kind: 'message',
            role: 'system',
            label: '/goal',
            meta: 'set',
            text: 'Goal set from thread_goal: /goal ship goal commands',
          },
        ],
      },
    });

    const helpResponse = await fetch(`${server.baseUrl}/api/sessions/thread_goal/turns`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: '/help' }),
    });
    assert.equal(helpResponse.status, 202);
    assert.deepEqual(await helpResponse.json(), {
      type: 'command',
      command: {
        name: 'help',
        action: 'show',
        message: helpMessage,
        goal: null,
      },
      session: {
        id: 'thread_goal',
        cwd: '/repo',
        title: 'Goal Thread',
        updatedAt: 1,
        preview: '/help',
        firstUserInput: '/help',
        lastUserInput: '/help',
        lastInputAt: 1,
        favorite: false,
        favoriteOrder: null,
        settings: {},
        thread: { threadId: 'thread_goal', cwd: '/repo', title: 'Goal Thread', turns: [] },
        timeline: [
          { id: 'command_user_help', kind: 'message', role: 'user', label: 'You', meta: 'command', text: '/help' },
          {
            id: 'command_system_help',
            kind: 'message',
            role: 'system',
            label: '/help',
            meta: 'show',
            text: helpMessage,
          },
        ],
      },
    });
  } finally {
    await server.stop();
  }
});

test('GET /api/sessions/:id returns backend-managed timeline entries', async () => {
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      readSession: async () => ({
        id: 'thread_goal',
        cwd: '/repo',
        title: 'Goal Thread',
        updatedAt: 1,
        preview: '/goal resume',
        firstUserInput: 'Earlier question',
        lastUserInput: '/goal resume',
        lastInputAt: 1,
        favorite: false,
        favoriteOrder: null,
        settings: {},
        thread: { threadId: 'thread_goal', cwd: '/repo', title: 'Goal Thread', turns: [] },
        timeline: [
          { id: 'history_1', kind: 'message', role: 'user', label: 'You', meta: 'history', text: 'Earlier question' },
          { id: 'history_2', kind: 'message', role: 'assistant', label: 'Assistant', meta: 'history', text: 'Earlier answer' },
          { id: 'command_user_1', kind: 'message', role: 'user', label: 'You', meta: 'command', text: '/goal resume' },
          { id: 'command_system_1', kind: 'message', role: 'system', label: '/goal', meta: 'resume', text: 'Goal resumed: ship slash goal support' },
        ],
      }),
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions/thread_goal`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload.session.timeline.map((item: any) => item.text), [
      'Earlier question',
      'Earlier answer',
      '/goal resume',
      'Goal resumed: ship slash goal support',
    ]);
  } finally {
    await server.stop();
  }
});

test('POST /api/sessions/:id/timeline appends authenticated system messages', async () => {
  const calls: Array<{ sessionId: string; entry: any }> = [];
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      readSession: async (sessionId: string) => sessionId === 'thread_goal'
        ? { id: sessionId, thread: { threadId: sessionId, turns: [] }, timeline: [] }
        : null,
      appendSessionTimelineEntry: (sessionId: string, entry: any) => {
        calls.push({ sessionId, entry });
        return {
          id: 'error_turn_1',
          kind: 'message',
          role: 'system',
          label: 'Error',
          meta: 'failed',
          text: entry.text,
          severity: 'error',
        };
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions/thread_goal/timeline`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: 'error_turn_1',
        role: 'system',
        label: 'Error',
        meta: 'failed',
        text: 'Load failed',
        severity: 'error',
      }),
    });

    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), {
      entry: {
        id: 'error_turn_1',
        kind: 'message',
        role: 'system',
        label: 'Error',
        meta: 'failed',
        text: 'Load failed',
        severity: 'error',
      },
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.sessionId, 'thread_goal');
    assert.deepEqual(calls[0]?.entry, {
      id: 'error_turn_1',
      role: 'system',
      label: 'Error',
      meta: 'failed',
      text: 'Load failed',
      severity: 'error',
    });
  } finally {
    await server.stop();
  }
});

test('POST /api/sessions/:id/timeline rejects invalid message payloads', async () => {
  const calls: any[] = [];
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      readSession: async () => ({ id: 'thread_goal', thread: { turns: [] }, timeline: [] }),
      appendSessionTimelineEntry: (...args: any[]) => {
        calls.push(args);
        return null;
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions/thread_goal/timeline`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: 'error_turn_1',
        role: 'assistant',
        text: '',
      }),
    });

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: 'invalid_timeline_entry',
      message: 'A non-empty system message is required.',
    });
    assert.deepEqual(calls, []);
  } finally {
    await server.stop();
  }
});

test('POST /api/sessions/:id/timeline returns 404 for missing sessions', async () => {
  const calls: any[] = [];
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      readSession: async () => null,
      appendSessionTimelineEntry: (...args: any[]) => {
        calls.push(args);
        return null;
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions/missing_thread/timeline`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: 'error_turn_1',
        role: 'system',
        text: 'Load failed',
      }),
    });

    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), {
      error: 'session_not_found',
      message: 'Selected session was not found.',
    });
    assert.deepEqual(calls, []);
  } finally {
    await server.stop();
  }
});

test('POST /api/runtime/reload reloads the runtime for authenticated clients', async () => {
  let reloadCalls = 0;
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async (token) => token === 'cw_token'
        ? { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }
        : null,
      logout: async () => {},
    },
    runtime: {
      ...createRuntimeStub(),
      reloadRuntime: async () => {
        reloadCalls += 1;
        return { mcpServersReloaded: true };
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/runtime/reload`, {
      method: 'POST',
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      mcpServersReloaded: true,
    });
    assert.equal(reloadCalls, 1);
  } finally {
    await server.stop();
  }
});

test('DELETE /api/sessions/:id archives a session', async () => {
  const calls: string[] = [];
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async (token) => token === 'cw_token'
        ? { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }
        : null,
      logout: async () => {},
    },
    runtime: {
      ...createRuntimeStub(),
      archiveSession: async (sessionId: string) => {
        calls.push(sessionId);
        return sessionId === 'thread_1';
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions/thread_1`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.deepEqual(calls, ['thread_1']);
  } finally {
    await server.stop();
  }
});

test('POST /api/sessions/:id/archive archives a session', async () => {
  const calls: string[] = [];
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async (token) => token === 'cw_token'
        ? { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }
        : null,
      logout: async () => {},
    },
    runtime: {
      ...createRuntimeStub(),
      archiveSession: async (sessionId: string) => {
        calls.push(sessionId);
        return sessionId === 'thread_1';
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions/thread_1/archive`, {
      method: 'POST',
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.deepEqual(calls, ['thread_1']);
  } finally {
    await server.stop();
  }
});

test('GET /api/sessions?state=archived lists archived sessions in single-user mode', async () => {
  const calls: Array<{ favorite?: boolean; archived?: boolean }> = [];
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      listSessions: async (options?: { favorite?: boolean; archived?: boolean }) => {
        calls.push(options ?? {});
        return options?.archived === true ? [{ id: 'thread_archived' }] : [{ id: 'thread_active' }];
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions?state=archived`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload.items, [{ id: 'thread_archived' }]);
    assert.equal(payload.nextCursor, null);
    assert.equal(payload.totalCount, 1);
    assert.deepEqual(calls, [{ archived: true }]);
  } finally {
    await server.stop();
  }
});

test('session list API preserves order across output and status changes, including favorites and cursor pages', async () => {
  const sessions = Array.from({ length: 35 }, (_, index) => ({
    id: `thread_order_${String(index).padStart(2, '0')}`,
    listOrderAt: index,
    updatedAt: index,
    lastInputAt: index,
    activityState: 'running',
    favorite: true,
  }));
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      listSessions: async () => sessions,
    } as any,
    config: createConfig(),
  });
  await server.start();
  const headers = { Authorization: 'Bearer cw_token' };
  try {
    const first = await (await fetch(`${server.baseUrl}/api/sessions?favorite=true`, { headers })).json();
    assert.equal(first.items[0].id, 'thread_order_34');
    assert.equal(first.items[0].listOrderAt, 34);
    assert.equal(first.items.length, 30);
    for (const [index, session] of sessions.entries()) {
      session.updatedAt = 10_000 - index;
      session.lastInputAt = session.updatedAt;
      session.activityState = index % 2 ? 'waiting_approval' : 'failed';
    }
    const next = await (await fetch(`${server.baseUrl}/api/sessions?favorite=true&cursor=${encodeURIComponent(first.nextCursor)}`, { headers })).json();
    assert.deepEqual([...first.items, ...next.items].map(item => item.id), [...sessions].reverse().map(item => item.id));
    const refreshed = await (await fetch(`${server.baseUrl}/api/sessions?favorite=true`, { headers })).json();
    assert.deepEqual(refreshed.items.map(item => item.id), first.items.map(item => item.id));
    assert.equal(refreshed.items[1].activityState, 'waiting_approval');
    sessions[0]!.listOrderAt = 100;
    const sent = await (await fetch(`${server.baseUrl}/api/sessions?favorite=true`, { headers })).json();
    assert.equal(sent.items[0].id, 'thread_order_00');
    const parsed = JSON.parse(Buffer.from(first.nextCursor, 'base64url').toString('utf8'));
    const oldCursor = Buffer.from(JSON.stringify({ ...parsed, version: 1, priority: 2, updatedAt: 4 })).toString('base64url');
    const obsolete = await fetch(`${server.baseUrl}/api/sessions?favorite=true&cursor=${oldCursor}`, { headers });
    assert.equal(obsolete.status, 400);
    assert.equal((await obsolete.json()).error, 'invalid_cursor');
  } finally {
    await server.stop();
  }
});

test('single-user project session pages retain counts for the complete workspace', async () => {
  const alpha = Array.from({ length: 40 }, (_, index) => ({
    id: `alpha_${String(index).padStart(2, '0')}`,
    cwd: '/repo/alpha',
    projectName: 'alpha',
    updatedAt: 1_000 - index,
  }));
  const beta = Array.from({ length: 20 }, (_, index) => ({
    id: `beta_${String(index).padStart(2, '0')}`,
    cwd: '/repo/beta',
    projectName: 'beta',
    updatedAt: 500 - index,
  }));
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      listSessions: async () => [...alpha, ...beta],
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions?cwd=${encodeURIComponent('/repo/alpha')}`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(response.status, 200);
    const payload = await response.json();

    assert.equal(payload.items.length, 30);
    assert.equal(typeof payload.nextCursor, 'string');
    assert.equal(payload.totalCount, 60);
    assert.deepEqual(
      payload.projectCounts.map((project: any) => ({
        key: project.projectKey,
        count: project.sessionCount,
      })),
      [
        { key: 'cwd:/repo/alpha', count: 40 },
        { key: 'cwd:/repo/beta', count: 20 },
      ],
    );
  } finally {
    await server.stop();
  }
});

test('single-user session list omits conversation details while direct reads retain them', async () => {
  const runtimeSession = {
    id: 'thread_1',
    cwd: '/repo',
    activityState: 'running',
    thread: {
      turns: [{
        id: 'turn_1',
        status: 'completed',
        error: null,
        items: [{ id: 'item_answer', type: 'message', role: 'assistant', text: 'Detailed answer' }],
      }],
    },
    timeline: [{
      id: 'timeline_1',
      kind: 'message',
      role: 'assistant',
      label: 'Assistant',
      meta: '',
      text: 'Detailed answer',
    }],
  };
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      listSessions: async () => [runtimeSession],
      readSession: async () => ({ ...runtimeSession, goal: null }),
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const listResponse = await fetch(`${server.baseUrl}/api/sessions`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(listResponse.status, 200);
    const listPayload = await listResponse.json();
    assert.equal(listPayload.items[0].id, 'thread_1');
    assert.equal(listPayload.items[0].activityState, 'running');
    assert.equal('goal' in listPayload.items[0], false);
    assert.equal('thread' in listPayload.items[0], false);
    assert.equal('timeline' in listPayload.items[0], false);

    const detailResponse = await fetch(`${server.baseUrl}/api/sessions/thread_1`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(detailResponse.status, 200);
    const detailPayload = await detailResponse.json();
    assert.equal(detailPayload.session.thread.turns[0].items[0].id, 'item_answer');
    assert.equal(detailPayload.session.thread.turns[0].items[0].text, 'Detailed answer');
    assert.equal(detailPayload.session.timeline[0].text, 'Detailed answer');
    assert.equal('goal' in detailPayload.session, true);
    assert.equal(detailPayload.session.goal, null);
  } finally {
    await server.stop();
  }
});

test('PATCH /api/sessions/:id/favorite updates favorite state and order', async () => {
  const calls: Array<{ sessionId: string; favorite: boolean; favoriteOrder?: number | null }> = [];
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async (token) => token === 'cw_token'
        ? { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }
        : null,
      logout: async () => {},
    },
    runtime: {
      ...createRuntimeStub(),
      updateSessionFavorite: async (sessionId: string, favorite: boolean, favoriteOrder?: number | null) => {
        calls.push({ sessionId, favorite, favoriteOrder });
        return sessionId === 'thread_1' ? { id: sessionId, favorite, favoriteOrder } : null;
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions/thread_1/favorite`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ favorite: true, favoriteOrder: 3 }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      session: { id: 'thread_1', favorite: true, favoriteOrder: 3 },
    });
    assert.deepEqual(calls, [{ sessionId: 'thread_1', favorite: true, favoriteOrder: 3 }]);
  } finally {
    await server.stop();
  }
});

test('GET /api/sessions passes the favorite filter to the runtime', async () => {
  const calls: Array<{ favorite?: boolean }> = [];
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async (token) => token === 'cw_token'
        ? { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }
        : null,
      logout: async () => {},
    },
    runtime: {
      ...createRuntimeStub(),
      listSessions: async (options?: { favorite?: boolean }) => {
        calls.push(options ?? {});
        return [{ id: options?.favorite ? 'favorite_thread' : 'thread_1', favorite: options?.favorite === true }];
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const favoritesResponse = await fetch(`${server.baseUrl}/api/sessions?favorite=true`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(favoritesResponse.status, 200);
    assert.equal((await favoritesResponse.json()).items[0].id, 'favorite_thread');

    const allResponse = await fetch(`${server.baseUrl}/api/sessions`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(allResponse.status, 200);
    assert.equal((await allResponse.json()).items[0].id, 'thread_1');
    assert.deepEqual(calls, [{ favorite: true }, {}]);
  } finally {
    await server.stop();
  }
});

test('GET /api/reports lists reports for authenticated clients', async (t) => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-server-reports-'));
  t.after(async () => {
    await fs.rm(stateDir, { recursive: true, force: true });
  });
  const reportPath = path.join(stateDir, 'reports', 'project-a', '2026-05-19', 'summary.md');
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, '# Summary\n', 'utf8');
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: createRuntimeStub() as any,
    config: createConfig({ stateDir }),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/reports`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(response.status, 200);
    const payload = await response.json() as { items: Array<{ id: string; project: string; kind: string }> };
    assert.deepEqual(payload.items.map((report) => ({
      id: report.id,
      project: report.project,
      kind: report.kind,
    })), [
      {
        id: 'project-a/2026-05-19/summary.md',
        project: 'project-a',
        kind: 'markdown',
      },
    ]);
  } finally {
    await server.stop();
  }
});

test('GET /api/reports/:id/content returns report content', async (t) => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-server-reports-'));
  t.after(async () => {
    await fs.rm(stateDir, { recursive: true, force: true });
  });
  const reportPath = path.join(stateDir, 'reports', 'project-a', '2026-05-19', 'audit.html');
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, '<h1>Audit</h1>\n', 'utf8');
  const reportId = 'project-a/2026-05-19/audit.html';
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: createRuntimeStub() as any,
    config: createConfig({ stateDir }),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/reports/${encodeURIComponent(reportId)}/content`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(response.status, 200);
    const payload = await response.json() as { report: { id: string; kind: string }; content: string };
    assert.equal(payload.report.id, reportId);
    assert.equal(payload.report.kind, 'html');
    assert.equal(payload.content, '<h1>Audit</h1>\n');
    const large = '完整报告\n'.repeat(100000);
    await fs.writeFile(reportPath, large);
    const previewResponse = await fetch(`${server.baseUrl}/api/reports/${encodeURIComponent(reportId)}/content`, { headers: { Authorization: 'Bearer cw_token' } });
    const preview = await previewResponse.json();
    assert.equal(preview.previewTruncated, true);
    assert.ok(Buffer.byteLength(preview.content) <= 512 * 1024);
    assert.equal(preview.totalBytes, Buffer.byteLength(large));
    const downloadUrl = `${server.baseUrl}/api/reports/${encodeURIComponent(reportId)}/download`;
    assert.equal((await fetch(downloadUrl)).status, 401);
    const download = await fetch(downloadUrl, { headers: { Authorization: 'Bearer cw_token' } });
    assert.equal(download.status, 200);
    assert.match(download.headers.get('content-disposition')!, /^attachment/u);
    assert.equal(await download.text(), large);
  } finally {
    await server.stop();
  }
});

test('legacy report compatibility rejects favorite mutations', async (t) => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-server-reports-'));
  t.after(async () => {
    await fs.rm(stateDir, { recursive: true, force: true });
  });
  const reportPath = path.join(stateDir, 'reports', 'project-a', '2026-05-19', 'summary.md');
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, '# Summary\n', 'utf8');
  const reportId = 'project-a/2026-05-19/summary.md';
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: createRuntimeStub() as any,
    config: createConfig({ stateDir }),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/reports/${encodeURIComponent(reportId)}/favorite`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ favorite: true }),
    });
    assert.equal(response.status, 404);
    await assert.rejects(fs.access(path.join(stateDir, 'report-index.json')), /ENOENT/u);
  } finally {
    await server.stop();
  }
});

test('POST /api/reports/resolve accepts report-root absolute paths and rejects outside paths', async (t) => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-server-reports-'));
  t.after(async () => {
    await fs.rm(stateDir, { recursive: true, force: true });
  });
  const reportPath = path.join(stateDir, 'reports', 'project-a', '2026-05-19', 'summary.md');
  const outsidePath = path.join(stateDir, 'outside.md');
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, '# Summary\n', 'utf8');
  await fs.writeFile(outsidePath, '# Outside\n', 'utf8');
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: createRuntimeStub() as any,
    config: createConfig({ stateDir }),
  });
  await server.start();
  try {
    const resolved = await fetch(`${server.baseUrl}/api/reports/resolve`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: reportPath }),
    });
    assert.equal(resolved.status, 200);
    assert.equal(((await resolved.json()) as { report: { id: string } }).report.id, 'project-a/2026-05-19/summary.md');

    const rejected = await fetch(`${server.baseUrl}/api/reports/resolve`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cw_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: outsidePath }),
    });
    assert.equal(rejected.status, 400);
    assert.deepEqual(await rejected.json(), {
      error: 'invalid_report_path',
      message: 'Report path is outside the reports directory.',
    });
  } finally {
    await server.stop();
  }
});

test('GET /api/sessions/:id/status returns lightweight metadata and an active-turn snapshot', async () => {
  const bus = new CodexWebEventBus({ epoch: 'epoch_status' });
  bus.append('turn_status', {
    id: 'evt_status_started',
    type: 'turn.started',
    turnId: 'turn_status',
    threadId: 'thread_status',
  });
  bus.append('turn_status', {
    id: 'evt_status_delta',
    type: 'assistant.delta',
    turnId: 'turn_status',
    threadId: 'thread_status',
    itemId: 'item_status',
    eventType: 'delta',
    text: 'Current answer',
    delta: 'Current answer',
    phase: 'final_answer',
  });
  let fullSessionReads = 0;
  let statusReads = 0, snapshotReads = 0;
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      eventBus: bus,
      readSession: async () => {
        fullSessionReads += 1;
        return null;
      },
      readSessionStatus: async () => {
        statusReads += 1;
        return {
          id: 'thread_status',
          cwd: '/workspace',
          projectName: 'workspace',
          title: 'Status thread',
          updatedAt: 10,
          preview: 'Preview',
          firstUserInput: 'Preview',
          lastUserInput: 'Preview',
          lastInputAt: 10,
          favorite: false,
          favoriteOrder: null,
          activeTurnId: 'turn_status',
          activityState: 'running',
          settings: {},
          thread: { threadId: 'thread_status', turns: [] },
          timeline: [],
        };
      },
      getTurnEventReplay: (turnId: string, after?: string | number | null, epoch?: string | null) => (
        bus.replay(turnId, after, epoch)
      ),
      getTurnEventSnapshot: (turnId: string) => { snapshotReads++; return bus.snapshot(turnId); },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/sessions/thread_status/status`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(response.status, 200);
    const payload = await response.json() as any;
    assert.equal(statusReads, 1);
    assert.equal(fullSessionReads, 0);
    assert.equal(payload.session.activeTurnId, 'turn_status');
    assert.equal('goal' in payload.session, false);
    assert.equal(payload.session.thread, undefined);
    assert.equal(payload.turnSnapshot.epoch, 'epoch_status');
    const snapshotsBefore = snapshotReads;
    const lightweight = await (await fetch(`${server.baseUrl}/api/sessions/thread_status/status`, {
      headers: { Authorization: 'Bearer cw_token', 'X-Codex-Include-Turn-Snapshot': 'false' },
    })).json() as any;
    assert.equal(Object.hasOwn(lightweight, 'turnSnapshot'), false);
    assert.deepEqual(lightweight.session, payload.session);
    assert.equal(snapshotReads, snapshotsBefore, 'opting out must avoid constructing a snapshot');

    assert.equal(payload.turnSnapshot.complete, true);
    assert.deepEqual(payload.turnSnapshot.events.map((event: any) => event.id), [
      'evt_status_started',
      'evt_status_delta',
    ]);
    assert.equal(payload.turnSnapshot.events[1].text, 'Current answer');
  } finally {
    await server.stop();
  }
});

test('GET /api/sessions/:id/timeline pages backward from the latest entries', async () => {
  const bus = new CodexWebEventBus({ epoch: 'epoch_timeline' });
  bus.append('turn_timeline', {
    id: 'evt_timeline_started',
    type: 'turn.started',
    turnId: 'turn_timeline',
    threadId: 'thread_timeline',
  });
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      eventBus: bus,
      readSession: async () => ({
        id: 'thread_timeline',
        activeTurnId: 'turn_timeline',
        activityState: 'running',
        thread: { threadId: 'thread_timeline', turns: [] },
        timeline: [
          { id: 'one', kind: 'message', role: 'user', label: 'You', meta: 'history', text: 'One' },
          {
            id: 'two',
            kind: 'message',
            role: 'assistant',
            label: 'Assistant',
            meta: 'final',
            text: 'Two',
            turnId: 'turn_timeline',
            itemId: 'item_two',
            projectionKey: 'turn_timeline\u0000item_two',
            phase: 'final_answer',
            lifecycle: 'completed',
            raw: { secret: true },
          },
          { id: 'three', kind: 'message', role: 'user', label: 'You', meta: 'history', text: 'Three' },
        ],
      }),
      getTurnEventReplay: (turnId: string, after?: string | number | null, epoch?: string | null) => (
        bus.replay(turnId, after, epoch)
      ),
      getTurnEventSnapshot: (turnId: string) => bus.snapshot(turnId),
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const latest = await fetch(`${server.baseUrl}/api/sessions/thread_timeline/timeline?limit=2`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(latest.status, 200);
    const latestPayload = await latest.json() as any;
    assert.deepEqual(latestPayload.items.map((item: any) => item.id), ['two', 'three']);
    assert.equal(latestPayload.nextBefore, '1');
    assert.equal(latestPayload.hasMore, true);
    assert.equal(latestPayload.session.activeTurnId, 'turn_timeline');
    assert.equal(latestPayload.session.thread, undefined);
    assert.equal(latestPayload.turnSnapshot.turnId, 'turn_timeline');
    assert.equal(latestPayload.turnSnapshot.epoch, 'epoch_timeline');
    assert.deepEqual(latestPayload.items[0], {
      id: 'two',
      kind: 'message',
      role: 'assistant',
      label: 'Assistant',
      meta: 'final',
      text: 'Two',
      turnId: 'turn_timeline',
      itemId: 'item_two',
      projectionKey: 'turn_timeline\u0000item_two',
      phase: 'final_answer',
      lifecycle: 'completed',
    });
    assert.equal('raw' in latestPayload.items[0], false);

    const snapshotOmitted = await fetch(`${server.baseUrl}/api/sessions/thread_timeline/timeline?limit=2`, {
      headers: {
        Authorization: 'Bearer cw_token',
        'X-Codex-Include-Turn-Snapshot': 'false',
      },
    });
    const snapshotOmittedPayload = await snapshotOmitted.json() as any;
    assert.equal(snapshotOmitted.status, 200);
    assert.equal('turnSnapshot' in snapshotOmittedPayload, false);

    const older = await fetch(`${server.baseUrl}/api/sessions/thread_timeline/timeline?limit=2&before=1`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    const olderPayload = await older.json() as any;
    assert.deepEqual(olderPayload.items.map((item: any) => item.id), ['one']);
    assert.equal(olderPayload.nextBefore, null);
    assert.equal('turnSnapshot' in olderPayload, false);
    const anchored = await fetch(`${server.baseUrl}/api/sessions/thread_timeline/timeline?limit=1&anchor=assistant_turn_timeline_final`, { headers: { Authorization: 'Bearer cw_token' } });
    const anchorPage = await anchored.json() as any;
    assert.deepEqual(anchorPage.items.map((item: any) => item.id), ['two']);
    assert.equal(anchorPage.hasNewer, true); assert.equal(anchorPage.anchorFound, true);
    assert.equal('turnSnapshot' in anchorPage, false);
    const newer = await fetch(`${server.baseUrl}/api/sessions/thread_timeline/timeline?limit=1&after=${anchorPage.nextAfter}`, { headers: { Authorization: 'Bearer cw_token' } });
    const newerPage = await newer.json() as any;
    assert.deepEqual(newerPage.items.map((item: any) => item.id), ['three']);
    assert.equal(newerPage.hasNewer, false);

  } finally {
    await server.stop();
  }
});

test('fresh SSE subscriptions use a compact snapshot and cursor replay sends delta-only frames', async () => {
  const bus = new CodexWebEventBus({ epoch: 'epoch_compact' });
  bus.append('turn_compact', {
    id: 'evt_compact_started',
    type: 'turn.started',
    turnId: 'turn_compact',
    threadId: 'thread_compact',
  });
  const firstDelta = bus.append('turn_compact', {
    id: 'evt_compact_1',
    type: 'assistant.delta',
    turnId: 'turn_compact',
    threadId: 'thread_compact',
    itemId: 'item_compact',
    eventType: 'delta',
    text: 'Hello',
    delta: 'Hello',
    phase: 'final_answer',
  });
  bus.append('turn_compact', {
    id: 'evt_compact_2',
    type: 'assistant.delta',
    turnId: 'turn_compact',
    threadId: 'thread_compact',
    itemId: 'item_compact',
    eventType: 'delta',
    text: 'Hello world',
    delta: ' world',
    phase: 'final_answer',
  });
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      eventBus: bus,
      getTurnEvents: (turnId: string, after?: string | number | null) => bus.list(turnId, after),
      getTurnEventReplay: (turnId: string, after?: string | number | null, epoch?: string | null) => (
        bus.replay(turnId, after, epoch)
      ),
      getTurnEventSnapshot: (turnId: string) => bus.snapshot(turnId),
      subscribeToTurn: (turnId: string, listener: any) => bus.subscribe(turnId, listener),
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const fresh = await fetch(`${server.baseUrl}/api/turns/turn_compact/events`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(fresh.headers.get('x-codex-event-reset'), 'true');
    const freshReader = fresh.body?.getReader();
    assert.ok(freshReader);
    const freshChunk = await freshReader!.read();
    const freshText = new TextDecoder().decode(freshChunk.value);
    assert.match(freshText, /initial_snapshot/u);
    assert.match(freshText, /Hello world/u);
    assert.doesNotMatch(freshText, /evt_compact_1/u);
    await freshReader!.cancel();

    const replay = await fetch(
      `${server.baseUrl}/api/turns/turn_compact/events?after=${firstDelta.sequence}&epoch=epoch_compact`,
      { headers: { Authorization: 'Bearer cw_token' } },
    );
    assert.equal(replay.headers.get('x-codex-event-reset'), 'false');
    const replayReader = replay.body?.getReader();
    assert.ok(replayReader);
    let replayText = '';
    for (let index = 0; index < 3 && !replayText.includes('evt_compact_2'); index += 1) {
      const chunk = await replayReader!.read();
      replayText += new TextDecoder().decode(chunk.value);
    }
    assert.match(replayText, /"delta":" world"/u);
    assert.doesNotMatch(replayText, /"text":"Hello world"/u);
    await replayReader!.cancel();
  } finally {
    await server.stop();
  }
});

test('SSE route accepts bearer auth and streams events', async () => {
  let unsubscribeCalled = false;
  let resolveUnsubscribed: (() => void) | null = null;
  const unsubscribed = new Promise<void>((resolve) => {
    resolveUnsubscribed = resolve;
  });
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async (token) => token === 'cw_token'
        ? { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }
        : null,
      logout: async () => {},
    },
    runtime: {
      ...createRuntimeStub(),
      getTurnEvents: () => [
        {
          sequence: 1,
          event: {
            id: 'evt_1',
            type: 'turn.started',
            turnId: 'turn_1',
            threadId: 'thread_1',
          },
        },
      ],
      subscribeToTurn: () => () => {
        unsubscribeCalled = true;
        resolveUnsubscribed?.();
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/turns/turn_1/events`, {
      headers: {
        Authorization: 'Bearer cw_token',
        'Accept-Encoding': 'br',
      },
    });
    assert.equal(response.status, 200);
    assertSecurityHeaders(response);
    assert.match(response.headers.get('cache-control') ?? '', /no-transform/u);
    assert.equal(response.headers.get('x-accel-buffering'), 'no');
    assert.equal(response.headers.get('x-codex-event-reset'), 'false');
    assert.equal(response.headers.get('content-encoding'), null);
    const reader = response.body?.getReader();
    assert.ok(reader);
    let text = '';
    for (let index = 0; index < 4 && !text.includes('turn.started'); index += 1) {
      const chunk = await reader!.read();
      text += new TextDecoder().decode(chunk.value);
    }
    assert.match(text, /stream\.ready/u);
    assert.match(text, /turn.started/);
    assert.doesNotMatch(text, /threadId|thread_1|raw/u);
    await reader!.cancel();
    await Promise.race([
      unsubscribed,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('unsubscribe not called')), 1_000)),
    ]);
    assert.equal(unsubscribeCalled, true);
  } finally {
    await server.stop();
  }
});

test('SSE reset advertises its epoch and includes a projection snapshot after history truncation', async () => {
  const bus = new CodexWebEventBus({ maxEventsPerTurn: 2, epoch: 'epoch_current' });
  bus.append('turn_snapshot', {
    id: 'evt_started',
    type: 'turn.started',
    turnId: 'turn_snapshot',
    threadId: 'thread_1',
  });
  bus.append('turn_snapshot', {
    id: 'evt_early',
    type: 'assistant.delta',
    turnId: 'turn_snapshot',
    threadId: 'thread_1',
    itemId: 'item_early',
    eventType: 'completed',
    text: 'Early commentary',
    delta: 'Early commentary',
    phase: 'commentary',
  });
  bus.append('turn_snapshot', {
    id: 'evt_late_1',
    type: 'assistant.delta',
    turnId: 'turn_snapshot',
    threadId: 'thread_1',
    itemId: 'item_late',
    eventType: 'delta',
    text: 'Late',
    delta: 'Late',
    phase: 'commentary',
  });
  bus.append('turn_snapshot', {
    id: 'evt_late_2',
    type: 'assistant.delta',
    turnId: 'turn_snapshot',
    threadId: 'thread_1',
    itemId: 'item_late',
    eventType: 'completed',
    text: 'Late complete',
    delta: ' complete',
    phase: 'commentary',
  });
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      eventBus: bus,
      getTurnEvents: (turnId: string, after?: string | number | null) => bus.list(turnId, after),
      getTurnEventReplay: (turnId: string, after?: string | number | null, epoch?: string | null) => (
        bus.replay(turnId, after, epoch)
      ),
      getTurnEventSnapshot: (turnId: string) => bus.snapshot(turnId),
      subscribeToTurn: (turnId: string, listener: any) => bus.subscribe(turnId, listener),
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(
      `${server.baseUrl}/api/turns/turn_snapshot/events?after=1&epoch=epoch_previous`,
      { headers: { Authorization: 'Bearer cw_token' } },
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-codex-event-epoch'), 'epoch_current');
    assert.equal(response.headers.get('x-codex-event-reset'), 'true');
    const reader = response.body?.getReader();
    assert.ok(reader);
    let text = '';
    for (let index = 0; index < 4 && !text.includes('Late complete'); index += 1) {
      const chunk = await reader!.read();
      text += new TextDecoder().decode(chunk.value);
    }
    assert.match(text, /stream\.reset/u);
    assert.match(text, /epoch_mismatch/u);
    assert.match(text, /"snapshot":\{"events":/u);
    assert.match(text, /"complete":false/u);
    assert.match(text, /Early commentary/u);
    assert.match(text, /Late complete/u);
    await reader!.cancel();

    const completeResponse = await fetch(
      `${server.baseUrl}/api/turns/turn_snapshot/events?after=0&epoch=epoch_current`,
      { headers: { Authorization: 'Bearer cw_token' } },
    );
    assert.equal(completeResponse.headers.get('x-codex-event-reset'), 'true');
    const completeReader = completeResponse.body?.getReader();
    assert.ok(completeReader);
    let completeText = '';
    for (let index = 0; index < 4 && !completeText.includes('"complete":true'); index += 1) {
      const chunk = await completeReader!.read();
      completeText += new TextDecoder().decode(chunk.value);
    }
    assert.match(completeText, /cursor_expired/u);
    assert.match(completeText, /"complete":true/u);
    await completeReader!.cancel();
  } finally {
    await server.stop();
  }
});

test('SSE subscribes before replay and suppresses replay-live duplicate sequences', async () => {
  const calls: string[] = [];
  const entry = {
    sequence: 7,
    event: {
      id: 'evt_race',
      type: 'turn.started' as const,
      turnId: 'turn_race',
      threadId: 'thread_1',
    },
  };
  let listener: ((value: typeof entry) => void) | null = null;
  const server = createCodexWebServer({
    auth: createAcceptingAuth(),
    runtime: {
      ...createRuntimeStub(),
      subscribeToTurn: (_turnId: string, value: (event: typeof entry) => void) => {
        calls.push('subscribe');
        listener = value;
        return () => {};
      },
      getTurnEventReplay: () => {
        calls.push('replay');
        listener?.(entry);
        return {
          epoch: 'epoch_race',
          reset: false,
          resetReason: null,
          retainedFrom: 7,
          retainedFloor: 0,
          latestSequence: 7,
          events: [entry],
        };
      },
    } as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/turns/turn_race/events`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    const reader = response.body?.getReader();
    assert.ok(reader);
    let text = '';
    for (let index = 0; index < 4 && !text.includes('evt_race'); index += 1) {
      const chunk = await reader!.read();
      text += new TextDecoder().decode(chunk.value);
    }
    assert.deepEqual(calls, ['subscribe', 'replay']);
    assert.equal(text.match(/"id":"evt_race"/gu)?.length, 1);
    await reader!.cancel();
  } finally {
    await server.stop();
  }
});

test('server stop closes live SSE streams promptly', async () => {
  let unsubscribeCalled = false;
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async (token) => token === 'cw_token'
        ? { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }
        : null,
      logout: async () => {},
    },
    runtime: {
      ...createRuntimeStub(),
      getTurnEvents: () => [
        {
          sequence: 1,
          event: {
            id: 'evt_1',
            type: 'turn.started',
            turnId: 'turn_1',
            threadId: 'thread_1',
          },
        },
      ],
      subscribeToTurn: () => () => {
        unsubscribeCalled = true;
      },
    } as any,
    config: createConfig(),
  });
  let stopPromise: Promise<void> | null = null;
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/turns/turn_1/events`, {
      headers: { Authorization: 'Bearer cw_token' },
    });
    assert.equal(response.status, 200);
    const reader = response.body?.getReader();
    assert.ok(reader);
    const firstChunk = await reader!.read();
    assert.equal(firstChunk.done, false);

    stopPromise = server.stop();
    await Promise.race([
      stopPromise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('server.stop() did not resolve')), 1_000)),
    ]);
    assert.equal(unsubscribeCalled, true);

    const finalChunk = await reader!.read().catch(() => ({ done: true, value: undefined }));
    assert.equal(finalChunk.done, true);
  } finally {
    if (stopPromise) {
      await stopPromise.catch(() => {});
    } else {
      await server.stop();
    }
  }
});

test('server stop stops the runtime client', async () => {
  let runtimeStopped = false;
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async (token) => token === 'cw_token'
        ? { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }
        : null,
      logout: async () => {},
    },
    runtime: {
      ...createRuntimeStub(),
      stop: async () => {
        runtimeStopped = true;
      },
    } as any,
    config: createConfig(),
  });
  await server.start();

  await server.stop();

  assert.equal(runtimeStopped, true);
});

test('SSE route rejects query token without bearer auth', async () => {
  const server = createCodexWebServer({
    auth: {
      isConfigured: async () => true,
      login: async () => ({ token: 'cw_token', session: { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }, configuredNow: false }),
      verifyToken: async (token) => token === 'cw_token'
        ? { id: 's1', deviceName: 'phone', createdAt: '', lastSeenAt: '' }
        : null,
      logout: async () => {},
    },
    runtime: createRuntimeStub() as any,
    config: createConfig(),
  });
  await server.start();
  try {
    const response = await fetch(`${server.baseUrl}/api/turns/turn_1/events?token=cw_token`);
    assert.equal(response.status, 401);
  } finally {
    await server.stop();
  }
});

test('device APIs revoke only affected private streams and expose no token hashes', async (t) => {
  const { AuthStore } = await import('../src/auth_store.js');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-devices-'));
  const auth = new AuthStore({ authPath: path.join(dir, 'auth.json') });
  await auth.setPassword('password-one');
  const first = await auth.login({ password: 'password-one', deviceName: 'Phone' });
  const second = await auth.login({ password: 'password-one', deviceName: 'Desktop' });
  const bus = new CodexWebEventBus({ epoch: 'devices' });
  let listeners = 0;
  const server = createCodexWebServer({ auth, config: createConfig({ stateDir: dir }), runtime: {
    ...createRuntimeStub(), eventBus: bus, getTurnEvents: (id: string) => bus.list(id),
    subscribeToTurn: (id: string, listener: any) => {
      listeners++; const unsubscribe = bus.subscribe(id, listener);
      return () => { listeners--; unsubscribe(); };
    },
  } as any });
  await server.start();
  t.after(async () => { await server.stop(); await fs.rm(dir, { recursive: true, force: true }); });
  const streamA = await fetch(`${server.baseUrl}/api/turns/turn_1/events`, { headers: { Authorization: `Bearer ${first.token}` } });
  const streamB = await fetch(`${server.baseUrl}/api/turns/turn_1/events`, { headers: { Authorization: `Bearer ${second.token}` } });
  const a = streamA.body!.getReader(); const b = streamB.body!.getReader();
  await a.read(); await b.read();
  assert.equal(listeners, 2);
  const headers = { Authorization: `Bearer ${first.token}` };
  const listed = await (await fetch(`${server.baseUrl}/api/auth/sessions`, { headers })).json();
  assert.equal(listed.sessions.length, 2);
  assert.equal(listed.sessions.filter((session: any) => session.current).length, 1);
  assert.equal(JSON.stringify(listed).includes('tokenHash'), false);
  const revoke = await fetch(`${server.baseUrl}/api/auth/sessions/${second.session.id}`, { method: 'DELETE', headers });
  assert.equal(revoke.status, 200); await revoke.arrayBuffer();
  assert.equal(listeners, 1);
  assert.equal((await b.read()).done, true);
  const logout = await fetch(`${server.baseUrl}/api/auth/logout`, { method: 'POST', headers });
  assert.equal(logout.status, 200); await logout.arrayBuffer();
  assert.equal(listeners, 0);
  assert.equal((await a.read()).done, true);
});

test('server stop bounds drain of an incomplete HTTP request', async () => {
  const { connect } = await import('node:net');
  const server = createCodexWebServer({ auth: createAcceptingAuth(), runtime: createRuntimeStub() as any, config: createConfig() });
  await server.start();
  const url = new URL(server.baseUrl);
  const socket = connect(Number(url.port), url.hostname);
  await new Promise<void>(resolve => socket.once('connect', resolve));
  socket.write('POST /api/auth/login HTTP/1.1\r\nHost: localhost\r\nContent-Length: 100000\r\n\r\n{');
  await new Promise(resolve => setTimeout(resolve, 20));
  const started = Date.now();
  await server.stop();
  assert.ok(Date.now() - started < 1600);
  socket.destroy();
});

test('session rename authenticates, validates names and returns only the successful lightweight summary', async () => {
  const calls: unknown[] = [];
  const runtime = {
    ...createRuntimeStub(),
    isSessionArchived: async (id: string) => id === 'archived',
    renameSession: async (id: string, name: string) => {
      calls.push([id, name]);
      if (id === 'missing') return null;
      if (id === 'offline') throw new Error('provider unreachable');
      return { id, title: name, activeTurnId: 'running', updatedAt: 7, settings: {}, thread: { turns: [] }, timeline: [] };
    },
  };
  const server = createCodexWebServer({ auth: createAcceptingAuth(), runtime: runtime as any, config: createConfig() });
  await server.start();
  const rename = (id: string, name: unknown, token = 'cw_token') => fetch(`${server.baseUrl}/api/sessions/${id}/name`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
  });
  try {
    assert.equal((await rename('thread_1', 'Name', '')).status, 401);
    for (const name of [null, 4, '', '  ', 'x'.repeat(121), 'line\nbreak', '\tname', 'name\u007f', 'name\u2028line']) {
      assert.equal((await rename('thread_1', name)).status, 400);
    }
    assert.equal((await rename('archived', 'Name')).status, 409);
    assert.equal(calls.length, 0);
    const saved = await rename('thread_1', ` ${'名'.repeat(120)} `);
    assert.equal(saved.status, 200);
    const { session } = await saved.json();
    assert.equal(session.title, '名'.repeat(120));
    assert.equal(session.activeTurnId, 'running');
    assert.equal(session.updatedAt, 7);
    assert.equal(session.thread, undefined);
    assert.equal(session.timeline, undefined);
    assert.equal((await rename('missing', 'Name')).status, 404);
    assert.equal((await rename('offline', 'Name')).status, 502);
  } finally { await server.stop(); }
});
