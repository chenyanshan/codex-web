// Run separately so the browser fixture never needs a Codex installation.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexAppClient } from '../../packages/codex-native-api/dist/index.js';

const samples = [];
const previousHome = process.env.CODEX_HOME;
for (let i = 0; i < 5; i++) {
  const root = await mkdtemp(join(tmpdir(), 'codex-native-speed-'));
  process.env.CODEX_HOME = root;
  try {
    const client = new CodexAppClient({ codexCliBin: 'codex' });
    try {
      const start = performance.now();
      await client.start();
      const connected = performance.now();
      const list = await client.listThreads({ limit: 100 });
      const listed = performance.now();
      assert.equal(list.items.length, 0);
      const thread = await client.startThread({ cwd: root, ephemeral: true, sandboxMode: 'read-only' });
      const created = performance.now();
      const metadata = await client.readThread(thread.threadId, false);
      const read = performance.now();
      assert.equal(metadata?.threadId, thread.threadId);
      samples.push({ start: connected - start, list: listed - connected, create: created - listed, read: read - created });
    } finally { await client.stop(); }
  } finally {
    if (previousHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previousHome;
    await rm(root, { recursive: true, force: true });
  }
}
const medians = Object.fromEntries(Object.keys(samples[0]).map(key =>
  [key, samples.map(row => row[key]).sort((a, b) => a - b)[2]]));
console.log(JSON.stringify({ node: process.version, medians, samples }, (_, value) =>
  typeof value === 'number' ? Number(value.toFixed(2)) : value, 2));
