// Timeline representation, bounded cache serialization and publication.
(function installTimelineModel() {
  const checkpointInterval = 750, maxWriteDelay = 15000;
  // Chromium sends the old and new values to storage observers. Bound the
  // rate before encoding either cache, retaining only one timer per key.
  function createCacheWriter(storage, key, serialize) {
    let timer = null, after = 0;
    function cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      after = 0;
    }
    function write({ coalesce = false, requireDurable = false } = {}) {
      const wait = Math.min(maxWriteDelay, after - Date.now());
      if (coalesce && !requireDurable && wait > 0) {
        if (timer === null) {
          const pending = setTimeout(() => { if (timer === pending) write(); }, wait);
          timer = pending;
        }
        return false;
      }
      cancel();
      try {
        if (!storage.current()) {
          if (requireDurable) throw new Error('Session changed');
          return false;
        }
        const data = serialize();
        // One checkpoint interval per 64 Ki UTF-16 code units. Do not restart
        // the trailing timer when more updates arrive during continuous output.
        after = Date.now() + Math.min(maxWriteDelay, checkpointInterval * Math.ceil(data.length / 65536));
        const stored = storage.getItem(key);
        // Only the first savedAt is incidental: the list timestamp or the
        // newest entry in recency order. Keep validation, cursors and order.
        if (stored !== data && !sameContent(stored, data)) {
          storage.setItem(key, data);
        }
        return true;
      } catch (error) {
        console.warn('[codex-web] cache persist failed', key, error);
        if (requireDurable) throw error;
        return false;
      }
    }
    return { write, cancel, flush() { if (timer !== null) write(); } };
  }

  function sameContent(a, b) {
    if (!a || a.length !== b.length) return false;
    const stamp = /"savedAt":\d+,/u;
    const left = stamp.exec(a), right = stamp.exec(b);
    if (!left || !right || left.index !== right.index || left[0].length !== right[0].length) return false;
    const end = left.index + left[0].length;
    return a.slice(0, left.index) === b.slice(0, left.index) && a.slice(end) === b.slice(end);
  }

  function createDisplayIndex(items, isVisible, windowSize) {
    // Index only excluded rows. The window reads the selected rows directly
    // from the owning timeline and retains at most one window of references.
    const excluded = [];
    items.forEach((item, index) => { if (!isVisible(item)) excluded.push(index); });
    let revision = 0;
    let selection = null;
    const length = () => items.length - excluded.length;
    function lowerBound(index, visibleIndex = false) {
      let low = 0, high = excluded.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (excluded[middle] - (visibleIndex ? middle : 0) < index) low = middle + 1;
        else high = middle;
      }
      return low;
    }
    return {
      get length() { return length(); },
      select(windowEnd) {
        const end = Math.min(length(), windowEnd ?? length());
        if (selection?.revision === revision && selection.end === end) return selection.items;
        const visible = [];
        for (let index = Math.max(0, end - windowSize); index < end; index++) {
          visible.push(items[index + lowerBound(index + 1, true)]);
        }
        const unchanged = visible.length === selection?.items.length && visible.every((item, index) => item === selection.items[index]);
        selection = { end, revision, items: unchanged ? selection.items : visible };
        return selection.items;
      },
      update(index, item, previous) {
        const position = lowerBound(index);
        const wasExcluded = excluded[position] === index;
        const isExcluded = !isVisible(item);
        if (isExcluded && !wasExcluded) excluded.splice(position, 0, index);
        if (wasExcluded && !isExcluded) excluded.splice(position, 1);
        if (!isExcluded || (!wasExcluded && previous !== undefined)) revision++;
      },
      findIndex(matches) {
        let hidden = 0;
        for (let index = 0; index < items.length; index++) {
          if (excluded[hidden] === index) hidden++;
          else if (matches(items[index])) return index - hidden;
        }
        return -1;
      },
    };
  }

  function createModel(context) {
    const { MAX_TIMELINE_CACHE_ITEMS, MAX_TIMELINE_CACHE_MAP_ITEMS, MAX_TIMELINE_ITEM_TEXT, MAX_TIMELINE_SUMMARY_TEXT, MAX_TIMELINE_SUMMARY_ARRAY_ITEMS, MAX_TIMELINE_SUMMARY_OBJECT_KEYS, MAX_TIMELINE_SUMMARY_DEPTH, normalizeStreamCursor, restrictedFinalAssistantItemsForTurn, timelineRoleForThreadItem, isFailureTurnStatus, runtimeTurnErrorMessage, firstInputForSession, restrictedFinalAssistantTimelineIndexes, sessionTurns, assistantTimelineEntryId, assistantProjectionMeta, normalizeAssistantProjectionPhase, isTurnInterruptTimeoutMessage, timelineMessageIdentity, normalizeTimelineMessageDisplay, isBackgroundMcpTransportFailure, isRecoverableToolRouterFailure, publicRuntimeTurnFailureMessage } = context;
    const timelineCopies = new WeakMap();
    const workCopies = new WeakMap();
    const serializedCaches = new WeakMap();
    const retainedWorkSizes = new WeakMap();
    const clonedTimelineItems = new WeakMap();

function retainedWorkBytes(value) {
  if (!value || typeof value !== 'object') return typeof value === 'string' ? value.length * 2 : 0;
  if (retainedWorkSizes.has(value)) return retainedWorkSizes.get(value);
  let bytes = 0;
  for (const child of Object.values(value)) bytes += retainedWorkBytes(child);
  retainedWorkSizes.set(value, bytes);
  return bytes;
}

function pruneWorkMaps(batches, approvals, protectedTurns, terminalTurnIds) {
  const isTerminalBatch = value => ['completed', 'failed', 'interrupted'].includes(value?.status);
  const eligible = value => value?.turnId && !protectedTurns.has(value.turnId)
    && (terminalTurnIds.has(value.turnId) || value.resolved === true || isTerminalBatch(value));
  let bytes = 0;
  for (const batch of batches.values()) bytes += retainedWorkBytes(batch);
  let changed = false;
  const removed = new Set();
  for (const [id, batch] of batches) {
    if (batches.size <= 120 && bytes <= 4 * 1024 * 1024) break;
    if (!eligible(batch)) continue;
    bytes -= retainedWorkBytes(batch);
    batches.delete(id); removed.add(id); changed = true;
  }
  if (batches.size > 120 || bytes > 4 * 1024 * 1024) {
    const newestProtected = new Map();
    for (const [id, batch] of batches) if (batch?.turnId && protectedTurns.has(batch.turnId)) newestProtected.set(batch.turnId, id);
    const keepIds = new Set(newestProtected.values());
    for (const [id, batch] of batches) {
      if (batches.size <= 120 && bytes <= 4 * 1024 * 1024) break;
      if (!isTerminalBatch(batch) || keepIds.has(id)) continue;
      bytes -= retainedWorkBytes(batch);
      batches.delete(id); removed.add(id); changed = true;
    }
  }
  for (const [id, approval] of approvals) {
    if (approvals.size <= 120) break;
    if (approval.resolved !== true || !eligible(approval)) continue;
    approvals.delete(id); changed = true;
  }
  if (approvals.size > 120) {
    for (const [id, approval] of approvals) {
      if (approvals.size <= 120) break;
      if (approval.resolved !== true) continue;
      approvals.delete(id); changed = true;
    }
  }
  return changed ? removed : null;
}


function takeTimelineCacheSnapshot(items, revision = 0) {
  const previous = timelineCopies.get(items);
  if (previous?.revision === revision) return previous;
  const timeline = cloneTimelineEntries(items);
  let messageCount = 0, hasPreview = false, hasPending = false;
  for (const item of items) {
    if (item?.kind !== 'work') messageCount++;
    if (isTimelineContentPreview(item)) hasPreview = true;
    if (item?.kind === 'message' && item.meta === 'pending') hasPending = true;
  }
  const snapshot = { revision, timeline, complete: timeline.length === messageCount && !hasPreview, hasPending };
  timelineCopies.set(items, snapshot);
  return snapshot;
}

function takeWorkCacheSnapshot(items, revision) {
  const previous = workCopies.get(items);
  if (previous?.revision === revision) return previous.items;
  const snapshot = cloneCacheMap(items);
  workCopies.set(items, { revision, items: snapshot });
  return snapshot;
}

function historyCacheBounds(entry, retainedCount, sourceCount = retainedCount, legacy = false) {
  const historyTrimmed = entry.historyTrimmed === true || Boolean(entry.timelineCheckpoint?.generation
    && retainedCount === MAX_TIMELINE_CACHE_ITEMS && (sourceCount > retainedCount || legacy && entry.historyComplete !== true));
  return {
    historyTrimmed,
    nextBefore: historyTrimmed ? null : entry.nextBefore ?? null,
    nextAfter: historyTrimmed ? null : entry.nextAfter ?? null,
  };
}

function takeHistoryCacheSnapshot({ history, previous, session, authoritative, timeline, revision, pendingMessages }) {
  const base = history.length || !Array.isArray(previous?.history) ? history : previous.history;
  const pending = pendingMessages ? pendingMessages(base, timeline) : [];
  const source = pending.length ? [...base, ...pending] : base;
  const hasNewer = session?.timelineHasNewer === true;
  const baseComplete = !hasNewer && session?.timelineComplete !== false && (authoritative && history.length > 0 || previous?.historyComplete === true);
  const snapshot = source === previous?.history && source !== history
    ? { timeline: source, complete: previous.historyComplete === true }
    : takeTimelineCacheSnapshot(source, source === timeline ? revision : 0);
  const bounds = historyCacheBounds({ historyTrimmed: session?.timelineHistoryTrimmed, timelineCheckpoint: session?.timelineCheckpoint,
    nextBefore: session?.timelineNextBefore, nextAfter: session?.timelineNextAfter }, snapshot.timeline.length, source.length);
  return {
    history: snapshot.timeline,
    historyComplete: !bounds.historyTrimmed && baseComplete && snapshot.complete && snapshot.timeline.length === source.length,
    hasNewer,
    ...bounds,
  };
}

function restoredHistoryFields(cached) {
  return {
    timelineHasNewer: cached.hasNewer === true,
    timelineNextBefore: cached.nextBefore ?? null,
    timelineNextAfter: cached.nextAfter ?? null,
    timelineComplete: cached.historyComplete === true,
    timelineHistoryTrimmed: cached.historyTrimmed === true,
  };
}

function serializeTimelineCache(cache, version) {
  const previous = serializedCaches.get(cache);
  const memo = new Map(), fragments = new Map(), usedFragments = new Map();
  // One shared 512K-character budget (about 1 MiB UTF-16). Large entries
  // retain individual immutable snapshot records instead of losing all reuse.
  let remainingCharacters = 512 * 1024;
  const arrayJson = items => `[${(items || []).map(item => {
    const cached = usedFragments.get(item) ?? previous?.fragments.get(item);
    const json = cached ?? JSON.stringify(item);
    if (item && typeof item === 'object') usedFragments.set(item, json);
    return json;
  }).join(',')}]`;
  const entries = [];
  for (const [sessionId, value] of cache) {
    const cached = previous?.memo.get(sessionId);
    let json, bounds = cached?.bounds;
    if (cached?.value === value) json = cached.json;
    else {
      const entry = serializeTimelineCacheEntry(sessionId, value);
      const timeline = cached && cached.value.timeline === value.timeline
        ? cached.json.slice(bounds[0], bounds[1]) : arrayJson(entry.timeline);
      const history = cached && cached.value.history === value.history
        ? cached.json.slice(bounds[2], bounds[3]) : arrayJson(entry.history);
      const metadata = JSON.stringify(entry, function (key, value) {
        return this === entry && (key === 'timeline' || key === 'history') ? undefined : value;
      });
      const prefix = `${metadata.slice(0, -1)},"timeline":`;
      const historyStart = prefix.length + timeline.length + ',"history":'.length;
      bounds = [prefix.length, prefix.length + timeline.length, historyStart, historyStart + history.length];
      json = `${prefix}${timeline},"history":${history}}`;
    }
    if (json.length <= remainingCharacters) {
      memo.set(sessionId, { value, json, bounds });
      remainingCharacters -= json.length;
    }
    entries.push(json);
  }
  for (const [item, json] of usedFragments) {
    if (fragments.size >= 800 || json.length > remainingCharacters) continue;
    fragments.set(item, json); remainingCharacters -= json.length;
  }
  serializedCaches.set(cache, { memo, fragments });
  return `{"version":${version},"entries":[${entries.join(',')}]}`;
}

function serializeTimelineCacheEntry(sessionId, value) {
  const streamCursor = value.checkpointComplete === true ? normalizeStreamCursor(value.streamCursor) : null;
  const { historyTrimmed, nextBefore, nextAfter } = historyCacheBounds(value);
  return {
    sessionId,
    savedAt: typeof value.savedAt === 'number' ? value.savedAt : 0,
    validatedAt: typeof value.validatedAt === 'number' ? value.validatedAt : 0,
    sessionUpdatedAt: typeof value.sessionUpdatedAt === 'number' ? value.sessionUpdatedAt : 0,
    timeline: value.timeline || [],
    history: value.history || [],
    historyComplete: value.historyComplete === true,
    ...(historyTrimmed ? { historyTrimmed: true } : {}),
    checkpointComplete: value.checkpointComplete === true,
    timelineCheckpoint: value.timelineCheckpoint || null,
    hasNewer: value.hasNewer === true, nextBefore, nextAfter,
    batches: [...(value.batches || [])],
    approvals: [...(value.approvals || [])],
    ...(streamCursor ? { streamCursor } : {}),
  };
}

function deserializeTimelineCacheEntry(entry) {
  if (!entry || typeof entry.sessionId !== 'string' || !entry.sessionId) {
    return null;
  }
  const timeline = cloneTimelineEntries(entry.timeline);
  const history = cloneTimelineEntries(entry.history);
  const hasNewer = entry.hasNewer === true;
  const bounds = historyCacheBounds(entry, history.length, entry.history?.length, true);
  const checkpointComplete = !hasNewer && Array.isArray(entry.timeline) && !timeline.some(isTimelineContentPreview)
    && (entry.checkpointComplete === true && entry.timeline.length <= MAX_TIMELINE_CACHE_ITEMS
      || entry.checkpointComplete == null && entry.timeline.length < MAX_TIMELINE_CACHE_ITEMS);
  const streamCursor = checkpointComplete ? normalizeStreamCursor(entry.streamCursor) : null;
  return {
    sessionId: entry.sessionId,
    value: {
      savedAt: typeof entry.savedAt === 'number' ? entry.savedAt : 0,
      validatedAt: typeof entry.validatedAt === 'number' ? entry.validatedAt : 0,
      sessionUpdatedAt: typeof entry.sessionUpdatedAt === 'number' ? entry.sessionUpdatedAt : 0,
      timeline,
      history,
      historyComplete: !bounds.historyTrimmed && !hasNewer && entry.historyComplete === true && Array.isArray(entry.history) && entry.history.length <= MAX_TIMELINE_CACHE_ITEMS
        && !history.some(isTimelineContentPreview),
      checkpointComplete,
      timelineCheckpoint: entry.timelineCheckpoint || null,
      hasNewer,
      ...bounds,
      batches: cloneCacheMap(entry.batches),
      approvals: cloneCacheMap(entry.approvals),
      ...(streamCursor ? { streamCursor } : {}),
    },
  };
}

function isCacheMapPair(pair) {
  return Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string';
}

function cloneCacheMap(map) {
  const entries = map instanceof Map
    ? [...map.entries()]
    : Array.isArray(map)
      ? map.filter(isCacheMapPair)
      : [];
  return new Map(entries.slice(-MAX_TIMELINE_CACHE_MAP_ITEMS).map(([key, value]) => [
    key,
    sanitizeCacheValue(value),
  ]));
}

function sanitizeCacheValue(value, depth = 0) {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    return value.length > MAX_TIMELINE_SUMMARY_TEXT
      ? value.slice(0, MAX_TIMELINE_SUMMARY_TEXT)
      : value;
  }
  if (Array.isArray(value)) {
    if (depth >= MAX_TIMELINE_SUMMARY_DEPTH) {
      return [];
    }
    return value.slice(0, MAX_TIMELINE_SUMMARY_ARRAY_ITEMS)
      .map((item) => sanitizeCacheValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    if (depth >= MAX_TIMELINE_SUMMARY_DEPTH) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, MAX_TIMELINE_SUMMARY_OBJECT_KEYS)
        .map(([key, item]) => [key, sanitizeCacheValue(item, depth + 1)]),
    );
  }
  return String(value);
}

function cloneTimelineEntries(entries) {
  return dedupeTimelineProjectionEntries(Array.isArray(entries) ? entries : [], { shareRecords: true })
    .filter((item) => item?.kind !== 'work')
    .slice(-MAX_TIMELINE_CACHE_ITEMS)
    .map(cloneTimelineItem)
    .filter(Boolean);
}

function isTimelineContentPreview(item) {
  return item?.contentPreview === true || typeof item?.text === 'string' && item.text.length > MAX_TIMELINE_ITEM_TEXT;
}

function cloneTimelineItem(item) {
  if (!item || typeof item !== 'object') {
    return null;
  }
  const cached = clonedTimelineItems.get(item);
  if (cached && cached.text === item.text && cached.meta === item.meta
    && cached.streaming === item.streaming && cached.lifecycle === item.lifecycle
    && cached.deliveryLabel === item.deliveryLabel && cached.contentPreview === item.contentPreview) {
    return cached.clone;
  }
  const clone = { ...item };
  if (clone.submissionId && !clone.clientMessageId && globalThis.CodexWebSubmissionIdentity) clone.clientMessageId = globalThis.CodexWebSubmissionIdentity.clientMessageId(clone.submissionId);
  if (typeof clone.text === 'string' && clone.text.length > MAX_TIMELINE_ITEM_TEXT) {
    clone.text = `${clone.text.slice(0, MAX_TIMELINE_ITEM_TEXT)}...`;
    clone.contentPreview = true;
  }
  clonedTimelineItems.set(item, {
    clone, text: item.text, meta: item.meta, streaming: item.streaming,
    lifecycle: item.lifecycle, deliveryLabel: item.deliveryLabel, contentPreview: item.contentPreview,
  });
  return clone;
}

function fullHydratedTimelineFromSession(session) {
  const storedTimeline = normalizeSessionTimeline(session?.timeline);
  if (!storedTimeline.length && session?.timelineCheckpoint && Array.isArray(session.timeline) && session.timelineComplete !== false) return [];
  if (storedTimeline.length) {
    return dedupeTimelineProjectionEntries(canonicalizeStoredTimelineEntries(
      markKnownFinalTimelineEntries(storedTimeline, session),
      session,
    ));
  }
  const items = [];
  const turns = Array.isArray(session.thread?.turns) ? session.thread.turns : [];
  for (const turn of turns) {
    const finalAssistantItems = new Set(restrictedFinalAssistantItemsForTurn(turn));
    for (const [itemIndex, item] of (turn.items || []).entries()) {
      const role = timelineRoleForThreadItem(item);
      const text = typeof item.text === 'string' ? item.text.trim() : '';
      if (!role || !text) {
        continue;
      }
      const itemId = threadTimelineItemId(item);
      const clientMessageId = typeof item?.clientMessageId === 'string' ? item.clientMessageId.trim() : '';
      const isFinal = role === 'assistant' && finalAssistantItems.has(item);
      const phase = historicalAssistantProjectionPhase(item, isFinal);
      const normalized = normalizeSessionTimelineItem({
        id: role === 'assistant' && (itemId || isFinal)
          ? assistantTimelineEntryId(turn.id, itemId, phase, isFinal)
          : `history_${turn.id}_${itemIndex}`,
        kind: 'message',
        role,
        label: role === 'user' ? 'You' : 'Assistant',
        meta: role === 'assistant' ? assistantProjectionMeta(phase, isFinal) : 'history',
        text,
        turnId: turn.id,
        ...(itemId ? { itemId, projectionKey: `${turn.id}\u0000${itemId}` } : {}),
        ...(clientMessageId ? { clientMessageId } : {}),
        lifecycle: 'completed',
      });
      if (normalized) {
        items.push(normalized);
      }
    }
    if (isFailureTurnStatus(turn?.status)) {
      const text = runtimeTurnErrorMessage(turn);
      items.push({
        id: `error_${turn?.id || `history_failed_${items.length}`}`,
        kind: 'message',
        role: 'system',
        severity: 'error',
        label: 'Error',
        meta: 'failed',
        text,
      });
    }
  }
  if (!items.length) {
    const preview = firstInputForSession(session);
    return preview ? [{
      id: `history_preview_${session.id}`,
      kind: 'message',
      role: 'user',
      label: 'You',
      meta: 'preview',
      text: preview,
    }] : [];
  }
  return dedupeTimelineProjectionEntries(items, { legacyProviderIds: true });
}

function markKnownFinalTimelineEntries(entries, session) {
  const finalIndexes = restrictedFinalAssistantTimelineIndexes(entries, session);
  return entries.map((item, index) => (
    finalIndexes.has(index) && item?.meta !== 'final' && item?.meta !== 'final_answer'
      ? { ...item, meta: 'final' }
      : item
  ));
}

function canonicalizeStoredTimelineEntries(entries, session) {
  const candidates = [];
  for (const turn of sessionTurns(session)) {
    const finalItems = new Set(restrictedFinalAssistantItemsForTurn(turn));
    for (const [itemIndex, item] of (turn.items || []).entries()) {
      const role = timelineRoleForThreadItem(item);
      const text = typeof item?.text === 'string' ? item.text.trim() : '';
      if (!role || !text) {
        continue;
      }
      const itemId = threadTimelineItemId(item);
      const isFinal = role === 'assistant' && finalItems.has(item);
      const phase = historicalAssistantProjectionPhase(item, isFinal);
      candidates.push({
        turnId: turn.id,
        itemIndex,
        itemId,
        role,
        text,
        isFinal,
        phase,
      });
    }
  }
  const queues = new Map();
  candidates.forEach((candidate, index) => {
    const key = `${candidate.role}\u0000${candidate.text}`;
    if (!queues.has(key)) queues.set(key, { indexes: [], head: 0, forward: 0 });
    queues.get(key).indexes.push(index);
  });
  const used = new Set();
  let cursor = 0;
  return entries.map((entry) => {
    if (entry?.timeline?.id || entry?.kind !== 'message' || (entry.role !== 'user' && entry.role !== 'assistant')) {
      return entry;
    }
    const queue = queues.get(`${entry.role}\u0000${entry.text}`);
    if (!queue) return entry;
    while (queue.forward < queue.indexes.length
      && (queue.indexes[queue.forward] < cursor || used.has(queue.indexes[queue.forward]))) queue.forward++;
    while (queue.head < queue.indexes.length && used.has(queue.indexes[queue.head])) queue.head++;
    const candidateIndex = queue.indexes[queue.forward] ?? queue.indexes[queue.head];
    if (candidateIndex == null) return entry;
    used.add(candidateIndex);
    cursor = Math.max(cursor, candidateIndex + 1);
    const candidate = candidates[candidateIndex];
    if (entry.role === 'user') {
      return { ...entry, turnId: candidate.turnId };
    }
    const id = candidate.itemId || candidate.isFinal
      ? assistantTimelineEntryId(candidate.turnId, candidate.itemId, candidate.phase, candidate.isFinal)
      : entry.id;
    return {
      ...entry,
      id,
      turnId: candidate.turnId,
      meta: assistantProjectionMeta(candidate.phase, candidate.isFinal),
      lifecycle: 'completed',
      ...(candidate.itemId
        ? {
          itemId: candidate.itemId,
          projectionKey: `${candidate.turnId}\u0000${candidate.itemId}`,
        }
        : {}),
    };
  });
}

function threadTimelineItemId(item) {
  const direct = String(item?.itemId || item?.id || '').trim();
  if (direct) {
    return direct;
  }
  return String(item?.raw?.itemId || item?.raw?.id || '').trim();
}

function historicalAssistantProjectionPhase(item, isFinal = false) {
  const type = String(item?.type || '').replace(/[^a-z]/giu, '').toLowerCase();
  if (type.includes('reasoning')) {
    return 'reasoning_summary';
  }
  return normalizeAssistantProjectionPhase(item?.phase, isFinal);
}

function timelineTurnId(item) {
  const direct = String(item?.turnId || '').trim();
  if (direct) {
    return direct;
  }
  const id = String(item?.id || '');
  const historyMatch = id.match(/^history_(.+)_\d+$/u);
  if (historyMatch?.[1]) {
    return historyMatch[1];
  }
  const finalMatch = id.match(/^assistant_(.+)_final$/u);
  if (finalMatch?.[1]) {
    return finalMatch[1];
  }
  if (id.startsWith('assistant_')) {
    return id.slice('assistant_'.length);
  }
  return '';
}

function timelineProjectionIdentity(item) {
  if (item?.timeline?.id) return `canonical:${item.timeline.id}`;
  if (typeof item?.projectionKey === 'string' && item.projectionKey) {
    return `projection:${item.projectionKey}`;
  }
  const turnId = timelineTurnId(item);
  if (turnId && item?.itemId) {
    return `projection:${turnId}\u0000${item.itemId}`;
  }
  return [
    'message',
    turnId,
    item?.role || '',
    item?.text || '',
  ].join('\u0000');
}

function dedupeTimelineProjectionEntries(entries, { legacyProviderIds = false, shareRecords = false } = {}) {
  const source = (Array.isArray(entries) ? entries : []).filter((item) => (
    Boolean(item)
    && !(item?.kind === 'message' && item.role === 'system' && isTurnInterruptTimeoutMessage(item.text))
  ));
  let actualFinalKeys = null;
  const getActualFinalKeys = () => {
    if (actualFinalKeys) return actualFinalKeys;
    actualFinalKeys = new Set();
    for (const item of source) {
      const turnId = timelineTurnId(item);
      const meta = String(item?.meta || '').trim().toLowerCase();
      if (item?.kind === 'message' && item.role === 'assistant'
        && (meta === 'final' || meta === 'final_answer' || String(item.id || '').endsWith('_final'))
        && turnId && item.text) actualFinalKeys.add(`${turnId}\u0000${item.text}`);
    }
    return actualFinalKeys;
  };
  const result = [];
  const indexes = new Map();
  for (const original of source) {
    let item = shareRecords ? original : { ...original };
    const turnId = item.timeline?.id ? '' : timelineTurnId(item);
    let key = '';
    if (item.timeline?.id) key = `canonical:${item.timeline.id}`;
    else if (!legacyProviderIds && item.itemId && turnId) key = `item:${turnId}\u0000${item.itemId}`;
    else {
      const finalKey = item?.kind === 'message' && item.role === 'assistant' && turnId && item.text
        ? `${turnId}\u0000${item.text}` : '';
      if (finalKey && getActualFinalKeys().has(finalKey)) {
        key = `final:${finalKey}`;
        if (!item.itemId) {
          item = {
            ...item,
            id: assistantTimelineEntryId(turnId, '', 'final_answer', true),
            turnId,
            meta: 'final',
            lifecycle: 'completed',
            streaming: false,
          };
        }
      } else {
        key = timelineSemanticProjectionKey(item, turnId)
          || (item.projectionKey ? `projection:${item.projectionKey}` : item.id ? `id:${item.id}` : '');
      }
    }
    if (key && indexes.has(key)) {
      result[indexes.get(key)] = globalThis.CodexWebTimelineReconciliation.preferVersion(result[indexes.get(key)], item);
    } else if (timelineEntriesAreTransientDuplicates(result.at(-1), item)) {
      const index = result.length - 1;
      result[index] = preferredTimelineDuplicate(result.at(-1), item);
      if (key) {
        indexes.set(key, index);
      }
    } else {
      if (key) {
        indexes.set(key, result.length);
      }
      result.push(item);
    }
  }
  return result;
}

function timelineSemanticProjectionKey(item, turnId = timelineTurnId(item)) {
  if (item?.kind !== 'message' || !turnId || !item.text || !['user', 'assistant'].includes(item.role)) {
    return '';
  }
  if (item.role === 'user') {
    const clientMessageId = String(item.clientMessageId || '').trim();
    if (clientMessageId) {
      return `semantic:${turnId}\u0000user-client\u0000${clientMessageId}`;
    }
    return `semantic:${turnId}\u0000user\u0000${timelineMessageIdentity(item)}`;
  }
  const meta = String(item.meta || '').trim().toLowerCase();
  const phase = meta === 'history' ? '' : meta === 'final_answer' ? 'final' : meta;
  return `semantic:${turnId}\u0000assistant\u0000${phase}\u0000${item.text}`;
}

function timelineEntriesAreTransientDuplicates(previous, next) {
  return globalThis.CodexWebTimelineReconciliation.transientDuplicate(previous, next, {
    identity: timelineMessageIdentity, turnId: timelineTurnId,
  });
}

function preferredTimelineDuplicate(previous, next) {
  const previousPending = previous?.meta === 'pending' || Boolean(previous?.submissionId);
  const nextPending = next?.meta === 'pending' || Boolean(next?.submissionId);
  if (previousPending !== nextPending) {
    return previousPending ? next : previous;
  }
  return next;
}

function normalizeSessionTimeline(items) {
  return (Array.isArray(items) ? items : [])
    .map((item) => normalizeSessionTimelineItem(item))
    .filter(Boolean);
}

function normalizeSessionTimelineItem(item) {
  if (!item || item.kind !== 'message') {
    return null;
  }
  const role = item.role === 'user' || item.role === 'assistant' || item.role === 'system'
    ? item.role
    : null;
  const display = normalizeTimelineMessageDisplay(role, item.text, item.attachments);
  if (role === 'system' && isTurnInterruptTimeoutMessage(display.text)) {
    return null;
  }
  if (role === 'system' && (
    isBackgroundMcpTransportFailure(display.text)
    || isRecoverableToolRouterFailure(display.text)
  )) {
    return null;
  }
  if (!role || (!display.text && !display.attachments.length)) {
    return null;
  }
  const isFailure = role === 'system' && item.severity === 'error' && item.meta === 'failed';
  const text = isFailure ? publicRuntimeTurnFailureMessage(display.text) : display.text;
  return {
    id: typeof item.id === 'string' && item.id ? item.id : `timeline_${role}_${text.slice(0, 24)}`,
    kind: 'message',
    role,
    label: typeof item.label === 'string' && item.label ? item.label : role === 'user' ? 'You' : role === 'assistant' ? 'Assistant' : 'System',
    meta: typeof item.meta === 'string' ? item.meta : '',
    text,
    ...(item.timeline?.id ? { timeline: { ...item.timeline, aliases: [...(item.timeline.aliases || [])] } } : {}),
    ...(typeof item.turnId === 'string' && item.turnId ? { turnId: item.turnId } : {}),
    ...(typeof item.itemId === 'string' && item.itemId ? { itemId: item.itemId } : {}),
    ...(typeof item.projectionKey === 'string' && item.projectionKey ? { projectionKey: item.projectionKey } : {}),
    ...(typeof item.clientMessageId === 'string' && item.clientMessageId
      ? { clientMessageId: item.clientMessageId }
      : {}),
    ...Object.fromEntries(['submissionId', 'deliveryLabel', 'historyAnchorId'].filter(key => typeof item[key] === 'string' && item[key]).map(key => [key, item[key]])),
    ...(typeof item.phase === 'string' && item.phase ? { phase: item.phase } : {}),
    ...(typeof item.lifecycle === 'string' && item.lifecycle ? { lifecycle: item.lifecycle } : {}),
    ...(item.contentPreview === true ? { contentPreview: true } : {}),
    ...(item.streaming === true ? { streaming: true } : {}),
    ...(typeof item.source === 'string' && item.source ? { source: item.source } : {}),
    ...(display.attachments.length ? { attachments: display.attachments } : {}),
    severity: item.severity === 'error' ? 'error' : undefined,
  };
}

    return { pruneWorkMaps, serializeTimelineCache, deserializeTimelineCacheEntry, takeTimelineCacheSnapshot, takeHistoryCacheSnapshot, takeWorkCacheSnapshot, historyCacheBounds, restoredHistoryFields, isCacheMapPair, sanitizeCacheValue, cloneTimelineItem, fullHydratedTimelineFromSession, markKnownFinalTimelineEntries, canonicalizeStoredTimelineEntries, threadTimelineItemId, historicalAssistantProjectionPhase, timelineTurnId, timelineProjectionIdentity, dedupeTimelineProjectionEntries, timelineSemanticProjectionKey, timelineEntriesAreTransientDuplicates, preferredTimelineDuplicate, normalizeSessionTimeline, normalizeSessionTimelineItem };
  }
  globalThis.CodexWebTimelineModel = { createDisplayIndex, createModel, createCacheWriter, checkpointInterval };
}());
