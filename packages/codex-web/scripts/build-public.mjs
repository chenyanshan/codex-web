import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { transform, version as esbuildVersion } from 'esbuild';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bootDependenciesAsset = 'boot-dependencies.js';
const classicDependenciesBlock = /<!-- Classic startup dependencies -->([\s\S]*?)<!-- End classic startup dependencies -->/u;
const classicScriptTag = /<script data-cfasync="false" src="\/([\w-]+\.js)\?v=__CODEX_WEB_BUILD_ID__"><\/script>/gu;
const workerDependencies = /const STARTUP_SCRIPT_PATHS = \[([\s\S]*?)\];/u;

async function readStartupGraph(sourceRoot) {
  const index = await fs.readFile(path.join(sourceRoot, 'index.html'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (index === null) return null;
  const block = classicDependenciesBlock.exec(index);
  const inputs = [...(block?.[1] || '').matchAll(classicScriptTag)].map(match => match[1]);
  if (!inputs.length || new Set(inputs).size !== inputs.length || block[1].replace(classicScriptTag, '').trim()) {
    throw new Error('Expected an ordered block of versioned classic startup scripts in index.html.');
  }
  const worker = await fs.readFile(path.join(sourceRoot, 'service-worker.js'), 'utf8');
  const workerBlock = workerDependencies.exec(worker);
  if (workerBlock?.[1].trim() !== inputs.map(name => `'/${name}',`).join('\n  ')) {
    throw new Error('Service Worker startup dependencies differ from index.html.');
  }
  return {
    inputs,
    original: { 'index.html': index, 'service-worker.js': worker },
    output: {
      'index.html': index.replace(classicDependenciesBlock, `<script data-cfasync="false" src="/${bootDependenciesAsset}?v=__CODEX_WEB_BUILD_ID__"></script>`),
      'service-worker.js': worker.replace(workerDependencies, `const STARTUP_SCRIPT_PATHS = ['/${bootDependenciesAsset}'];`),
    },
  };
}

/** Minify public assets and pack the ordered classic startup scripts for production. */
export async function buildPublic({ sourceRoot = path.join(packageRoot, 'public'), outdir = path.join(packageRoot, 'dist/public') } = {}) {
  const startup = await readStartupGraph(sourceRoot);
  const staging = `${outdir}.building-${crypto.randomUUID()}`;
  const emitted = [];
  const manifest = { version: 2, esbuildVersion, builderHash: digest(await fs.readFile(fileURLToPath(import.meta.url))), assets: [], startupBundle: null };
  await fs.mkdir(staging, { recursive: true });
  try {
    const visit = async (relative = '') => {
      const entries = await fs.readdir(path.join(sourceRoot, relative), { withFileTypes: true });
      for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
        const name = path.join(relative, entry.name);
        if (entry.isDirectory()) { await fs.mkdir(path.join(staging, name), { recursive: true }); await visit(name); continue; }
        if (!entry.isFile()) throw new Error(`Public asset must be a regular file: ${name}`);
        const original = startup?.original[name];
        const source = original === undefined ? await fs.readFile(path.join(sourceRoot, name)) : Buffer.from(original);
        let output = startup?.output[name] === undefined ? source : Buffer.from(startup.output[name]);
        if (/\.(?:js|css)$/u.test(name)) {
          const result = await transform(output.toString('utf8'), {
            loader: name.endsWith('.css') ? 'css' : 'js',
            minify: true,
            // index.html loads app.js as a module: drop unused module-local
            // declarations there, while classic scripts keep their global API.
            ...(name === 'app.js' ? { format: 'esm', treeShaking: true } : {}),
            target: ['es2022', 'safari16.4'],
            legalComments: 'none',
            charset: 'utf8',
            sourcefile: name,
            // No bundle/format conversion: existing self-contained modules retain their globals.
          });
          output = Buffer.from(result.code);
        }
        await fs.writeFile(path.join(staging, name), output);
        const assetName = name.split(path.sep).join('/');
        emitted.push({ name: assetName, sourceBytes: source.length, outputBytes: output.length });
        manifest.assets.push({ name: assetName, sourceHash: digest(source), outputHash: digest(output) });
      }
    };
    await visit();
    if (startup) {
      const parts = await Promise.all(startup.inputs.map(name => fs.readFile(path.join(staging, name), 'utf8')));
      // Each input is already minified and self-contained. End the preceding
      // statement explicitly to preserve classic script boundaries.
      const bundle = Buffer.from(parts.join('\n;\n'));
      await fs.writeFile(path.join(staging, bootDependenciesAsset), bundle);
      manifest.startupBundle = { name: bootDependenciesAsset, inputs: startup.inputs, outputHash: digest(bundle) };
      const sizes = new Map(emitted.map(asset => [asset.name, asset.sourceBytes]));
      emitted.push({ name: bootDependenciesAsset, sourceBytes: startup.inputs.reduce((sum, name) => sum + sizes.get(name), 0), outputBytes: bundle.length });
    }
    await fs.writeFile(path.join(staging, '.build-manifest.json'), JSON.stringify(manifest));
    await fs.rm(outdir, { recursive: true, force: true });
    await fs.rename(staging, outdir);
    return emitted;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

function digest(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }

/** Detect changed/deleted/added sources and damaged emitted files before validating a deployment. */
export async function verifyBuiltPublic({ sourceRoot = path.join(packageRoot, 'public'), outdir = path.join(packageRoot, 'dist/public') } = {}) {
  const stale = (name) => new Error(`Public build is stale or incomplete (${name}); run npm run build.`);
  let manifest;
  try { manifest = JSON.parse(await fs.readFile(path.join(outdir, '.build-manifest.json'), 'utf8')); }
  catch { throw stale('missing build manifest'); }
  if (manifest.version !== 2 || manifest.esbuildVersion !== esbuildVersion || manifest.builderHash !== digest(await fs.readFile(fileURLToPath(import.meta.url))) || !Array.isArray(manifest.assets)) throw stale('build tool version');
  const sourceNames = [];
  const visit = async (relative = '') => {
    for (const entry of await fs.readdir(path.join(sourceRoot, relative), { withFileTypes: true })) {
      const name = path.join(relative, entry.name);
      if (entry.isDirectory()) await visit(name);
      else if (entry.isFile()) sourceNames.push(name.split(path.sep).join('/'));
      else throw stale(name);
    }
  };
  await visit();
  if (JSON.stringify(sourceNames.sort()) !== JSON.stringify(manifest.assets.map((asset) => asset.name).sort())) throw stale('source file list');
  for (const asset of manifest.assets) {
    try {
      if (digest(await fs.readFile(path.join(sourceRoot, asset.name))) !== asset.sourceHash
        || digest(await fs.readFile(path.join(outdir, asset.name))) !== asset.outputHash) throw stale(asset.name);
    } catch { throw stale(asset.name); }
  }
  const startup = await readStartupGraph(sourceRoot);
  if (startup) {
    try {
      const bundle = manifest.startupBundle;
      if (bundle.name !== bootDependenciesAsset || JSON.stringify(bundle.inputs) !== JSON.stringify(startup.inputs)
        || digest(await fs.readFile(path.join(outdir, bootDependenciesAsset))) !== bundle.outputHash) throw stale(bootDependenciesAsset);
    } catch { throw stale(bootDependenciesAsset); }
  } else if (manifest.startupBundle !== null) {
    throw stale(bootDependenciesAsset);
  }
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    await verifyBuiltPublic();
    process.stdout.write('Public build matches current sources.\n');
  } else {
  const emitted = await buildPublic();
  process.stdout.write(`Built ${emitted.length} public assets (${emitted.reduce((sum, item) => sum + item.outputBytes, 0)} bytes).\n`);
  }
}
