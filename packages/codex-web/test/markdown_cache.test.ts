import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

async function harness(render = (text: string, options: { documentMode: boolean }) => `${options.documentMode}:${text}`) {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const context = vm.createContext({ shared: false, calls: 0, render });
  const budgetStart = source.indexOf('function exceedsMessageRenderBudget(');
  vm.runInContext(`${source.slice(source.indexOf('const markdownResultCache ='), source.indexOf('let promptDraftPersistTimer ='))}
    ${source.match(/^const MESSAGE_RENDER_LIMIT = .*;$/mu)?.[0]}
    ${source.slice(budgetStart, source.indexOf('\nfunction ', budgetStart + 1))}
    const isShareContext = () => shared;
    const MARKDOWN_RENDERER = { renderMarkdown: (...args) => { calls++; return render(...args); } };
    ${source.slice(source.indexOf('function renderMarkdown('), source.indexOf('function canRenderSessionFileLink('))}
    globalThis.draw = renderMarkdown;
    globalThis.clear = clearMarkdownCache;
    globalThis.stats = () => ({ count: markdownResultCache.size, bytes: markdownResultCacheBytes, limit: MAX_MARKDOWN_CACHE_BYTES });
  `, context);
  return context;
}

test('markdown reuse remains isolated by document mode and sharing context', async () => {
  const h = await harness();
  assert.equal(h.draw('message'), 'false:message');
  assert.equal(h.draw('message'), 'false:message');
  assert.equal(h.calls, 1);
  assert.equal(h.draw('message', true), 'true:message');
  h.shared = true;
  assert.equal(h.draw('message', true), 'true:message');
  assert.equal(h.calls, 3);
  assert.equal(h.stats().count, 1);
  h.clear();
  assert.equal(h.stats().bytes, 0);
  assert.equal(h.stats().count, 0);
  h.draw('message', true);
  assert.equal(h.calls, 4);
});

test('expanded HTML is bounded by total retained text as well as entry count', async () => {
  const h = await harness(text => `${text}:${'x'.repeat(300_000)}`);
  for (let i = 0; i < 120; i++) {
    assert.equal(h.draw(`record ${i}`).length, 300_000 + `record ${i}:`.length);
    assert.ok(h.stats().bytes <= h.stats().limit);
    assert.ok(h.stats().count <= 100);
  }
  assert.ok(h.stats().count < 8, 'HTML expansion determines capacity, not only the small input');
  const before = h.calls;
  h.draw('record 119');
  assert.equal(h.calls, before, 'the newest result is retained');
  h.draw('record 0');
  assert.equal(h.calls, before + 1, 'evicted output is reproducible');
});

test('oversized input or output remains complete without being retained in the cache', async () => {
  const input = 'q'.repeat(50_001);
  const plain = await harness(text => text);
  assert.equal(plain.draw(input), input);
  assert.equal(plain.stats().count, 0);
  const expanded = 'x'.repeat(2_100_000);
  const h = await harness(() => expanded);
  assert.equal(h.draw('small input'), expanded);
  assert.equal(h.stats().bytes, 0);
  assert.equal(h.stats().count, 0);
});

test('cache hits refresh recency and oversized element trees are not retained', async () => {
  const h = await harness();
  for (let index = 0; index < 100; index++) h.draw(`entry ${index}`);
  h.draw('entry 0'); h.draw('entry 100');
  const before = h.calls;
  h.draw('entry 0'); assert.equal(h.calls, before);
  h.draw('entry 1'); assert.equal(h.calls, before + 1, 'evict the least recently used record');
  const html = '<p>output</p>'.repeat(1025);
  const expanded = await harness(() => html);
  assert.equal(expanded.draw('x'.repeat(200)), html);
  assert.equal(expanded.stats().count, 0);
});
