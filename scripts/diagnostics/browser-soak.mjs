// Explicit localhost fixture diagnostics. Run separately from the application suite.
import { chromium, expect } from '@playwright/test';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import {
  activeId, idleId, createSoakWorkload, deltaCount, historyCount, loadSoakAssets, startSoakFixture,
} from './browser-soak-fixture.mjs';
import { browserTree, defaultRssLimit, heapLimit, hostPressure, mapRenderer, mib } from './browser-soak-metrics.mjs';

const HELP = 'Usage: node scripts/diagnostics/browser-soak.mjs --duration-seconds=1800 --cycle-seconds=30 --public-root=PATH --output=NEW_DIRECTORY [--browser-rss-limit-mib=1024] [--verify-reader | --preflight-only]';
const viewport = { width: 1280, height: 900 };
const deltaDelayMs = 20;
const visualWaitMs = 7000;

export function parseOptions(args) {
  const values = new Map();
  const switches = new Set();
  const valueKeys = ['duration-seconds', 'cycle-seconds', 'public-root', 'output', 'browser-rss-limit-mib'];
  for (let index = 0; index < args.length; index++) {
    const match = /^--([a-z-]+)(?:=(.*))?$/u.exec(args[index]);
    if (!match) throw new Error('invalid soak option');
    const [, key, inline] = match;
    if (['help', 'verify-reader', 'preflight-only'].includes(key) && inline === undefined && !switches.has(key)) {
      switches.add(key);
      continue;
    }
    if (!valueKeys.includes(key) || values.has(key)) throw new Error('unknown or repeated soak option');
    const value = inline ?? args[++index];
    if (!value || value.startsWith('--')) throw new Error('soak option is missing its value');
    values.set(key, value);
  }
  const duration = Number(values.get('duration-seconds') ?? 1800);
  const cycleSeconds = Number(values.get('cycle-seconds') ?? 30);
  const rssLimit = Number(values.get('browser-rss-limit-mib') ?? defaultRssLimit / mib) * mib;
  if (!Number.isSafeInteger(duration) || duration < 10 || duration > 7200
    || !Number.isSafeInteger(cycleSeconds) || cycleSeconds < 4 || cycleSeconds > duration || duration % cycleSeconds !== 0) {
    throw new Error('duration must be 10–7200 whole seconds and a multiple of a cycle of at least 4 seconds');
  }
  if (!Number.isSafeInteger(rssLimit) || rssLimit < 256 * mib || rssLimit > defaultRssLimit) {
    throw new Error('browser RSS limit must be 256–1024 MiB');
  }
  const verifyReader = switches.has('verify-reader');
  if (verifyReader && duration > 60) throw new Error('reader verification is intended for a separate smoke of up to 60 seconds');
  return {
    help: switches.has('help'), preflightOnly: switches.has('preflight-only'),
    verifyReader, duration, cycleSeconds, cycles: duration / cycleSeconds, rssLimit,
    publicRoot: path.resolve(values.get('public-root') ?? fileURLToPath(new URL('../../packages/codex-web/public/', import.meta.url))),
    output: path.resolve(values.get('output') ?? `test-results/soak-${Date.now()}`),
  };
}

function within(operation, label, milliseconds = 8000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timeout`)), milliseconds);
  });
  return Promise.race([operation, timeout]).finally(() => clearTimeout(timer));
}

function trackRequests(page, fixtureOrigin, stop) {
  const active = new Map();
  const stats = { requests: 0, reads: 0, peakActive: 0, peakReadsInSecond: 0, peakActiveReads: 0, peakActiveSse: 0, failed: 0, blockedExternal: 0, status: {} };
  let second = -1, readsThisSecond = 0, activeReads = 0, activeSse = 0;
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin !== fixtureOrigin) {
      stats.blockedExternal++;
      return;
    }
    if (active.size >= 128) {
      stop('fixture request concurrency exceeded 128');
      return;
    }
    const read = /^\/api\/sessions\/[^/]+\/(?:status|timeline)$/u.test(url.pathname);
    const sse = /^\/api\/turns\/[^/]+\/events$/u.test(url.pathname);
    active.set(request, { read, sse });
    stats.requests++;
    if (read) {
      stats.reads++;
      const currentSecond = Math.floor(performance.now() / 1000);
      if (currentSecond !== second) { second = currentSecond; readsThisSecond = 0; }
      stats.peakReadsInSecond = Math.max(stats.peakReadsInSecond, ++readsThisSecond);
      stats.peakActiveReads = Math.max(stats.peakActiveReads, ++activeReads);
    }
    if (sse) stats.peakActiveSse = Math.max(stats.peakActiveSse, ++activeSse);
    stats.peakActive = Math.max(stats.peakActive, active.size);
  });
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin !== fixtureOrigin) return;
    const status = response.status();
    stats.status[status] = (stats.status[status] || 0) + 1;
    if (status >= 400 && url.pathname.startsWith('/api/')) stop(`fixture API HTTP ${status} for ${url.pathname}`);
  });
  function release(request) {
    const item = active.get(request);
    if (item?.read) activeReads--;
    if (item?.sse) activeSse--;
    active.delete(request);
  }
  page.on('requestfinished', release);
  page.on('requestfailed', request => {
    if (active.has(request)) stats.failed++;
    release(request);
  });
  return () => ({ ...stats, active: active.size, activeReads, activeSse });
}

async function harnessSha256() {
  const hash = createHash('sha256');
  for (const name of ['browser-soak.mjs', 'browser-soak-fixture.mjs', 'browser-soak-metrics.mjs']) {
    hash.update(name);
    hash.update(await readFile(new URL(name, import.meta.url)));
  }
  return hash.digest('hex');
}

async function waitFor(predicate, label, requireRunning) {
  const end = performance.now() + visualWaitMs;
  while (!predicate()) {
    requireRunning();
    if (performance.now() > end) throw new Error(`fixture did not reach ${label}`);
    await sleep(50);
  }
}

function firstErrorLine(error, token) {
  let detail = error instanceof Error ? error.message : String(error);
  if (token) detail = detail.replaceAll(token, '[fixture-token]');
  return detail.split('\n')[0].slice(0, 300);
}

async function preflight(options) {
  const level = hostPressure();
  const { assetCount, manifestSha256 } = await loadSoakAssets(options.publicRoot);
  console.log(JSON.stringify({
    checkedAt: new Date().toISOString(), ready: level === 1, pressureLevel: level,
    browserStarted: false, assetCount, assetManifestSha256: manifestSha256, harnessSha256: await harnessSha256(),
  }, null, 2));
  return level === 1;
}

async function run(options) {
  await mkdir(path.dirname(options.output), { recursive: true });
  await mkdir(options.output, { mode: 0o700 });
  const started = performance.now();
  const startedAt = new Date().toISOString();
  const samplePath = path.join(options.output, 'samples.jsonl');
  await writeFile(samplePath, '', { mode: 0o600, flag: 'wx' });
  const runtime = {
    harnessSha256: await harnessSha256(), browserVersion: null, nodeVersion: process.version,
    assetManifestSha256: null, assetCount: null, rendererMapping: null,
  };
  const workload = {
    durationSeconds: options.duration, cycleSeconds: options.cycleSeconds, scheduledCycles: options.cycles,
    deltasPerCycle: deltaCount, deltaDelayMs, fixedHistoryRows: historyCount, viewport,
    verifyReader: options.verifyReader, pages: 1, warmupSeconds: 1,
  };
  const host = { checks: 0, normal: 0, initialLevel: null, lastLevel: null, lastPhase: null, maxBrowserTreeRss: null, maxJsHeap: null };
  const operations = { completedCycles: 0, expectedBodyBytes: 0, verifiedLiveCheckpoints: 0, verifiedReaderTails: 0 };
  let fixture, server, client, requestStats, watchdog;
  const interruption = new AbortController();
  const wait = milliseconds => sleep(milliseconds, undefined, { signal: interruption.signal });
  let sampleCount = 0, failure = null, failureStage = null, stage = 'preflight', runStarted = null;
  let intervalProbe = false, complete = false, cleaning = false;
  const requireRunning = () => { if (failure) throw new Error(failure); };
  function stop(error) {
    if (failure || cleaning) return;
    failure = firstErrorLine(error, fixture?.token);
    failureStage = stage;
    interruption.abort();
    if (server) void server.kill().catch(() => {});
  }
  const interrupt = () => stop('interrupted');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);

  function checkPressure(phase) {
    const level = hostPressure();
    host.checks++;
    if (host.checks === 1) host.initialLevel = level;
    host.lastLevel = level;
    host.lastPhase = phase;
    if (level !== 1) throw new Error(level === null ? 'host memory pressure is unavailable' : `host macOS memory pressure level ${level}`);
    host.normal++;
    return level;
  }

  function checkedTree() {
    const tree = browserTree(server.process().pid);
    if (!tree) throw new Error('dedicated browser tree RSS unavailable');
    host.maxBrowserTreeRss = Math.max(host.maxBrowserTreeRss ?? 0, tree.rss);
    if (tree.rss > options.rssLimit) throw new Error(`dedicated browser tree RSS limit exceeded (${tree.rss} bytes)`);
    const rendererPid = runtime.rendererMapping?.rendererPid;
    if (rendererPid && !(tree.rssByPid.get(rendererPid) > 0)) throw new Error('verified renderer PID disappeared');
    return tree;
  }

  function checkHeap(heap) {
    if (!Number.isFinite(heap.usedSize)) throw new Error('JS isolate heap metric unavailable');
    host.maxJsHeap = Math.max(host.maxJsHeap ?? 0, heap.usedSize);
    if (heap.usedSize > heapLimit) throw new Error(`JS isolate heap limit exceeded (${heap.usedSize} bytes)`);
  }

  async function sample(cycle, phase, gc = false) {
    requireRunning();
    checkPressure(phase);
    checkedTree();
    if (gc) await within(client.send('HeapProfiler.collectGarbage'), 'forced GC');
    const heap = await within(client.send('Runtime.getHeapUsage'), 'JS isolate metric');
    checkHeap(heap);
    const dom = await within(client.send('Memory.getDOMCounters'), 'DOM metric');
    requireRunning();
    const tree = checkedTree();
    const rendererPid = runtime.rendererMapping?.rendererPid;
    const record = {
      seconds: (performance.now() - started) / 1000,
      workloadSeconds: runStarted === null ? null : (performance.now() - runStarted) / 1000,
      cycle, phase, gc, pressure: 1,
      heapUsed: heap.usedSize, heapTotal: heap.totalSize, embedderHeapUsed: heap.embedderHeapUsedSize ?? null,
      backingStorage: heap.backingStorageSize ?? null, nodes: dom.nodes, documents: dom.documents, listeners: dom.jsEventListeners,
      browserTreeRss: tree.rss, rendererRss: rendererPid ? tree.rssByPid.get(rendererPid) : null,
      requests: requestStats(), fixture: fixture.stats(),
    };
    await appendFile(samplePath, JSON.stringify(record) + '\n');
    sampleCount++;
  }

  try {
    checkPressure('preflight');
    stage = 'load-public-snapshot';
    const { assets, assetCount, manifestSha256 } = await loadSoakAssets(options.publicRoot);
    runtime.assetManifestSha256 = manifestSha256;
    runtime.assetCount = assetCount;
    fixture = await startSoakFixture(assets);
    stage = 'launch';
    requireRunning();
    checkPressure('before-launch');
    server = await chromium.launchServer({
      headless: true,
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
      args: ['--disable-extensions', '--disable-background-networking'],
      timeout: 15000,
    });
    requireRunning();
    checkPressure('after-launch');
    checkedTree();
    watchdog = setInterval(() => {
      if (failure || cleaning) return;
      try {
        checkPressure('watchdog');
        checkedTree();
        if (client && !intervalProbe) {
          intervalProbe = true;
          void within(client.send('Runtime.getHeapUsage'), 'watchdog JS isolate metric')
            .then(checkHeap).catch(stop).finally(() => { intervalProbe = false; });
        }
      } catch (error) { stop(error); }
    }, 2000);
    watchdog.unref();

    stage = 'boot';
    const browser = await chromium.connect(server.wsEndpoint(), { timeout: 8000 });
    runtime.browserVersion = browser.version();
    const context = await browser.newContext({ serviceWorkers: 'block', viewport });
    context.setDefaultTimeout(visualWaitMs);
    await context.route('**/*', route => new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort('blockedbyclient'));
    await context.addInitScript(({ token, origin }) => {
      if (location.origin !== origin) return;
      localStorage.setItem('codexWebToken', token);
      localStorage.setItem('codexWebLanguage', 'en');
    }, { origin: fixture.origin, token: fixture.token });

    const page = await context.newPage();
    requestStats = trackRequests(page, fixture.origin, stop);
    page.on('pageerror', () => stop('fixture page emitted a JavaScript error'));
    page.on('crash', () => stop('fixture page crashed'));
    client = await context.newCDPSession(page);
    await within(client.send('HeapProfiler.enable'), 'heap profiler setup');
    await page.goto(fixture.origin, { waitUntil: 'domcontentloaded' });
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) stop('unexpected main-frame navigation invalidated the persistent fixture page'); });

    async function selectSession(id) {
      await page.locator(`button[data-session-id="${id}"]`).click();
      await page.locator(`#timeline[data-session-id="${id}"]`).waitFor({ state: 'visible' });
    }

    async function readIdle() {
      await selectSession(idleId);
      await page.locator('#timeline [data-timeline-id="soak_idle_note"]').waitFor({ state: 'visible' });
    }

    const emitAssistantDelta = (itemId, payload) => fixture.emit({ type: 'assistant.delta', itemId, phase: 'final_answer', ...payload });
    await readIdle();
    stage = 'renderer-map';
    runtime.rendererMapping = await mapRenderer({ browser, page, client, browserPid: server.process().pid, getTree: checkedTree, within });
    requireRunning();
    stage = 'warmup';
    await wait(workload.warmupSeconds * 1000);
    await sample(0, 'initial', true);

    runStarted = performance.now();
    for (let cycle = 1; cycle <= options.cycles; cycle++) {
      stage = `cycle-${cycle}-wait`;
      const target = runStarted + (cycle - 1) * options.cycleSeconds * 1000;
      await wait(Math.max(0, target - performance.now()));
      requireRunning();
      const work = createSoakWorkload(cycle);
      stage = `cycle-${cycle}-connect`;
      fixture.begin(cycle, work);
      await selectSession(activeId);
      await waitFor(() => fixture.stats().streamOpen, 'active SSE', requireRunning);
      await page.locator('#timeline [data-timeline-id="soak_history_239"]').waitFor({ state: 'visible' });
      // Desktop keeps the Stop button mounted and toggles its hidden attribute.
      const stopButton = page.locator('#visible-stop-button:not([hidden])');
      await stopButton.waitFor({ state: 'visible' });

      stage = `cycle-${cycle}-output`;
      for (const delta of work.parts) {
        requireRunning();
        emitAssistantDelta(work.itemId, { delta });
        await wait(deltaDelayMs);
      }
      emitAssistantDelta(work.ackId, { text: work.acknowledgement, eventType: 'completed' });
      const anchor = page.locator(`#timeline [data-timeline-id="${work.itemKey}"]`);
      const ack = page.locator(`#timeline [data-timeline-id="${work.ackKey}"]`);
      await expect(ack).toContainText(work.acknowledgement, { timeout: visualWaitMs });
      await expect(anchor.locator('.message-text')).toContainText(work.prefix, { timeout: visualWaitMs });
      const excerpt = await anchor.locator('[data-message-excerpt]').count();
      if (excerpt === 0) await expect(anchor.locator('.message-text')).toContainText(work.tail, { timeout: visualWaitMs });
      operations.verifiedLiveCheckpoints++;
      await sample(cycle, 'output');
      if (options.verifyReader) {
        if (excerpt) {
          await anchor.locator('[data-load-full-message]').click();
          await expect(anchor.locator('.long-message-reader pre')).toContainText(work.tail, { timeout: visualWaitMs });
          await anchor.getByRole('button', { name: 'Collapse message' }).click();
        }
        operations.verifiedReaderTails++;
      }

      stage = `cycle-${cycle}-completion`;
      fixture.complete();
      await stopButton.waitFor({ state: 'detached' });
      await waitFor(() => {
        const reads = fixture.terminalReads();
        return reads.status > 0 && reads.timeline > 0;
      }, 'terminal status and history reads', requireRunning);
      await expect(anchor.locator('.message-text')).toContainText(work.prefix, { timeout: visualWaitMs });
      await wait(300);
      if (fixture.stats().streamOpen || fixture.stats().terminalReconnects > 0) throw new Error('fixture terminal SSE did not remain closed');
      await sample(cycle, 'completion');

      stage = `cycle-${cycle}-navigation`;
      await readIdle();
      await sample(cycle, 'navigation');
      stage = `cycle-${cycle}-gc`;
      await sample(cycle, 'post-gc', true);
      if (performance.now() >= target + options.cycleSeconds * 1000) throw new Error('cycle overran its fixed interval');
      operations.expectedBodyBytes += work.bytes;
      operations.completedCycles++;
    }
    stage = 'final-idle';
    await wait(Math.max(0, runStarted + options.duration * 1000 - performance.now()));
    requireRunning();
    if (fixture.stats().terminalReconnects !== 0 || fixture.stats().streamsOpened !== operations.completedCycles) {
      throw new Error('fixture SSE lifecycle did not match the completed cycles');
    }
    await sample(options.cycles, 'final', true);
    complete = true;
  } catch (error) {
    stop(error);
  } finally {
    cleaning = true;
    clearInterval(watchdog);
    if (server) {
      if (failure) await within(server.kill(), 'browser shutdown').catch(() => {});
      else await within(server.close(), 'browser shutdown').catch(() => within(server.kill(), 'browser kill')).catch(() => {});
    }
    await fixture?.close();
    const summary = {
      startedAt, endedAt: new Date().toISOString(), elapsedSeconds: (performance.now() - started) / 1000,
      complete, failure, failureStage, runtime, workload, host, operations, sampleCount,
      fixture: fixture?.stats() ?? null, requests: requestStats?.() ?? null,
      limits: { jsIsolateBytes: heapLimit, browserTreeRssBytes: options.rssLimit },
      limitations: [
        'Local synthetic fixture; no production browser, app-server, Service Worker or real device execution.',
        'Browser tree and renderer RSS include shared pages and mix JS with native resident memory; neither is physical footprint.',
        'Forced GC and metrics perturb the fixture. Sampled peaks do not represent continuous maxima.',
        'Rich reply shown inline by the baseline and via a bounded preview by the updated UI. The same text is sent regardless of presentation.',
        'Fixed 240-row source history; the scenario loads its latest page. It does not exercise manual deeper pagination.',
      ],
    };
    await writeFile(path.join(options.output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
    console.log(JSON.stringify({ output: options.output, complete, failure, failureStage, operations, sampleCount }, null, 2));
  }
  return complete;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseOptions(process.argv.slice(2));
    if (options.help) console.log(HELP);
    else if (!await (options.preflightOnly ? preflight(options) : run(options))) process.exitCode = 1;
  } catch (error) {
    console.error(firstErrorLine(error));
    process.exitCode = 1;
  }
}
