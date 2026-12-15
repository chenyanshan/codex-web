import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { withLink } from './performance-link.mjs';
import { withFixture, workload, answer } from './performance-fixture.mjs';

async function measure(browser, { baseUrl, browserUrl = baseUrl, token, stream, complete, historyReads, archived }) {
  const result = { projects404: 0, streamRequests: 0 };
  const headers = { Authorization: 'Bearer ' + token };
  async function request(key, path) {
    const start = performance.now();
    const response = await fetch(baseUrl + '/api/' + path, { headers });
    assert.equal(response.status, 200);
    const data = await response.json();
    result[key] = performance.now() - start;
    return data;
  }
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const failures = [];
  page.on('request', req => {
    if (new URL(req.url()).pathname === '/api/turns/turn-live/events') result.streamRequests++;
  });
  page.on('pageerror', error => failures.push(error.message));
  page.on('response', res => {
    // The single-user server has no team project catalog. Record that known response separately.
    if (res.status() === 404 && new URL(res.url()).pathname === '/api/projects') result.projects404++;
    else if (res.status() >= 400) failures.push(res.url().split('?')[0] + ' ' + res.status());
    if (process.env.TRACE_RUN) console.error(res.status(), res.url().slice(baseUrl.length, baseUrl.length + 75));
  });
  await page.addInitScript(token => {
    localStorage.setItem('codexWebToken', token);
    localStorage.setItem('codexWebLanguage', 'zh-CN');
    window.clock = {};
    const paint = key => {
      if (key in clock) return;
      clock[key + 'Dom'] = performance.now();
      clock[key] = 0;
      requestAnimationFrame(() => requestAnimationFrame(() => { clock[key] = performance.now(); }));
    };
    document.addEventListener('click', e => {
      if (e.target.closest('button[data-session-id]')) clock.open = performance.now();
      if (e.target.closest('#send-button')) clock.send = performance.now();
    }, true);
    document.addEventListener('input', () => { clock.inputHandler = performance.now() - clock.input; });
    document.addEventListener('input', e => {
      if (e.target.id === 'prompt-input') { clock.input = performance.now(); paint('edited'); }
    }, true);
    new MutationObserver(() => {
      if (!('list' in clock) && document.querySelector('button[data-session-id="session-0"]')) paint('list');
      if (!clock.open || clock.last) return;
      const timeline = document.getElementById('timeline');
      if (!timeline) return;
      if (!clock.history && timeline.textContent.includes('Answer 999')) paint('history');
      if (clock.send) {
        const last = timeline.querySelectorAll('.message-text');
        const text = last[last.length - 1]?.textContent || '';
        if (text.includes('输出片段')) paint('first');
        if (text.includes('stream-end')) { clock.output = text; paint('last'); }
      }
    }).observe(document, { childList: true, subtree: true, characterData: true });
  }, token);
  try {
    const latency = Number(process.env.RTT_MS || 0);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Performance.enable');
    const renderer = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
    const streams = new Set();
    let streamBytes = 0;
    cdp.on('Network.responseReceived', ({ requestId, response }) => {
      if (new URL(response.url).pathname === '/api/turns/turn-live/events') streams.add(requestId);
    });
    cdp.on('Network.dataReceived', ({ requestId, dataLength }) => {
      if (streams.has(requestId)) streamBytes += dataLength;
    });
    if (latency) {
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: 1000000, uploadThroughput: 500000 });
    }
    const session = process.env.PROFILE ? await page.context().newCDPSession(page) : null;
    await session?.send('Profiler.enable');
    await session?.send('Profiler.start');
    await page.goto(browserUrl);
    await page.waitForFunction(() => clock.list);
    const onList = await renderer();
    await page.locator('button[data-session-id="session-0"]').click();
    await page.waitForFunction(() => clock.history);
    const onHistory = await renderer();
    result.openLayouts = onHistory.LayoutCount - onList.LayoutCount;
    result.openScript = (onHistory.ScriptDuration - onList.ScriptDuration) * 1000;
    result.openLayout = (onHistory.LayoutDuration - onList.LayoutDuration) * 1000;
    await page.locator('#prompt-input').fill('Check workspace status');
    await page.waitForFunction(() => clock.edited);
    const resources = await page.evaluate(() => performance.getEntriesByType('resource').map(r => ({
      path: new URL(r.name).pathname, ms: r.duration, start: r.startTime, size: r.encodedBodySize,
      request: r.requestStart, response: r.responseStart, end: r.responseEnd,
    })));
    if (process.env.TRACE_RUN) console.error(resources);
    const firstList = resources.find(r => r.path === '/api/sessions');
    const firstHistory = resources.find(r => r.path.endsWith('/timeline'));
    result.firstListHTTP = firstList.ms;
    result.firstListTTFB = firstList.response - firstList.request;
    result.firstHistoryHTTP = firstHistory.ms;
    result.firstHistoryTTFB = firstHistory.response - firstHistory.request;
    result.openToRequest = firstHistory.start - await page.evaluate(() => clock.open);
    const list = await request('completeDirectory', 'sessions?window=head');
    assert.equal(list.items.length, 30);
    await request('warmDirectory', 'sessions?window=head');
    await request('auth', 'auth/me');
    await request('status', 'sessions/session-0/status');
    const data = await request('warmHistory', 'sessions/session-0/timeline?limit=50');
    assert.equal(data.total, workload.turns * 2);
    const previous = await request('pagination', 'sessions/session-0/timeline?limit=50&before=' + encodeURIComponent(data.nextBefore));
    assert.equal(previous.items[0].timeline.position, data.total - 99);
    await request('steadyDirectory', 'sessions?window=head');
    const before = historyReads();
    const ready = page.waitForResponse(r => r.url().includes('/turn-live/events'));
    await page.locator('#send-button').click();
    assert.equal((await ready).status(), 200);
    result.submitHistoryReads = historyReads() - before;
    const started = performance.now();
    await stream();
    result.produce = performance.now() - started;
    await page.waitForFunction(() => clock.last);
    const metrics = await page.evaluate(() => ({
      fcp: performance.getEntriesByName('first-contentful-paint')[0].startTime, list: clock.list,
      listDom: clock.listDom, openDom: clock.historyDom - clock.open,
      firstDom: clock.firstDom - clock.send, lastDom: clock.lastDom - clock.send,
      inputHandler: clock.inputHandler, open: clock.history - clock.open, input: clock.edited - clock.input, sendFirst: clock.first - clock.send,
      sendLast: clock.last - clock.send, output: clock.output,
      submitBytes: performance.getEntriesByType('resource').find(r => new URL(r.name).pathname.endsWith('/turns'))?.decodedBodySize,
      submitHTTP: performance.getEntriesByType('resource').find(r => new URL(r.name).pathname.endsWith('/turns'))?.duration,
    }));
    if (metrics.output !== answer) {
      const mismatch = [...metrics.output.matchAll(/输出片段(\d+)/gu)].findIndex((m, i) => Number(m[1]) !== i);
      console.error('First missing chunk', mismatch, 'prefix', metrics.output.slice(0, 55));
    }
    assert.ok(metrics.output === answer, 'the full answer must be visible before the terminal event');
    delete metrics.output;
    Object.assign(result, metrics);
    result.preTerminalStreams = result.streamRequests;
    result.preTerminalBytes = streamBytes;
    const running = () => document.querySelector('#composer-form')?.dataset.running;
    assert.equal(await page.evaluate(running), 'true', 'turn must still be running before completion');
    complete();
    await page.waitForFunction(() => document.querySelector('#composer-form')?.dataset.running === 'false', null, { timeout: 6000 });
    result.replay = await page.evaluate(async count => {
      const input = new TextEncoder().encode('data: {"delta":"输出片段🌊"}\n\n'.repeat(count));
      const body = new ReadableStream({ start(c) { c.enqueue(input); c.close(); } });
      let frames = 0;
      const start = performance.now();
      await CodexWebNetworkRecovery.consumeSse(body, frame => {
        if (JSON.parse(frame.slice(6)).delta !== '输出片段🌊') throw new Error('Invalid frame');
        frames++;
      });
      if (frames !== count) throw new Error('Incomplete stream');
      return performance.now() - start;
    }, workload.deltas);
    if (process.env.INPUT_PROBE) {
      // Separate from the end-to-end typing sample. Force layout once per
      // synthetic edit to count any redundant layout passes inside the handler.
      const layouts = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'LayoutCount').value;
      const before = await layouts();
      result.editBatch = await page.locator('#prompt-input').evaluate(input => {
        const start = performance.now();
        for (let i = 0; i < 120; i++) {
          input.value = '检查工作区 '.repeat(1 + i % 40);
          input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
          if (input.offsetHeight <= 0) throw new Error('Composer is not visible');
        }
        return performance.now() - start;
      });
      result.editLayouts = (await layouts()) - before;
    }
    const check = performance.now();
    assert.equal(await archived(), false);
    result.archiveCheck = performance.now() - check;
    if (session) {
      const { profile } = await session.send('Profiler.stop');
      await (await import('node:fs/promises')).writeFile(process.env.PROFILE, JSON.stringify(profile));
    }
    assert.ok(result.submitBytes > 0);
    assert.ok(result.streamRequests > 0);
    assert.deepEqual(failures, []);
    return Object.fromEntries(Object.entries(result).map(([k, v]) => [k, Number(v.toFixed(2))]));
  } catch (error) {
    console.error(failures, await page.evaluate(() => ({ ...clock, output: clock.output?.length, tail: document.body.innerText.slice(-350) })));
    throw error;
  } finally { await page.context().close(); }
}

const runs = Number(process.env.RUNS || 5);
assert.ok(Number.isSafeInteger(runs) && runs > 0);
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
try {
  const samples = [], failed = [];
  for (let i = 0; i < runs; i++) {
    try {
      const sample = await withFixture(fixture => withLink(fixture, linked => measure(browser, linked)));
      console.error(sample);
      samples.push(sample);
    } catch (error) {
      // Complete the requested number of trials, and fail the run if any
      // correctness check failed. Never mix failed samples into the timings.
      failed.push({ trial: i + 1, error: error.message.split('\n')[0] });
      console.error(error);
      process.exitCode = 1;
    }
  }
  const medians = Object.fromEntries(Object.keys(samples[0] ?? {}).map(key => {
    const values = samples.map(sample => sample[key]).sort((a, b) => a - b);
    const middle = (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
    return [key, Number(middle.toFixed(2))];
  }));
  console.log(JSON.stringify({ node: process.version, browser: browser.version(), latency: Number(process.env.RTT_MS || 0),
    linkRtt: Number(process.env.LINK_RTT_MS || 0), workload, medians, samples, failed }, null, 2));
} finally { await browser.close(); }
