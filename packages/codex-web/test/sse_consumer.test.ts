import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

async function consumer(overrides = {}) {
  const context: any = { TextDecoder, setTimeout, clearTimeout, ...overrides };
  vm.runInNewContext(await readFile(new URL('../public/network-recovery.js', import.meta.url), 'utf8'), context);
  return context.CodexWebNetworkRecovery.consumeSse;
}
const encoder = new TextEncoder();
function source(chunks: Uint8Array[]) {
  let cancelled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) { const chunk = chunks.shift(); if (chunk) controller.enqueue(chunk); else controller.close(); },
    cancel() { cancelled += 1; },
  });
  return { body, cancellations: () => cancelled };
}

test('SSE accepts split CRLF, UTF-8, LF frames and flushes final decoder text', async () => {
  const consume = await consumer();
  const bytes = encoder.encode('data: 中文🙂\r\n\r\ndata: next\n\ndata: tail');
  const stream = source(Array.from(bytes, byte => Uint8Array.of(byte)));
  const frames: string[] = [];
  await consume(stream.body, (frame: string) => frames.push(frame));
  assert.deepEqual(frames, ['data: 中文🙂', 'data: next', 'data: tail']);
  assert.equal(stream.body.locked, false);
});

test('SSE limits unterminated and completed oversized frames, releasing the reader', async () => {
  const consume = await consumer();
  for (const suffix of ['', '\n\n']) {
    const stream = source([encoder.encode(`data: ${'x'.repeat(100)}${suffix}`)]);
    const frames: string[] = [];
    await assert.rejects(consume(stream.body, (frame: string) => frames.push(frame), { maxFrameChars: 32 }), { name: 'SseFrameLimitError' });
    assert.deepEqual(frames, []);
    assert.equal(stream.body.locked, false);
  }
});

test('many legal frames exceeding the frame budget in one chunk retain all output', async () => {
  const consume = await consumer();
  const stream = source([encoder.encode('data: value\n\n'.repeat(20000))]);
  let count = 0;
  await consume(stream.body, (frame: string) => { assert.equal(frame, 'data: value'); count += 1; }, { maxFrameChars: 32 });
  assert.equal(count, 20000);
  assert.equal(stream.body.locked, false);
});

test('handler failure, obsolete connection and mid-frame cancellation release transport', async () => {
  const consume = await consumer();
  for (const reason of ['throw', 'obsolete', 'abort']) {
    const controller = new AbortController();
    let current = true;
    const stream = source([encoder.encode('data: one\n\ndata: two\n\n'), encoder.encode('data: three\n\n')]);
    let count = 0;
    const task = consume(stream.body, () => {
      count += 1;
      if (reason === 'throw') throw new Error('handler failed');
      if (reason === 'abort') controller.abort();
      current = false;
    }, { signal: controller.signal, isCurrent: () => current });
    if (reason === 'throw') await assert.rejects(task, /handler failed/);
    else await task;
    assert.equal(count, 1);
    assert.equal(stream.body.locked, false);
    assert.equal(stream.cancellations(), 1);
  }
});

test('abort wakes an idle read and removes its signal listener', async () => {
  const consume = await consumer();
  const controller = new AbortController();
  let added = 0, removed = 0, cancelled = 0;
  const signal = {
    get aborted() { return controller.signal.aborted; },
    addEventListener(...args: any[]) { added += 1; (controller.signal.addEventListener as any)(...args); },
    removeEventListener(...args: any[]) { removed += 1; (controller.signal.removeEventListener as any)(...args); },
  };
  const body = new ReadableStream({ cancel() { cancelled += 1; } });
  const task = consume(body, () => assert.fail('aborted stream must not dispatch'), { signal });
  controller.abort();
  await task;
  assert.equal(body.locked, false);
  assert.equal(cancelled, 1);
  assert.equal(added, removed);
});

test('frames at the exact limit survive split delimiter bytes', async () => {
  const consume = await consumer();
  for (const delimiter of ['\n\n', '\r\n\r\n']) {
    const stream = source([encoder.encode('data: ok'), ...Array.from(encoder.encode(delimiter), byte => Uint8Array.of(byte))]);
    const frames: string[] = [];
    await consume(stream.body, (frame: string) => frames.push(frame), { maxFrameChars: 8 });
    assert.deepEqual(frames, ['data: ok']);
  }
});

test('pre-aborted and errored streams release locks without dispatching frames', async () => {
  const consume = await consumer();
  const controller = new AbortController();
  controller.abort();
  let cancelled = 0;
  const body = new ReadableStream({ cancel() { cancelled += 1; } });
  await consume(body, () => assert.fail('pre-aborted frame'), { signal: controller.signal });
  assert.equal(body.locked, false);
  assert.equal(cancelled, 1);
  const broken = new ReadableStream({ start(stream) { stream.error(new Error('source failed')); } });
  await assert.rejects(consume(broken, () => assert.fail('errored frame')), /source failed/);
  assert.equal(broken.locked, false);
  await assert.rejects(consume({ getReader() { throw new Error('already locked'); } }, () => {}), /already locked/);
});

test('a source whose cancel never settles cannot retain reader lock or delay stream cleanup', async () => {
  const consume = await consumer();
  const controller = new AbortController();
  let cancelled = 0;
  const body = new ReadableStream({ cancel() { cancelled += 1; return new Promise(() => {}); } });
  const task = consume(body, () => {}, { signal: controller.signal });
  controller.abort();
  await task;
  assert.equal(cancelled, 1);
  assert.equal(body.locked, false);
});

for (const chunking of ['single', 'ready chunks']) {
  test(`SSE yields to tasks across ${chunking} while preserving serial complete output`, async () => {
    const consume = await consumer();
    const messages = Array.from({ length: 240 }, (_, i) => `data: ${i}`);
    const chunks = chunking === 'single' ? [messages.join('\n\n') + '\n\n'] : messages.map(message => message + '\n\n');
    const stream = source(chunks.map(chunk => encoder.encode(chunk)));
    const received: string[] = [];
    let countAtTimer = -1, active = false;
    const timer = new Promise<void>(resolve => setTimeout(() => { countAtTimer = received.length; resolve(); }, 0));
    await consume(stream.body, async (frame: string) => {
      assert.equal(active, false);
      active = true;
      await Promise.resolve();
      received.push(frame);
      active = false;
    });
    await timer;
    assert.ok(countAtTimer > 0 && countAtTimer < 240, `task ran after ${countAtTimer} frames`);
    assert.deepEqual(received, messages);
    assert.equal(stream.body.locked, false);
  });
}

test('abort wakes a scheduled yield without waiting for its timer or reading more chunks', async () => {
  const controller = new AbortController();
  let reads = 0, frames = 0, cleared = 0, released = false, listeners = 0;
  const add = controller.signal.addEventListener.bind(controller.signal);
  const remove = controller.signal.removeEventListener.bind(controller.signal);
  controller.signal.addEventListener = (...args: any[]) => { listeners++; return add(...args); };
  controller.signal.removeEventListener = (...args: any[]) => { listeners--; return remove(...args); };
  let scheduled!: () => void;
  const yielding = new Promise<void>(resolve => { scheduled = resolve; });
  const consume = await consumer({ setTimeout: () => { scheduled(); return 123; }, clearTimeout: () => { cleared++; } });
  const body = { getReader: () => ({
    read: async () => { reads++; return { value: encoder.encode('data: x\n\n'.repeat(240)), done: false }; },
    cancel: async () => {}, releaseLock: () => { released = true; },
  }) };
  const task = consume(body, () => { frames++; }, { signal: controller.signal });
  await yielding;
  assert.ok(frames > 0 && frames <= 32);
  assert.equal(reads, 1);
  controller.abort();
  await task;
  assert.equal(reads, 1);
  assert.equal(cleared, 1);
  assert.equal(listeners, 0);
  assert.equal(released, true);
});

test('idle network waits do not exhaust the CPU budget but buffered bursts still yield', async () => {
  let now = 0, yields = 0, read = 0, frames = 0;
  const consume = await consumer({ Date: { now: () => now },
    setTimeout: callback => { yields++; return setTimeout(callback, 0); } });
  const body = { getReader: () => ({
    read: async () => {
      read++;
      if (read === 1) { now += 1000; return { value: encoder.encode('data: idle\n\n'), done: false }; }
      if (read === 2) {
        assert.equal(yields, 0, 'network idle time is not CPU work');
        return { value: encoder.encode('data: burst\n\n'.repeat(100)), done: false };
      }
      return { done: true };
    }, cancel: async () => {}, releaseLock() {},
  }) };
  await consume(body, () => { frames++; });
  assert.equal(frames, 101);
  assert.ok(yields >= 3, 'ready output keeps a shared cooperative work budget');
});

test('large chunked SSE frame scans linear text instead of flattening the entire buffer per chunk', async () => {
  const context: any = { TextDecoder, setTimeout, clearTimeout };
  vm.runInNewContext(await readFile(new URL('../public/network-recovery.js', import.meta.url), 'utf8'), context);
  vm.runInNewContext(`
    const originalExec = RegExp.prototype.exec;
    globalThis.__execChars = 0;
    RegExp.prototype.exec = function (input) {
      globalThis.__execChars += String(input).length;
      return originalExec.call(this, input);
    };
  `, context);
  const consume = context.CodexWebNetworkRecovery.consumeSse;
  const payload = `data: ${'a'.repeat(256 * 1024)}`;
  const raw = encoder.encode(`${payload}\r\n\r\ndata: next\n\n`);
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < raw.byteLength; offset += 1024) {
    chunks.push(raw.subarray(offset, offset + 1024));
  }
  const stream = source(chunks);
  const frames: string[] = [];
  await consume(stream.body, (frame: string) => frames.push(frame));
  assert.deepEqual(frames, [payload, 'data: next']);
  assert.ok(
    context.__execChars <= raw.byteLength * 2,
    `expected linear regex scan budget <= ${raw.byteLength * 2}, got ${context.__execChars}`,
  );
  assert.equal(stream.body.locked, false);
});

test('ready SSE frames use cancellable posted tasks without nesting timers', async () => {
  const controller = new AbortController();
  const stream = source([encoder.encode('data: x\n\n'.repeat(256))]);
  let frames = 0, posts = 0;
  const consume = await consumer({
    scheduler: { postTask(callback: () => void, { signal }: { signal: AbortSignal }) {
      assert.equal(signal, controller.signal);
      posts++;
      return new Promise<void>((resolve, reject) => {
        if (posts === 2) {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          setImmediate(() => controller.abort());
        } else setImmediate(() => { callback(); resolve(); });
      });
    } },
    setTimeout: () => assert.fail('a posted task should not also nest a timer'),
  });
  await consume(stream.body, () => { frames++; }, { signal: controller.signal });
  assert.equal(posts, 2);
  assert.ok(frames > 0 && frames <= 64);
  assert.equal(stream.body.locked, false);
});

test('posted tasks preserve every frame across consecutive ready chunks', async () => {
  let posts = 0;
  const consume = await consumer({ scheduler: { postTask: (task: () => void) => new Promise<void>(resolve => {
    posts++;
    setImmediate(() => { task(); resolve(); });
  }) } });
  const messages = Array.from({ length: 160 }, (_, index) => 'data: ' + index);
  const stream = source(messages.map(text => encoder.encode(text + '\n\n')));
  const actual: string[] = [];
  await consume(stream.body, (frame: string) => { actual.push(frame); });
  assert.ok(posts >= 5);
  assert.deepEqual(actual, messages);
});

test('message channel fallback closes both ports on success and abort', async () => {
  for (const abort of [false, true]) {
    const controller = new AbortController();
    let opened = 0, closed = 0, frames = 0;
    class Channel {
      port1 = { onmessage: null as (() => void) | null, close() { closed++; } };
      port2 = { close() { closed++; }, postMessage: () => {
        opened++;
        setImmediate(() => abort ? controller.abort() : this.port1.onmessage?.());
      } };
    }
    const consume = await consumer({ MessageChannel: Channel });
    const stream = source([encoder.encode('data: x\n\n'.repeat(128))]);
    await consume(stream.body, () => { frames++; }, { signal: controller.signal });
    assert.ok(opened > 0);
    assert.equal(closed, 2 * opened);
    if (abort) assert.ok(frames > 0 && frames <= 32);
    else assert.equal(frames, 128);
    assert.equal(stream.body.locked, false);
  }
});
