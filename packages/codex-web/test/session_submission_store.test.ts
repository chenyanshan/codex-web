import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  FileSessionSubmissionStore,
  hashSessionSubmissionPayload,
  type CodexWebSessionSubmissionPayload,
} from '../src/session_submission_store.js';

function payload(overrides: Partial<CodexWebSessionSubmissionPayload> = {}): CodexWebSessionSubmissionPayload {
  return {
    sessionId: null,
    projectId: null,
    cwd: '/tmp/project',
    title: null,
    settings: { model: 'gpt-test', nested: { b: 2, a: 1 } },
    text: 'hello',
    attachments: [],
    attachmentIds: [],
    ...overrides,
  };
}

test('FileSessionSubmissionStore persists records and scopes ids by owner', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-submissions-'));
  const store = new FileSessionSubmissionStore({ stateDir });
  const value = payload();
  const now = new Date().toISOString();
  const base = {
    id: 'sub_1',
    payloadHash: hashSessionSubmissionPayload(value),
    payload: value,
    status: 'queued' as const,
    sessionId: null,
    runtimeSessionId: null,
    turnBaseline: null,
    turnId: null,
    result: null,
    error: null,
    createdAt: now,
    updatedAt: now,
  };

  assert.equal((await store.create({ ...base, ownerUserId: 'alice' })).created, true);
  assert.equal((await store.create({ ...base, ownerUserId: 'alice' })).created, false);
  assert.equal((await store.create({ ...base, ownerUserId: 'bob' })).created, true);

  const reopened = new FileSessionSubmissionStore({ stateDir });
  assert.equal((await reopened.read('alice', 'sub_1'))?.payload.text, 'hello');
  assert.equal((await reopened.read('bob', 'sub_1'))?.ownerUserId, 'bob');
  assert.equal(await reopened.read('charlie', 'sub_1'), null);
  assert.equal((await fs.stat(path.join(stateDir, 'session-submissions.json'))).mode & 0o777, 0o600);
});

test('session submission payload hashes are stable across object key order', () => {
  const left = payload({ settings: { model: 'gpt-test', nested: { a: 1, b: 2 } } });
  const right = payload({ settings: { nested: { b: 2, a: 1 }, model: 'gpt-test' } });
  assert.equal(hashSessionSubmissionPayload(left), hashSessionSubmissionPayload(right));
  assert.notEqual(hashSessionSubmissionPayload(left), hashSessionSubmissionPayload(payload({ text: 'different' })));
});

test('legacy writer rejection is recoverable without changing genuinely uncertain submissions', async (t) => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-writer-repair-'));
  t.after(() => fs.rm(stateDir, { recursive: true, force: true }));
  const store = new FileSessionSubmissionStore({ stateDir });
  const value = payload();
  const now = new Date().toISOString();
  const base = { id: 'writer', ownerUserId: 'alice', payloadHash: hashSessionSubmissionPayload(value), payload: value,
    status: 'outcome_unknown' as const, operation: 'start' as const, sessionId: 'thread_1', runtimeSessionId: 'thread_1',
    turnBaseline: ['prior-turn'], turnId: null, result: null,
    error: { code: 'submission_failed', message: 'thread thread_1 already has an active writer', retryable: true, outcomeUnknown: true },
    createdAt: now, updatedAt: now };
  await store.create(base);
  const repaired = await new FileSessionSubmissionStore({ stateDir }).read('alice', base.id);
  assert.equal(repaired?.status, 'failed');
  assert.equal(repaired?.turnBaseline, null);
  assert.equal(repaired?.error?.outcomeUnknown, false);
  assert.equal(repaired?.error?.manualRetryRequired, true);
  assert.equal(repaired?.payload.text, base.payload.text);
  const uncertain = [
    { ...base, error: { ...base.error, code: 'app_server_response_uncertain' } },
    { ...base, operation: 'steer' as const },
    { ...base, turnId: 'accepted-turn' },
    { ...base, result: { turnId: 'accepted-turn' } },
    { ...base, runtimeSessionId: 'different-thread' },
    { ...base, error: { ...base.error, message: 'lost response: thread thread_1 already has an active writer' } },
  ];
  for (const [index, record] of uncertain.entries()) {
    const id = `uncertain-${index}`;
    await store.create({ ...record, id });
    assert.equal((await store.read('alice', id))?.status, 'outcome_unknown');
  }
  assert.equal(await store.read('bob', base.id), null);
});

test('legacy uncertain failures migrate to non-terminal receipts and survive retention pruning', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-unknown-receipt-'));
  try {
    const store = new FileSessionSubmissionStore({ stateDir, terminalRetentionMs: 1 });
    const value = payload();
    const now = new Date().toISOString();
    const base = {
      id: 'uncertain', ownerUserId: 'alice', payloadHash: hashSessionSubmissionPayload(value), payload: value,
      status: 'outcome_unknown' as const, sessionId: 'thread_1', runtimeSessionId: 'thread_1',
      turnBaseline: [], turnId: null, result: null,
      error: { code: 'internal_error', message: 'lost acknowledgement', retryable: true, outcomeUnknown: true },
      createdAt: now, updatedAt: now,
    };
    await store.create(base);
    const filename = path.join(stateDir, 'session-submissions.json');
    const legacy = JSON.parse(await fs.readFile(filename, 'utf8'));
    for (const record of Object.values(legacy.submissions) as any[]) {
      record.status = 'failed';
      record.updatedAt = '2020-01-01T00:00:00.000Z';
    }
    await fs.writeFile(filename, JSON.stringify(legacy));
    const reopened = new FileSessionSubmissionStore({ stateDir, terminalRetentionMs: 1 });
    assert.equal((await reopened.read('alice', 'uncertain'))?.status, 'outcome_unknown');
    await reopened.create({ ...base, id: 'next', status: 'queued', error: null });
    assert.equal((await reopened.read('alice', 'uncertain'))?.status, 'outcome_unknown');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('session submission store normalizes optional webhook metadata without changing file version', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-webhook-submission-metadata-'));
  const store = new FileSessionSubmissionStore({ stateDir });
  const value = payload();
  const now = new Date().toISOString();
  await store.create({
    id: 'webhook-request:abc',
    ownerUserId: 'alice',
    payloadHash: hashSessionSubmissionPayload(value),
    payload: value,
    status: 'failed',
    sessionId: 'thread_1',
    runtimeSessionId: 'thread_1',
    turnBaseline: null,
    turnId: null,
    result: null,
    error: { code: 'session_busy', message: 'busy', retryable: true, activeTurnId: 'turn_active' },
    source: 'webhook',
    clientRequestId: 'fsmsg:one',
    requestFingerprint: 'fingerprint',
    deliveryMode: 'reject_if_busy',
    createdAt: now,
    updatedAt: now,
  });

  const reopened = new FileSessionSubmissionStore({ stateDir });
  const record = await reopened.read('alice', 'webhook-request:abc');
  assert.equal(record?.source, 'webhook');
  assert.equal(record?.clientRequestId, 'fsmsg:one');
  assert.equal(record?.requestFingerprint, 'fingerprint');
  assert.equal(record?.deliveryMode, 'reject_if_busy');
  assert.equal(record?.error?.activeTurnId, 'turn_active');
  assert.equal(JSON.parse(await fs.readFile(path.join(stateDir, 'session-submissions.json'), 'utf8')).version, 1);

  await fs.rm(stateDir, { recursive: true, force: true });
});

test('session submission store prunes expired and excess terminal records on create', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-submission-retention-'));
  const store = new FileSessionSubmissionStore({
    stateDir,
    terminalRetentionMs: 60_000,
    maxTerminalRecordsPerOwner: 2,
  });
  const createRecord = async (id: string, status: 'queued' | 'submitted', updatedAt: string) => {
    const value = payload({ text: id });
    await store.create({
      id,
      ownerUserId: 'alice',
      payloadHash: hashSessionSubmissionPayload(value),
      payload: value,
      status,
      sessionId: status === 'submitted' ? `thread_${id}` : null,
      runtimeSessionId: status === 'submitted' ? `thread_${id}` : null,
      turnBaseline: null,
      turnId: status === 'submitted' ? `turn_${id}` : null,
      result: status === 'submitted' ? { turnId: `turn_${id}` } : null,
      error: null,
      createdAt: updatedAt,
      updatedAt,
    });
  };
  const now = Date.now();
  await createRecord('expired', 'submitted', new Date(now - 120_000).toISOString());
  await createRecord('older-retained', 'submitted', new Date(now - 20_000).toISOString());
  await createRecord('newer-retained', 'submitted', new Date(now - 10_000).toISOString());
  await createRecord('new-request', 'queued', new Date(now).toISOString());

  assert.equal(await store.read('alice', 'expired'), null);
  assert.equal(await store.read('alice', 'older-retained'), null);
  assert.equal((await store.read('alice', 'newer-retained'))?.status, 'submitted');
  assert.equal((await store.read('alice', 'new-request'))?.status, 'queued');
});
