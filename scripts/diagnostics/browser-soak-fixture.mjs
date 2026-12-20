import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';

export const activeId = 'soak_active';
export const idleId = 'soak_idle';
export const deltaCount = 64;
export const historyCount = 240;
const epoch = Date.UTC(2026, 6, 15);
const project = { id: 'soak_project', cwd: '/fixture/soak', name: 'Synthetic browser soak' };
const mimeTypes = {
  css: 'text/css', html: 'text/html', js: 'application/javascript',
  json: 'application/json', webmanifest: 'application/manifest+json', png: 'image/png', svg: 'image/svg+xml',
};
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export async function loadSoakAssets(root) {
  const files = (await readdir(root, { withFileTypes: true })).sort((left, right) => left.name < right.name ? -1 : Number(left.name > right.name));
  const assets = new Map();
  const manifest = [];
  for (const file of files) {
    if (!file.isFile()) throw new Error('soak public snapshot must contain regular files only');
    const bytes = await readFile(join(root, file.name));
    assets.set(file.name, bytes);
    manifest.push({ name: file.name, bytes: bytes.length, sha256: sha256(bytes) });
  }
  if (!assets.has('index.html') || !assets.has('app.js')) throw new Error('soak public snapshot is missing its entry assets');
  return { assets, assetCount: manifest.length, manifestSha256: sha256(JSON.stringify(manifest)) };
}

function message(id, turnId, role, text, meta = 'history') {
  return { id, turnId, kind: 'message', role, label: role === 'user' ? 'You' : 'Assistant', text, meta };
}

function historyRow(index) {
  const text = `Fixture history ${index}\n\n` + '`sample` data with **bounded** rich text. '.repeat(9);
  return message(`soak_history_${index}`, `soak_past_${Math.floor(index / 2)}`, index % 2 ? 'assistant' : 'user', text);
}

export function createSoakWorkload(cycle) {
  if (!Number.isSafeInteger(cycle) || cycle < 1 || cycle > 9999) throw new Error('invalid soak cycle');
  const turnId = `soak_turn_${cycle}`;
  const itemId = 'body';
  const ackId = 'live_ack';
  const itemKey = `assistant_${turnId}_${itemId}`;
  const ackKey = `assistant_${turnId}_${ackId}`;
  const prefix = `Fixture cycle ${cycle} reply start`;
  const tail = `Fixture cycle ${cycle} reply end`;
  const acknowledgement = `Fixture cycle ${cycle} live checkpoint`;
  const columnRows = '| measured **value** | `fixture` status | retained nodes |\n'.repeat(30);
  const parts = Array.from({ length: deltaCount }, (_, index) => {
    const heading = index === 0 ? prefix : `Fixture fragment ${index + 1}`;
    return `${heading}\n\n| Series | Status | Notes |\n| --- | --- | --- |\n${columnRows}\n${index === deltaCount - 1 ? tail : ''}\n`;
  });
  const text = parts.join('');
  return { turnId, itemId, ackId, itemKey, ackKey, prefix, tail, acknowledgement, parts, text, bytes: Buffer.byteLength(text) };
}

function sendJson(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

export async function startSoakFixture(assets) {
  const token = randomUUID();
  const activeHistory = Array.from({ length: historyCount }, (_, index) => historyRow(index));
  const idleHistory = [message('soak_idle_note', 'soak_idle_turn', 'user', 'Fixture idle anchor')];
  const readTurns = new Map();
  let turn = null;
  let stream = null;
  let sequence = 0;
  const counts = { streamsOpened: 0, terminalReconnects: 0, streamWrites: 0, statusReads: 0, timelineReads: 0, readMarks: 0, assetMisses: 0, apiMisses: 0 };
  const turnStats = () => ({ ...counts, streamOpen: Boolean(stream) });

  function summary(id) {
    const current = id === activeId ? turn : null;
    const title = id === activeId ? 'Synthetic long history' : 'Synthetic idle session';
    const activeTurnId = current && !current.completed ? current.workload.turnId : null;
    return {
      id, cwd: project.cwd, projectId: project.id, projectName: project.name,
      title, preview: title, firstUserInput: title, lastUserInput: title,
      updatedAt: epoch + (current?.cycle || 0) * 1000 + Number(current?.completed ?? false),
      listOrderAt: id === activeId ? epoch + 1000 : epoch, archived: false, favorite: true,
      activeTurnId, activityState: activeTurnId ? 'running' : null,
      latestTurnId: current?.workload.turnId || null, latestTurnStatus: current?.completed ? 'completed' : null,
      readTurnId: readTurns.get(id),
      settings: { model: 'fixture-model', reasoningEffort: 'low' },
    };
  }

  function history(id) {
    if (id === idleId) return idleHistory;
    if (!turn?.completed) return activeHistory;
    const { workload } = turn;
    return [
      ...activeHistory,
      { ...message(workload.itemKey, workload.turnId, 'assistant', workload.text, 'final'), itemId: workload.itemId },
      { ...message(workload.ackKey, workload.turnId, 'assistant', workload.acknowledgement, 'commentary'), itemId: workload.ackId },
    ];
  }

  function liveAnchoredRow(id, anchors) {
    if (id !== activeId || !turn || turn.completed) return null;
    const { workload, emittedParts, acknowledged } = turn;
    if (emittedParts && anchors.includes(workload.itemKey)) {
      const text = workload.parts.slice(0, emittedParts).join('');
      return { ...message(workload.itemKey, workload.turnId, 'assistant', text, 'final'), itemId: workload.itemId };
    }
    if (acknowledged && anchors.includes(workload.ackKey)) {
      return { ...message(workload.ackKey, workload.turnId, 'assistant', workload.acknowledgement, 'commentary'), itemId: workload.ackId };
    }
    return null;
  }

  async function markSessionRead(request, response, sessionId) {
    if (sessionId !== activeId && sessionId !== idleId) return sendJson(response, 404, { error: 'session_not_found' });
    const chunks = [];
    let bytes = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      bytes += chunk.length;
      if (bytes > 4096) {
        response.shouldKeepAlive = false;
        return sendJson(response, 413, { error: 'fixture_read_request_too_large' });
      }
      chunks.push(chunk);
    }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return sendJson(response, 400, { error: 'invalid_json_body' }); }
    const turnId = typeof body?.turnId === 'string' ? body.turnId.trim() : '';
    const rows = sessionId === activeId ? activeHistory : idleHistory;
    const knownTurn = (sessionId === activeId && turn?.workload.turnId === turnId)
      || rows.some(row => row.turnId === turnId || row.id === turnId);
    if (!turnId || turnId.length > 1024 || !knownTurn) return sendJson(response, 400, { error: 'invalid_turn' });
    readTurns.set(sessionId, turnId);
    counts.readMarks++;
    sendJson(response, 200, { sessionId, readTurnId: turnId });
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const pathname = url.pathname;
    if (pathname.startsWith('/api/') && request.headers.authorization !== `Bearer ${token}`) {
      return sendJson(response, 401, { error: 'fixture_identity_required' });
    }
    const readMatch = /^\/api\/sessions\/([^/]+)\/read$/u.exec(pathname);
    if (request.method === 'POST' && readMatch) {
      void markSessionRead(request, response, readMatch[1]).catch(() => {
        if (!response.destroyed && !response.writableEnded) sendJson(response, 400, { error: 'fixture_read_request_failed' });
      });
      return;
    }
    if (request.method !== 'GET') return sendJson(response, 405, { error: 'fixture_get_only' });
    if (pathname === '/version.json') return sendJson(response, 200, { buildId: '__CODEX_WEB_BUILD_ID__' });
    if (!pathname.startsWith('/api/')) {
      const name = pathname === '/' ? 'index.html' : pathname.slice(1);
      const bytes = assets.get(name);
      if (!bytes) {
        counts.assetMisses++;
        return sendJson(response, 404, { error: 'fixture_asset_missing' });
      }
      response.writeHead(200, { 'Content-Type': mimeTypes[name.split('.').at(-1)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      return response.end(bytes);
    }
    if (pathname === '/api/health') return sendJson(response, 200, { ok: true });
    if (pathname === '/api/auth/me') return sendJson(response, 200, { session: { id: 'soak_auth', principal: { mode: 'single', isAdmin: false } } });
    if (pathname === '/api/settings') return sendJson(response, 200, { settings: { siteTitle: 'Synthetic soak' }, permissions: { canSetSiteTitle: false } });
    if (pathname === '/api/models') return sendJson(response, 200, { defaults: { model: 'fixture-model', reasoningEffort: 'low' }, items: [{ id: 'fixture-model', model: 'fixture-model', displayName: 'Synthetic model', supportedReasoningEfforts: ['low'], defaultReasoningEffort: 'low' }] });
    if (pathname === '/api/projects') return sendJson(response, 200, { items: [project] });
    if (pathname === '/api/sessions') {
      const items = url.searchParams.get('state') === 'archived' ? [] : [summary(activeId), summary(idleId)];
      return sendJson(response, 200, { items, nextCursor: null, totalCount: items.length });
    }
    const sessionMatch = /^\/api\/sessions\/(soak_active|soak_idle)(?:\/(status|timeline))?$/u.exec(pathname);
    if (sessionMatch) {
      const [, id, route] = sessionMatch;
      const session = summary(id);
      if (route === 'status') {
        counts.statusReads++;
        if (id === activeId && turn?.completed) turn.terminalStatusReads++;
        return sendJson(response, 200, { session });
      }
      const items = history(id);
      if (!route) return sendJson(response, 200, { session: { ...session, timeline: items } });
      counts.timelineReads++;
      if (id === activeId && turn?.completed) turn.terminalTimelineReads++;
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 50));
      const anchors = url.searchParams.getAll('anchor');
      if (limit === 1 && anchors.length) {
        const item = liveAnchoredRow(id, anchors) || items.find(row => anchors.includes(row.id));
        return sendJson(response, 200, { session, items: item ? [item] : [], anchorFound: Boolean(item) });
      }
      const before = Number(url.searchParams.get('before') ?? items.length);
      const end = Number.isSafeInteger(before) && before >= 0 ? Math.min(before, items.length) : items.length;
      const start = Math.max(0, end - limit);
      return sendJson(response, 200, { session, items: items.slice(start, end), hasMore: start > 0, nextBefore: start > 0 ? start : null });
    }
    const eventMatch = /^\/api\/turns\/(soak_turn_\d+)\/events$/u.exec(pathname);
    if (eventMatch) {
      if (eventMatch[1] !== turn?.workload.turnId || turn.completed) {
        counts.terminalReconnects++;
        return sendJson(response, 410, { error: 'fixture_turn_closed' });
      }
      if (turn.opened) {
        counts.terminalReconnects++;
        return sendJson(response, 409, { error: 'fixture_unexpected_duplicate_stream' });
      }
      turn.opened = true;
      counts.streamsOpened++;
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' });
      response.flushHeaders();
      stream = response;
      request.on('close', () => { if (stream === response) stream = null; });
      emit({ type: 'turn.started', threadId: activeId });
      return;
    }
    counts.apiMisses++;
    return sendJson(response, 404, { error: 'fixture_api_missing' });
  });

  function emit(event) {
    if (!stream || stream.destroyed || stream.writableEnded) throw new Error('fixture SSE subscriber missing');
    const isBody = event.type === 'assistant.delta' && event.itemId === turn.workload.itemId;
    const isAck = event.type === 'assistant.delta' && event.itemId === turn.workload.ackId;
    if (isBody && (turn.emittedParts >= deltaCount || event.delta !== turn.workload.parts[turn.emittedParts])) {
      throw new Error('fixture body delta differed from the fixed workload');
    }
    if (isAck && (turn.acknowledged || turn.emittedParts !== deltaCount || event.text !== turn.workload.acknowledgement)) {
      throw new Error('fixture acknowledgement arrived before all fixed deltas');
    }
    const frame = `id: ${++sequence}\ndata: ${JSON.stringify({ turnId: turn.workload.turnId, ...event })}\n\n`;
    stream.write(frame);
    if (stream.writableLength > 512 * 1024) throw new Error('fixture SSE backpressure limit');
    counts.streamWrites++;
    if (isBody) turn.emittedParts++;
    if (isAck) turn.acknowledged = true;
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    token,
    begin(cycle, workload) {
      if (stream || (turn && !turn.completed)) throw new Error('previous fixture turn has not completed');
      turn = { cycle, workload, opened: false, completed: false, emittedParts: 0, acknowledged: false, terminalStatusReads: 0, terminalTimelineReads: 0 };
    },
    emit,
    complete() {
      if (!turn?.acknowledged) throw new Error('fixture cannot complete without the live acknowledgement');
      emit({ type: 'assistant.final', itemId: turn.workload.itemId, phase: 'final_answer', text: turn.workload.text });
      turn.completed = true;
      emit({ type: 'turn.completed', status: 'completed' });
      stream.end();
      stream = null;
    },
    stats: turnStats,
    terminalReads: () => ({ status: turn?.terminalStatusReads ?? 0, timeline: turn?.terminalTimelineReads ?? 0 }),
    async close() {
      const closed = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  };
}
