import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { verifyBuiltPublic } from './build-public.mjs';
import { createCodexWebServer } from '../dist/server.js';
import { loadServiceConfig } from '../dist/config.js';

const { startupBundle } = await verifyBuiltPublic();

// Real production server/static path, isolated state and inert provider: no Codex execution.
const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-built-smoke-'));
const config = { ...loadServiceConfig({ homeDir: stateDir, env: { CODEX_WEB_STATE_DIR: stateDir } }), host: '127.0.0.1', port: 0 };
const session = { id: 'smoke-device', deviceName: 'Build smoke', createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() };
const server = createCodexWebServer({
  config,
  auth: { isConfigured: async () => true, verifyToken: async (token) => token === 'synthetic-build-token' ? session : null, logout: async () => {}, login: async () => { throw new Error('unused'); } },
  runtime: { listModels: async () => [], readConfigDefaults: async () => null, readUsage: async () => null, listSessions: async () => [], listSessionDirectory: async () => ({ items: [], complete: true }), stop: async () => {} },
});
let browser;
try {
  await server.start();
  const url = server.baseUrl;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const failures = [];
  page.on('pageerror', (error) => failures.push(error.message));
  const scripts = [];
  page.on('response', (response) => { if (/\.js(?:\?|$)/u.test(response.url())) scripts.push({ url: response.url(), status: response.status() }); });
  await page.addInitScript(() => localStorage.setItem('codexWebToken', 'synthetic-build-token'));
  await page.goto(url, { waitUntil: 'networkidle' });
  assert.deepEqual(failures, [], 'the production app must initialize without script errors');
  assert.ok(scripts.every(script => script.status === 200), `failed production assets: ${JSON.stringify(scripts.filter(script => script.status !== 200))}`);
  await page.locator('.session-list[aria-busy="false"]').waitFor({ state: 'visible' });
  assert.equal(await page.getByRole('searchbox').count(), 0);
  assert.equal(await page.locator('#session-activity-filter').count(), 0);
  assert.deepEqual(failures, []);
  const startupScripts = await page.locator('script[src]').evaluateAll(tags => tags.map(tag => new URL(tag.src).pathname));
  assert.deepEqual(startupScripts, ['/boot-recovery.js', '/theme-init.js', `/${startupBundle.name}`, '/app.js']);
  assert.ok(startupScripts.every(name => scripts.some(script => new URL(script.url).pathname === name)));
  assert.ok(scripts.every((script) => script.status === 200));
  const appResponse = await page.request.get(`${url}/app.js`);
  const served = await appResponse.text();
  const emitted = await fs.readFile(new URL('../dist/public/app.js', import.meta.url), 'utf8');
  const appScript = await page.locator('script[src*="/app.js"]').getAttribute('src');
  const buildId = new URL(appScript, url).searchParams.get('v');
  const portableAssets = ['runtime-settings.js', 'user-input-view.js', 'user-input-view.css', 'work-details-view.css', 'message-preview.js', 'reply-actions.js', 'reply-actions.css', 'reply-image.js', 'message-preview.css'];
  const adminAssets = ['admin-ui.js', 'admin-ui.css', 'admin-data.js', 'admin-editor.js'];
  const settingsAssets = ['app-settings-view.js', 'settings-ui.css'];
  const notInShell = new Set([...startupBundle.inputs, ...settingsAssets, ...adminAssets, 'session-file-viewer.js', 'session-file-viewer.css', 'webhook-settings.js', ...portableAssets]);
  const addedAssets = [...portableAssets, ...adminAssets, ...settingsAssets, startupBundle.name, 'boot-recovery.js', 'approval-ui.js', 'approval-ui.css', 'settings-ui.js', 'submission-identity.js', 'timeline-model.js', 'lazy-feature.js', 'session-file-viewer.js', 'session-file-viewer.css', 'webhook-settings.js'];
  for (const name of addedAssets) {
    const assetUrl = `${url}/${name}`;
    const unversioned = await fetch(assetUrl);
    assert.equal(unversioned.status, 200, name);
    assert.equal(unversioned.headers.get('cache-control'), 'no-cache', name);
    const body = await unversioned.text();
    const emittedAsset = await fs.readFile(new URL(`../dist/public/${name}`, import.meta.url), 'utf8');
    assert.equal(body, emittedAsset.replaceAll('__CODEX_WEB_BUILD_ID__', buildId), `${name} must come from dist/public`);
    assert.equal(await page.locator(`[src="/${name}?v=${buildId}"], [href="/${name}?v=${buildId}"]`).count(), notInShell.has(name) ? 0 : 1, name);
    for (const encoding of ['br', 'gzip']) {
      const headers = { 'Accept-Encoding': encoding };
      const asset = await fetch(`${assetUrl}?v=${buildId}`, { headers });
      assert.equal(asset.status, 200, name);
      assert.equal(asset.headers.get('content-type'), name.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8', name);
      assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable', name);
      // Minification can put a controller below the existing 1 KiB compression cutoff.
      assert.equal(asset.headers.get('content-encoding'), Buffer.byteLength(body) >= 1024 ? encoding : null, name);
      assert.match(asset.headers.get('vary') ?? '', /Accept-Encoding/iu);
      assert.equal(await asset.text(), body, name);
      const etag = asset.headers.get('etag');
      assert.ok(etag, name);
      const unchanged = await fetch(`${assetUrl}?v=${buildId}`, { headers: { ...headers, 'If-None-Match': etag } });
      assert.equal(unchanged.status, 304, name);
      assert.equal(await unchanged.text(), '', name);
    }
    const staleVersion = await fetch(`${assetUrl}?v=old-build`);
    assert.equal(staleVersion.headers.get('cache-control'), 'no-cache', name);
    await staleVersion.arrayBuffer();
  }
  const lazyWork = await page.evaluate(async buildId => {
    await import(`/work-details-view.js?v=${encodeURIComponent(buildId)}`);
    return typeof globalThis.CodexWebWorkView?.createRenderer;
  }, buildId);
  assert.equal(lazyWork, 'function', 'the production server must deliver the lazy work view');
  const portableViews = await page.evaluate(async buildId => {
    await Promise.all([
      import(`/runtime-settings.js?v=${encodeURIComponent(buildId)}`),
      import(`/user-input-view.js?v=${encodeURIComponent(buildId)}`),
      import(`/message-preview.js?v=${encodeURIComponent(buildId)}`),
      globalThis.CodexWebLazyFeature.loadStylesheet(`/message-preview.css?v=${encodeURIComponent(buildId)}`),
      globalThis.CodexWebLazyFeature.loadStylesheet(`/work-details-view.css?v=${encodeURIComponent(buildId)}`),
      globalThis.CodexWebLazyFeature.loadStylesheet(`/user-input-view.css?v=${encodeURIComponent(buildId)}`),
    ]);
    return [typeof globalThis.CodexWebRuntimeSettings?.mountRuntimeSettings, typeof globalThis.CodexWebUserInput?.createUserInputView,
      typeof globalThis.CodexWebMessagePreview?.createRenderer];
  }, buildId);
  assert.deepEqual(portableViews, ['function', 'function', 'function'], 'portable views and styles must load from the production build');
  const lazyViews = await page.evaluate(async buildId => {
    await Promise.all([
      import(`/session-file-viewer.js?v=${encodeURIComponent(buildId)}`),
      import(`/webhook-settings.js?v=${encodeURIComponent(buildId)}`),
      globalThis.CodexWebLazyFeature.loadStylesheet(`/admin-ui.css?v=${encodeURIComponent(buildId)}`),
    ]);
    return [typeof globalThis.CodexWebFileViewer?.createRenderer, typeof globalThis.CodexWebWebhookSettings?.createRenderer];
  }, buildId);
  assert.deepEqual(lazyViews, ['function', 'function'], 'production optional views must load successfully');
  assert.equal(await page.locator(`link[href="/admin-ui.css?v=${buildId}"]`).count(), 1);
  await page.waitForFunction(async ({ buildId, settingsAssets }) => {
    if (!navigator.serviceWorker.controller) return false;
    const cache = await caches.open(`codex-web-static-${buildId}`);
    return (await Promise.all(settingsAssets.map(name => cache.match(`/${name}?v=${buildId}`)))).every(Boolean);
  }, { buildId, settingsAssets });
  await page.context().setOffline(true);
  await page.locator('#mobile-sidebar-toggle-button').click();
  await page.locator('#open-app-settings-button').click();
  await page.getByRole('navigation', { name: 'Settings sections' }).waitFor();
  await page.locator('[data-app-theme="dark-gold"]').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark-gold');
  assert.equal(await page.locator(`link[href="/settings-ui.css?v=${buildId}"]`).count(), 1);
  await page.context().setOffline(false);
  assert.deepEqual(failures, []);
  assert.ok(scripts.every(script => script.status === 200));
  assert.equal(served, emitted.replaceAll('__CODEX_WEB_BUILD_ID__', buildId));
  assert.ok(served.length < (await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8')).length * 0.85);
  process.stdout.write(JSON.stringify({ servedUrl: url, scripts: scripts.length, verifiedAssets: addedAssets, emittedAppBytes: Buffer.byteLength(emitted), browserErrors: failures }, null, 2) + '\n');
} finally {
  await browser?.close();
  await server.stop().catch(() => {});
  await fs.rm(stateDir, { recursive: true, force: true });
}
