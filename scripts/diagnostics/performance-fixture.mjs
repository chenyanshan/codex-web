import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { AuthStore } from '../../packages/codex-web/dist/auth_store.js';
import { HybridAuthStore } from '../../packages/codex-web/dist/hybrid_auth_store.js';
import { FileIdentityStore } from '../../packages/codex-web/dist/identity_store.js';
import { loadServiceConfig } from '../../packages/codex-web/dist/config.js';
import { CodexWebRuntime } from '../../packages/codex-web/dist/runtime.js';
import { createCodexWebServer } from '../../packages/codex-web/dist/server.js';
import { FileSessionSettingsStore } from '../../packages/codex-web/dist/session_settings_store.js';
import { FileSessionTimelineStore } from '../../packages/codex-web/dist/session_timeline_store.js';

export const workload = { sessions: 300, turns: 1000, deltas: 2048, archives: 128 };
const chunks = Array.from({ length: workload.deltas }, (_, i) =>
  '输出片段' + i + (i % 32 ? ' ' : '🌊 ') + (i === workload.deltas - 1 ? 'stream-end' : ''));
export const answer = chunks.join('');

function turn(index, question, text) {
  return { id: 'turn-' + index, status: 'completed', items: [
    { id: 'q-' + index, type: 'userMessage', role: 'user', text: question },
    { id: 'a-' + index, type: 'agentMessage', role: 'assistant', phase: 'final_answer', text },
  ] };
}

// The only synthetic boundary is the provider. Never start a model or read a user's Codex profile.
export async function withFixture(run) {
  const root = await mkdtemp(join(tmpdir(), 'codex-web-performance-'));
  const previousHome = process.env.CODEX_HOME;
  process.env.CODEX_HOME = root;
  let server, runtime, finish;
  try {
    const directory = join(root, 'archived_sessions');
    await mkdir(directory);
    const payload = JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user',
      content: [{ type: 'input_text', text: 'a'.repeat(8000) }] } });
    for (let i = 0; i < workload.archives; i++) {
      const head = JSON.stringify({ type: 'session_meta', payload: { id: 'archived-' + i, instructions: 'b'.repeat(24576) } });
      await writeFile(join(directory, 'rollout-' + i + '.jsonl'), head + '\n' + (payload + '\n').repeat(62));
    }
    const config = { ...loadServiceConfig({ homeDir: root, env: { CODEX_WEB_STATE_DIR: root } }), host: '127.0.0.1', port: 0 };
    const identityStore = new FileIdentityStore({ identityPath: join(root, 'identity.json') });
    const auth = new HybridAuthStore({ legacyAuth: new AuthStore(config), identityStore });
    const password = randomUUID();
    await auth.setPassword(password);
    const { token } = await auth.login({ password, deviceName: 'benchmark' });
    const sessions = Array.from({ length: workload.sessions }, (_, i) => ({
      threadId: 'session-' + i, title: '会话记录 ' + i, preview: 'Review workspace changes ' + i,
      cwd: root, updatedAt: Date.now() - i * 10000, turns: [],
    }));
    const turns = Array.from({ length: workload.turns }, (_, i) => turn(i, 'Review change ' + i,
      'Answer ' + i + '\n\n' + '检查工作区的 **变更** 和构建结果。\n\n'.repeat(6)));
    let historyReads = 0;
    const client = {
      listModels: async () => [], readUsage: async () => null,
      listThreads: async ({ cursor, limit, archived }) => {
        const start = Number(cursor), end = start + limit;
        return { items: archived ? [] : sessions.slice(start, end), nextCursor: !archived && end < sessions.length ? String(end) : null };
      },
      readThread: async (id, include) => {
        if (include) historyReads++;
        const session = sessions[Number(id.slice('session-'.length))];
        return include ? { ...session, turns } : session;
      },
      resumeThread: async () => sessions[0], writeConfigValue: async () => {},
      startTurn: async args => {
        const result = new Promise(resolve => { finish = resolve; });
        await args.onTurnStarted({ threadId: args.threadId, turnId: 'turn-live' });
        callbacks = args;
        return result;
      },
      stop: async () => { finish?.({ threadId: 'session-0', turnId: 'turn-live', status: 'interrupted' }); },
    };
    let callbacks;
    runtime = new CodexWebRuntime({
      client, logger: { warn: console.warn, error: console.error }, defaultCwd: root, canonicalTimelinePath: join(root, 'canonical.sqlite'),
      canonicalTimelineMaxBytes: config.timelineMaxBytes, canonicalTimelineMaxEntriesPerSession: config.timelineMaxEntriesPerSession,
      settingsStore: new FileSessionSettingsStore({ settingsPath: join(root, 'session-settings.json') }),
      timelineStore: new FileSessionTimelineStore({ timelinePath: join(root, 'session-timeline.json'),
        maxEntriesPerSession: config.timelineMaxEntriesPerSession, maxBytes: config.timelineMaxBytes }),
    });
    server = createCodexWebServer({ config, auth, identityStore, runtime });
    await server.start();
    async function stream() {
      let text = '';
      for (let i = 0; i < workload.deltas; i++) {
        const delta = chunks[i];
        text += delta;
        await callbacks.onProgress({ itemId: 'a-live', text, delta, outputKind: 'final_answer', eventType: 'delta' });
        if (i % 16 === 15) await setImmediate();
      }
    }
    function complete() {
      turns.push(turn('live', callbacks.inputText, answer));
      sessions[0].updatedAt++;
      finish({ threadId: 'session-0', turnId: 'turn-live', status: 'completed', outputText: answer });
    }
    return await run({ baseUrl: server.baseUrl, token, stream, complete, historyReads: () => historyReads,
      archived: () => runtime.isSessionArchived('session-0') });
  } finally {
    if (previousHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previousHome;
    await server?.stop();
    await runtime?.stop();
    await rm(root, { recursive: true, force: true });
  }
}
