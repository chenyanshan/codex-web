const DEFAULT_SESSION_LIST_PAGE_SIZE = 30;
const MAX_SESSION_LIST_PAGE_SIZE = 100;
const MAX_SESSION_LIST_WINDOW_SIZE = 90;
const SESSION_LIST_CURSOR_VERSION = 2;
const SESSION_LIST_WINDOW_CURSOR_VERSION = 3;

type ListKey = { listOrderAt: number; id: string };
type WindowDirection = 'start' | 'newer' | 'older';

interface SessionListCursor extends ListKey {
  version: number;
  scope: string;
  principalId: string;
  direction?: WindowDirection;
}

export interface SessionListPageOptions {
  cursor?: string | null;
  windowCursor?: string | null;
  windowScope?: string;
  anchorId?: string | null;
  anchorOffset?: string | number | null;
  limit?: string | number | null;
  scope: string;
  principalId: string;
}

interface SessionListWindow {
  size: number;
  startCursor: string | null;
  newerCursor: string | null;
  olderCursor: string | null;
  anchorFound?: boolean;
}

export interface SessionListPage<T> {
  items: T[];
  nextCursor: string | null;
  window: SessionListWindow;
}

export class InvalidSessionListCursorError extends Error {
  readonly code = 'invalid_cursor';

  constructor() {
    super('The session list cursor is invalid or belongs to another list.');
  }
}

const immutableLists = new WeakSet<object[]>();
const sortedLists = new WeakMap<object[], object[]>();

/** Opt-in cache contract: freeze both sort keys and membership before indexing. */
export function cacheSessionListSnapshot<T extends object>(items: T[]): T[] {
  for (const item of items) Object.freeze(item);
  Object.freeze(items);
  immutableLists.add(items);
  return items;
}

export function paginateSessionList<T extends object>(
  input: T[],
  options: SessionListPageOptions,
): SessionListPage<T> {
  const windowed = options.windowCursor != null;
  if (windowed && options.cursor) throw new InvalidSessionListCursorError();
  const windowScope = options.windowScope ?? options.scope;
  const windowContext = { ...options, scope: windowScope };
  const limit = Math.min(normalizeSessionListLimit(options.limit), windowed ? MAX_SESSION_LIST_WINDOW_SIZE : MAX_SESSION_LIST_PAGE_SIZE);
  const cursor = windowed
    ? options.windowCursor === 'head' ? null : decodeSessionListCursor(options.windowCursor, windowContext, true)
    : decodeSessionListCursor(options.cursor, options, false);
  let items = sortedLists.get(input) as T[] | undefined;
  if (!items) {
    const uniqueItems = new Map<string, T>();
    for (const item of input) {
      const id = sessionListItemId(item as Record<string, unknown>);
      if (id && !uniqueItems.has(id)) uniqueItems.set(id, item);
    }
    items = [...uniqueItems.values()].sort((a, b) => compareSessionListItems(a as Record<string, unknown>, b as Record<string, unknown>));
    if (immutableLists.has(input)) sortedLists.set(input, items);
  }
  let start = cursor ? findBoundary(items, cursor, !windowed) : 0;
  let anchorFound: boolean | undefined;
  if (windowed) {
    const step = Math.min(limit, DEFAULT_SESSION_LIST_PAGE_SIZE);
    if (cursor?.direction === 'newer') {
      start = Math.max(0, start - step);
    } else if (cursor?.direction === 'older') {
      start = Math.min(start + step, Math.max(start, items.length - limit));
    } else if (options.anchorId && options.anchorId.length <= 2_048) {
      const index = items.findIndex((item) => sessionListItemId(item as Record<string, unknown>) === options.anchorId);
      anchorFound = index >= 0;
      if (anchorFound) {
        const offset = Math.min(limit - 1, Math.max(0, Math.trunc(Number(options.anchorOffset) || 0)));
        start = Math.max(0, index - offset);
      }
    }
    // A deleted tail boundary can sort beyond every current row.
    if (start >= items.length) start = Math.max(0, items.length - limit);
  }
  const pageItems = items.slice(start, start + limit);
  const hasOlder = items.length > start + limit;
  const first = pageItems[0] as Record<string, unknown> | undefined;
  const nextCursor = hasOlder && pageItems.length
    ? encodeSessionListCursor(pageItems[pageItems.length - 1]! as Record<string, unknown>, options)
    : null;
  return {
    items: pageItems,
    nextCursor,
    window: {
      size: limit,
      startCursor: start > 0 && first ? encodeSessionListCursor(first, windowContext, 'start') : null,
      newerCursor: start > 0 && first ? encodeSessionListCursor(first, windowContext, 'newer') : null,
      olderCursor: hasOlder && first ? encodeSessionListCursor(first, windowContext, 'older') : null,
      ...(anchorFound === undefined ? {} : { anchorFound }),
    },
  };
}

export function compareSessionListItems(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
): number {
  return compareKeys(sessionListSortKey(left), sessionListSortKey(right));
}

function compareKeys(left: ListKey, right: ListKey): number {
  return right.listOrderAt - left.listOrderAt || left.id.localeCompare(right.id);
}

function findBoundary(items: object[], key: ListKey, after: boolean): number {
  let start = 0;
  let end = items.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    const order = compareKeys(sessionListSortKey(items[middle] as Record<string, unknown>), key);
    if (order < 0 || (after && order === 0)) start = middle + 1;
    else end = middle;
  }
  return start;
}

function normalizeSessionListLimit(value: string | number | null | undefined): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SESSION_LIST_PAGE_SIZE;
  }
  return Math.min(MAX_SESSION_LIST_PAGE_SIZE, Math.max(1, Math.floor(parsed)));
}

function sessionListSortKey(item: Record<string, unknown>): ListKey {
  return {
    listOrderAt: normalizeTimestamp(item.listOrderAt),
    id: sessionListItemId(item),
  };
}

function sessionListItemId(item: Record<string, unknown>): string {
  return typeof item.id === 'string' ? item.id : '';
}

function normalizeTimestamp(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function encodeSessionListCursor(
  item: Record<string, unknown>,
  options: Pick<SessionListPageOptions, 'scope' | 'principalId'>,
  direction?: WindowDirection,
): string {
  const key = sessionListSortKey(item);
  const cursor: SessionListCursor = {
    version: direction ? SESSION_LIST_WINDOW_CURSOR_VERSION : SESSION_LIST_CURSOR_VERSION,
    scope: options.scope,
    principalId: options.principalId,
    ...key,
    ...(direction ? { direction } : {}),
  };
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeSessionListCursor(
  value: string | null | undefined,
  options: Pick<SessionListPageOptions, 'scope' | 'principalId'>,
  windowed: boolean,
): SessionListCursor | null {
  if (!value && !windowed) {
    return null;
  }
  if (!value || value.length > 2_048) {
    throw new InvalidSessionListCursorError();
  }
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<SessionListCursor>;
    if (
      parsed.version !== (windowed ? SESSION_LIST_WINDOW_CURSOR_VERSION : SESSION_LIST_CURSOR_VERSION)
      || parsed.scope !== options.scope
      || parsed.principalId !== options.principalId
      || (windowed && parsed.direction !== 'start' && parsed.direction !== 'newer' && parsed.direction !== 'older')
      || typeof parsed.listOrderAt !== 'number'
      || !Number.isFinite(parsed.listOrderAt)
      || typeof parsed.id !== 'string'
      || !parsed.id
    ) {
      throw new InvalidSessionListCursorError();
    }
    return parsed as SessionListCursor;
  } catch (error) {
    if (error instanceof InvalidSessionListCursorError) {
      throw error;
    }
    throw new InvalidSessionListCursorError();
  }
}
