import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mib, phases } from './browser-soak-metrics.mjs';

async function readRun(directory) {
  const summary = JSON.parse(await readFile(join(directory, 'summary.json'), 'utf8'));
  const content = await readFile(join(directory, 'samples.jsonl'), 'utf8');
  return { summary, samples: content.trim().split('\n').map(line => JSON.parse(line)) };
}

export function validateRun({ summary, samples }) {
  const { workload, operations, runtime, fixture, complete, host, sampleCount, requests } = summary;
  if (!complete || !runtime?.browserVersion || !runtime?.harnessSha256 || !runtime?.assetManifestSha256) {
    throw new Error('run is incomplete or its source/browser identity is missing');
  }
  const { scheduledCycles, durationSeconds, cycleSeconds, deltasPerCycle } = workload;
  if (scheduledCycles !== durationSeconds / cycleSeconds || operations.completedCycles !== scheduledCycles
    || operations.verifiedLiveCheckpoints !== scheduledCycles || fixture.streamsOpened !== scheduledCycles
    || fixture.streamWrites !== scheduledCycles * (deltasPerCycle + 4) || fixture.streamOpen
    || fixture.terminalReconnects !== 0 || !operations.expectedBodyBytes
    || host.checks < 1 || host.normal !== host.checks || requests.blockedExternal !== 0) {
    throw new Error('run has incomplete workload, SSE, origin or host-pressure evidence');
  }
  if (workload.verifyReader && operations.verifiedReaderTails !== scheduledCycles) throw new Error('reader tail verification incomplete');
  if (sampleCount !== samples.length || samples.length !== 2 + phases.length * scheduledCycles) throw new Error('run has missing or extra samples');
  if (samples[0].phase !== 'initial' || samples[0].cycle !== 0 || !samples[0].gc
    || samples.at(-1).phase !== 'final' || samples.at(-1).cycle !== scheduledCycles || !samples.at(-1).gc) {
    throw new Error('run is missing the initial/final GC phases');
  }
  for (let cycle = 1; cycle <= scheduledCycles; cycle++) {
    for (const [offset, phase] of phases.entries()) {
      const sample = samples[1 + (cycle - 1) * phases.length + offset];
      if (sample.cycle !== cycle || sample.phase !== phase || sample.gc !== (phase === 'post-gc')) throw new Error('cycle phases do not match');
      const timeline = sample.workloadSeconds;
      if (!Number.isFinite(timeline) || timeline < (cycle - 1) * cycleSeconds || timeline >= cycle * cycleSeconds) throw new Error('sample outside its cycle window');
    }
  }
  for (const [index, sample] of samples.entries()) {
    const counters = ['seconds', 'heapUsed', 'heapTotal', 'nodes', 'documents', 'listeners', 'browserTreeRss'];
    if (sample.pressure !== 1 || counters.some(key => !Number.isFinite(sample[key]) || sample[key] < 0)
      || (index && sample.seconds < samples[index - 1].seconds)) throw new Error('run has invalid or unordered samples');
  }
}

export function compareRuns(before, after) {
  validateRun(before);
  validateRun(after);
  for (const key of ['workload', 'limits']) {
    if (JSON.stringify(before.summary[key]) !== JSON.stringify(after.summary[key])) throw new Error(`unmatched ${key}`);
  }
  const oldRuntime = before.summary.runtime, newRuntime = after.summary.runtime;
  for (const key of ['browserVersion', 'nodeVersion', 'harnessSha256']) {
    if (oldRuntime[key] !== newRuntime[key]) throw new Error(`unmatched ${key}`);
  }
  if (oldRuntime.assetManifestSha256 === newRuntime.assetManifestSha256) throw new Error('both runs use the same public snapshot');
  if (before.summary.operations.expectedBodyBytes !== after.summary.operations.expectedBodyBytes) throw new Error('unmatched synthetic body bytes');
  const useRenderer = [before, after].every(run => run.summary.runtime.rendererMapping?.rendererPid > 0
    && run.samples.every(sample => Number.isFinite(sample.rendererRss) && sample.rendererRss > 0));
  const metrics = [
    ['JS heap used (MiB)', 'heapUsed', mib], ['DOM nodes', 'nodes', 1],
    ['Documents', 'documents', 1], ['JS event listeners', 'listeners', 1],
    ['Browser tree RSS (MiB)', 'browserTreeRss', mib],
  ];
  if (useRenderer) metrics.push(['Verified renderer RSS (MiB)', 'rendererRss', mib]);
  const lines = [
    '# Synthetic browser memory comparison',
    '',
    `Both runs completed ${before.summary.workload.scheduledCycles} cycles over ${before.summary.workload.durationSeconds} requested seconds with Chrome ${oldRuntime.browserVersion}. Each run streamed ${before.summary.operations.expectedBodyBytes.toLocaleString('en')} fixture body bytes.`,
    '',
    '## Phase samples',
    '',
    '| Metric | Phase | Before median | After median | Before max | After max |',
    '| --- | --- | ---: | ---: | ---: | ---: |',
  ];
  function values(run, phase, key) {
    return run.samples.filter(sample => sample.phase === phase).map(sample => sample[key]).sort((left, right) => left - right);
  }
  function median(sorted) {
    const half = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
  }
  for (const [label, key, divisor] of metrics) {
    const format = value => (value / divisor).toFixed(divisor === 1 ? 1 : 2);
    for (const phase of phases) {
      const baseline = values(before, phase, key), updated = values(after, phase, key);
      lines.push(`| ${label} | ${phase} | ${format(median(baseline))} | ${format(median(updated))} | ${format(baseline.at(-1))} | ${format(updated.at(-1))} |`);
    }
  }
  lines.push('', '## Idle samples after forced GC', '', '| Metric | Before initial | Before final | After initial | After final |', '| --- | ---: | ---: | ---: | ---: |');
  for (const [label, key, divisor] of metrics) {
    const row = [before.samples[0], before.samples.at(-1), after.samples[0], after.samples.at(-1)];
    lines.push(`| ${label} | ${row.map(sample => (sample[key] / divisor).toFixed(divisor === 1 ? 0 : 2)).join(' | ')} |`);
  }
  lines.push('', '## Requests and scope', '', '| Counter | Before | After |', '| --- | ---: | ---: |');
  for (const [label, key] of [['Total tracked requests', 'requests'], ['Status and timeline requests', 'reads'], ['Peak status/timeline requests in one second', 'peakReadsInSecond'], ['Peak concurrent status/timeline', 'peakActiveReads'], ['Peak concurrent SSE', 'peakActiveSse']]) {
    lines.push(`| ${label} | ${before.summary.requests[key]} | ${after.summary.requests[key]} |`);
  }
  lines.push('', 'Browser tree RSS sums OS process RSS and may count shared pages more than once. JS isolate heap, renderer RSS and browser tree RSS use separate counters. RSS includes JavaScript and native resident memory. The snapshots are raw public assets and the server is a fixed localhost fixture.', '');
  if (!useRenderer) lines.push('Renderer PID attribution or RSS is unavailable in at least one run. Renderer comparisons require verified records from both runs.', '');
  lines.push('The recorded maxima are sampled values. Forced GC changes timing. These fixture measurements leave the production crash, native allocation stacks, retaining paths, and physical footprint unresolved.', '');
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [before, after, extra] = process.argv.slice(2);
    if (!before || !after || extra) throw new Error('usage: node scripts/diagnostics/browser-soak-report.mjs BEFORE_DIRECTORY AFTER_DIRECTORY');
    const [oldRun, newRun] = await Promise.all([readRun(before), readRun(after)]);
    process.stdout.write(compareRuns(oldRun, newRun));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
