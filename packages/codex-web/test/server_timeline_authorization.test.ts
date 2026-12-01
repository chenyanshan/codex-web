import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { AuthStore } from '../src/auth_store.js';
import { loadServiceConfig } from '../src/config.js';
import { HybridAuthStore } from '../src/hybrid_auth_store.js';
import { FileIdentityStore } from '../src/identity_store.js';
import type { CodexWebRuntime } from '../src/runtime.js';
import { createCodexWebServer } from '../src/server.js';

const message = 'SYNTHETIC_SESSION_MESSAGE';
const commentary = 'SYNTHETIC_WORK_COMMENTARY';
const eventDetails = 'SYNTHETIC_ACTIVE_TURN_COMMENTARY';
const password = 'timeline-authority-fixture-only';
const testProjectId = 'project_fixture';
const testAppSessionId = 'app_fixture';
const testThreadId = 'thread_fixture';
const testReader = 'fixture-reader';
const testTurnId = 'fixture-turn';

function gate() {
  let open!: () => void;
  const ready = new Promise<void>(resolve => { open = resolve; });
  return { ready, open };
}

async function fixture(t: TestContext, { single = false, observer = false, delayAttachment = false, heldPrincipal = false } = {}) {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-timeline-auth-'));
  t.after(() => fs.rm(stateDir, { recursive: true, force: true }));
  const config = {
    ...loadServiceConfig({
      env: { CODEX_WEB_HOST: '127.0.0.1', CODEX_WEB_STATE_DIR: stateDir, CODEX_WEB_DEFAULT_CWD: stateDir },
      homeDir: stateDir,
      envPath: path.join(stateDir, 'service.env'),
    }),
    port: 0,
  };
  const legacyAuth = new AuthStore({ authPath: config.authPath });
  const identityStore = new FileIdentityStore({ identityPath: path.join(stateDir, 'identity.json') });
  const auth = single ? legacyAuth : new HybridAuthStore({ legacyAuth, identityStore });
  const project = {
    id: testProjectId,
    internalName: 'fixture',
    displayName: 'Fixture project',
    cwd: stateDir,
    enabled: true,
    activeSessionLimit: null,
    showWorkDetailsToMembers: true,
  };
  const memberRole = {
    id: 'role_fixture',
    name: 'Fixture member',
    isAdmin: observer,
    projectGrants: [{ projectId: testProjectId, canRead: true, canCreate: false, canWrite: false }],
  };
  const appSession = {
    id: testAppSessionId,
    codexThreadId: testThreadId,
    projectId: testProjectId,
    ownerUserId: observer ? 'fixture-admin' : testReader,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    archived: false,
    archivedAt: null,
    archivedByUserId: null,
    archiveSource: null,
  };
  if (single) {
    await legacyAuth.setPassword(password);
  } else {
    await identityStore.setMultiUserEnabled(true);
    await identityStore.upsertProject(project);
    await identityStore.upsertRole({ id: 'role_admin', name: 'Fixture admin', isAdmin: true, projectGrants: [] });
    await identityStore.upsertRole(memberRole);
    await identityStore.upsertUserWithPassword({ id: 'fixture-admin', username: 'fixture-admin', password, roleIds: ['role_admin'] });
    await identityStore.upsertUserWithPassword({ id: testReader, username: testReader, password, roleIds: [memberRole.id] });
    await identityStore.upsertSession(appSession);
  }
  const { token } = await auth.login({ username: testReader, password, deviceName: 'Loopback fixture' });
  const verifyToken = auth.verifyToken.bind(auth);
  if (heldPrincipal) {
    const initial = await verifyToken(token);
    auth.verifyToken = async (candidate) => {
      const current = await verifyToken(candidate);
      return current && candidate === token ? { ...current, principal: initial?.principal } : current;
    };
  }
  const entered = gate();
  const release = gate();
  const attachmentEntered = gate();
  const attachmentRelease = gate();
  let attachmentText = '';
  if (delayAttachment) {
    const directory = path.join(stateDir, 'turn-attachments', 'fixture', testThreadId);
    const first = path.join(directory, '00000000-0000-0000-0000-000000000001-example.txt');
    const second = path.join(directory, '00000000-0000-0000-0000-000000000002-example.txt');
    await fs.mkdir(directory, { recursive: true });
    await Promise.all([fs.writeFile(first, 'fixture bytes'), fs.writeFile(second, 'fixture bytes')]);
    attachmentText = [
      'Fixture message with duplicate snapshots',
      '',
      'Attachments:',
      '1. example.txt',
      `   path: ${first}`,
      '2. example.txt',
      `   path: ${second}`,
      '',
      'Use the local file paths above when you inspect these attachments.',
    ].join('\n');
    const originalOpen = fs.open;
    let pause = true;
    fs.open = async (candidate, flags, mode) => {
      if (candidate === first && pause) {
        pause = false;
        attachmentEntered.open();
        await attachmentRelease.ready;
      }
      return originalOpen(candidate, flags, mode);
    };
    t.after(() => { fs.open = originalOpen; });
  }
  const runtime = {
    listSessions: async () => [],
    readSessionTimeline: async (id: string) => {
      assert.equal(id, testThreadId);
      entered.open();
      await release.ready;
      return {
        id,
        settings: {},
        activeTurnId: testTurnId,
        thread: { turns: [{ id: testTurnId, status: 'inProgress', items: [
          { id: 'diagnostic-commentary', type: 'agentMessage', role: 'assistant', phase: 'commentary', text: commentary },
          { id: 'diagnostic-final', type: 'agentMessage', role: 'assistant', phase: 'final_answer', text: message },
        ] }] },
        timeline: [
          ...(delayAttachment ? [{ id: 'diagnostic-attachment', role: 'user', text: attachmentText, turnId: testTurnId }] : []),
          { id: 'diagnostic-commentary', role: 'assistant', text: commentary, phase: 'commentary', turnId: testTurnId },
          { id: 'diagnostic-final', role: 'assistant', text: message, phase: 'final_answer', turnId: testTurnId },
        ],
      };
    },
    eventBus: { epoch: 'test-epoch' },
    getTurnEventReplay: () => ({ epoch: 'test-epoch', latestSequence: 1, snapshotComplete: true }),
    getTurnEventSnapshot: () => [{
      sequence: 1,
      event: { id: 'event-commentary', type: 'assistant.delta', text: eventDetails, phase: 'commentary', turnId: testTurnId },
    }],
  } as unknown as CodexWebRuntime;
  const server = createCodexWebServer({ auth, config, runtime, identityStore: single ? null : identityStore });
  await server.start();
  t.after(() => server.stop());
  const headers = { Authorization: `Bearer ${token}` };
  const request = (route: string, method = 'GET') => fetch(server.baseUrl + route, { method, headers, signal: AbortSignal.timeout(5000) });
  const timeline = observer ? `/api/admin/sessions/${testAppSessionId}/timeline` : `/api/sessions/${single ? testThreadId : testAppSessionId}/timeline`;
  return { auth, verifyToken, token, identityStore, project, memberRole, appSession, entered, release, attachmentEntered, attachmentRelease, request, timeline };
}

test('repeated permission view changes stop with a retryable response and recover on a stable read', { timeout: 10_000 }, async t => {
  const service = await fixture(t);
  const pending = service.request(service.timeline);
  let checks = 0;
  try {
    await service.entered.ready;
    service.auth.verifyToken = async candidate => {
      const verified = await service.verifyToken(candidate);
      checks += 1;
      await service.identityStore.upsertProject({ ...service.project, showWorkDetailsToMembers: checks % 2 === 1 });
      return verified;
    };
  } finally {
    service.release.open();
  }
  const response = await pending;
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Retry-After'), '1');
  assert.deepEqual(await response.json(), {
    error: 'session_history_access_changed',
    message: 'Session permissions changed while reading history. Try again.',
    retryable: true,
  });
  assert.ok(checks >= 2 && checks <= 3, `permission checks must be bounded, received ${checks}`);
  service.auth.verifyToken = service.verifyToken;
  await service.identityStore.upsertProject({ ...service.project, showWorkDetailsToMembers: false });
  const retried = await service.request(service.timeline);
  assert.equal(retried.status, 200);
  const body = await retried.text();
  assert.ok(body.includes(message));
  assert.equal(body.includes(commentary), false);
  assert.equal(body.includes(eventDetails), false);
});

const cases = [
  { name: 'single-user logout', single: true, observer: false, change: 'logout', status: 401 },
  { name: 'multi-user logout', single: false, observer: false, change: 'logout', status: 401 },
  { name: 'administrator demotion', single: false, observer: true, change: 'demotion', status: 403 },
  { name: 'administrator demotion with a held principal projection', single: false, observer: true, change: 'demotion', status: 403, heldPrincipal: true },
  { name: 'project read grant removed', single: false, observer: false, change: 'grant', status: 404 },
  { name: 'session owner changes', single: false, observer: false, change: 'owner', status: 404 },
  { name: 'session thread mapping replaced', single: false, observer: false, change: 'mapping', status: 404 },
  { name: 'work details permission removed', single: false, observer: false, change: 'work', status: 200 },
  { name: 'single-user logout during attachment repair', single: true, observer: false, change: 'logout', status: 401, delayAttachment: true },
  { name: 'work details permission removed during attachment repair', single: false, observer: false, change: 'work', status: 200, delayAttachment: true },
] as const;

for (const scenario of cases) {
  test(`an in-flight timeline honors ${scenario.name}`, { timeout: 10_000 }, async (t) => {
    const service = await fixture(t, scenario);
    const pendingResponse = service.request(service.timeline);
    try {
      const earlyResponse = pendingResponse.then(response => { throw new Error(`Response before the provider gate: ${response.status}`); });
      await Promise.race([service.entered.ready, earlyResponse]);
      if ('delayAttachment' in scenario) {
        service.release.open();
        await Promise.race([service.attachmentEntered.ready, earlyResponse]);
      }
      if (scenario.change === 'logout') {
        const logout = await service.request('/api/auth/logout', 'POST');
        assert.equal(logout.status, 200);
        assert.equal(await service.verifyToken(service.token), null);
      } else if (scenario.change === 'demotion') {
        await service.identityStore.upsertRole({ ...service.memberRole, isAdmin: false });
        assert.equal((await service.verifyToken(service.token))?.principal?.isAdmin, false);
      } else if (scenario.change === 'grant') {
        await service.identityStore.upsertRole({ ...service.memberRole, projectGrants: [] });
      } else if (scenario.change === 'owner' || scenario.change === 'mapping') {
        const replacement = scenario.change === 'owner'
          ? { ...service.appSession, ownerUserId: 'fixture-admin' }
          : { ...service.appSession, codexThreadId: 'fixture-replacement' };
        // Ownership guards reject an in-place overwrite. Model removal and
        // recreation while the provider is held, then verify the delayed read.
        await assert.rejects(service.identityStore.upsertSession(replacement), { code: 'session_ownership_conflict' });
        await service.identityStore.deleteSession(service.appSession.id);
        await service.identityStore.upsertSession(replacement);
        const current = (await service.identityStore.readState()).sessions;
        assert.deepEqual(current.map(item => [item.id, item.ownerUserId, item.codexThreadId]), [
          [replacement.id, replacement.ownerUserId, replacement.codexThreadId],
        ]);
      } else {
        await service.identityStore.upsertProject({ ...service.project, showWorkDetailsToMembers: false });
      }
    } finally {
      service.release.open();
      service.attachmentRelease.open();
    }
    const response = await pendingResponse;
    const body = await response.text();
    t.diagnostic(JSON.stringify({
      status: response.status, message: body.includes(message), commentary: body.includes(commentary), activeTurnCommentary: body.includes(eventDetails),
    }));
    if (scenario.change === 'mapping') assert.ok([404, 409].includes(response.status));
    else assert.equal(response.status, scenario.status);
    assert.equal(body.includes(message), scenario.status === 200);
    assert.equal(body.includes(commentary), false);
    assert.equal(body.includes(eventDetails), false);
    if (scenario.status === 401) assert.equal(response.headers.get('WWW-Authenticate'), 'Bearer');
    if (scenario.status === 200) {
      const payload = JSON.parse(body);
      assert.equal(payload.session.canViewWorkDetails, false);
      assert.deepEqual(payload.turnSnapshot.events, []);
      if ('delayAttachment' in scenario) {
        const repaired = payload.items.find((item: { id: string }) => item.id === 'diagnostic-attachment')?.text;
        assert.match(repaired, /000000000001-example\.txt/u);
        assert.doesNotMatch(repaired, /000000000002-example\.txt/u);
      }
    }
  });
}
