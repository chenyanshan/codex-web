import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { CodexWebEventBus } from '../src/event_bus.js';
import { streamTurnEvents } from '../src/server.js';

class FakeSseResponse extends EventEmitter {
  writableEnded = false;

  destroyed = false;

  readonly chunks: string[] = [];

  private blockNextMessage = false;

  private blockNextSlowReset = false;

  private messageBlockedResolve: (() => void) | null = null;

  private slowResetBlockedResolve: (() => void) | null = null;

  readonly messageBlocked = new Promise<void>((resolve) => {
    this.messageBlockedResolve = resolve;
  });

  readonly slowResetBlocked = new Promise<void>((resolve) => {
    this.slowResetBlockedResolve = resolve;
  });

  writeHead(): void {}

  flushHeaders(): void {}

  write(chunk: string): boolean {
    this.chunks.push(String(chunk));
    if (this.blockNextMessage && chunk.includes('event: message')) {
      this.blockNextMessage = false;
      this.messageBlockedResolve?.();
      return false;
    }
    if (this.blockNextSlowReset && chunk.includes('slow_consumer')) {
      this.blockNextSlowReset = false;
      this.slowResetBlockedResolve?.();
      return false;
    }
    return true;
  }

  end(): void {
    this.writableEnded = true;
  }

  blockMessageThenSlowReset(): void {
    this.blockNextMessage = true;
    this.blockNextSlowReset = true;
  }
}

test('SSE slow-consumer reset retains events that arrive while the snapshot is backpressured', async () => {
  const bus = new CodexWebEventBus({ maxEventsPerTurn: 500, epoch: 'epoch_backpressure' });
  const response = new FakeSseResponse();
  const request = new EventEmitter() as EventEmitter & {
    socket: { destroy(): void };
  };
  request.socket = { destroy: () => {} };
  const runtime = {
    eventBus: bus,
    getTurnEvents: (turnId: string, after?: string | number | null) => bus.list(turnId, after),
    getTurnEventReplay: (turnId: string, after?: string | number | null, epoch?: string | null) => (
      bus.replay(turnId, after, epoch)
    ),
    getTurnEventSnapshot: (turnId: string) => bus.snapshot(turnId),
    subscribeToTurn: (turnId: string, listener: any) => bus.subscribe(turnId, listener),
  };

  await streamTurnEvents({
    request: request as any,
    response: response as any,
    runtime: runtime as any,
    turnId: 'turn_backpressure',
    afterId: 0,
    requestedEpoch: 'epoch_backpressure',
    registerSseCloser: () => () => {},
  });

  response.blockMessageThenSlowReset();
  bus.append('turn_backpressure', {
    id: 'evt_blocked',
    type: 'assistant.delta',
    turnId: 'turn_backpressure',
    threadId: 'thread_backpressure',
    itemId: 'item_answer',
    eventType: 'delta',
    text: '0',
    delta: '0',
    phase: 'final_answer',
  });
  await response.messageBlocked;

  for (let index = 1; index <= 70; index += 1) {
    bus.append('turn_backpressure', {
      id: `evt_${index}`,
      type: 'assistant.delta',
      turnId: 'turn_backpressure',
      threadId: 'thread_backpressure',
      itemId: 'item_answer',
      eventType: 'delta',
      text: String(index),
      delta: String(index),
      phase: 'final_answer',
    });
  }
  // Adjacent deltas now coalesce; distinct items still exercise the overflow contract.
  for (let index = 0; index < 65; index++) bus.append('turn_backpressure', {
    id: `boundary_${index}`, type: 'assistant.delta', turnId: 'turn_backpressure',
    itemId: `distinct_${index}`, text: '', delta: 'x', eventType: 'delta', phase: 'commentary',
  });
  response.emit('drain');
  await response.slowResetBlocked;

  const afterSnapshot = bus.append('turn_backpressure', {
    id: 'evt_after_snapshot',
    type: 'assistant.delta',
    turnId: 'turn_backpressure',
    threadId: 'thread_backpressure',
    itemId: 'item_answer',
    eventType: 'delta',
    text: 'after snapshot',
    delta: ' after snapshot',
    phase: 'final_answer',
  });
  response.emit('drain');

  await waitFor(() => response.chunks.some((chunk) => chunk.includes(`id: ${afterSnapshot.sequence}`)));
  const output = response.chunks.join('');
  response.emit('close');
  assert.match(output, /"reason":"slow_consumer"/u);
  assert.match(output, /"text":"0123456789[0-9]+70"/u);
  assert.match(output, new RegExp(`id: ${afterSnapshot.sequence}\\n`, 'u'));
  assert.match(output, /"delta":" after snapshot"/u);
});

test('SSE reconnects release every turn listener and queued event reference', async () => {
  const bus = new CodexWebEventBus({ epoch: 'epoch_reconnect' });
  const runtime = {
    eventBus: bus,
    getTurnEvents: (turnId: string, after?: string | number | null) => bus.list(turnId, after),
    getTurnEventReplay: (turnId: string, after?: string | number | null, epoch?: string | null) => (
      bus.replay(turnId, after, epoch)
    ),
    getTurnEventSnapshot: (turnId: string) => bus.snapshot(turnId),
    subscribeToTurn: (turnId: string, listener: any) => bus.subscribe(turnId, listener),
  };

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = new FakeSseResponse();
    const request = new EventEmitter() as EventEmitter & { socket: { destroy(): void } };
    request.socket = { destroy: () => {} };
    await streamTurnEvents({
      request: request as any,
      response: response as any,
      runtime: runtime as any,
      turnId: 'turn_reconnect',
      afterId: null,
      requestedEpoch: 'epoch_reconnect',
      registerSseCloser: () => () => {},
    });
    assert.equal(bus.retentionStats().listeners, 1);
    bus.append('turn_reconnect', {
      id: `evt_${attempt}`,
      type: 'batch.updated',
      turnId: 'turn_reconnect',
      batchId: 'command_reconnect',
      summary: { outputDelta: `${attempt}\n` },
    });
    response.emit('close');
    assert.equal(bus.retentionStats().listeners, 0);
    assert.equal(response.writableEnded, true);
  }
});

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) {
      return;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
  }
  throw new Error('Timed out waiting for SSE output');
}

test('runtime epoch rotation closes existing streams and releases listeners for snapshot recovery', async () => {
  const bus = new CodexWebEventBus({ epoch: 'before_restart' });
  const response = new FakeSseResponse();
  const request = Object.assign(new EventEmitter(), { socket: { destroy() {} } });
  const runtime = {
    eventBus: bus,
    getTurnEvents: (id: string) => bus.list(id),
    subscribeToTurn: (id: string, listener: any) => bus.subscribe(id, listener),
  };
  await streamTurnEvents({ request: request as any, response: response as any, runtime: runtime as any,
    turnId: 'restart_turn', registerSseCloser: () => () => {} });
  assert.equal(bus.retentionStats().listeners, 1);
  bus.resetEpoch();
  assert.notEqual(bus.epoch, 'before_restart');
  assert.equal(response.writableEnded, true);
  assert.equal(bus.retentionStats().listeners, 0);
  assert.equal(bus.replay('restart_turn', 0, 'before_restart').resetReason, 'epoch_mismatch');
});

test('SSE authorization deadline closes idle streams and prevents expired live delivery', async () => {
  const bus = new CodexWebEventBus({ epoch: 'expiry' });
  const response = new FakeSseResponse();
  const request = Object.assign(new EventEmitter(), { socket: { destroy() {} } });
  let listeners = 0;
  const runtime = {
    eventBus: bus,
    getTurnEvents: (id: string) => bus.list(id),
    subscribeToTurn: (id: string, listener: any) => {
      listeners++;
      const unsubscribe = bus.subscribe(id, listener);
      return () => { listeners--; unsubscribe(); };
    },
  };
  await streamTurnEvents({ request: request as any, response: response as any, runtime: runtime as any,
    turnId: 'turn_expiry', authorizationDeadline: Date.now() + 30, registerSseCloser: () => () => {} });
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(response.writableEnded, true);
  assert.equal(listeners, 0);
  bus.append('turn_expiry', { id: 'late', type: 'assistant.delta', turnId: 'turn_expiry', text: 'must not leak', phase: 'final_answer' } as any);
  assert.equal(response.chunks.join('').includes('must not leak'), false);
});

test('a blocked live consumer receives one combined delta without a slow-consumer reset', async () => {
  const bus = new CodexWebEventBus({ epoch: 'coalesce' });
  const response = new FakeSseResponse();
  const request = Object.assign(new EventEmitter(), { socket: { destroy() {} } });
  const runtime = { eventBus: bus, getTurnEvents: (id: string) => bus.list(id), subscribeToTurn: (id: string, listener: any) => bus.subscribe(id, listener) };
  await streamTurnEvents({ request: request as any, response: response as any, runtime: runtime as any, turnId: 'coalesce', afterId: 0, registerSseCloser: () => () => {} });
  try {
    response.blockMessageThenSlowReset();
    const append = (index: number) => bus.append('coalesce', { id: `delta-${index}`, type: 'assistant.delta', turnId: 'coalesce', itemId: 'answer', phase: 'final_answer', eventType: 'delta', text: '', delta: '😀' });
    append(0); await response.messageBlocked;
    let last;
    for (let i = 1; i <= 1000; i++) last = append(i);
    response.emit('drain');
    await waitFor(() => response.chunks.some(chunk => chunk.includes(`id: ${last!.sequence}\n`)));
    const frames = response.chunks.filter(chunk => chunk.includes('event: message')).map(chunk => JSON.parse(chunk.split('data: ')[1]));
    assert.equal(frames.length, 2);
    assert.equal(frames.map(frame => frame.delta).join(''), '😀'.repeat(1001));
    assert.equal(frames[1].sequence, last!.sequence);
    assert.equal(response.chunks.some(chunk => chunk.includes('slow_consumer')), false);
  } finally { response.emit('close'); }
});

test('live arrivals during a backpressured initial replay also coalesce without dropping text', async () => {
  let blocked!: () => void;
  const ready = new Promise<void>(resolve => { blocked = resolve; });
  class BlockControl extends FakeSseResponse {
    write(chunk: string): boolean { const result = super.write(chunk); if (chunk.includes('event: control')) { blocked(); return false; } return result; }
  }
  const bus = new CodexWebEventBus({ epoch: 'pending' }), response = new BlockControl();
  const request = Object.assign(new EventEmitter(), { socket: { destroy() {} } });
  const runtime = { eventBus: bus, getTurnEvents: (id: string) => bus.list(id), subscribeToTurn: (id: string, listener: any) => bus.subscribe(id, listener) };
  const stream = streamTurnEvents({ request: request as any, response: response as any, runtime: runtime as any, turnId: 'pending', afterId: 0, registerSseCloser: () => () => {} });
  try {
    await ready;
    for (let i = 0; i < 1000; i++) bus.append('pending', { id: `pending-${i}`, type: 'assistant.delta', turnId: 'pending', itemId: 'answer', phase: 'final_answer', eventType: 'delta', text: '', delta: 'x' });
    response.emit('drain'); await stream;
    await waitFor(() => response.chunks.some(chunk => chunk.includes('id: 1000\n')));
    const messages = response.chunks.filter(chunk => chunk.includes('event: message'));
    assert.equal(messages.length, 1); assert.equal(JSON.parse(messages[0].split('data: ')[1]).delta, 'x'.repeat(1000));
    assert.equal(response.chunks.some(chunk => chunk.includes('slow_consumer')), false);
  } finally { response.emit('close'); }
});

test('a canonical stream seeds the first delta and coalesces only contiguous versions', async () => {
  const bus = new CodexWebEventBus();
  const response = new FakeSseResponse();
  const request = Object.assign(new EventEmitter(), { socket: { destroy() {} } });
  const runtime = { eventBus: bus, getTurnEvents: (id: string) => bus.list(id), subscribeToTurn: (id: string, listener: any) => bus.subscribe(id, listener) };
  await streamTurnEvents({ request: request as any, response: response as any, runtime: runtime as any, turnId: 't', afterId: 0, registerSseCloser: () => () => {} });
  try {
    const append = (version: number, base: number, delta: string) => bus.append('t', {
      id: 'd' + version, type: 'assistant.delta', turnId: 't', threadId: 's', itemId: 'answer',
      phase: 'final_answer', eventType: 'delta', text: 'prefix' + delta, delta, deltaBaseVersion: base,
      timeline: { id: 'slot', generation: 'g', version, revision: version, position: 1, aliases: [] },
    });
    response.blockMessageThenSlowReset();
    append(19, 0, 'first');
    await response.messageBlocked;
    append(20, 19, 'x');
    append(21, 20, 'y');
    append(23, 22, 'z');
    response.emit('drain');
    await waitFor(() => response.chunks.some(chunk => chunk.includes('id: 4\n')));
    const events = response.chunks.filter(chunk => chunk.includes('event: message')).map(chunk => JSON.parse(chunk.split('data: ')[1]));
    assert.equal(events[0].text, 'prefixfirst');
    assert.equal(events[1].text, undefined);
    assert.equal(events[1].delta, 'xy');
    assert.equal(events[1].deltaBaseVersion, 19);
    assert.equal(events[1].timeline.version, 21);
    assert.equal(events[2].delta, 'z');
    assert.equal(events[2].deltaBaseVersion, 22);
  } finally { response.emit('close'); }
});

test('an unblocked burst of canonical deltas shares a frame without delaying the seed or crossing the terminal', async () => {
  const bus = new CodexWebEventBus();
  const response = new FakeSseResponse();
  const request = Object.assign(new EventEmitter(), { socket: { destroy() {} } });
  const runtime = { eventBus: bus, getTurnEvents: (id: string) => bus.list(id), subscribeToTurn: (id: string, listener: any) => bus.subscribe(id, listener) };
  await streamTurnEvents({ request: request as any, response: response as any, runtime: runtime as any, turnId: 't', afterId: 0, registerSseCloser: () => () => {} });
  try {
    const append = (version: number) => bus.append('t', { id: 'd' + version, type: 'assistant.delta', turnId: 't',
      threadId: 's', itemId: 'a', phase: 'final_answer', eventType: 'delta', text: 'x'.repeat(version), delta: 'x',
      deltaBaseVersion: version - 1, timeline: { id: 'slot', generation: 'g', version, revision: version, position: 1, aliases: [] } });
    append(1);
    await waitFor(() => response.chunks.some(chunk => chunk.includes('id: 1\n')));
    for (let i = 2; i <= 65; i++) { append(i); await Promise.resolve(); }
    bus.append('t', { type: 'turn.completed', id: 'finished', turnId: 't', threadId: 's', status: 'completed' });
    await waitFor(() => response.chunks.some(chunk => chunk.includes('finished')));
    const events = response.chunks.filter(chunk => chunk.includes('event: message')).map(chunk => JSON.parse(chunk.split('data: ')[1]));
    assert.deepEqual(events.map(event => event.sequence), [1, 65, 66]);
    assert.equal(events[0].text, 'x');
    assert.equal(events[1].delta, 'x'.repeat(64));
    assert.equal(events[1].deltaBaseVersion, 1);
    assert.equal(events[2].type, 'turn.completed');
  } finally { response.emit('close'); }
});
