import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export const mib = 1024 ** 2;
export const heapLimit = 256 * mib;
export const defaultRssLimit = 1024 * mib;
export const phases = ['output', 'completion', 'navigation', 'post-gc'];

export function parsePressure(value) {
  const raw = String(value ?? '').trim();
  return /^[1234]$/u.test(raw) ? Number(raw) : null;
}

export function hostPressure() {
  if (process.platform !== 'darwin') return null;
  try {
    return parsePressure(execFileSync('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { encoding: 'utf8', timeout: 1500 }));
  } catch {
    return null;
  }
}

export function parseProcessTree(text, rootPid) {
  const rows = String(text).trim().split('\n').map(line => line.trim().split(/\s+/u).map(Number));
  if (!rows.every(row => row.length === 3 && row.every(value => Number.isSafeInteger(value) && value >= 0))) return null;
  const root = rows.find(([pid]) => pid === rootPid);
  if (!root || root[2] === 0) return null;
  const children = new Map();
  for (const row of rows) {
    const parent = row[1];
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(row);
  }
  const rssByPid = new Map();
  const pending = [root];
  let rss = 0;
  while (pending.length) {
    const [pid, , kib] = pending.pop();
    if (rssByPid.has(pid)) continue;
    rssByPid.set(pid, kib * 1024);
    rss += kib * 1024;
    pending.push(...(children.get(pid) || []));
  }
  return { rss, rssByPid };
}

export function browserTree(rootPid) {
  try {
    const result = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8', timeout: 2000 });
    return parseProcessTree(result, rootPid);
  } catch {
    return null;
  }
}

export function confirmRenderer({ frameId, marker, processes, browserPid, tree }) {
  if (!marker || marker.frame !== frameId || !Number.isSafeInteger(marker.pid)) return false;
  return processes.some(process => process.type === 'browser' && process.id === browserPid)
    && processes.some(process => process.type === 'renderer' && process.id === marker.pid)
    && (tree?.rssByPid.get(marker.pid) ?? 0) > 0;
}

export async function mapRenderer({ browser, page, client, browserPid, getTree, within }) {
  let browserClient, tracing = false, listeners;
  try {
    browserClient = await within(browser.newBrowserCDPSession(), 'browser CDP');
    const { targetInfo } = await within(client.send('Target.getTargetInfo'), 'page target');
    const { frameTree } = await within(client.send('Page.getFrameTree'), 'page frame');
    const frameId = frameTree.frame.id;
    if (!targetInfo.targetId || !frameId || targetInfo.type !== 'page') throw new Error('page identity unavailable');
    const label = `soak-renderer-probe-${randomUUID()}`;
    let marker = null, count = 0;
    const onData = ({ value }) => {
      for (const event of value) {
        const data = event.args?.data;
        if (event.name !== 'TimeStamp' || data?.message !== label) continue;
        count++;
        marker = { pid: event.pid, frame: data.frame };
      }
    };
    let onComplete;
    const completion = new Promise(resolve => { onComplete = resolve; });
    listeners = { onData, onComplete };
    browserClient.on('Tracing.dataCollected', onData);
    browserClient.on('Tracing.tracingComplete', onComplete);
    await within(browserClient.send('Tracing.start', { categories: '-*,devtools.timeline', transferMode: 'ReportEvents' }), 'renderer trace start');
    tracing = true;
    await within(page.evaluate(label => console.timeStamp(label), label), 'renderer marker');
    await within(browserClient.send('Tracing.end'), 'renderer trace stop');
    tracing = false;
    const completed = await within(completion, 'renderer trace data');
    const { processInfo: processes } = await within(browserClient.send('SystemInfo.getProcessInfo'), 'renderer process list');
    if (count !== 1 || completed.dataLossOccurred || !confirmRenderer({ frameId, marker, processes, browserPid, tree: getTree() })) {
      return { rendererPid: null, method: 'unavailable', reason: 'trace marker, frame or process identity could not be confirmed' };
    }
    return { rendererPid: marker.pid, targetId: targetInfo.targetId, frameId, method: 'CDP TimeStamp frame + SystemInfo renderer PID + OS browser tree' };
  } catch {
    return { rendererPid: null, method: 'unavailable', reason: 'browser did not complete the renderer mapping probe' };
  } finally {
    if (listeners) {
      browserClient.off('Tracing.dataCollected', listeners.onData);
      browserClient.off('Tracing.tracingComplete', listeners.onComplete);
    }
    if (tracing) await within(browserClient.send('Tracing.end'), 'renderer trace cleanup').catch(() => {});
    if (browserClient) await within(browserClient.detach(), 'browser CDP cleanup').catch(() => {});
  }
}
