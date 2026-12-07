import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

test('failed webhook load renders Retry and an explicit retry restores controls', async () => {
  const timers: Array<() => void> = [];
  const context: any = { URL, window: { location: { origin: 'http://lan.test' } }, setTimeout: (fn: () => void) => { timers.push(fn); return timers.length; }, clearTimeout() {} };
  vm.runInNewContext(await readFile(new URL('../public/webhook-settings.js', import.meta.url), 'utf8'), context);
  let calls = 0;
  const state: any = { authSession: {}, webhook: { loaded: false, enabled: false } };
  const ui = context.CodexWebWebhookSettings.createRenderer({ state, t: (x: string) => x, escapeHtml: String, escapeAttribute: String, translateText: String,
    createWebhookSettingsState: () => ({ loading: false, saving: false }), isShareContext: () => false, getAuthRequestGeneration: () => 1, isAuthRequestCurrent: () => true,
    render() {}, apiFetch: async () => { if (++calls === 1) throw Error('Offline'); return { webhook: { enabled: false, endpointPath: '/api/webhook' } }; },
  });
  await ui.refreshWebhookSettings();
  assert.match(ui.renderWebhookSettingsSection(), /id="webhook-retry-button"[^>]*>Retry/);
  assert.match(ui.renderWebhookSettingsSection(), /id="webhook-enabled-toggle"[^>]* disabled/);
  await ui.refreshWebhookSettings();
  assert.equal(calls, 2); assert.equal(state.webhook.loaded, true);
  assert.doesNotMatch(ui.renderWebhookSettingsSection(), /webhook-retry-button/);
  assert.doesNotMatch(ui.renderWebhookSettingsSection(), /id="webhook-enabled-toggle"[^>]* disabled/);
  for (const key of ['Loading webhook settings...', 'Show key', 'Hide key', 'Regenerate', 'Copied', 'Copy', 'Cancel']) assert.ok(context.CodexWebOptionalCopy['zh-CN'][key]);
});

test('copy feedback resets after 2500ms and cannot alter a later identity', async () => {
  const timers = new Map<number, () => void>(); let next = 0, generation = 1;
  const context: any = { URL, window: { location: { origin: 'http://lan.test' } }, setTimeout(fn: () => void, ms: number) { assert.equal(ms, 2500); timers.set(++next, fn); return next; }, clearTimeout(id: number) { timers.delete(id); } };
  vm.runInNewContext(await readFile(new URL('../public/webhook-settings.js', import.meta.url), 'utf8'), context);
  const state: any = { webhook: { endpointPath: '/api/webhook', loaded: true } };
  const ui = context.CodexWebWebhookSettings.createRenderer({ state, getAuthRequestGeneration: () => generation, isAuthRequestCurrent: (value: number) => generation === value, render() {}, copyTextToClipboard: async () => true });
  await ui.copyWebhookEndpoint(); assert.equal(state.webhook.endpointCopied, true);
  timers.get(next)!(); assert.equal(state.webhook.endpointCopied, false);
  await ui.copyWebhookEndpoint(); generation++; state.webhook = { endpointCopied: true };
  timers.get(next)!(); assert.equal(state.webhook.endpointCopied, true);
});
