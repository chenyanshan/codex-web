// Optional loopback control for browser-side network emulation. Keep timers
// independent of both the renderer and the measured backend's event loop.
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { parentPort, Worker, workerData } from 'node:worker_threads';

export async function withLink(fixture, measure) {
  const rtt = Number(process.env.LINK_RTT_MS || 0);
  if (!rtt) return measure(fixture);
  if (Number(process.env.RTT_MS)) throw new Error('Choose only one network emulator');
  const worker = new Worker(new URL(import.meta.url), { workerData: { target: fixture.baseUrl, rtt } });
  try {
    const [browserUrl] = await once(worker, 'message');
    return await measure({ ...fixture, browserUrl });
  } finally { await worker.terminate(); }
}

if (parentPort) {
  const { target, rtt } = workerData;
  const destination = new URL(target);
  if (destination.hostname !== '127.0.0.1') throw new Error('Expected a local fixture');
  const limit = bytesPerMs => {
    let available = 0;
    return async function* pace(source) {
      for await (const chunk of source) {
        const now = performance.now();
        available = Math.max(available, now) + chunk.length / bytesPerMs;
        if (available - now >= 1) await delay(available - now);
        yield chunk;
      }
    };
  };
  const upload = limit(500), download = limit(1000);
  const server = createServer(async (incoming, outgoing) => {
    const controller = new AbortController();
    const { signal } = controller;
    outgoing.once('close', () => controller.abort());
    try {
      await delay(rtt / 2, null, { signal });
      const upstream = request(target, {
        path: incoming.url, method: incoming.method, signal,
        headers: { ...incoming.headers, host: destination.host },
      });
      const response = once(upstream, 'response');
      const [[body]] = await Promise.all([response, pipeline(incoming, upload, upstream, { signal })]);
      await delay(rtt / 2, null, { signal });
      outgoing.writeHead(body.statusCode, body.headers);
      outgoing.flushHeaders();
      await pipeline(body, download, outgoing, { signal });
    } catch (error) {
      if (!signal.aborted) outgoing.destroy(error);
    }
  });
  server.listen(0, '127.0.0.1', () => parentPort.postMessage('http://127.0.0.1:' + server.address().port));
}
