import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { CodexWebPrincipal } from '../src/access_control.js';
import { FileIdentityStore } from '../src/identity_store.js';
import { createCodexWebServer } from '../src/server.js';
import {
  FileSessionFileStore,
  SessionFileBusyError,
  SessionFileTooLargeError,
  type CodexWebSessionFileContent,
  type CodexWebSessionFileScope,
} from '../src/session_file_store.js';

function createConfig(stateDir: string, defaultCwd: string) {
  return {
    host: '127.0.0.1',
    port: 0,
    defaultCwd,
    codexBin: 'codex',
    stateDir,
    authPath: path.join(stateDir, 'auth.json'),
    reportsDir: path.join(stateDir, 'reports'),
    reportIndexPath: path.join(stateDir, 'report-index.json'),
    envPath: path.join(stateDir, 'service.env'),
    debug: false,
    publicSharesEnabled: false,
    publicShareTtlSeconds: 86_400,
    managedStorageMaxBytes: 2 * 1024 * 1024 * 1024,
    projectUploadMaxBytes: 512 * 1024 * 1024,
    uploadTtlSeconds: 7 * 86_400,
    turnAttachmentTtlSeconds: 30 * 86_400,
    reportTtlSeconds: 365 * 86_400,
    runtimeContextTtlSeconds: 30 * 86_400,
    timelineMaxEntriesPerSession: 500,
    timelineMaxBytes: 16 * 1024 * 1024,
  };
}

function runtimeForProjects(
  projectsByThread: Record<string, string>,
  timelinesByThread: Record<string, Array<Record<string, unknown>>> = {},
) {
  return {
    listModels: async () => [],
    readUsage: async () => null,
    listSessions: async () => [],
    createSession: async () => ({ id: 'unused' }),
    readSession: async (threadId: string) => {
      const cwd = projectsByThread[threadId];
      return cwd
        ? {
            id: threadId,
            cwd,
            projectName: path.basename(cwd),
            settings: {},
            thread: { turns: [] },
            timeline: timelinesByThread[threadId] ?? [],
          }
        : null;
    },
    archiveSession: async () => true,
    updateSessionFavorite: async () => null,
    updateSessionSettings: async () => null,
    reloadRuntime: async () => ({ mcpServersReloaded: true }),
    startTurn: async () => ({ turnId: 'turn_1' }),
    interruptTurn: async () => {},
    resolveApproval: async () => {},
    getTurnEvents: () => [],
    subscribeToTurn: () => () => {},
  };
}

function singleUserAuth() {
  return {
    isConfigured: async () => true,
    login: async () => {
      throw new Error('unused');
    },
    verifyToken: async (token: string | null | undefined) => token === 'local-token'
      ? { id: 'auth_local', deviceName: 'test', createdAt: '', lastSeenAt: '' }
      : null,
    logout: async () => {},
  };
}

function multiUserAuth(principals: Record<string, CodexWebPrincipal>) {
  return {
    isConfigured: async () => true,
    login: async () => {
      throw new Error('unused');
    },
    verifyToken: async (token: string | null | undefined) => {
      const principal = token ? principals[token] : null;
      return principal
        ? { id: `auth_${principal.userId}`, deviceName: 'test', createdAt: '', lastSeenAt: '', principal }
        : null;
    },
    logout: async () => {},
  };
}

async function resolveFile(baseUrl: string, sessionId: string, inputPath: string, token = 'local-token') {
  return fetch(`${baseUrl}/api/sessions/${encodeURIComponent(sessionId)}/files/resolve`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ path: inputPath }),
  });
}

class PausingSessionFileStore extends FileSessionFileStore {
  private nextGate: {
    ready: () => void;
    resume: Promise<void>;
    done: () => void;
  } | null = null;

  pauseNextRead(): { ready: Promise<void>; resume: () => void; done: Promise<void> } {
    let markReady = () => {};
    let resume = () => {};
    let markDone = () => {};
    const ready = new Promise<void>((resolve) => {
      markReady = resolve;
    });
    const resumePromise = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const done = new Promise<void>((resolve) => {
      markDone = resolve;
    });
    this.nextGate = { ready: markReady, resume: resumePromise, done: markDone };
    return { ready, resume, done };
  }

  override async openContent(
    scope: CodexWebSessionFileScope,
    fileId: string,
  ): Promise<CodexWebSessionFileContent> {
    const content = await super.openContent(scope, fileId);
    const gate = this.nextGate;
    this.nextGate = null;
    if (gate) {
      gate.ready();
      await gate.resume;
      gate.done();
    }
    return content;
  }
}

test('session file store bounds in-flight content buffers until callers release them', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-session-file-capacity-'));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });
  const projectRoot = path.join(root, 'project');
  await fs.mkdir(projectRoot, { recursive: true });
  const paths = Array.from({ length: 5 }, (_value, index) => `file-${index}.md`);
  await Promise.all(paths.map((filePath, index) => (
    fs.writeFile(path.join(projectRoot, filePath), `# File ${index}\n`)
  )));
  const store = new FileSessionFileStore();
  const scope = {
    principalId: 'local-admin',
    sessionId: 'thread_capacity',
    projectRoot,
    projectStorageKey: 'project_capacity',
    attachmentSessionIds: [],
    legacyReportKeys: [],
    stateDir: path.join(root, 'state'),
    reportsDir: path.join(root, 'state', 'reports'),
  };
  const files = await Promise.all(paths.map((filePath) => store.resolveFile(scope, filePath)));
  const held = await Promise.all(files.slice(0, 4).map((file) => store.readFile(scope, file.id)));
  try {
    await assert.rejects(
      () => store.readFile(scope, files[4]!.id),
      SessionFileBusyError,
    );
    held[0]!.release();
    const resumed = await store.readFile(scope, files[4]!.id);
    try {
      assert.equal(resumed.data.toString('utf8'), '# File 4\n');
    } finally {
      resumed.release();
    }
  } finally {
    for (const content of held) {
      content.release();
    }
  }
});

test('aborted content responses release reserved file capacity', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-session-file-abort-'));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });
  const stateDir = path.join(root, 'state');
  const projectRoot = path.join(root, 'project');
  await fs.mkdir(projectRoot, { recursive: true });
  await fs.writeFile(path.join(projectRoot, 'preview.md'), '# Preview\n');
  const sessionFileStore = new PausingSessionFileStore();
  const server = createCodexWebServer({
    auth: singleUserAuth(),
    runtime: runtimeForProjects({ thread_abort: projectRoot }) as any,
    config: createConfig(stateDir, projectRoot),
    sessionFileStore,
  });
  await server.start();
  t.after(async () => {
    await server.stop();
  });

  const resolved = await resolveFile(server.baseUrl, 'thread_abort', 'preview.md');
  assert.equal(resolved.status, 200);
  const file = (await resolved.json() as any).file;
  for (let index = 0; index < 4; index += 1) {
    const gate = sessionFileStore.pauseNextRead();
    const controller = new AbortController();
    const pending = fetch(`${server.baseUrl}${file.contentUrl}`, {
      headers: { Authorization: 'Bearer local-token' },
      signal: controller.signal,
    });
    await gate.ready;
    controller.abort();
    await assert.rejects(pending, /abort/iu);
    gate.resume();
    await gate.done;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }

  const recovered = await fetch(`${server.baseUrl}${file.contentUrl}`, {
    headers: { Authorization: 'Bearer local-token' },
  });
  assert.equal(recovered.status, 200);
  assert.equal(await recovered.text(), '# Preview\n');
});

test('single-user session files safely render project files, uploads, attachments, and matching legacy reports', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-session-files-'));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });
  const stateDir = path.join(root, 'state');
  const projectDir = path.join(root, 'project-alpha');
  const outsideDir = path.join(root, 'outside');
  await Promise.all([
    fs.mkdir(path.join(projectDir, 'docs'), { recursive: true }),
    fs.mkdir(outsideDir, { recursive: true }),
  ]);
  await fs.writeFile(path.join(projectDir, 'docs', 'readme.md'), '# Session file\n');
  await fs.writeFile(path.join(projectDir, 'preview.html'), '<h1>Preview</h1>\n');
  await fs.writeFile(path.join(projectDir, 'document.pdf'), Buffer.from('%PDF-1.7\n'));
  await fs.writeFile(path.join(projectDir, 'pixel.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  await fs.writeFile(path.join(projectDir, 'archive.bin'), Buffer.from([0x00, 0x01, 0x02]));
  await fs.writeFile(path.join(outsideDir, 'secret.md'), '# Secret\n');
  await fs.symlink(path.join(outsideDir, 'secret.md'), path.join(projectDir, 'linked-secret.md'));

  const projectUpload = path.join(projectDir, 'uploads', 'local-admin', 'att_abc123-photo.png');
  const projectKey = `cwd-${crypto.createHash('sha256').update(projectDir).digest('hex').slice(0, 16)}`;
  const stateUpload = path.join(
    stateDir,
    'uploads',
    'projects',
    projectKey,
    'local-admin',
    'att_def456-notes.md',
  );
  const turnAttachment = path.join(
    stateDir,
    'turn-attachments',
    'local-admin',
    'thread_1',
    '01234567-89ab-cdef-0123-456789abcdef-history.md',
  );
  const legacyReport = path.join(stateDir, 'reports', 'project-alpha', 'old.md');
  const otherReport = path.join(stateDir, 'reports', 'project-beta', 'other.md');
  await Promise.all([
    fs.mkdir(path.dirname(projectUpload), { recursive: true }),
    fs.mkdir(path.dirname(stateUpload), { recursive: true }),
    fs.mkdir(path.dirname(turnAttachment), { recursive: true }),
    fs.mkdir(path.dirname(legacyReport), { recursive: true }),
    fs.mkdir(path.dirname(otherReport), { recursive: true }),
  ]);
  await fs.writeFile(projectUpload, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  await fs.writeFile(stateUpload, '# Uploaded notes\n');
  await fs.writeFile(turnAttachment, '# Historical attachment\n');
  await fs.writeFile(legacyReport, '# Legacy\n');
  await fs.writeFile(otherReport, '# Other project\n');

  const rootUpload = path.join(projectDir, 'uploads', 'output.yaml');
  await fs.writeFile(rootUpload, 'diagnostic: true\n');
  await fs.mkdir(path.join(projectDir, 'artifacts'));
  await fs.copyFile(rootUpload, path.join(projectDir, 'artifacts', 'output.yaml'));

  const largeFile = path.join(projectDir, 'large.pdf');
  await fs.writeFile(largeFile, '');
  await fs.truncate(largeFile, 64 * 1024 * 1024 + 1);

  const server = createCodexWebServer({
    auth: singleUserAuth(),
    runtime: runtimeForProjects({ thread_1: projectDir, thread_2: projectDir }, { thread_1: [{
      id: 'output-link', role: 'assistant', text: `[Output](${rootUpload})`,
    }] }) as any,
    config: createConfig(stateDir, projectDir),
  });
  await server.start();
  try {
    const unauthorized = await fetch(`${server.baseUrl}/api/sessions/thread_1/files/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'docs/readme.md' }),
    });
    assert.equal(unauthorized.status, 401);

    const resolved = await resolveFile(server.baseUrl, 'thread_1', 'docs/readme.md');
    assert.equal(resolved.status, 200);
    const payload = await resolved.json() as any;
    assert.match(payload.file.id, /^sf_[A-Za-z0-9_-]+$/u);
    assert.deepEqual({
      name: payload.file.name,
      kind: payload.file.kind,
      mimeType: payload.file.mimeType,
      source: payload.file.source,
    }, {
      name: 'readme.md',
      kind: 'markdown',
      mimeType: 'text/markdown; charset=utf-8',
      source: 'project',
    });
    assert.equal(payload.file.path, undefined);
    assert.equal(payload.file.contentUrl, `/api/sessions/thread_1/files/${payload.file.id}/content`);

    const content = await fetch(`${server.baseUrl}${payload.file.contentUrl}`, {
      headers: { Authorization: 'Bearer local-token' },
    });
    assert.equal(content.status, 200);
    assert.equal(content.headers.get('content-type'), 'text/markdown; charset=utf-8');
    assert.equal(content.headers.get('cache-control'), 'no-store');
    assert.equal(content.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(await content.text(), '# Session file\n');

    const typeCases = [
      ['preview.html', 'html', 'text/html; charset=utf-8'],
      ['document.pdf', 'pdf', 'application/pdf'],
      ['pixel.png', 'image', 'image/png'],
      ['archive.bin', 'file', 'application/octet-stream'],
      ['artifacts/output.yaml', 'file', 'application/octet-stream'],
    ];
    for (const [filePath, kind, mimeType] of typeCases) {
      const response = await resolveFile(server.baseUrl, 'thread_1', filePath!);
      assert.equal(response.status, 200);
      const item = (await response.json() as any).file;
      assert.equal(item.kind, kind);
      const raw = await fetch(`${server.baseUrl}${item.contentUrl}`, {
        headers: { Authorization: 'Bearer local-token' },
      });
      assert.equal(raw.status, 200);
      assert.equal(raw.headers.get('content-type'), mimeType);
      assert.match(
        raw.headers.get('content-disposition') ?? '',
        kind === 'file' ? /^attachment;/u : /^inline;/u,
      );
      if (filePath === 'artifacts/output.yaml') assert.equal(await raw.text(), 'diagnostic: true\n');
      if (kind === 'html') {
        assert.match(raw.headers.get('content-security-policy') ?? '', /\bsandbox\b/u);
      }
    }

    const projectUploadResponse = await resolveFile(server.baseUrl, 'thread_1', projectUpload);
    const projectUploadFile = (await projectUploadResponse.json() as any).file;
    assert.equal(projectUploadFile.name, 'photo.png');
    assert.equal(projectUploadFile.source, 'upload');

    const stateUploadResponse = await resolveFile(server.baseUrl, 'thread_1', stateUpload);
    assert.equal((await stateUploadResponse.json() as any).file.source, 'upload');
    const attachmentResponse = await resolveFile(server.baseUrl, 'thread_1', turnAttachment);
    const attachmentFile = (await attachmentResponse.json() as any).file;
    assert.equal(attachmentFile.name, 'history.md');
    assert.equal(attachmentFile.source, 'turn_attachment');
    const legacyResponse = await resolveFile(server.baseUrl, 'thread_1', legacyReport);
    assert.equal((await legacyResponse.json() as any).file.source, 'legacy_report');

    for (const deniedPath of [
      rootUpload,
      'uploads/output.yaml',
      path.join(outsideDir, 'secret.md'),
      '../outside/secret.md',
      path.join(projectDir, 'linked-secret.md'),
      otherReport,
    ]) {
      const denied = await resolveFile(server.baseUrl, 'thread_1', deniedPath);
      assert.equal(denied.status, 404, deniedPath);
      assert.equal((await denied.json() as any).error, 'file_not_found');
    }

    const wrongSession = await fetch(
      `${server.baseUrl}/api/sessions/thread_2/files/${encodeURIComponent(payload.file.id)}/content`,
      { headers: { Authorization: 'Bearer local-token' } },
    );
    assert.equal(wrongSession.status, 404);

    const largeResolved = await resolveFile(server.baseUrl, 'thread_1', largeFile);
    assert.equal(largeResolved.status, 200);
    const large = (await largeResolved.json() as any).file;
    const largeContent = await fetch(`${server.baseUrl}${large.contentUrl}`, {
      headers: { Authorization: 'Bearer local-token', Range: 'bytes=67108864-' },
    });
    assert.equal(largeContent.status, 206);
    assert.equal(largeContent.headers.get('content-range'), 'bytes 67108864-67108864/67108865');
    assert.deepEqual(Buffer.from(await largeContent.arrayBuffer()), Buffer.from([0]));
  } finally {
    await server.stop();
  }
});

test('single-user admins can open exact absolute files linked by assistant messages without exposing sibling paths', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-session-linked-files-'));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });
  const stateDir = path.join(root, 'state');
  const projectDir = path.join(root, 'project');
  const outputDir = path.join(root, 'other project', 'tmp');
  await Promise.all([
    fs.mkdir(projectDir, { recursive: true }),
    fs.mkdir(outputDir, { recursive: true }),
  ]);
  const markdownFile = path.join(outputDir, 'PR notes.md');
  const archiveFile = path.join(outputDir, 'build.zip');
  const siblingFile = path.join(outputDir, 'not-linked.txt');
  const userLinkedFile = path.join(outputDir, 'user-only.md');
  const symlinkFile = path.join(outputDir, 'linked-secret.md');
  await Promise.all([
    fs.writeFile(markdownFile, '# Linked output\n'),
    fs.writeFile(archiveFile, 'zip fixture'),
    fs.writeFile(siblingFile, 'not linked'),
    fs.writeFile(userLinkedFile, '# User link\n'),
  ]);
  await fs.symlink(siblingFile, symlinkFile);

  const timeline = [
    {
      id: 'user_1', kind: 'message', role: 'user', label: 'You', meta: 'history',
      text: `[User file](<${userLinkedFile}>)`,
    },
    {
      id: 'assistant_1', kind: 'message', role: 'assistant', label: 'Assistant', meta: 'history',
      text: `[PR notes](<${markdownFile}:12:3>) · [Archive](${archiveFile.replaceAll(' ', '%20')}) · [Symlink](<${symlinkFile}>)`,
    },
  ];
  const server = createCodexWebServer({
    auth: singleUserAuth(),
    runtime: runtimeForProjects(
      { thread_linked: projectDir, thread_other: projectDir },
      { thread_linked: timeline },
    ) as any,
    config: createConfig(stateDir, projectDir),
  });
  await server.start();
  t.after(async () => {
    await server.stop();
  });

  for (const [filePath, expectedKind] of [[markdownFile, 'markdown'], [archiveFile, 'file']]) {
    const resolved = await resolveFile(server.baseUrl, 'thread_linked', filePath!);
    assert.equal(resolved.status, 200, filePath);
    const file = (await resolved.json() as any).file;
    assert.equal(file.kind, expectedKind);
    assert.equal(file.source, 'session_output');
    const content = await fetch(`${server.baseUrl}${file.contentUrl}`, {
      headers: { Authorization: 'Bearer local-token' },
    });
    assert.equal(content.status, 200);
    assert.deepEqual(Buffer.from(await content.arrayBuffer()), await fs.readFile(filePath!));

    const wrongSession = await fetch(`${server.baseUrl}${file.contentUrl.replace('thread_linked', 'thread_other')}`, {
      headers: { Authorization: 'Bearer local-token' },
    });
    assert.equal(wrongSession.status, 404);
  }

  for (const deniedPath of [siblingFile, userLinkedFile, symlinkFile, outputDir]) {
    const denied = await resolveFile(server.baseUrl, 'thread_linked', deniedPath);
    assert.equal(denied.status, 404, deniedPath);
  }
  assert.equal((await resolveFile(server.baseUrl, 'thread_other', markdownFile)).status, 404);
  const { file } = await (await resolveFile(server.baseUrl, 'thread_linked', markdownFile)).json();
  timeline.pop();
  assert.equal((await fetch(`${server.baseUrl}${file.contentUrl}`, {
    headers: { Authorization: 'Bearer local-token' },
  })).status, 404, 'a cached handle must revalidate its current session link');
});

test('project files stay readable when the session history service is unavailable', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-files-metadata-'));
  const project = path.join(root, 'project');
  await fs.mkdir(project);
  await fs.writeFile(path.join(project, 'app.js'), 'const ready = true;');
  const runtime = runtimeForProjects({ thread: project });
  let historyReads = 0;
  const server = createCodexWebServer({
    config: createConfig(path.join(root, 'state'), project),
    auth: singleUserAuth(),
    runtime: { ...runtime, readSessionMetadata: runtime.readSession, readSessionTimeline: async () => {
      historyReads++;
      throw new Error('history unavailable');
    } } as any,
  });
  t.after(async () => { await server.stop(); await fs.rm(root, { recursive: true, force: true }); });
  await server.start();
  const response = await resolveFile(server.baseUrl, 'thread', 'app.js');
  assert.equal(response.status, 200);
  const { file } = await response.json();
  const content = await fetch(`${server.baseUrl}${file.contentUrl}`, { headers: { Authorization: 'Bearer local-token' } });
  assert.equal(content.status, 200);
  assert.equal(await content.text(), 'const ready = true;');
  assert.equal(historyReads, 0);
});

test('multi-user session files enforce session ownership, project read access, and user-scoped attachments', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-session-files-multi-'));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });
  const stateDir = path.join(root, 'state');
  const allowedProject = path.join(root, 'allowed-project');
  const deniedProject = path.join(root, 'denied-project');
  await Promise.all([
    fs.mkdir(allowedProject, { recursive: true }),
    fs.mkdir(deniedProject, { recursive: true }),
  ]);
  await fs.writeFile(path.join(allowedProject, 'summary.md'), '# Allowed project\n');
  await fs.writeFile(path.join(deniedProject, 'secret.md'), '# Denied project\n');

  const identityStore = new FileIdentityStore({ identityPath: path.join(stateDir, 'identity.json') });
  await identityStore.setMultiUserEnabled(true);
  await identityStore.upsertProject({
    id: 'project_allowed',
    internalName: 'allowed-project',
    cwd: allowedProject,
    displayName: 'Allowed Project',
    enabled: true,
  });
  await identityStore.upsertProject({
    id: 'project_denied',
    internalName: 'denied-project',
    cwd: deniedProject,
    displayName: 'Denied Project',
    enabled: true,
  });
  await identityStore.upsertRole({
    id: 'role_reader',
    name: 'Reader',
    isAdmin: false,
    projectGrants: [{ projectId: 'project_allowed', canRead: true, canCreate: false, canWrite: false }],
  });
  for (const [id, username] of [['user_alice', 'alice'], ['user_bob', 'bob']]) {
    await identityStore.upsertUserWithPassword({
      id,
      username,
      password: `${username}-password`,
      roleIds: ['role_reader'],
    });
  }
  await identityStore.upsertSession({
    id: 'app_alice',
    codexThreadId: 'thread_alice',
    projectId: 'project_allowed',
    ownerUserId: 'user_alice',
    createdAt: '2026-07-17T00:00:00.000Z',
    updatedAt: '2026-07-17T00:00:00.000Z',
  });
  await identityStore.upsertSession({
    id: 'app_bob',
    codexThreadId: 'thread_bob',
    projectId: 'project_allowed',
    ownerUserId: 'user_bob',
    createdAt: '2026-07-17T00:00:00.000Z',
    updatedAt: '2026-07-17T00:00:00.000Z',
  });
  await identityStore.upsertSession({
    id: 'app_denied',
    codexThreadId: 'thread_denied',
    projectId: 'project_denied',
    ownerUserId: 'user_alice',
    createdAt: '2026-07-17T00:00:00.000Z',
    updatedAt: '2026-07-17T00:00:00.000Z',
  });

  const rootUpload = path.join(allowedProject, 'uploads', 'output.yaml');
  const artifact = path.join(allowedProject, 'artifacts', 'output.yaml');
  const aliceUpload = path.join(allowedProject, 'uploads', 'user_alice', 'att_aaa-alice.md');
  const bobUpload = path.join(allowedProject, 'uploads', 'user_bob', 'att_bbb-bob.md');
  const aliceAttachment = path.join(
    stateDir,
    'turn-attachments',
    'user_alice',
    'thread_alice',
    '01234567-89ab-cdef-0123-456789abcdef-history.pdf',
  );
  const matchingLegacyReport = path.join(stateDir, 'reports', 'project_allowed', 'legacy.md');
  const deniedLegacyReport = path.join(stateDir, 'reports', 'project_denied', 'legacy.md');
  for (const filePath of [rootUpload, artifact, aliceUpload, bobUpload, aliceAttachment, matchingLegacyReport, deniedLegacyReport]) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, filePath.endsWith('.pdf') ? Buffer.from('%PDF-1.7\n') : '# File\n');
  }

  const principals = {
    admin: {
      userId: 'user_admin',
      username: 'admin',
      roleIds: ['role_admin'],
      isAdmin: true,
      mode: 'multi' as const,
    },
    alice: {
      userId: 'user_alice',
      username: 'alice',
      roleIds: ['role_reader'],
      isAdmin: false,
      mode: 'multi' as const,
    },
    bob: {
      userId: 'user_bob',
      username: 'bob',
      roleIds: ['role_reader'],
      isAdmin: false,
      mode: 'multi' as const,
    },
  };
  const linkedPath = path.join(deniedProject, 'secret.md');
  const linkedTimeline = [{
    id: 'assistant_output', kind: 'message', role: 'assistant', label: 'Assistant', meta: 'history',
    text: `[Root output](${rootUpload}) [Output](${linkedPath}) [Other upload](${bobUpload}) [Other report](${deniedLegacyReport})`,
  }];
  const server = createCodexWebServer({
    auth: multiUserAuth(principals),
    identityStore,
    runtime: runtimeForProjects({
      thread_alice: allowedProject,
      thread_bob: allowedProject,
      thread_denied: deniedProject,
    }, { thread_alice: linkedTimeline }) as any,
    config: createConfig(stateDir, allowedProject),
  });
  await server.start();
  try {
    const allowed = await resolveFile(server.baseUrl, 'app_alice', 'summary.md', 'alice');
    assert.equal(allowed.status, 200);
    const allowedFile = (await allowed.json() as any).file;
    assert.equal(allowedFile.path, undefined);
    assert.equal(allowedFile.kind, 'markdown');
    const nativePath = allowedFile.contentUrl.replace(/\/content$/u, '/download');
    for (const [token, status] of [['alice', 200], ['bob', 404], ['admin', 404], ['invalid', 401]] as const) {
      const downloaded = await fetch(`${server.baseUrl}${nativePath}`, {
        method: 'POST', body: new URLSearchParams({ access_token: token }),
      });
      assert.equal(downloaded.status, status, `native download retains access rules for ${token}`);
      if (status === 200) assert.equal(await downloaded.text(), '# Allowed project\n');
      else await downloaded.arrayBuffer();
    }

    for (const input of [rootUpload, 'uploads/output.yaml']) {
      const denied = await resolveFile(server.baseUrl, 'app_alice', input, 'alice');
      assert.equal(denied.status, 404);
      assert.equal((await denied.json() as any).error, 'file_not_found');
    }
    const output = await resolveFile(server.baseUrl, 'app_alice', artifact, 'alice');
    assert.equal(output.status, 200);
    const outputContentUrl = (await output.json() as any).file.contentUrl;
    const outputDownload = await fetch(`${server.baseUrl}${outputContentUrl}`, { headers: { Authorization: 'Bearer alice' } });
    assert.equal(outputDownload.status, 200);
    assert.equal(await outputDownload.text(), '# File\n');

    const ownUpload = await resolveFile(server.baseUrl, 'app_alice', aliceUpload, 'alice');
    assert.equal(ownUpload.status, 200);
    assert.equal((await ownUpload.json() as any).file.source, 'upload');
    const ownAttachment = await resolveFile(server.baseUrl, 'app_alice', aliceAttachment, 'alice');
    assert.equal(ownAttachment.status, 200);
    assert.equal((await ownAttachment.json() as any).file.source, 'turn_attachment');
    const legacy = await resolveFile(server.baseUrl, 'app_alice', matchingLegacyReport, 'alice');
    assert.equal(legacy.status, 200);
    assert.equal((await legacy.json() as any).file.source, 'legacy_report');

    const observedProject = await fetch(`${server.baseUrl}/api/admin/sessions/app_alice/files/resolve`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'summary.md' }),
    });
    assert.equal(observedProject.status, 200);
    const observedFile = (await observedProject.json() as any).file;
    assert.match(observedFile.contentUrl, /^\/api\/admin\/sessions\/app_alice\/files\/[^/]+\/content$/u);
    const observedContent = await fetch(`${server.baseUrl}${observedFile.contentUrl}`, {
      headers: { Authorization: 'Bearer admin' },
    });
    assert.equal(observedContent.status, 200);
    assert.equal(await observedContent.text(), '# Allowed project\n');
    for (const [token, status] of [['admin', 200], ['alice', 403]] as const) {
      const downloaded = await fetch(`${server.baseUrl}${observedFile.contentUrl.replace(/\/content$/u, '/download')}`, {
        method: 'POST', body: new URLSearchParams({ access_token: token }),
      });
      assert.equal(downloaded.status, status, 'the native observer route still requires an administrator');
      await downloaded.arrayBuffer();
    }

    const observedUpload = await fetch(`${server.baseUrl}/api/admin/sessions/app_alice/files/resolve`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: aliceUpload }),
    });
    assert.equal(observedUpload.status, 200);
    assert.equal((await observedUpload.json() as any).file.source, 'upload');

    const observedOutput = await fetch(`${server.baseUrl}/api/admin/sessions/app_alice/files/resolve`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: linkedPath }),
    });
    assert.equal(observedOutput.status, 200);
    const outputFile = (await observedOutput.json() as any).file;
    const outputContent = await fetch(`${server.baseUrl}${outputFile.contentUrl}`, {
      headers: { Authorization: 'Bearer admin' },
    });
    assert.equal(outputContent.status, 200);
    assert.equal(await outputContent.text(), '# Denied project\n');
    assert.equal((await fetch(`${server.baseUrl}${outputFile.contentUrl}`, {
      headers: { Authorization: 'Bearer alice' },
    })).status, 403);
    for (const managedPath of [rootUpload, 'uploads/output.yaml', bobUpload, deniedLegacyReport]) {
      const denied = await fetch(`${server.baseUrl}/api/admin/sessions/app_alice/files/resolve`, {
        method: 'POST',
        headers: { Authorization: 'Bearer admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: managedPath }),
      });
      assert.equal(denied.status, 404, 'linked paths cannot bypass managed-file ownership');
    }

    const deniedRequests = await Promise.all([
      resolveFile(server.baseUrl, 'app_bob', 'summary.md', 'alice'),
      resolveFile(server.baseUrl, 'app_alice', 'summary.md', 'bob'),
      resolveFile(server.baseUrl, 'app_denied', 'secret.md', 'alice'),
      resolveFile(server.baseUrl, 'app_alice', bobUpload, 'alice'),
      resolveFile(server.baseUrl, 'app_alice', deniedLegacyReport, 'alice'),
      resolveFile(server.baseUrl, 'app_alice', path.join(deniedProject, 'secret.md'), 'alice'),
      resolveFile(server.baseUrl, 'app_alice', 'summary.md', 'admin'),
    ]);
    assert.deepEqual(deniedRequests.map((response) => response.status), [404, 404, 404, 404, 404, 404, 404]);

    const wrongPrincipal = await fetch(
      `${server.baseUrl}/api/sessions/app_bob/files/${encodeURIComponent(allowedFile.id)}/content`,
      { headers: { Authorization: 'Bearer bob' } },
    );
    assert.equal(wrongPrincipal.status, 404);
  } finally {
    await server.stop();
  }
});

test('large text previews are bounded while authenticated downloads support ranges', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-preview-'));
  const filename = path.join(root, 'large.md');
  await fs.writeFile(filename, 'A'.repeat(300 * 1024));
  const server = createCodexWebServer({ auth: singleUserAuth(), runtime: runtimeForProjects({ thread: root }) as any, config: createConfig(root, root) });
  await server.start();
  t.after(async () => { await server.stop(); await fs.rm(root, { recursive: true, force: true }); });
  const resolved = await resolveFile(server.baseUrl, 'thread', filename);
  const { file } = await resolved.json();
  const headers = { Authorization: 'Bearer local-token' };
  const preview = await fetch(`${server.baseUrl}${file.contentUrl}?preview=1`, { headers });
  assert.equal(preview.headers.get('x-content-truncated'), 'true');
  assert.equal((await preview.arrayBuffer()).byteLength, 256 * 1024);
  const range = await fetch(`${server.baseUrl}${file.downloadUrl}`, { headers: { ...headers, Range: 'bytes=10-19' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), `bytes 10-19/${300 * 1024}`);
  assert.equal(await range.text(), 'A'.repeat(10));
  const invalid = await fetch(`${server.baseUrl}${file.downloadUrl}`, { headers: { ...headers, Range: 'bytes=999999-' } });
  assert.equal(invalid.status, 416);
  await invalid.arrayBuffer();
  assert.equal((await fetch(`${server.baseUrl}${file.downloadUrl}`)).status, 401);
});

test('streamed file handles close when response headers fail before piping', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-file-response-failure-'));
  await fs.writeFile(path.join(root, 'readme.md'), 'hello');
  let closeHandle: (() => void) | undefined;
  const closed = new Promise<void>(resolve => { closeHandle = resolve; });
  class InvalidHeaderStore extends FileSessionFileStore {
    override async openContent(scope: CodexWebSessionFileScope, id: string) {
      const content = await super.openContent(scope, id);
      content.file.mimeType = 'text/plain\ninvalid';
      content.stream!.once('close', () => closeHandle!());
      return content;
    }
  }
  const server = createCodexWebServer({ auth: singleUserAuth(), runtime: runtimeForProjects({ thread: root }) as any,
    sessionFileStore: new InvalidHeaderStore(), config: createConfig(root, root) });
  await server.start();
  t.after(async () => { await server.stop(); await fs.rm(root, { recursive: true, force: true }); });
  const { file } = await (await resolveFile(server.baseUrl, 'thread', path.join(root, 'readme.md'))).json();
  const response = await fetch(`${server.baseUrl}${file.contentUrl}`, { headers: { Authorization: 'Bearer local-token' } });
  assert.equal(response.status, 500); await response.arrayBuffer();
  await Promise.race([closed, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('file handle did not close')), 1000).unref())]);
});

test('72 MiB APK downloads stream completely with authentication and byte ranges', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-large-apk-'));
  const name = 'LiftLedger-0.1.0-android-universal-20261023.apk';
  const filename = path.join(root, name);
  const size = 72 * 1024 * 1024;
  const block = Buffer.alloc(64 * 1024, 0xa5);
  const expected = crypto.createHash('sha256');
  const handle = await fs.open(filename, 'w');
  try {
    for (let offset = 0; offset < size; offset += block.length) {
      block.writeUInt32LE(offset, 0);
      await handle.writeFile(block);
      expected.update(block);
    }
  } finally { await handle.close(); }
  const server = createCodexWebServer({ auth: singleUserAuth(),
    runtime: runtimeForProjects({ thread: root, other: root }) as any, config: createConfig(root, root) });
  t.after(async () => { await server.stop(); await fs.rm(root, { recursive: true, force: true }); });
  await server.start();
  const { file } = await (await resolveFile(server.baseUrl, 'thread', filename)).json();
  assert.equal(file.sizeBytes, size);
  const headers = { Authorization: 'Bearer local-token' };
  // Both the header-authenticated API and native browser form stream all bytes.
  const response = await fetch(`${server.baseUrl}${file.contentUrl}`, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-length'), String(size));
  assert.match(response.headers.get('content-disposition')!, /attachment;.*LiftLedger/u);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const actual = crypto.createHash('sha256');
  let received = 0;
  for await (const chunk of response.body!) {
    actual.update(chunk);
    received += chunk.byteLength;
  }
  assert.equal(received, size);
  const expectedDigest = expected.digest('hex');
  assert.equal(actual.digest('hex'), expectedDigest);
  const native = await fetch(`${server.baseUrl}${file.contentUrl.replace(/\/content$/u, '/download')}?preview=1`, {
    method: 'POST', body: new URLSearchParams({ access_token: 'local-token' }), headers: { Range: 'bytes=0-15' },
  });
  assert.equal(native.status, 200);
  assert.match(native.headers.get('content-disposition')!, /^attachment;/u);
  const nativeHash = crypto.createHash('sha256');
  let nativeBytes = 0;
  for await (const chunk of native.body!) { nativeHash.update(chunk); nativeBytes += chunk.byteLength; }
  assert.equal(nativeBytes, size);
  assert.equal(nativeHash.digest('hex'), expectedDigest);
  const range = await fetch(`${server.baseUrl}${file.downloadUrl}`, { headers: { ...headers, Range: 'bytes=-16' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), `bytes ${size - 16}-${size - 1}/${size}`);
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), block.subarray(block.length - 16));
  const invalid = await fetch(`${server.baseUrl}${file.downloadUrl}`, { headers: { ...headers, Range: `bytes=${size}-` } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), `bytes */${size}`);
  await invalid.arrayBuffer();
  assert.equal((await fetch(`${server.baseUrl}${file.downloadUrl}`)).status, 401);
  assert.equal((await fetch(`${server.baseUrl}${file.contentUrl.replace('/thread/', '/other/')}`, { headers })).status, 404);
});

test('large streams retain read limits, backpressure, cancellation cleanup and bounded text previews', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-large-stream-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const size = 72 * 1024 * 1024;
  await fs.writeFile(path.join(root, 'large.md'), '# Large document\n');
  await fs.truncate(path.join(root, 'large.md'), size);
  const scope: CodexWebSessionFileScope = { principalId: 'local-admin', sessionId: 'thread',
    projectRoot: root, projectStorageKey: 'project', attachmentSessionIds: [], legacyReportKeys: [],
    stateDir: path.join(root, 'state'), reportsDir: path.join(root, 'state', 'reports') };
  const store = new FileSessionFileStore();
  const file = await store.resolveFile(scope, 'large.md');
  await assert.rejects(store.readFile(scope, file.id), (error: unknown) => {
    assert.ok(error instanceof SessionFileTooLargeError);
    assert.equal(error.maxBytes, 64 * 1024 * 1024);
    return true;
  });
  const held: CodexWebSessionFileContent[] = [];
  try {
    for (let index = 0; index < 4; index++) held.push(await store.openContent(scope, file.id));
    await assert.rejects(store.openContent(scope, file.id), SessionFileBusyError);
    for (const content of held) {
      assert.equal(content.data.length, 0);
      assert.equal(content.contentLength, size);
      assert.equal(content.stream!.readableHighWaterMark, 64 * 1024);
      // An unconsumed download must stop pulling data at its high-water mark.
      content.stream!.read(0);
    }
    await new Promise(resolve => setTimeout(resolve, 30));
    for (const content of held) assert.ok(content.stream!.readableLength <= 64 * 1024);
  } finally {
    await Promise.all(held.map(content => new Promise<void>(resolve => {
      content.stream!.once('close', resolve);
      content.release();
      content.release();
    })));
  }
  // Closing all streams restores capacity for the next operation.
  const preview = await store.openContent(scope, file.id, { preview: true });
  try {
    assert.equal(preview.stream, undefined);
    assert.equal(preview.truncated, true);
    assert.equal(preview.data.length, 256 * 1024);
    assert.equal(preview.file.sizeBytes, size);
    assert.equal(preview.data.subarray(0, 17).toString(), '# Large document\n');
  } finally { preview.release(); }
});

test('native file form transport accepts only one bounded body bearer and never authenticates other routes', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-native-form-'));
  await fs.writeFile(path.join(root, 'notes.md'), '# Complete file\n');
  let valid = true;
  const originalAuth = singleUserAuth();
  const server = createCodexWebServer({
    auth: { ...originalAuth, verifyToken: token => valid ? originalAuth.verifyToken(token) : Promise.resolve(null) },
    runtime: runtimeForProjects({ thread: root }) as any, config: createConfig(root, root),
  });
  t.after(async () => { await server.stop(); await fs.rm(root, { recursive: true, force: true }); });
  await server.start();
  const { file } = await (await resolveFile(server.baseUrl, 'thread', 'notes.md')).json();
  const url = `${server.baseUrl}${file.contentUrl.replace(/\/content$/u, '/download')}`;
  const cases = [
    { body: 'access_token=local-token', headers: { 'Content-Type': 'text/plain' }, status: 400 },
    { body: 'access_token=local-token&access_token=other', status: 400 },
    { body: 'access_token=local-token&path=/etc/passwd', status: 400 },
    { body: '', status: 400 },
    { body: 'access_token=invalid', status: 401 },
    { body: `access_token=${'x'.repeat(4096)}`, status: 413 },
    { body: 'access_token=local-token', headers: { Authorization: 'Bearer local-token' }, status: 400 },
  ];
  for (const item of cases) {
    const response = await fetch(url, { method: 'POST', body: item.body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...item.headers } });
    assert.equal(response.status, item.status);
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.headers.get('location'), null);
    assert.doesNotMatch(await response.text(), /local-token|\/etc\/passwd/u);
  }
  const unauthorized = await fetch(`${url}?access_token=local-token`);
  assert.equal(unauthorized.status, 401);
  const unrelated = await fetch(`${server.baseUrl}/api/runtime/reload`, {
    method: 'POST', body: new URLSearchParams({ access_token: 'local-token' }),
  });
  assert.equal(unrelated.status, 401);
  valid = false;
  const revoked = await fetch(url, { method: 'POST', body: new URLSearchParams({ access_token: 'local-token' }) });
  assert.equal(revoked.status, 401, 'resolving a file does not grant a lasting download credential');
});
