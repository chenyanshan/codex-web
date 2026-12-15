import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { CodexWebTimelineMessage } from './session_timeline_store.js';

export interface TimelineCheckpoint { generation: string; revision: number }
export interface TimelineIdentity extends TimelineCheckpoint { id: string; position: number; version: number; aliases: string[] }
export interface TimelineProjectionState extends TimelineCheckpoint { historyDigest: string | null }
type Message = CodexWebTimelineMessage;
// live: 0 = provider-confirmed, 1 = not yet observed in native history, 2 = live update to a confirmed item.
interface Row { id: string; position: number; version: number; payload: string; bytes: number; changed: number; live: number }

/** Synchronous SQLite transactions are the serialization point shared by history and live events. */
export class CanonicalTimelineStore {
  private readonly db: DatabaseSync;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly statements = new Map<string, StatementSync>();
  private totalBytes = 0;
  private sessionCount = 0;
  private inTransaction = false;
  private readonly pending = new Map<string, Message>();
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private flushError: unknown;
  private pendingTextBytes = 0;
  private pruned = false;
  private prepare(sql: string): StatementSync {
    let statement = this.statements.get(sql);
    if (!statement) { statement = this.db.prepare(sql); this.statements.set(sql, statement); }
    return statement;
  }
  constructor({ path, maxEntriesPerSession = 10_000, maxBytes = 64 * 1024 * 1024 }: { path?: string; maxEntriesPerSession?: number; maxBytes?: number } = {}) {
    if (path) mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path ?? ':memory:');
    if (path) chmodSync(path, 0o600);
    this.maxEntries = Math.max(1, Math.floor(maxEntriesPerSession));
    this.maxBytes = Math.max(1024, Math.floor(maxBytes));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA auto_vacuum=INCREMENTAL; PRAGMA wal_autocheckpoint=256; PRAGMA journal_size_limit=1048576;
      CREATE TABLE IF NOT EXISTS sessions (session TEXT PRIMARY KEY, generation TEXT NOT NULL, revision INTEGER NOT NULL, history_digest TEXT, order_digest TEXT, order_count INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS messages (session TEXT NOT NULL, id TEXT NOT NULL, position INTEGER NOT NULL, version INTEGER NOT NULL, payload TEXT NOT NULL, bytes INTEGER NOT NULL, changed INTEGER NOT NULL DEFAULT 0, live INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(session,id));
      CREATE INDEX IF NOT EXISTS message_order ON messages(session,position);
      CREATE INDEX IF NOT EXISTS native_identity ON messages(session,json_extract(payload,'$.turnId'),json_extract(payload,'$.itemId'));`);
    // WAL sidecars inherit the database mode; enforce it for pre-existing files too.
    if (path) for (const suffix of ['-wal', '-shm']) if (existsSync(path + suffix)) chmodSync(path + suffix, 0o600);
    const sessionColumns = this.prepare('PRAGMA table_info(sessions)').all() as {name:string}[];
    if (!sessionColumns.some(item => item.name === 'history_digest')) this.db.exec('ALTER TABLE sessions ADD COLUMN history_digest TEXT');
    if (!sessionColumns.some(item => item.name === 'order_digest')) this.db.exec('ALTER TABLE sessions ADD COLUMN order_digest TEXT');
    if (!sessionColumns.some(item => item.name === 'order_count')) this.db.exec('ALTER TABLE sessions ADD COLUMN order_count INTEGER NOT NULL DEFAULT 0');
    this.totalBytes = Number((this.prepare('SELECT COALESCE(SUM(bytes),0) AS bytes FROM messages').get() as {bytes:number}).bytes);
    this.sessionCount = Number((this.prepare('SELECT COUNT(*) AS count FROM sessions').get() as {count:number}).count);
    const columns = this.prepare('PRAGMA table_info(messages)').all() as {name:string}[];
    for (const column of ['changed', 'live']) if (!columns.some(item => item.name === column)) this.db.exec(`ALTER TABLE messages ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
  }
  /** Only the latest delta per session is retained; reads and item changes flush it. */
  upsertDelta(session: string, message: Message): Message & { deltaBaseVersion: number } {
    if (this.flushError) this.flush();
    let prior = this.pending.get(session);
    if (prior && (prior.itemId !== message.itemId || prior.turnId !== message.turnId || prior.phase !== message.phase)) { this.flush(); prior = undefined; }
    const id = prior?.timeline?.id ?? this.identity(session, message);
    const row = !prior ? this.prepare('SELECT * FROM messages WHERE session=? AND id=?').get(session, id) as unknown as Row | undefined : undefined;
    if (!prior && !row) return { ...this.upsert(session, message), deltaBaseVersion: 0 };
    const checkpoint = prior?.timeline ?? this.checkpointWithoutFlush(session);
    const timeline = { ...checkpoint, id, position: prior?.timeline?.position ?? row!.position,
      version: (prior?.timeline?.version ?? row!.version) + 1, revision: checkpoint.revision + 1, aliases: aliases(message) };
    const next = { ...message, id, timeline };
    this.pendingTextBytes += (message.text.length - (prior?.text.length ?? 0)) * 2;
    this.pending.set(session, next);
    // Bound pending owners and text by the same limits as durable retention.
    if (this.pending.size >= 128 || this.pendingTextBytes > this.maxBytes) this.flush();
    else if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => { this.flushTimer = undefined; try { this.flush(); } catch (error) { this.flushError = error; } }, 250);
      this.flushTimer.unref();
    }
    return { ...next, deltaBaseVersion: timeline.version - 1 };
  }
  flush(): void {
    if (this.inTransaction) return;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    this.flushError = undefined;
    for (const [session, message] of this.pending) {
      this.persist(session, message);
      this.pending.delete(session);
      this.pendingTextBytes -= message.text.length * 2;
    }
  }
  close(): void { this.flush(); this.statements.clear(); this.db.close(); }
  private checkpointWithoutFlush(session: string): TimelineCheckpoint {
    this.ensure(session);
    return this.prepare('SELECT generation,revision FROM sessions WHERE session=?').get(session) as unknown as TimelineCheckpoint;
  }
  checkpoint(session: string): TimelineCheckpoint {
    this.flush();
    return this.checkpointWithoutFlush(session);
  }
  /** The digest covers authoritative history, including items outside the retained rows. */
  /** Generation-only delivery guard: no content read and no buffered-write flush. */
  generation(session: string): string | undefined {
    return (this.prepare('SELECT generation FROM sessions WHERE session=?').get(session) as {generation:string} | undefined)?.generation;
  }
  projectionState(session: string): TimelineProjectionState | undefined {
    this.flush();
    return this.prepare('SELECT generation, revision, history_digest AS historyDigest FROM sessions WHERE session=?').get(session) as unknown as TimelineProjectionState | undefined;
  }
  list(session: string): Message[] {
    const checkpoint = this.checkpoint(session);
    return this.rows(session).map(row => this.present(row, checkpoint));
  }
  upsert(session: string, message: Message): Message {
    this.flush();
    return this.persist(session, message);
  }
  private persist(session: string, message: Message): Message {
    return this.transaction(() => {
      this.ensure(session);
      const id = this.identity(session, message);
      const row = this.prepare('SELECT * FROM messages WHERE session=? AND id=?').get(session, id) as unknown as Row | undefined;
      const last = this.prepare('SELECT MAX(position) AS position FROM messages WHERE session=?').get(session) as { position: number | null };
      const prior = row ? JSON.parse(row.payload) as Message : null;
      const body = prior ? { ...message, timelineAliases: [...new Set([...aliases(prior), ...aliases(message)])].slice(-16) } : message;
      const payload = JSON.stringify(withoutTimeline(body));
      this.write(session, { id, position: row?.position ?? (last.position ?? 0) + 1, payload, bytes: Buffer.byteLength(payload) },
        row, true, message.timeline, this.checkpoint(session).revision);
      this.trim(session);
      const checkpoint = this.checkpoint(session);
      const saved = this.prepare('SELECT * FROM messages WHERE session=? AND id=?').get(session, id) as unknown as Row | undefined;
      return saved ? this.present(saved, checkpoint) : { ...message, id, timeline: { ...checkpoint, id, position: row?.position ?? (last.position ?? 0) + 1, version: row ? row.version + 1 : checkpoint.revision, aliases: aliases(message) } };
    }, false);
  }
  reconcile(session: string, history: Message[], readCheckpoint?: TimelineCheckpoint, settledTurnIds: ReadonlySet<string> = new Set(), activeTurnIds: ReadonlySet<string> = new Set()): { items: Message[]; checkpoint: TimelineCheckpoint } {
    return this.transaction(() => {
      this.ensure(session);
      const previous = this.rows(session);
      const byId = new Map(previous.map(row => [row.id, row]));
      const parsed = new Map(previous.map(row => [row.id, JSON.parse(row.payload) as Message]));
      const identities = new Map<Message, string>();
      const identity = (message: Message) => {
        let id = identities.get(message);
        if (!id) { id = previous.length ? this.identity(session, message) : canonicalId(session, message); identities.set(message, id); }
        return id;
      };
      const hasRealUser = history.some(message => message.role === 'user' && message.meta !== 'preview')
        || previous.some(row => { const message = parsed.get(row.id)!; return row.live !== 0 && message.role === 'user' && message.meta !== 'preview'; });
      if (hasRealUser) history = history.filter(message => message.meta !== 'preview');
      const digest = createHash('sha256').update(JSON.stringify(history.map(withoutTimeline))).digest('base64url');
      const savedDigest = (this.prepare('SELECT history_digest FROM sessions WHERE session=?').get(session) as {history_digest:string | null}).history_digest;
      if (savedDigest !== digest) this.prepare('UPDATE sessions SET history_digest=?,revision=revision+1 WHERE session=?').run(digest, session);
      const seen = new Set<string>();
      let ordered: Message[] = [];
      const newer = (row: Row) => row.live !== 0 && Boolean(readCheckpoint && row.changed > readCheckpoint.revision);
      const active = (row: Row) => { const message = parsed.get(row.id)!; return row.live !== 0 && (message.lifecycle !== 'completed' || activeTurnIds.has(message.turnId ?? '')) && !settledTurnIds.has(message.turnId ?? ''); };
      const protectedRow = (row: Row) => newer(row) || active(row);
      const fallbackFinals = new Map(previous.map(row => parsed.get(row.id)!)
        .filter(message => message.itemId === `assistant_${message.turnId}_final`)
        .map(message => [message.turnId, message.itemId!]));
      const finalCounts = new Map<string | undefined, number>();
      for (const message of history) if (message.role === 'assistant' && message.phase === 'final_answer') finalCounts.set(message.turnId, (finalCounts.get(message.turnId) ?? 0) + 1);
      for (let message of history) {
        const fallback = fallbackFinals.get(message.turnId);
        if (fallback && message.role === 'assistant' && message.phase === 'final_answer' && finalCounts.get(message.turnId) === 1) message = { ...message, canonicalKey: fallback };
        const id = identity(message);
        if (seen.has(id)) continue;
        seen.add(id);
        const old = byId.get(id);
        const candidate = old && protectedRow(old) ? parsed.get(old.id)! : message;
        const prior = old ? parsed.get(old.id)! : undefined;
        ordered.push(prior ? { ...candidate, timelineAliases: [...new Set([...aliases(prior), ...aliases(candidate)])].slice(-16) } : candidate);
      }
      const nativePositions = new Map(ordered.map((message, index) => [identity(message), index]));
      const turnBounds = new Map<string, {first:number; last:number}>();
      ordered.forEach((message, index) => {
        if (!message.turnId) return;
        const bounds = turnBounds.get(message.turnId);
        turnBounds.set(message.turnId, { first: bounds?.first ?? index, last: index });
      });
      const nextAnchors: Array<number | undefined> = [];
      let nextAnchor: number | undefined;
      for (let index = previous.length - 1; index >= 0; index--) {
        nextAnchors[index] = nextAnchor;
        nextAnchor = nativePositions.get(previous[index]!.id) ?? nextAnchor;
      }
      const insertions = new Map<number, Message[]>();
      let previousAnchor: number | undefined;
      let previousAnchorTurn: string | undefined;
      previous.forEach((row, index) => {
        const nativePosition = nativePositions.get(row.id);
        if (nativePosition !== undefined) { previousAnchor = nativePosition; previousAnchorTurn = ordered[nativePosition]?.turnId; return; }
        if (row.live !== 1 && !protectedRow(row)) return;
        const message = parsed.get(row.id)!;
        let boundary = nextAnchors[index] ?? (previousAnchor !== undefined ? previousAnchor + 1 : ordered.length);
        if (message.turnId && previousAnchorTurn === message.turnId && previousAnchor !== undefined
          && (nextAnchors[index] === undefined || ordered[nextAnchors[index]!]!.turnId !== message.turnId)) boundary = previousAnchor + 1;
        const bounds = message.turnId ? turnBounds.get(message.turnId) : undefined;
        if (bounds) boundary = Math.max(bounds.first, Math.min(boundary, bounds.last + 1));
        const bucket = insertions.get(boundary) ?? [];
        bucket.push(message); insertions.set(boundary, bucket);
      });
      const withLive = ordered.flatMap((message, index) => [...insertions.get(index) ?? [], message]);
      withLive.push(...insertions.get(ordered.length) ?? []);
      ordered = withLive;
      const orderTokens = ordered.map(message => [identity(message),
        !message.itemId && !message.clientMessageId && !message.canonicalKey ? createHash('sha256').update(message.text).digest('base64url') : null]);
      const orderHash = (tokens: typeof orderTokens) => createHash('sha256').update(JSON.stringify(tokens)).digest('base64url');
      const previousOrder = this.prepare('SELECT order_digest,order_count FROM sessions WHERE session=?').get(session) as {order_digest:string | null; order_count:number};
      const incompatibleOrder = previousOrder.order_digest !== null && (orderTokens.length < previousOrder.order_count
        || orderHash(orderTokens.slice(0, previousOrder.order_count)) !== previousOrder.order_digest);
      this.prepare('UPDATE sessions SET order_digest=?,order_count=? WHERE session=?').run(orderHash(orderTokens), orderTokens.length, session);
      const retained = ordered.slice(-this.maxEntries);
      const retainedIds = new Set(retained.map(message => identity(message)));
      let removed = false;
      for (const row of previous) if (!retainedIds.has(row.id)) {
        this.removeRow(session, row);
        removed = true;
      }
      const reordered = ordered.some((message, index) => {
        const old = byId.get(identity(message));
        return old && old.position !== index + 1;
      });
      if (reordered || removed || incompatibleOrder) this.reset(session);
      // BEGIN IMMEDIATE serializes these writes. Carry the revision inside this
      // transaction instead of re-ensuring and re-reading the session per row.
      let revision = this.checkpoint(session).revision;
      const materialized: Row[] = [];
      ordered.forEach((message, index) => {
        const id = identity(message), old = byId.get(id);
        const payload = JSON.stringify(withoutTimeline(message));
        const row: Row = { id, position: index + 1, version: old && old.payload === payload && old.position === index + 1 ? old.version : old ? old.version + 1 : revision + 1,
          payload, bytes: Buffer.byteLength(payload), changed: old?.changed ?? 0, live: old && (protectedRow(old) || !seen.has(id)) ? old.live : 0 };
        materialized.push(row);
        if (retainedIds.has(id)) revision = this.write(session, row, old, row.live !== 0, message.timeline, revision);
      });
      this.trim(session);
      const checkpoint = this.checkpoint(session);
      // Persistence is bounded; provider history remains fully traversable by HTTP keyset pages.
      const persisted = new Set(this.prepare('SELECT id FROM messages WHERE session=?').all(session).map(row => row.id));
      return { items: materialized.map(row => this.present(persisted.has(row.id) ? row : { ...row, version: checkpoint.revision }, checkpoint)), checkpoint };
    });
  }

  delete(session: string): void {
    this.transaction(() => {
      this.removeSession(session);
    });
  }
  find(session: string, id: string): Message | undefined {
    this.flush();
    const row = this.prepare('SELECT * FROM messages WHERE session=? AND id=?').get(session, id) as unknown as Row | undefined;
    return row ? this.present(row, this.checkpoint(session)) : undefined;
  }
  private identity(session: string, message: Message): string {
    if (!message.canonicalKey && message.role === 'assistant' && message.itemId) {
      const known = this.prepare("SELECT id FROM messages WHERE session=? AND json_extract(payload,'$.turnId')=? AND json_extract(payload,'$.itemId')=? LIMIT 1").get(session, message.turnId ?? '', message.itemId) as {id:string} | undefined;
      if (known) return known.id;
    }
    return canonicalId(session, message);
  }
  private rows(session: string): Row[] { return this.prepare('SELECT * FROM messages WHERE session=? ORDER BY position').all(session) as unknown as Row[]; }
  private ensure(session: string): void {
    const inserted = this.prepare('INSERT OR IGNORE INTO sessions(session,generation,revision) VALUES(?,?,0)').run(session, randomUUID());
    if (!inserted.changes) return;
    if (++this.sessionCount <= 10_000) return;
    const excess = this.prepare('SELECT session FROM sessions ORDER BY rowid DESC LIMIT -1 OFFSET 10000').all() as {session:string}[];
    for (const row of excess) {
      this.removeSession(row.session);
    }
  }
  private reset(session: string): void { this.prepare('UPDATE sessions SET generation=?,revision=revision+1 WHERE session=?').run(randomUUID(), session); }
  private write(session: string, row: Pick<Row, 'id' | 'position' | 'payload' | 'bytes'>,
    old: Row | undefined, live: boolean, timeline: Message['timeline'], revision: number): number {
    const { id, position, payload, bytes } = row;
    if (bytes > this.maxBytes) {
      if (old) this.removeRow(session, old);
      this.reset(session);
      return revision + 1;
    }
    if (old?.payload === payload && old.position === position && (timeline?.version ?? 0) <= old.version) {
      if (!live && old.live) this.prepare('UPDATE messages SET live=0 WHERE session=? AND id=?').run(session, old.id);
      return revision;
    }
    const version = Math.max(timeline?.version ?? 0, old ? old.version + 1 : revision + 1);
    const changed = Math.max(timeline?.revision ?? 0, revision + 1);
    this.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(session,id) DO UPDATE SET position=excluded.position,version=excluded.version,payload=excluded.payload,bytes=excluded.bytes,changed=excluded.changed,live=excluded.live')
      .run(session, id, position, version, payload, bytes, changed, live ? (old?.live === 0 ? 2 : old?.live ?? 1) : 0);
    this.totalBytes += bytes - (old?.bytes ?? 0);
    this.prepare('UPDATE sessions SET revision=? WHERE session=?').run(changed, session);
    return changed;
  }
  private present(row: Row, checkpoint: TimelineCheckpoint): Message {
    const message = JSON.parse(row.payload) as Message;
    return { ...message, id: row.id, timeline: { ...checkpoint, id: row.id, position: row.position, version: row.version, aliases: aliases(message) } };
  }
  private trim(session: string): void {
    const extra = this.prepare('SELECT id,bytes FROM messages WHERE session=? ORDER BY position DESC LIMIT -1 OFFSET ?').all(session, this.maxEntries) as {id:string;bytes:number}[];
    if (extra.length) {
      for (const row of extra) this.removeRow(session, row);
      this.reset(session);
    }
    while (this.totalBytes > this.maxBytes) {
      const oldest = this.prepare('SELECT rowid,session,bytes FROM messages ORDER BY rowid LIMIT 1').get() as { rowid: number; session: string; bytes: number };
      this.prepare('DELETE FROM messages WHERE rowid=?').run(oldest.rowid);
      this.reset(oldest.session);
      this.totalBytes -= oldest.bytes;
      this.pruned = true;
    }
  }
  private removeRow(session: string, row: { id: string; bytes: number }): void {
    const result = this.prepare('DELETE FROM messages WHERE session=? AND id=?').run(session, row.id);
    if (result.changes) { this.totalBytes -= row.bytes; this.pruned = true; }
  }
  private removeSession(session: string): void {
    const bytes = this.prepare('SELECT COALESCE(SUM(bytes),0) AS bytes FROM messages WHERE session=?').get(session) as {bytes:number};
    this.prepare('DELETE FROM messages WHERE session=?').run(session);
    this.totalBytes -= bytes.bytes;
    this.pruned = true;
    this.sessionCount -= Number(this.prepare('DELETE FROM sessions WHERE session=?').run(session).changes);
  }
  private transaction<T>(fn: () => T, flush = true): T {
    if (flush) this.flush();
    const bytes = this.totalBytes, count = this.sessionCount;
    this.db.exec('BEGIN IMMEDIATE');
    this.inTransaction = true;
    let result: T;
    try { result = fn(); this.db.exec('COMMIT'); }
    catch (error) { this.db.exec('ROLLBACK'); this.totalBytes = bytes; this.sessionCount = count; throw error; }
    finally { this.inTransaction = false; }
    if (this.pruned) {
      // Remove old payloads from the WAL after secure deletion, and bound vacuum work.
      this.db.exec('PRAGMA incremental_vacuum(256); PRAGMA wal_checkpoint(TRUNCATE)');
      this.pruned = false;
    }
    return result;
  }
}
function canonicalId(session: string, message: Message): string {
  return `tl_${createHash('sha256').update(JSON.stringify([session, message.turnId ?? '', message.role, message.canonicalKey ?? (message.role === 'user' ? message.clientMessageId ?? message.itemId : message.itemId) ?? message.id])).digest('base64url')}`;
}
function aliases(message: Message): string[] { return [...new Set([...(message.timelineAliases ?? []), message.id, message.clientMessageId].filter((value): value is string => Boolean(value)))]; }

function withoutTimeline(message: Message): Omit<Message, 'timeline'> { const { timeline: _, ...body } = message; return { ...body, timelineAliases: aliases(message).slice(-16) }; }
