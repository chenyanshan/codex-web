import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { buildPublic, verifyBuiltPublic } from '../scripts/build-public.mjs';

test('public build minifies assets and combines the ordered classic scripts before the module entry', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-build-public-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const outdir = path.join(dir, 'public');
  await fs.mkdir(outdir);
  await fs.writeFile(path.join(outdir, 'stale.js'), 'stale');
  const assets = await buildPublic({ outdir });
  const manifest = await verifyBuiltPublic({ outdir });
  const publicRoot = new URL('../public/', import.meta.url);
  assert.equal(await fs.stat(path.join(outdir, 'stale.js')).then(() => true, () => false), false);
  for (const asset of assets) {
    const emitted = await fs.readFile(path.join(outdir, asset.name));
    if (!/\.(?:js|css)$/u.test(asset.name) && asset.name !== 'index.html') {
      assert.deepEqual(emitted, await fs.readFile(new URL(asset.name, publicRoot)));
    }
    if (asset.name.endsWith('.js')) new vm.Script(emitted.toString(), { filename: asset.name });
  }
  const app = assets.find((asset) => asset.name === 'app.js')!;
  const styles = assets.find((asset) => asset.name === 'styles.css')!;
  assert.ok(app.outputBytes < app.sourceBytes * 0.85, `${app.outputBytes}/${app.sourceBytes} app bytes`);
  assert.ok(styles.outputBytes < styles.sourceBytes * 0.85);
  const index = await fs.readFile(path.join(outdir, 'index.html'), 'utf8');
  const worker = await fs.readFile(path.join(outdir, 'service-worker.js'), 'utf8');
  const sourceIndex = await fs.readFile(new URL('index.html', publicRoot), 'utf8');
  const sourceScripts = [...sourceIndex.matchAll(/<script\b[^>]*>/gu)].map(match => match[0]);
  assert.match(index, /__CODEX_WEB_BUILD_ID__/u);
  const scripts = [...index.matchAll(/<script\b[^>]*>/gu)].map(match => match[0]);
  assert.ok(sourceScripts.length > 20, 'check the complete shell dependency graph');
  for (const script of [...sourceScripts, ...scripts]) {
    assert.match(script, /^<script data-cfasync="false" /u, 'Rocket Loader opt-out must precede src');
  }
  assert.match(scripts[0], /src="\/boot-recovery\.js/u);
  assert.match(scripts.at(-1)!, /type="module" src="\/app\.js/u);
  const expectations = sourceScripts.slice(2, -1).map(tag => /src="\/([^?]+)\?v=/u.exec(tag)?.[1]);
  assert.deepEqual(manifest.startupBundle.inputs, expectations);
  assert.equal(manifest.startupBundle.name, 'boot-dependencies.js');
  assert.deepEqual(scripts, [
    sourceScripts[0], sourceScripts[1], '<script data-cfasync="false" src="/boot-dependencies.js?v=__CODEX_WEB_BUILD_ID__">',
    sourceScripts.at(-1),
  ]);
  const parts = await Promise.all(manifest.startupBundle.inputs.map(name => fs.readFile(path.join(outdir, name), 'utf8')));
  const bundlePath = path.join(outdir, 'boot-dependencies.js');
  const bundle = await fs.readFile(bundlePath, 'utf8');
  assert.equal(bundle, parts.join('\n;\n'), 'the classic asset contains every built dependency in evaluation order');
  const isolated: Record<string, unknown> = {};
  const combined: Record<string, unknown> = {};
  isolated.window = isolated;
  combined.window = combined;
  parts.forEach(part => vm.runInNewContext(part, isolated));
  vm.runInNewContext(bundle, combined);
  const globals = (scope: Record<string, unknown>) => Object.entries(scope)
    .filter(([name]) => name !== 'window').map(([name, api]) => [name, Object.keys(api as object)]);
  assert.deepEqual(globals(combined), globals(isolated), 'bundling keeps classic globals and surface order');
  assert.ok(combined.CodexWebRequestContext, 'classic script global survives minification');
  assert.match(worker, /__CODEX_WEB_BUILD_ID__/u);
  for (const match of index.matchAll(/(?:src|href)="\/([^"?]+)(?:\?[^"]*)?"/gu)) {
    assert.ok(assets.some((asset) => asset.name === match[1]), `Missing boot asset ${match[1]}`);
  }
  await fs.writeFile(bundlePath, 'corrupted');
  await assert.rejects(verifyBuiltPublic({ outdir }), /stale or incomplete.*boot-dependencies\.js/u);
});

test('compiled build validation rejects stale sources and damaged output instead of smoking an old deployment', async (t) => {
  const { verifyBuiltPublic } = await import('../scripts/build-public.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-build-stale-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const sourceRoot = path.join(dir, 'source');
  const outdir = path.join(dir, 'output');
  await fs.mkdir(sourceRoot);
  await fs.writeFile(path.join(sourceRoot, 'app.js'), 'globalThis.value = 1;');
  await buildPublic({ sourceRoot, outdir });
  await verifyBuiltPublic({ sourceRoot, outdir });
  await fs.writeFile(path.join(sourceRoot, 'app.js'), 'globalThis.value = 2;');
  await assert.rejects(verifyBuiltPublic({ sourceRoot, outdir }), /stale or incomplete.*app.js/u);
  await buildPublic({ sourceRoot, outdir });
  await fs.writeFile(path.join(outdir, 'app.js'), 'corrupted');
  await assert.rejects(verifyBuiltPublic({ sourceRoot, outdir }), /stale or incomplete.*app.js/u);
  await buildPublic({ sourceRoot, outdir });
  await fs.writeFile(path.join(sourceRoot, 'new.js'), 'globalThis.newValue = true;');
  await assert.rejects(verifyBuiltPublic({ sourceRoot, outdir }), /source file list/u);
  await fs.unlink(path.join(sourceRoot, 'new.js'));
  await fs.unlink(path.join(sourceRoot, 'app.js'));
  await assert.rejects(verifyBuiltPublic({ sourceRoot, outdir }), /source file list/u);
});

test('only the module entry drops unused top-level declarations', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-tree-shaking-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const sourceRoot = path.join(dir, 'source');
  const outdir = path.join(dir, 'output');
  await fs.mkdir(sourceRoot);
  const script = 'function unused() { return "unused marker"; } globalThis.ready = true;';
  for (const name of ['app.js', 'classic.js']) await fs.writeFile(path.join(sourceRoot, name), script);
  await buildPublic({ sourceRoot, outdir });
  const entry = await fs.readFile(path.join(outdir, 'app.js'), 'utf8');
  assert.doesNotMatch(entry, /unused marker/u);
  const context = vm.createContext({});
  vm.runInContext(entry, context);
  assert.equal(context.ready, true);
  vm.runInContext(await fs.readFile(path.join(outdir, 'classic.js'), 'utf8'), context);
  assert.equal(context.unused(), 'unused marker');
});
