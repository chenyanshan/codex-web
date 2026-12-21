import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildPublic, verifyBuiltPublic } from '../scripts/build-public.mjs';
import { compressStaticAssetGzip } from '../src/static_asset_cache.js';

const publicRoot = new URL('../public/', import.meta.url);

test('production startup dependency graph stays self-contained and within the weak-network budget', async () => {
  const outdir = await mkdtemp(path.join(tmpdir(), 'codex-web-frontend-budget-'));
  try {
    await buildPublic({ outdir });
    const { startupBundle } = await verifyBuiltPublic({ outdir });
    const index = await readFile(path.join(outdir, 'index.html'), 'utf8');
    const dependencies = [...new Set([...index.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="(\/[^"?]+\.(?:js|css))(?:\?[^"]*)?"/giu)].map((match) => match[1].slice(1)))];
    assert.ok(dependencies.includes(startupBundle.name));
    const loadedSources = dependencies.flatMap(asset => asset === startupBundle.name ? startupBundle.inputs : [asset]);
    assert.ok(loadedSources.includes('draft-store.js'));
    assert.ok(loadedSources.includes('request-context.js'));
    assert.ok(loadedSources.includes('settings-ui.js'), 'conversation setting saves are available at startup');
    for (const asset of ['admin-ui.js', 'admin-data.js', 'admin-editor.js', 'admin-ui.css', 'work-details-view.js', 'work-details-view.css', 'session-file-viewer.js', 'session-file-viewer.css', 'webhook-settings.js', 'session-rename.js', 'message-preview.js', 'reply-actions.js', 'reply-actions.css', 'reply-image.js', 'message-preview.css', 'app-settings-view.js', 'settings-ui.css']) {
      assert.ok(!loadedSources.includes(asset), `${asset} loads when its view opens`);
    }
    const assets = await Promise.all(dependencies.map((asset) => readFile(path.join(outdir, asset))));
    const compressedBytes = [Buffer.from(index), ...assets].reduce((total, source) => total + compressStaticAssetGzip(source).byteLength, 0);
    assert.ok(compressedBytes <= 140 * 1024, `critical production gzip payload is ${compressedBytes} bytes`);
    const appSource = await readFile(new URL('app.js', publicRoot));
    const appBuilt = await readFile(path.join(outdir, 'app.js'));
    assert.ok(appSource.byteLength <= 500_000, `app.js source is ${appSource.byteLength} bytes`);
    assert.ok(appBuilt.byteLength <= 500_000, `app.js production parse payload is ${appBuilt.byteLength} bytes`);
    assert.doesNotMatch(index, /<(?:script|link)[^>]+(?:src|href)="https?:\/\//iu);
    assert.doesNotMatch(await readFile(path.join(outdir, 'styles.css'), 'utf8'), /@import\s+url|@font-face/iu);
  } finally {
    await rm(outdir, { recursive: true, force: true });
  }
});


test('administration layout is lazy while settings status and errors remain immediately styled', async () => {
  const [core, admin] = await Promise.all(['styles.css', 'admin-ui.css'].map(name => readFile(new URL(name, publicRoot), 'utf8')));
  assert.doesNotMatch(core, /\.admin-layout\s*\{/u);
  assert.match(admin, /\.admin-layout\s*\{[^}]*grid-template-columns:\s*200px minmax\(0, 1fr\)/u);
  assert.match(admin, /\.admin-sidebar\s*\{[^}]*display:\s*flex;[^}]*overflow-x:\s*auto;/u);
  assert.match(core, /\.admin-mode-label\s*\{/u);
  assert.match(core, /\.admin-editor-error, \.admin-resource-error\s*\{/u);
  assert.match(admin, /\.admin-row,\s*\.admin-editor-panel,[^}]*border:\s*1px solid var\(--admin-outline\);/u);
});
