// A real app-server sends its goal request to a loopback-only fake provider.
// No host credentials, real inference, or production threads are used.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CodexAppClient } from '../../packages/codex-native-api/src/codex_app_client.js';
import { isolatedEnvironment } from './support.js';

const { values } = parseArgs({ options: { 'codex-bin': { type: 'string' } } });
assert.ok(values['codex-bin'] && path.isAbsolute(values['codex-bin']), 'Pass an absolute --codex-bin path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-goal-settings-'));
const home = path.join(root, 'home'), cwd = path.join(root, 'project');
fs.mkdirSync(home); fs.mkdirSync(cwd);
let accept!: (body: any) => void;
const requestReceived = new Promise<any>(resolve => { accept = resolve; });
const provider = http.createServer(async (request, response) => {
  if (request.method !== 'POST' || request.url !== '/v1/responses') {
    response.writeHead(404); response.end(); return;
  }
  let body = '';
  for await (const chunk of request) body += chunk;
  accept(JSON.parse(body));
  // Hold the response until cleanup, avoiding automatic follow-up turns.
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  response.flushHeaders();
});
await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
const port = (provider.address() as { port: number }).port;
fs.writeFileSync(path.join(home, 'config.toml'), `model = "gpt-6-astra"
model_reasoning_effort = "high"
model_provider = "goal_fixture"
[model_providers.goal_fixture]
name = "Isolated goal fixture"
base_url = "http://127.0.0.1:${port}/v1"
wire_api = "responses"
requires_openai_auth = false
`, { mode: 0o600 });
const env = isolatedEnvironment(home);
let ownedProcessGroup: number | undefined;
const client = new CodexAppClient({ codexCliBin: fs.realpathSync(values['codex-bin']!),
  spawnImpl: ((command: string, args: string[], options: any) => {
    // npm's Codex launcher has a native child. Own a separate process group so
    // cleanup also reaches that child after the launcher exits.
    const child = spawn(command, args, { ...options, env, cwd, detached: process.platform !== 'win32' });
    if (process.platform !== 'win32') ownedProcessGroup = child.pid;
    return child;
  }) as typeof spawn,
});
let timeout: ReturnType<typeof setTimeout> | undefined;
try {
  await client.start();
  const thread = await client.startThread({ cwd, model: 'gpt-6-astra', sandboxMode: 'read-only', approvalPolicy: 'never' });
  const goal = client.startThreadGoal({ threadId: thread.threadId, origin: 'user', objective: 'Reply done.', turnSettings: {
    cwd, model: 'gpt-6-astra', effort: 'max', sandboxMode: 'read-only', approvalPolicy: 'never',
  } });
  void goal.catch(() => {});
  const request = await Promise.race([
    requestReceived,
    goal.then(() => { throw new Error('Goal finished without reaching the isolated provider'); }),
    new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('No goal request within 15 seconds')), 15000); }),
  ]);
  assert.equal(request.reasoning?.effort, 'max');
  assert.equal(request.model, 'gpt-6-astra');
  console.log(JSON.stringify({ status: 'passed', model: request.model, configuredDefault: 'high', requestedEffort: request.reasoning.effort, realInference: false, isolatedHome: true }));
} finally {
  clearTimeout(timeout);
  await client.stop();
  if (ownedProcessGroup) {
    try { process.kill(-ownedProcessGroup, 'SIGKILL'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
  }
  provider.closeAllConnections();
  await new Promise<void>(resolve => provider.close(() => resolve()));
  fs.rmSync(root, { recursive: true, force: true });
}
