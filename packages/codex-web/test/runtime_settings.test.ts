import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

class FixtureElement {
  isConnected = true;
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  elements = new Map<string, FixtureElement>();
  style: Record<string, string> = {};
  disabled = false;
  textContent = '';
  click?: () => Promise<void>;

  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  querySelector(selector: string) { return this.elements.get(selector); }
  addEventListener(type: string, listener: () => Promise<void>) { if (type === 'click') this.click = listener; }
  append() {}
  replaceChildren() {}
}

function fixtureRoot() {
  const root = new FixtureElement();
  const button = new FixtureElement();
  const status = new FixtureElement();
  root.elements.set('#runtime-reload-button', button);
  root.elements.set('#runtime-reload-status', status);
  root.elements.set('#runtime-version-panel', new FixtureElement());
  return { root, button, status };
}

test('MCP reload has a 30-second deadline and only the next explicit click retries it', async () => {
  const timers = new Map<number, { callback: () => void, ms: number }>();
  const requests: Array<{ signal: AbortSignal, method: string }> = [];
  const connectionUpdates: string[] = [];
  const originalTransport = Promise.withResolvers<object>();
  let nextTimer = 0;
  const context: any = {
    AbortController,
    document: { documentElement: { lang: 'en' }, createElement: () => new FixtureElement() },
    sessionStorage: { getItem: () => null },
    setTimeout(callback: () => void, ms: number) { timers.set(++nextTimer, { callback, ms }); return nextTimer; },
    clearTimeout(id: number) { timers.delete(id); },
    fetch(path: string, { signal, method }: { signal: AbortSignal, method: string }) {
      if (path === '/api/runtime/status') return { ok: true, json: () => ({}) };
      assert.equal(path, '/api/runtime/reload');
      requests.push({ signal, method });
      if (requests.length === 1) return originalTransport.promise;
      return { ok: true, json: () => ({ mcpServersReloaded: true }) };
    },
  };
  for (const file of ['network-recovery', 'runtime-settings']) {
    vm.runInNewContext(await readFile(new URL(`../public/${file}.js`, import.meta.url), 'utf8'), context);
  }
  const apiFetch = context.CodexWebNetworkRecovery.createApiClient({
    state: { token: 'fixture' },
    rename: { capture() {}, reconcile: (response: unknown) => response },
    connection: {
      ticket() {},
      succeeded(path: string) { connectionUpdates.push(path); },
      failed(path: string) { connectionUpdates.push(path); },
    },
  }).request;
  const options = { apiFetch, identityKey: 'single', reloadOwner: {} };
  const { mountRuntimeSettings } = context.CodexWebRuntimeSettings;
  const first = fixtureRoot();
  const version = mountRuntimeSettings(first.root, options);
  const pending = first.button.click!();
  first.root.isConnected = false;
  const current = fixtureRoot();
  mountRuntimeSettings(current.root, options);
  await current.button.click!();
  assert.equal(typeof version.refresh, 'function');
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.method, 'POST');
  assert.equal(current.button.disabled, true);
  assert.equal(current.button.attributes.get('aria-busy'), 'true');

  const deadline = [...timers.values()].find(timer => timer.ms === 30_000);
  assert.ok(deadline);
  assert.equal(requests[0]!.signal.aborted, false);
  deadline.callback();
  await pending;
  assert.equal(requests[0]!.signal.aborted, true);
  assert.equal(current.button.disabled, false);
  assert.equal(current.button.attributes.has('aria-busy'), false);
  assert.match(current.status.textContent, /timed out/u);
  assert.match(first.status.textContent, /^Reloading/u);

  originalTransport.resolve({ ok: true, json: () => ({ mcpServersReloaded: true }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.match(current.status.textContent, /timed out/u);
  await current.button.click!();
  assert.equal(current.status.textContent, 'MCP configuration reloaded.');
  assert.equal(requests.length, 2);
  assert.equal(timers.size, 0);
  assert.ok(connectionUpdates.length > 0);
  assert.ok(connectionUpdates.every(path => path === 'api:/api/runtime/status'));
});
