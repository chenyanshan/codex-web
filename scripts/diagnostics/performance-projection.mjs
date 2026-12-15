// Isolate server CPU for assistant event retention from I/O and browser rendering.
import assert from 'node:assert/strict';
import { CodexWebEventBus } from '../../packages/codex-web/dist/event_bus.js';
import { MAX_STREAM_TEXT_BYTES, truncateUtf8 } from '../../packages/codex-web/dist/event_memory.js';

const normal = Array.from({ length: 10_000 }, (_, i) => '片段' + i + '🌊 ');
const saturated = Array.from({ length: 256 }, (_, i) => '输出片段' + i + ' ');
function sample(chunks, seed = '') {
  const bus = new CodexWebEventBus();
  const event = { type: 'assistant.delta', turnId: 'test', threadId: 'thread', itemId: 'a', phase: 'final_answer' };
  let text = seed;
  if (text) bus.append('test', { ...event, id: 'initial', eventType: 'started', text });
  const start = performance.now();
  for (const [i, delta] of chunks.entries()) {
    text += delta;
    bus.append('test', { ...event, id: 'd' + i, eventType: 'delta', text, delta });
  }
  const elapsed = performance.now() - start;
  const answer = bus.snapshot('test')[0].event.text;
  assert.ok(answer === (seed ? chunks.reduce((value, delta) => truncateUtf8(value + delta, MAX_STREAM_TEXT_BYTES), seed) : text));
  return Number(elapsed.toFixed(2));
}
const samples = Array.from({ length: 5 }, () => ({
  normal: sample(normal),
  saturated: sample(saturated, '🌊'.repeat(MAX_STREAM_TEXT_BYTES / 4)),
}));
const medians = Object.fromEntries(Object.keys(samples[0]).map(key =>
  [key, samples.map(row => row[key]).sort((a, b) => a - b)[2]]));
console.log(JSON.stringify({ node: process.version, samples, medians }, null, 2));
