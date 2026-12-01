import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../public/message-preview.js', import.meta.url), 'utf8');
const reconciliation = await readFile(new URL('../public/timeline-reconciliation.js', import.meta.url), 'utf8');
const preview = { id: 'legacy', role: 'assistant', contentPreview: true, text: 'Saved excerpt' };
const full = { id: 'canonical', role: 'assistant', text: 'Complete message', timeline: { id: 'canonical', aliases: ['legacy'] } };

function fixture(payload: unknown) {
  const requests: unknown[] = [];
  const context = vm.createContext({});
  vm.runInContext(reconciliation, context);
  vm.runInContext(source, context);
  const reader = context.CodexWebMessagePreview.createRenderer({
    readMessage: async (sessionId: string, ids: string[]) => { requests.push([sessionId, Array.from(ids)]); return payload; },
    normalizeSessionTimelineItem: (item: unknown) => item,
    matchesHistoryAnchor: (item: typeof full, anchor: { id: string }) => item.id === anchor.id || item.timeline?.aliases.includes(anchor.id),
  });
  return { reader, requests };
}

test('a delayed anchored response from a different generation cannot replace the preview', async () => {
  let respond: (payload: unknown) => void = () => {};
  const response = new Promise(resolve => { respond = resolve; });
  const { reader } = fixture(response);
  const startingGeneration = 'old-generation';
  const current = { ...preview, timeline: { id: 'canonical', generation: startingGeneration, version: 4, aliases: ['legacy'] } };
  const restoring = reader.read(current, 'session', { generation: startingGeneration });
  const remote = { ...full, timeline: { ...full.timeline, generation: 'new-generation', version: 5 } };
  respond({ items: [remote], anchorFound: true, timelineCheckpoint: { generation: remote.timeline.generation } });
  const result = await restoring;
  assert.equal(result.message, null);
  assert.equal(result.replacement(current), current);
});

test('a full message replaces only copies whose canonical generation and version allow it', async () => {
  const generation = 'current-generation';
  const restored = { ...full, timeline: { ...full.timeline, generation, version: 4 } };
  const { reader } = fixture({ items: [restored], anchorFound: true, timelineCheckpoint: { generation } });
  const visible = { ...preview, timeline: { ...restored.timeline, version: 3 } };
  const result = await reader.read(visible, 'session', { generation });
  assert.equal(result.replacement(visible).text, restored.text);
  for (const protectedRecord of [
    { ...visible, timeline: { ...visible.timeline, version: 5 } },
    { ...visible, timeline: { ...visible.timeline, generation: 'different-generation' } },
  ]) {
    const collection = [protectedRecord];
    assert.equal(result.replacement(protectedRecord), protectedRecord);
    assert.equal(result.recoverPreview(collection), collection);
  }
  const eligible = result.recoverPreview([visible]);
  assert.equal(eligible[0].text, restored.text);
  assert.equal(eligible[0].id, visible.id);
});

test('anchored message previews restore full text in the existing position and preserve local receipts', async () => {
  const { reader, requests } = fixture({ items: [full] });
  const result = await reader.read(preview, 'session', { signal: new AbortController().signal });
  assert.deepEqual(requests, [['session', ['legacy']]]);
  const old = { ...preview, submissionId: 'receipt', deliveryLabel: 'Server received', historyAnchorId: '@start' };
  const restored = result.recoverPreview([full, old]);
  assert.equal(restored[0], full);
  assert.equal(restored[1].id, old.id);
  assert.equal(restored[1].text, full.text);
  assert.equal(restored[1].contentPreview, undefined);
  assert.equal(restored[1].submissionId, 'receipt');
});

test('anchor misses, resets and mismatched fallback rows cannot replace a saved preview', async () => {
  for (const payload of [
    { items: [full], anchorFound: false },
    { items: [full], anchorFound: true, resetRequired: true },
    { items: [{ ...full, timeline: { id: 'canonical', aliases: ['different'] } }] },
    { items: [{ ...full, contentPreview: true }], anchorFound: true },
  ]) {
    const { reader } = fixture(payload);
    const result = await reader.read(preview, 'session', { signal: new AbortController().signal });
    assert.equal(result.message, null);
  }
});

test('raw reads validate identity while preserving the authorized payload exactly', async () => {
  const text = '  Header\r\n' + 'content 😀\r\n'.repeat(1500) + '\r\n  ';
  const row = { ...full, text, timeline: { ...full.timeline, generation: 'same', version: 3 } };
  const { reader } = fixture({ items: [row], anchorFound: true });
  assert.equal((await reader.readSource(preview, 'session')).item.text, text);
  assert.equal((await reader.readSource({ ...preview, id: 'other' }, 'session')).item, null);
  assert.equal((await reader.readSource({ ...preview, timeline: { ...row.timeline, version: 4 } }, 'session')).item, null);
});

test('raw pages cover a long message without exceeding 8 Ki UTF-16 units or splitting CRLF and emoji', () => {
  const sandbox = vm.createContext({});
  vm.runInContext(source, sandbox);
  const { readPage, updateTail } = sandbox.CodexWebMessagePreview;
  const step = readPage('x'.repeat(9000)).text.length;
  const first = 'a'.repeat(step - 1) + '😀';
  const text = first + 'b'.repeat(2 * step - first.length - 1) + '\r\n' + 'z'.repeat(52_000) + '  ';
  const segments = [];
  const { count } = readPage(text);
  for (let index = 0; index < count; index++) {
    const page = readPage(text, index);
    assert.ok(page.text.length <= 8192);
    assert.doesNotMatch(page.text, /[\r\uD800-\uDBFF]$/u);
    assert.doesNotMatch(page.text, /^[\n\uDC00-\uDFFF]/u);
    segments.push(page.text);
  }
  assert.equal(segments.join(''), text);
  assert.equal(readPage(text, 1_000_000).index, count - 1);
  const delta = 'new tail\r\n😀';
  const next = text + delta;
  const tail = updateTail(text.slice(-8193), delta);
  const latest = Math.ceil(next.length / step) - 1;
  assert.equal(tail.length, 8193);
  assert.equal(readPage(tail, latest, next.length).text, readPage(next, latest).text);
  const lines = 'A complete line\r\n'.repeat(1700);
  const part = readPage(lines).text;
  assert.match(part, /\r\n$/u);
  assert.match(readPage(lines, 1).text, /^A complete line/u);
});
