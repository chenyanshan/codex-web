import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../public/work-details-view.js', import.meta.url), 'utf8');
const escapeHtml = (value: unknown) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const load = (globals = {}, before = '') => vm.runInNewContext(`${before}\n${source}\nCodexWebWorkView;`, globals);

test('retained text parts preserve exact CRLF and surrogate pair boundaries and stay within the display budget', () => {
  const { readTextPage } = load();
  const source = `${'x'.repeat(8094)}\r\n${'y'.repeat(8093)}😃\r${'下一行'.repeat(8192)}`;
  const { count } = readTextPage(source, 0);
  const chunks = [];
  for (let index = 0; index < count; index++) {
    const page = readTextPage(source, index);
    assert.equal(page.index, index);
    assert.ok(page.text.length <= 8192);
    assert.ok(!/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u.test(page.text));
    if (page.text.endsWith('\r')) assert.notEqual(source[page.end], '\n');
    chunks.push(page.text);
  }
  assert.equal(chunks.join(''), source);
  assert.equal(readTextPage(source, Number.MAX_SAFE_INTEGER).index, count - 1);
});

test('ordinary terminal escapes around a page seam stay intact for display and exact export', () => {
  const { readTextPage } = load();
  const control = '\x1b[31m';
  for (let prefix = 8091; prefix < 8095; prefix++) {
    const original = 'x'.repeat(prefix) + control + 'red output\x1b[0m';
    const first = readTextPage(original, 0);
    const next = readTextPage(original, 1);
    assert.equal(first.end, prefix);
    assert.ok(next.text.startsWith(control));
    assert.equal(first.text + next.text, original);
    assert.ok(first.text.length <= 8192 && next.text.length <= 8192);
  }
});

test('diff pages bound rows and characters while resuming hunk counters, files, and long lines', () => {
  const longLine = `+${'x'.repeat(8190)}😃${'long line '.repeat(1000)}`;
  const source = [
    'diff --git a/a.js b/a.js', '--- a/a.js', '+++ b/a.js',
    '@@ -12,81 +200,82 @@', '+++ actual added code',
    ...Array.from({ length: 81 }, (_, i) => ` context ${i}`),
    '@@ -1,0 +300,2 @@', longLine, '+after long line',
    'diff --git a/b.js b/b.js', '--- a/b.js', '+++ b/b.js',
    '@@ -2,2 +5,2 @@', '-removed', '+added <script>', ' context',
  ].join('\r\n');
  const pager = load().createDiffPager(source);
  const parts = [];
  const rows = [];
  let priorEnd = 0;
  for (let index = 0; ; index++) {
    const page = pager(index);
    assert.equal(page.start, priorEnd);
    assert.ok(page.end - page.start <= 8192);
    assert.ok(page.rows.length <= 80);
    assert.equal(page.index, index);
    const part = source.slice(page.start, page.end);
    assert.ok(!/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u.test(part));
    assert.ok(!part.endsWith('\r'));
    priorEnd = page.end;
    parts.push(part);
    rows.push(...page.rows);
    if (!page.more) {
      assert.equal(page.count, parts.length);
      assert.equal(page.end, source.length);
      const first = pager(0);
      assert.equal(first.index, 0);
      assert.equal(first.rows.length, 80);
      break;
    }
  }
  assert.equal(parts.join(''), source);
  const actualAdd = rows.find(row => row.text === '+++ actual added code');
  assert.equal(actualAdd.kind, 'added');
  assert.equal(actualAdd.new, 200);
  assert.equal(pager(1).rows[0].old, 87);
  assert.equal(pager(1).rows[0].new, 276);
  assert.equal(source.slice(pager(1).fileAt).split('\r\n', 1)[0], '+++ b/a.js');
  const fragments = rows.filter(row => row.text.startsWith('+xxxx') || row.continued);
  assert.equal(fragments.map(row => row.text).join(''), longLine);
  assert.equal(fragments[0].new, 300);
  assert.ok(fragments.slice(1).every(row => row.kind === 'added' && row.old === '' && row.new === '' && row.continued));
  assert.equal(rows.find(row => row.text === '+after long line').new, 301);
  assert.equal(rows.find(row => row.text === '-removed').old, 2);
  assert.equal(rows.find(row => row.text === '+added <script>').new, 5);
});

test('diff position indexing reads on demand and still seeks older parts after checkpoint compaction', () => {
  let reads = 0;
  const { createDiffPager } = load({ recordCodeRead() { reads++; } }, `
    const charCodeAt = String.prototype.charCodeAt;
    String.prototype.charCodeAt = function (offset) {
      recordCodeRead();
      return charCodeAt.call(this, offset);
    };
  `);
  const source = '@@ -1,0 +10,42000 @@\n' + '+\n'.repeat(42000);
  const pager = createDiffPager(source);
  const first = pager(0);
  assert.equal(first.rows.length, 80);
  assert.ok(reads < 1000);
  const last = pager(Number.MAX_SAFE_INTEGER);
  assert.equal(last.end, source.length);
  assert.equal(last.rows.at(-1).new, 42009);
  assert.equal(pager(208).rows[0].new, 16649);
  assert.equal(pager(1).rows[0].new, 89);
  assert.equal(pager(0).end, first.end);
});

test('work excerpts bound preformatting and per-activity diff row markup before opening a reader', () => {
  const parseLengths: number[] = [];
  const ansiScanLengths: number[] = [];
  const view = load({ JSON: { stringify: JSON.stringify,
    parse(value: string) { parseLengths.push(value.length); return JSON.parse(value); },
  }, recordAnsi(value: number) { ansiScanLengths.push(value); } }, `
    const replace = String.prototype.replace;
    String.prototype.replace = function (pattern, replacement) {
      if (pattern?.source.startsWith('\\\\x1b')) recordAnsi(this.length);
      return replace.call(this, pattern, replacement);
    };
  `).createRenderer({ t: String, startCase: String, escapeHtml, escapeAttribute: escapeHtml, hasSummaryValue: Boolean });
  const diff = ['diff --git a/a.js b/a.js', '--- a/a.js', '+++ b/a.js', '@@ -1 +1,1000 @@', ...Array(1000).fill('+a')].join('\n');
  const wrapped = JSON.stringify({ content: 'x'.repeat(2048) });
  const html = view.renderWorkDetailBody({ kind: 'edit', title: 'a.js', summary: { output: wrapped, diff },
    fileChanges: [0, 1, 2, 3].map(index => ({ path: `test-${index}`, diff })) });
  assert.deepEqual(parseLengths, []);
  assert.ok(ansiScanLengths.length > 0 && ansiScanLengths.every(length => length <= 1200));
  assert.equal((html.match(/class="work-diff-line"/gu) || []).length, 36);
  assert.equal((html.match(/data-work-content-open="Diff"/gu) || []).length, 5);
  assert.match(html, /test-3/u);
  assert.match(html, /"content":"x+/u);
  assert.doesNotMatch(html, new RegExp('x'.repeat(1201), 'u'));
  const short = JSON.stringify({ content: [{ type: 'text', text: '\x1b[32mOK\x1b[0m<script>' }] });
  assert.match(view.renderWorkDetailBody({ kind: 'tool', title: 'check', summary: { output: short } }), /OK&lt;script&gt;/u);
  assert.deepEqual(parseLengths, [short.length]);
});
