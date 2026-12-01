import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

test('a preloaded file viewer waits for its versioned stylesheet, shares the load and retries failures', async () => {
  const source = await readFile(new URL('../public/lazy-feature.js', import.meta.url), 'utf8');
  const links: any[] = [];
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const renderer = { render: () => 'ready' };
  const context = {
    CodexWebFileViewer: { createRenderer: () => renderer },
    document: {
      createElement: () => ({ remove() { links.splice(links.indexOf(this), 1); } }),
      head: { appendChild: (link: any) => links.push(link) },
    },
    setTimeout: (callback: () => void) => { timers.set(++timerId, callback); return timerId; },
    clearTimeout: (id: number) => timers.delete(id),
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  const api = (context as any).CodexWebLazyFeature;
  const feature = api.createFeature({ globalName: 'CodexWebFileViewer', stylesheet: '/session-file-viewer.css?v=build', context: {} });
  const first = feature.ensure();
  const concurrent = feature.ensure();
  assert.equal(links.length, 1);
  assert.equal(links[0].href, '/session-file-viewer.css?v=build');
  let ready = false;
  void first.then(() => { ready = true; }, () => {});
  await Promise.resolve();
  assert.equal(ready, false);
  const failedLink = links[0];
  const failures = Promise.all([assert.rejects(first, /Could not load/), assert.rejects(concurrent, /Could not load/)]);
  failedLink.onerror();
  await failures;
  assert.equal(links.length, 0);
  assert.equal(timers.size, 0);
  assert.equal(failedLink.onerror, null);
  assert.equal(failedLink.onload, null);
  const retry = feature.ensure();
  assert.equal(links.length, 1);
  links[0].onload();
  assert.equal(await retry, renderer);
  assert.equal(await feature.ensure(), renderer);
  assert.equal(links.length, 1);
  assert.equal(timers.size, 0);
});

test('a stalled optional stylesheet has a bounded lifetime and removes its failed link', async () => {
  const source = await readFile(new URL('../public/lazy-feature.js', import.meta.url), 'utf8');
  let expire: (() => void) | undefined;
  let removed = false;
  let cleared = false;
  const link = { remove() { removed = true; }, onload: null, onerror: null };
  const context = {
    document: { createElement: () => link, head: { appendChild() {} } },
    setTimeout: (callback: () => void, ms: number) => { assert.equal(ms, 12000); expire = callback; return 1; },
    clearTimeout: () => { cleared = true; },
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  const loading = (context as any).CodexWebLazyFeature.loadStylesheet('/session-file-viewer.css?v=build');
  const failure = assert.rejects(loading, /Could not load/);
  expire!();
  await failure;
  assert.equal(removed, true);
  assert.equal(cleared, true);
  assert.equal(link.onload, null);
  assert.equal(link.onerror, null);
});
