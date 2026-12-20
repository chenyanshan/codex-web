import assert from 'node:assert/strict';
import test from 'node:test';
import { createSoakWorkload, deltaCount, historyCount, startSoakFixture } from './browser-soak-fixture.mjs';
import { confirmRenderer, defaultRssLimit, parsePressure, parseProcessTree, phases } from './browser-soak-metrics.mjs';
import { compareRuns } from './browser-soak-report.mjs';
import { parseOptions } from './browser-soak.mjs';

test('paired runs require whole fixed cycles with diagnostic resource ceilings', () => {
  const options = parseOptions([]);
  assert.equal(options.cycles, 60);
  assert.equal(options.rssLimit, defaultRssLimit);
  assert.equal(parseOptions(['--duration-seconds', '12', '--cycle-seconds=6', '--verify-reader']).cycles, 2);
  assert(parseOptions(['--preflight-only']).preflightOnly);
  assert.throws(() => parseOptions(['--duration-seconds=13', '--cycle-seconds=6']), /multiple/);
  assert.throws(() => parseOptions(['--browser-rss-limit-mib=1025']), /RSS limit/);
  assert.throws(() => parseOptions(['--verify-reader']), /separate smoke/);
  assert.throws(() => parseOptions(['--allow-pressure']), /unknown/);
  assert.throws(() => parseOptions(['--output', '--help']), /missing/);
});

test('host pressure parser does not treat absent, malformed or zero data as normal', () => {
  assert.equal(parsePressure('1\n'), 1);
  assert.equal(parsePressure('2'), 2);
  assert.equal(parsePressure('4'), 4);
  for (const value of ['', '0', 'NaN', '1.0', '1\n1', '999', undefined]) assert.equal(parsePressure(value), null);
});

test('RSS includes only the dedicated OS process tree and verifies a renderer with all identities', () => {
  const tree = parseProcessTree('99 1 512\n103 99 20\n100 1 2048\n101 100 4096\n102 101 8192\n', 100);
  assert.equal(tree.rss, 14 * 1024 ** 2);
  assert.equal(tree.rssByPid.get(102), 8 * 1024 ** 2);
  assert.equal(tree.rssByPid.has(99), false);
  assert.equal(parseProcessTree('101 100 2048\n', 100), null);
  assert.equal(parseProcessTree('100 1 error', 100), null);
  const sample = { frameId: 'MAIN', marker: { pid: 102, frame: 'MAIN' }, processes: [{ type: 'browser', id: 100 }, { type: 'renderer', id: 102 }], browserPid: 100, tree };
  assert.equal(confirmRenderer(sample), true);
  assert.equal(confirmRenderer({ ...sample, frameId: 'OTHER' }), false);
  assert.equal(confirmRenderer({ ...sample, browserPid: 99 }), false);
  assert.equal(confirmRenderer({ ...sample, marker: { ...sample.marker, pid: 99 } }), false);
  assert.equal(confirmRenderer({ ...sample, processes: [{ type: 'browser', id: 100 }, { type: 'gpu', id: 102 }] }), false);
});

test('each synthetic reply has a unique turn and all deltas plus the tail marker', () => {
  const work = createSoakWorkload(1);
  assert.equal(work.parts.length, deltaCount);
  assert.equal(work.parts.join(''), work.text);
  assert.equal(work.bytes, Buffer.byteLength(work.text));
  assert(work.bytes > 100 * 1024 && work.bytes < 128 * 1024);
  assert(work.text.startsWith(work.prefix));
  assert(work.parts.at(-1).includes(work.tail));
  assert.notEqual(createSoakWorkload(2).turnId, work.turnId);
  assert.throws(() => createSoakWorkload(-1), /cycle/);
});

test('real fixture SSE reconciles terminal history, records an authenticated read, and rejects a reconnect', async () => {
  const fixture = await startSoakFixture(new Map([['index.html', Buffer.from('synthetic index')]]));
  try {
    const headers = { Authorization: `Bearer ${fixture.token}` };
    const get = (suffix, { authorize = true } = {}) => fetch(fixture.origin + suffix, { headers: authorize ? headers : {}, signal: AbortSignal.timeout(5000) });
    assert.equal(await (await get('/')).text(), 'synthetic index');
    assert.equal((await get('/api/auth/me', { authorize: false })).status, 401);
    const work = createSoakWorkload(1);
    fixture.begin(1, work);
    const status = '/api/sessions/soak_active/status';
    const timeline = '/api/sessions/soak_active/timeline';
    const events = `/api/turns/${work.turnId}/events`;
    assert.equal((await (await get(status)).json()).session.activeTurnId, work.turnId);
    const firstPage = await (await get(timeline)).json();
    assert.equal(firstPage.nextBefore, historyCount - 50);
    assert.equal(firstPage.items.at(-1).id, `soak_history_${historyCount - 1}`);
    const stream = await get(events);
    assert.equal(stream.headers.get('content-type'), 'text/event-stream');
    const anchored = timeline + `?limit=1&anchor=${work.itemKey}`;
    const readAnchor = async () => (await get(anchored)).json();
    assert.equal((await readAnchor()).anchorFound, false);
    assert.throws(() => fixture.emit({ type: 'assistant.delta', itemId: work.ackId, text: work.acknowledgement }), /before all fixed deltas/);
    fixture.emit({ type: 'assistant.delta', itemId: work.itemId, delta: work.parts[0] });
    const live = await readAnchor();
    assert(live.anchorFound);
    assert.equal(live.items[0].text, work.parts[0]);
    assert(!live.items[0].text.includes(work.tail));
    for (const delta of work.parts.slice(1)) fixture.emit({ type: 'assistant.delta', itemId: work.itemId, delta });
    fixture.emit({ type: 'assistant.delta', itemId: work.ackId, text: work.acknowledgement });
    fixture.complete();
    const frames = (await stream.text()).trim().split('\n\n').map(frame => JSON.parse(frame.split('\ndata: ')[1]));
    assert.equal(frames.length, deltaCount + 4);
    assert.equal(frames[0].type, 'turn.started');
    assert.equal(frames.slice(1, deltaCount + 1).map(frame => frame.delta).join(''), work.text);
    assert.equal(frames[deltaCount + 1].text, work.acknowledgement);
    assert.equal(frames.at(-2).text, work.text);
    assert.equal(frames.at(-1).type, 'turn.completed');
    assert(!fixture.stats().streamOpen);
    const terminal = (await (await get(status)).json()).session;
    assert.equal(terminal.activeTurnId, null);
    assert.equal(terminal.latestTurnStatus, 'completed');
    const completed = await readAnchor();
    assert.equal(completed.items[0].text, work.text);
    assert.equal(completed.items[0].itemId, frames.at(-2).itemId);
    assert(completed.anchorFound);
    assert.deepEqual(fixture.terminalReads(), { status: 1, timeline: 1 });
    const markRead = (sessionId, turnId, authorize = true) => fetch(fixture.origin + `/api/sessions/${sessionId}/read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(authorize ? headers : {}) },
      body: JSON.stringify({ turnId }),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal((await markRead('soak_active', work.turnId, false)).status, 401);
    assert.equal((await markRead('soak_idle', work.turnId)).status, 400);
    assert.equal((await markRead('nonexistent_session', work.turnId)).status, 404);
    assert.equal((await markRead('soak_active', 'other_session_turn')).status, 400);
    assert.equal((await markRead('soak_active', 'y'.repeat(5000))).status, 413);
    const marked = await markRead('soak_active', work.turnId);
    assert.equal(marked.status, 200);
    assert.deepEqual(await marked.json(), { sessionId: 'soak_active', readTurnId: work.turnId });
    const listed = (await (await get('/api/sessions')).json()).items;
    assert.equal(listed.find(session => session.id === 'soak_active').readTurnId, work.turnId);
    assert.equal(listed.find(session => session.id === 'soak_idle').readTurnId, undefined);
    assert.equal((await (await get(status)).json()).session.readTurnId, work.turnId);
    assert.equal(fixture.stats().readMarks, 1);
    assert.equal((await get(events)).status, 410);
    assert.equal(fixture.stats().terminalReconnects, 1);
    fixture.begin(2, createSoakWorkload(2));
    assert.equal((await (await get(status)).json()).session.activeTurnId, 'soak_turn_2');
    assert.equal((await (await get(timeline)).json()).items.at(-1).id, `soak_history_${historyCount - 1}`);
  } finally {
    await fixture.close();
  }
});

function reportInput(assetManifestSha256) {
  const values = { pressure: 1, heapUsed: 123, heapTotal: 456, nodes: 50, documents: 1, listeners: 13, browserTreeRss: 8888, rendererRss: 7777 };
  const samples = [
    { ...values, cycle: 0, phase: 'initial', seconds: 0, gc: true },
    ...phases.map((phase, index) => ({ ...values, cycle: 1, phase, seconds: index + 1, workloadSeconds: index + 1, gc: phase === 'post-gc' })),
    { ...values, cycle: 1, phase: 'final', seconds: 10, gc: true },
  ];
  return {
    summary: {
      complete: true, sampleCount: samples.length,
      runtime: { browserVersion: '1.0', nodeVersion: '24', harnessSha256: 'same-harness', assetManifestSha256, rendererMapping: { rendererPid: 123 } },
      workload: { durationSeconds: 10, cycleSeconds: 10, scheduledCycles: 1, deltasPerCycle: deltaCount },
      operations: { completedCycles: 1, verifiedLiveCheckpoints: 1, expectedBodyBytes: 125000 },
      host: { checks: 5, normal: 5 },
      fixture: { streamsOpened: 1, streamWrites: deltaCount + 4, terminalReconnects: 0, streamOpen: false },
      requests: { requests: 30, reads: 4, peakReadsInSecond: 2, peakActiveReads: 2, peakActiveSse: 1, blockedExternal: 0 },
      limits: { jsIsolateBytes: 256 * 1024 ** 2, browserTreeRssBytes: defaultRssLimit },
    },
    samples,
  };
}

test('paired report rejects failures, partial phases, changed workload and browser version', () => {
  const before = reportInput('old');
  const after = reportInput('new');
  assert.match(compareRuns(before, after), /Verified renderer RSS/);
  after.summary.runtime.rendererMapping = { rendererPid: null };
  assert.doesNotMatch(compareRuns(before, after), /Verified renderer RSS/);
  after.summary.runtime.browserVersion = '2.0';
  assert.throws(() => compareRuns(before, after), /browserVersion/);
  after.summary.runtime.browserVersion = '1.0';
  after.summary.runtime.harnessSha256 = 'different-harness';
  assert.throws(() => compareRuns(before, after), /harnessSha256/);
  after.summary.runtime.harnessSha256 = 'same-harness';
  after.summary.workload.viewport = { width: 320, height: 568 };
  assert.throws(() => compareRuns(before, after), /unmatched workload/);
  delete after.summary.workload.viewport;
  after.samples[2].phase = 'output';
  assert.throws(() => compareRuns(before, after), /cycle phases/);
  after.samples[2].phase = 'completion';
  after.summary.host.normal--;
  assert.throws(() => compareRuns(before, after), /host-pressure/);
  after.summary.complete = false;
  assert.throws(() => compareRuns(before, after), /incomplete/);
});
