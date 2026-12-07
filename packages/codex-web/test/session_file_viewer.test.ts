import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const MiB = 1024 * 1024;
const [recovery, viewer] = await Promise.all(['network-recovery.js', 'session-file-viewer.js'].map(
  name => readFile(new URL(`../public/${name}`, import.meta.url), 'utf8'),
));

function harness(fetch: (url: string, options: RequestInit) => Promise<Response>) {
  const file = {
    name: 'notes.md', kind: 'markdown', mimeType: 'text/markdown', sizeBytes: 1024,
    totalBytes: 1024, previewTruncated: true, contentUrl: '/api/sessions/s1/files/f1/content',
  };
  const state = {
    token: 'opaque', authSession: { principal: { userId: 'alice' } },
    currentSessionFile: file, currentSessionFilePath: '/repo/notes.md',
    currentSessionFileContent: '# Readable preview', currentSessionFileError: '',
  };
  const creates: Blob[] = [];
  const revokes: string[] = [];
  const timers = new Map();
  const submissions: any[] = [];
  const anchors: string[] = [];
  const attached = new Set();
  const controls = new Map(['download-full-session-file', 'session-file-download-feedback', 'session-file-download-status', 'cancel-session-file-download']
    .map(id => [`#${id}`, { dataset: {}, disabled: false, hidden: true, textContent: '', click: () => {} }]));
  let authFailures = 0, renders = 0, markdownRenders = 0, htmlEscapes = 0;
  class BrowserUrl extends URL {
    static createObjectURL(blob: Blob) { creates.push(blob); return `blob:${creates.length}`; }
    static revokeObjectURL(url: string) { revokes.push(url); }
  }
  const context = vm.createContext({
    fetch, URL: BrowserUrl, Blob, AbortController, TextDecoder,
    window: { location: { origin: 'http://codex.test' } },
    document: {
      querySelector: (selector: string) => controls.get(selector),
      body: { appendChild: (element: unknown) => attached.add(element) },
      createElement: (tag: string) => ({
        tag, fields: [] as unknown[], href: '', target: '', action: '',
        appendChild(field: unknown) { this.fields.push(field); },
        remove() { attached.delete(this); },
        click() { anchors.push(this.href); },
        submit() { submissions.push({ action: this.action, target: this.target, fields: this.fields }); },
      }),
    },
    setTimeout: (callback: () => void, ms: number) => {
      if (ms !== 60000) return setTimeout(callback, ms);
      const timer = Symbol();
      timers.set(timer, callback);
      return timer;
    },
    clearTimeout: (timer: NodeJS.Timeout | symbol) => {
      if (typeof timer === 'symbol') timers.delete(timer);
      else clearTimeout(timer);
    },
  });
  vm.runInContext(recovery + '\n' + viewer, context);
  const renderer = context.CodexWebFileViewer.createRenderer({
    state, renderMarkdown: (text: string) => { markdownRenders++; return `<p>${text}</p>`; }, escapeAttribute: (text: string) => { htmlEscapes++; return text; },
    getOwner: () => 's1', loadIsCurrent: (controller: AbortController) => !controller.signal.aborted,
    render: () => { renders++; }, t: (label: string) => label, isShareContext: () => false,
    onAuthError: () => { authFailures++; },
    listen: (element: { click: () => void }, _type: string, callback: () => void) => { element.click = callback; },
  });
  const button = controls.get('#download-full-session-file')!;
  const status = controls.get('#session-file-download-status')!;
  const cancel = controls.get('#cancel-session-file-download')!;
  renderer.bindFullDownload();
  return { renderer, state, file, button, status, cancel, creates, revokes, timers, anchors, attached, submissions,
    authFailures: () => authFailures, renders: () => renders, markdownRenders: () => markdownRenders, htmlEscapes: () => htmlEscapes };
}

function overflowingBody() {
  let queue = 0, cancellations = 0;
  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(queue++ ? 1 : 8 * MiB));
    },
    cancel() { cancellations++; return new Promise<void>(() => {}); },
  }, { highWaterMark: 0 });
  return { stream, cancellations: () => cancellations };
}

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

test('binary preview measures bytes even when both metadata and response length report a tiny file', async () => {
  const overflow = overflowingBody();
  const h = harness(async () => new Response(overflow.stream, { headers: { 'Content-Length': '4' } }));
  Object.assign(h.file, { kind: 'pdf', mimeType: 'application/pdf', sizeBytes: 4 });
  await h.renderer.loadResolvedSessionFile(h.file, new AbortController());
  assert.equal(h.file.previewUnavailable, 'This file is too large to preview.');
  assert.equal(h.file.requiresNativeDownload, true);
  assert.equal(h.creates.length, 0);
  assert.equal(overflow.cancellations(), 1);
  assert.equal(overflow.stream.locked, false);
});

test('oversized image headers are rejected before a preview URL is created', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  png.writeUInt32BE(8192, 16);
  png.writeUInt32BE(8192, 20);
  const h = harness(async () => new Response(new Uint8Array(png)));
  Object.assign(h.file, { kind: 'image', mimeType: 'image/png', name: 'oversized.png', sizeBytes: png.length });
  await h.renderer.loadResolvedSessionFile(h.file, new AbortController());
  assert.equal(h.file.previewUnavailable, 'This file is too large to preview.');
  assert.equal(h.creates.length, 0);
});

test('cancel wakes a stalled download read, releases its lock and keeps the preview ready for retry', async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    pull: () => new Promise<void>(() => {}),
    cancel: () => { cancelled = true; return new Promise<void>(() => {}); },
  });
  let response = new Response(stream);
  const h = harness(async () => response);
  h.button.click();
  await flush();
  assert.equal(stream.locked, true);
  assert.equal(h.button.disabled, true);
  assert.equal(h.cancel.hidden, false);
  h.cancel.click();
  await flush();
  assert.equal(cancelled, true);
  assert.equal(stream.locked, false);
  assert.equal(h.status.textContent, '');
  assert.equal(h.button.disabled, false);
  assert.equal(h.state.currentSessionFileContent, '# Readable preview');
  assert.equal(h.renders(), 0);
  response = new Response('complete file');
  h.button.click();
  await flush();
  assert.equal(h.status.textContent, 'Download sent to the browser.');
  assert.equal(await h.creates[0].text(), 'complete file');
});

test('a download failure remains local and its retry replaces the old feedback', async () => {
  let attempt = 0;
  const h = harness(async () => ++attempt === 1
    ? Response.json({ error: 'file_busy' }, { status: 503 })
    : new Response('complete'));
  h.state.currentSessionFileError = 'existing preview notice';
  h.button.click();
  await flush();
  assert.equal(h.status.textContent, 'Download failed. Try again.');
  assert.equal(h.state.currentSessionFileError, 'existing preview notice');
  h.button.click();
  assert.equal(h.status.textContent, 'Preparing download…');
  await flush();
  assert.equal(h.status.textContent, 'Download sent to the browser.');
  assert.equal(h.state.currentSessionFileError, 'existing preview notice');
  h.button.click();
  await flush();
  assert.deepEqual(h.anchors, ['blob:1', 'blob:2']);
  assert.deepEqual(h.revokes, ['blob:1']);
  assert.equal(h.timers.size, 1);
  for (const expire of h.timers.values()) expire();
  assert.deepEqual(h.revokes, ['blob:1', 'blob:2']);
});

test('a late rejection from a previous principal cannot log out the current principal or overwrite its feedback', async () => {
  let release!: (response: Response) => void;
  let attempt = 0;
  const h = harness(async () => ++attempt === 1
    ? new Promise<Response>(resolve => { release = resolve; })
    : new Response('current file'));
  h.button.click();
  h.state.authSession = { principal: { userId: 'bob' } };
  h.state.token = 'replacement';
  h.state.currentSessionFile = { ...h.file, name: 'new file.md' };
  h.renderer.discardFullDownload();
  h.renderer.bindFullDownload();
  h.button.click();
  const late = Response.json({ error: 'auth_required' }, { status: 401 });
  release(late);
  await flush();
  assert.equal(late.bodyUsed, true);
  assert.equal(late.body?.locked, false);
  assert.equal(h.authFailures(), 0);
  assert.equal(h.status.textContent, 'Download sent to the browser.');
  assert.equal(h.creates.length, 1);
  assert.equal(await h.creates[0].text(), 'current file');
});

test('a successful read cannot save the file after its principal changes', async () => {
  let release!: (response: Response) => void;
  const h = harness(async () => new Promise<Response>(resolve => { release = resolve; }));
  h.button.click();
  h.state.authSession = { principal: { userId: 'bob' } };
  release(new Response('previous account data'));
  await flush();
  assert.equal(h.anchors.length, 0);
  assert.equal(h.creates.length, 0);
  assert.equal(h.submissions.length, 0);
});

test('growing a buffered download switches to form POST and retains only its empty target', async () => {
  const overflow = overflowingBody();
  const calls: { url: string, headers: HeadersInit | undefined }[] = [];
  const h = harness(async (url, options) => {
    calls.push({ url, headers: options.headers });
    return new Response(overflow.stream);
  });
  h.button.click();
  await flush();
  assert.deepEqual(calls.map(call => call.url), ['/api/sessions/s1/files/f1/content']);
  assert.equal(new Headers(calls[0].headers).get('Authorization'), 'Bearer opaque');
  assert.equal(h.creates.length, 0);
  assert.equal(overflow.cancellations(), 1);
  assert.equal(overflow.stream.locked, false);
  assert.equal(h.submissions[0].action, '/api/sessions/s1/files/f1/download');
  assert.equal(h.submissions[0].fields.length, 1);
  assert.equal(h.submissions[0].fields[0].name, 'access_token');
  assert.equal(h.submissions[0].fields[0].value, 'opaque');
  assert.deepEqual([...h.attached].map((element: any) => element.tag), ['iframe']);
  assert.equal(h.cancel.hidden, true);
});

test('preview replacement and teardown revoke both preview and completed download URLs', async () => {
  const h = harness(async () => new Response(new Uint8Array([1, 2, 3])));
  Object.assign(h.file, { kind: 'pdf', mimeType: 'application/pdf', previewTruncated: false });
  await h.renderer.loadResolvedSessionFile(h.file, new AbortController());
  assert.equal(h.creates.length, 1);
  await h.renderer.loadResolvedSessionFile(h.file, new AbortController());
  assert.deepEqual(h.revokes, ['blob:1']);
  h.button.click(); await flush(); await flush();
  assert.equal(h.creates.length, 3);
  h.renderer.discardFullDownload(); h.renderer.revokeSessionFileObjectUrl();
  assert.deepEqual(h.revokes, ['blob:1', 'blob:3', 'blob:2']);
  assert.equal(h.timers.size, 0);
});
test('unchanged Markdown and HTML previews reuse rendering and teardown releases their cache', () => {
  const h = harness(async () => new Response('unused'));
  for (let i = 0; i < 50; i++) h.renderer.renderSessionFileDocument(h.file);
  assert.equal(h.markdownRenders(), 1);
  h.state.currentSessionFileContent = 'changed';
  h.renderer.renderSessionFileDocument(h.file); assert.equal(h.markdownRenders(), 2);
  Object.assign(h.file, { kind: 'html' });
  h.renderer.renderSessionFileDocument(h.file);
  const escapes = h.htmlEscapes();
  for (let i = 0; i < 50; i++) h.renderer.renderSessionFileDocument(h.file);
  assert.equal(h.htmlEscapes(), escapes);
  h.renderer.discardFullDownload(); h.renderer.renderSessionFileDocument(h.file);
  assert.ok(h.htmlEscapes() > escapes);
});
