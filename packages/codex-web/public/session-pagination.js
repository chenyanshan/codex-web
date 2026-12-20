(function initializeSessionPagination(globalScope) {
  const scopes = ['favorites', 'all', 'archived'];
  const PAGE_SIZE = 30;
  const MAX_WINDOW_SIZE = 90;

  function scopeRecord(valueFactory) {
    return Object.fromEntries(scopes.map((scope) => [scope, valueFactory()]));
  }

  function createState() {
    return {
      sessions: [],
      sessionsByScope: scopeRecord(() => []),
      sessionsLoadedByScope: scopeRecord(() => false),
      sessionsNextCursorByScope: scopeRecord(() => null),
      sessionsQueryByScope: scopeRecord(() => ''),
      sessionListStatsByScope: scopeRecord(() => null),
      sessionsLoading: false,
      sessionsLoadingScope: null,
      sessionsLoadingMore: false,
      sessionsLoadingMoreScope: null,
      sessionsIndexing: false,
      sessionsError: '',
      sessionsErrorMode: '',
      sessionsRequestId: 0,
    };
  }

  function resetAllState(state, { incrementRequestId = false } = {}) {
    const previousRequestId = Number(state.sessionsRequestId) || 0;
    Object.assign(state, createState());
    state.sessionsRequestId = incrementRequestId ? previousRequestId + 1 : previousRequestId;
  }

  function normalizeScope(scope) {
    return scope === 'favorites' || scope === 'archived' ? scope : 'all';
  }

  function sessionListPath(state, scope, { cursor = '', includeProject = true } = {}) {
    const normalizedScope = normalizeScope(scope);
    const params = [];
    if (normalizedScope === 'favorites') {
      params.push('favorite=true');
    } else if (normalizedScope === 'archived') {
      params.push('state=archived');
    }
    if (includeProject) {
      const projectId = String(state.selectedProjectId || '').trim();
      const projectKey = String(state.selectedProjectKey || '').trim();
      if (projectId) {
        params.push(`projectId=${encodeURIComponent(projectId)}`);
      } else if (projectKey.startsWith('cwd:') && projectKey.slice(4)) {
        params.push(`cwd=${encodeURIComponent(projectKey.slice(4))}`);
      }
    }
    if (cursor) {
      params.push(`cursor=${encodeURIComponent(cursor)}`);
    }
    return params.length ? `/api/sessions?${params.join('&')}` : '/api/sessions';
  }

  function createController({
    state,
    apiFetch,
    getAuthRequestGeneration,
    isAuthRequestCurrent,
    normalizeSessionsForScope,
    restoreSessionsFromCacheForScope,
    discardSupersededFailedSubmissions,
    syncCurrentWorkDetailsAccessFromSessions,
    enforceKnownWorkDetailsAccess,
    persistSessionsCache,
    currentSessionScope,
    syncCurrentSessionFromList,
    mergeSessionSummary,
    sessionSummaryOnly,
    render,
    translate,
    escapeHtml,
    icon,
    onUnauthorized = () => {},
    captureAnchor = () => null,
    onWindowChanged = () => {},
    isManaged = () => false,
  }) {
    const { bounded, retryable } = globalScope.CodexWebNetworkRecovery;
    const operations = scopeRecord(() => null);
    const errors = scopeRecord(() => ({}));
    const indexing = scopeRecord(() => null);
    const windows = scopeRecord(() => null);
    const legacyWindows = scopeRecord(() => false);
    const missingAnchor = scopeRecord(() => false);
    let accessRevision = '';
    let indexPoll = null;
    const listPath = (scope, options) => sessionListPath(state, scope, options);
    const baseListPath = (scope) => listPath(scope, { includeProject: false });
    const queryKey = (scope) => listPath(scope);
    const owned = (record) => record && record.token === state.token && isAuthRequestCurrent(record.generation)
      && record.query === queryKey(record.scope);
    const current = (operation) => operation && operations[operation.scope] === operation
      && owned(operation) && !operation.controller.signal.aborted;

    function scopeMatchesQuery(scope, expectedQuery = queryKey(scope)) {
      const normalizedScope = normalizeScope(scope);
      const storedQuery = state.sessionsQueryByScope[normalizedScope];
      if (storedQuery === expectedQuery) {
        return true;
      }
      return !storedQuery
        && (state.sessionsLoadedByScope[normalizedScope] === true || state.sessionsByScope[normalizedScope].length > 0)
        && expectedQuery === baseListPath(normalizedScope);
    }

    function resetScope(scope) {
      const normalizedScope = normalizeScope(scope);
      cancelScope(normalizedScope);
      errors[normalizedScope] = {};
      indexing[normalizedScope] = null;
      windows[normalizedScope] = null;
      legacyWindows[normalizedScope] = false;
      missingAnchor[normalizedScope] = false;
      state.sessionsByScope[normalizedScope] = [];
      state.sessionsLoadedByScope[normalizedScope] = false;
      state.sessionsNextCursorByScope[normalizedScope] = null;
      state.sessionsQueryByScope[normalizedScope] = '';
    }

    function cancelScope(scope) {
      const operation = operations[scope];
      operations[scope] = null;
      operation?.controller.abort();
    }

    function stopIndexPoll() {
      clearTimeout(indexPoll?.timer);
      indexPoll = null;
    }

    function errorFor(mode) {
      const scope = currentSessionScope();
      const error = errors[scope][mode];
      if (!owned(error) || error.boundary !== boundaryFor(scope, mode)) return null;
      return error;
    }

    function boundaryFor(scope, mode) {
      if (mode === 'more') return state.sessionsNextCursorByScope[scope];
      if (mode === 'newer') return windows[scope]?.newerCursor || (legacyWindows[scope] ? 'head' : null);
      if (mode === 'latest') return windows[scope]?.startCursor || (legacyWindows[scope] ? 'head' : null);
      return '';
    }

    function pendingFor(mode) {
      const operation = operations[currentSessionScope()];
      return operation?.visible && operation.mode === mode;
    }

    function syncSelection() {
      const scope = currentSessionScope();
      for (const name of scopes) {
        const running = operations[name];
        if (!owned(running) || (name !== scope && (running.mode !== 'refresh' || accessRevision || isManaged()))) cancelScope(name);
        for (const mode of Object.keys(errors[name])) if (!owned(errors[name][mode])) delete errors[name][mode];
        if (!owned(indexing[name])) indexing[name] = null;
      }
      const operation = operations[scope];
      state.sessionsLoading = Boolean(pendingFor('refresh') || pendingFor('latest'));
      state.sessionsLoadingScope = state.sessionsLoading ? scope : null;
      state.sessionsLoadingMore = Boolean(pendingFor('more') || pendingFor('newer'));
      state.sessionsLoadingMoreScope = state.sessionsLoadingMore ? scope : null;
      const error = errorFor('refresh') || errorFor('more') || errorFor('newer') || errorFor('latest');
      state.sessionsError = error?.message || '';
      state.sessionsErrorMode = error?.mode || '';
      const index = owned(indexing[scope]) ? indexing[scope] : null;
      state.sessionsIndexing = Boolean(index);
      if (indexPoll && (indexPoll.index !== index || operation)) stopIndexPoll();
      if (index && !operation && !indexPoll && canIndex()) {
        const timer = setTimeout(() => {
          indexPoll = null;
          if (indexing[scope] === index && owned(index) && scope === currentSessionScope() && canIndex()) {
            void refreshSessionsList({ scope, headOnly: true }).catch(() => {});
          }
        }, Math.max(0, index.retryAt - Date.now()));
        indexPoll = { index, timer };
      }
    }

    function canIndex() {
      return globalScope.navigator?.onLine !== false && globalScope.document?.visibilityState !== 'hidden';
    }

    function applyStats(scope, payload) {
      const stats = normalizeSessionListStats(payload);
      state.sessionListStatsByScope[normalizeScope(scope)] = stats;
      return stats;
    }

    function mergePage(merged, indexes, incoming) {
      for (const session of incoming) {
        const index = indexes.get(session.id);
        if (typeof index === 'number') {
          merged[index] = sessionSummaryOnly(mergeSessionSummary(merged[index], session));
          continue;
        }
        indexes.set(session.id, merged.length);
        merged.push(session);
      }
    }

    function readPlan(scope, mode, headOnly, queryMatches, boundary, anchor) {
      const window = !headOnly && queryMatches ? windows[scope] : null;
      if (!window) return { legacyCursor: mode === 'more' ? boundary : '' };
      if (mode === 'latest') return { windowCursor: 'head', size: PAGE_SIZE };
      if (errors[scope][mode]?.cursorInvalid && errors[scope][mode].boundary === boundary) {
        const target = anchor || (window.first && { id: window.first.id, offset: 0 });
        if (target) return { windowCursor: 'head', size: window.size, anchor: target };
      }
      if (mode === 'newer') return { windowCursor: boundary, size: window.size };
      if (mode === 'more' && window.size >= MAX_WINDOW_SIZE) return { windowCursor: window.olderCursor, size: window.size };
      return {
        windowCursor: window.startCursor || 'head',
        size: mode === 'more' ? Math.min(MAX_WINDOW_SIZE, window.size + PAGE_SIZE) : window.size,
        anchor: mode === 'refresh' && anchor?.scrolled ? anchor : null,
      };
    }

    function refreshSessionsList({
      background = false,
      renderAfter = !background,
      scope = state.sortMode === 'favorites' ? 'favorites' : 'all',
      request = null,
      confirmation = null,
      signal = null,
      headOnly = false,
      mode = 'refresh',
      allowCached = true,
    } = {}) {
      if (signal?.aborted) return bounded(() => [], { signal, timeoutMs: 0 });
      scope = normalizeScope(scope);
      const query = queryKey(scope);
      const queryMatches = scopeMatchesQuery(scope, query);
      const boundary = boundaryFor(scope, mode);
      if ((mode === 'more' || mode === 'newer') && (!queryMatches || !boundary)) {
        return Promise.resolve(copyList(state.sessionsByScope[scope]));
      }
      let operation = operations[scope];
      let begin;
      const applying = current(operation);
      if (applying && operation.mode !== mode && background) return subscribe(operation, signal);
      if (!applying || operation.mode !== mode || operation.boundary !== boundary || operation.headOnly && !headOnly) {
        cancelScope(scope);
        if (mode === 'refresh' && !background) {
          if (!queryMatches) resetScope(scope);
          if (allowCached) restoreSessionsFromCacheForScope(scope, query);
        }
        const loaded = scopeMatchesQuery(scope, query);
        if (loaded) state.sessionsQueryByScope[scope] = query;
        const anchor = loaded && scope === currentSessionScope() ? captureAnchor() : null;
        operation = {
          scope, query, mode, boundary, confirmation, request, headOnly,
          plan: readPlan(scope, mode, headOnly, queryMatches, boundary, anchor), anchor,
          generation: getAuthRequestGeneration(), token: state.token, controller: new AbortController(),
          rangeTarget: Math.min(MAX_WINDOW_SIZE, Math.max(loaded ? state.sessionsByScope[scope].length : 0, owned(indexing[scope]) ? indexing[scope].rangeTarget : 0)),
          visible: false, renderAfter: false, subscribers: 0, retained: false,
        };
        operations[scope] = operation;
        state.sessionsRequestId++;
        operation.promise = new Promise(resolve => { begin = resolve; });
      }
      const activate = !operation.visible && !background;
      operation.visible ||= !background;
      operation.renderAfter ||= renderAfter;
      const subscription = subscribe(operation, signal);
      syncSelection();
      if (activate && scope === currentSessionScope()) {
        if (mode === 'refresh') {
          state.sessions = allowCached && scopeMatchesQuery(scope, query) ? state.sessionsByScope[scope].slice(0, MAX_WINDOW_SIZE) : [];
          state.sessionsScope = scope;
        }
        // Auth recovery owns the initial render for a pending identity.
        if (renderAfter && !confirmation) render();
      }
      if (begin) begin(run(operation));
      return subscription;
    }

    function subscribe(operation, signal) {
      if (!signal) {
        operation.retained = true;
        return operation.promise.then(copyList);
      }
      operation.subscribers++;
      return bounded(() => operation.promise, { signal, timeoutMs: 0 }).then(copyList).finally(() => {
        if (--operation.subscribers === 0 && !operation.retained && operations[operation.scope] === operation) {
          const paint = operation.renderAfter && current(operation) && operation.scope === currentSessionScope();
          cancelScope(operation.scope);
          syncSelection();
          if (paint) render();
        }
      });
    }

    function copyList(sessions) {
      // These are summaries, never message histories. Isolate their mutable
      // settings, goal and activity fields as well as each top-level record.
      return structuredClone(sessions);
    }

    async function readRange(operation, plan, signal, { fallback = false } = {}) {
      const { query, rangeTarget, request, headOnly, mode } = operation;
      const readPage = async (params) => {
        const path = params ? `${query}${query.includes('?') ? '&' : '?'}${params}` : query;
        const payload = await apiFetch(path, { signal, trackConnection: false });
        if (!Array.isArray(payload?.items)) throw new Error('Invalid session list response.');
        return payload;
      };
      const readWindow = async (cursor, size, anchor = null) => {
        const params = new URLSearchParams({ window: cursor, limit: String(size) });
        if (anchor?.id) {
          params.set('anchor', anchor.id);
          params.set('anchorOffset', String(anchor.offset));
        }
        const payload = await readPage(params);
        const complete = payload.directoryComplete !== false;
        const window = normalizeWindow(payload.window);
        if (complete && (window?.size !== size || payload.items.length > size)) throw new Error('Invalid session list window.');
        return { ...payload, window: complete ? window : null, directoryComplete: complete,
          nextCursor: complete ? normalizeCursor(payload.nextCursor) : null };
      };
      if (plan.windowCursor) return readWindow(plan.windowCursor, plan.size, plan.anchor);
      const cursorParam = (cursor) => `cursor=${encodeURIComponent(cursor)}`;
      const payload = await (!fallback && request || readPage(plan.legacyCursor ? cursorParam(plan.legacyCursor) : ''));
      if (!Array.isArray(payload?.items)) throw new Error('Invalid session list response.');
      let directoryComplete = payload.directoryComplete !== false;
      let nextCursor = directoryComplete ? normalizeCursor(payload.nextCursor) : null;
      let items = payload.items.slice(0, MAX_WINDOW_SIZE);
      const window = directoryComplete ? normalizeWindow(payload.window) : null;
      // A restored summary cache has no live cursors. Recover the same bounded
      // range from the new API, or check each page of a legacy server.
      if (!headOnly && !fallback && mode === 'refresh' && items.length < rangeTarget && nextCursor) {
        if (window) return readWindow('head', Math.min(MAX_WINDOW_SIZE, Math.ceil(rangeTarget / PAGE_SIZE) * PAGE_SIZE));
        items = [...items];
        const indexes = new Map(items.map((session, index) => [session.id, index]));
        const seen = new Set();
        while (items.length < rangeTarget && nextCursor && current(operation)) {
          if (seen.has(nextCursor) || seen.size >= rangeTarget) throw new Error('Invalid session list page.');
          seen.add(nextCursor);
          const page = await readPage(cursorParam(nextCursor));
          if (!current(operation)) return null;
          mergePage(items, indexes, page.items);
          directoryComplete = page.directoryComplete !== false;
          nextCursor = directoryComplete ? normalizeCursor(page.nextCursor) : null;
        }
      }
      if (plan.legacyCursor && nextCursor === plan.legacyCursor) throw new Error('Invalid session list page.');
      return { ...payload, items: items.slice(0, MAX_WINDOW_SIZE), window, nextCursor, directoryComplete };
    }

    async function run(operation) {
      const { scope, query, mode, confirmation, controller, plan } = operation;
      let fallback = false;
      if (confirmation) {
        void confirmation.then(confirmed => { if (!confirmed) controller.abort(); }, () => controller.abort());
      }
      try {
        if (!current(operation)) return [];
        const payload = await bounded(async signal => {
          try {
            const result = await readRange(operation, plan, signal);
            if (confirmation && !await confirmation) return null;
            if (!current(operation)) return null;
            if (result?.window && plan.windowCursor && operation.anchor && mode !== 'latest'
              && !(accessRevision && result.accessRevision && result.accessRevision !== accessRevision)) {
              const anchor = captureAnchor();
              if (anchor && anchor.id !== operation.anchor.id && !result.items.some((item) => item.id === anchor.id)) {
                // Reconcile one changed reading position. A changed access revision
                // bypasses this read so the authorized window can be applied at once.
                return readRange(operation, { windowCursor: 'head', size: plan.size, anchor }, signal);
              }
            }
            return result;
          } catch (error) {
            if ((confirmation && !await confirmation) || !current(operation)) return null;
            if (!plan.legacyCursor || !invalidCursor(error)) throw error;
            fallback = true;
            return readRange(operation, {}, signal, { fallback });
          }
        }, { signal: controller.signal, timeoutMs: 0 });
        if (!payload || !current(operation)) return [];
        const accessChanged = accessRevision && payload.accessRevision && payload.accessRevision !== accessRevision;
        if (!acceptAccessRevision(operation, payload.accessRevision)) return [];
        const pages = normalizeSessionsForScope(payload, scope);
        let sessions = pages;
        if (plan.legacyCursor && !fallback && !accessChanged && payload.directoryComplete && !payload.window) {
          const previous = state.sessionsByScope[scope];
          const joined = [...previous];
          mergePage(joined, new Map(joined.map((session, index) => [session.id, index])), pages);
          if (joined.length <= MAX_WINDOW_SIZE) sessions = joined;
          else legacyWindows[scope] = true;
        } else if (!payload.window) {
          legacyWindows[scope] = false;
        }
        const window = payload.window;
        windows[scope] = window ? { ...window, first: listKey(payload.items[0]), last: listKey(payload.items.at(-1)) } : null;
        if (typeof window?.anchorFound === 'boolean' || mode !== 'refresh') missingAnchor[scope] = window?.anchorFound === false;
        state.sessionsByScope[scope] = sessions;
        state.sessionsLoadedByScope[scope] = true;
        state.sessionsNextCursorByScope[scope] = payload.nextCursor;
        state.sessionsQueryByScope[scope] = query;
        applyStats(scope, payload);
        if (payload.directoryComplete) {
          if (!operation.headOnly) delete errors[scope][mode];
          if (mode === 'latest' || fallback) delete errors[scope].refresh;
          for (const direction of ['more', 'newer', 'latest']) {
            if (errors[scope][direction]?.boundary !== boundaryFor(scope, direction)) delete errors[scope][direction];
          }
          indexing[scope] = null;
        } else {
          const attempts = owned(indexing[scope]) ? indexing[scope].attempts + 1 : 1;
          const { generation, token, rangeTarget } = operation;
          indexing[scope] = { scope, query, generation, token, rangeTarget, attempts,
            retryAt: Date.now() + Math.min(30000, 1000 * 2 ** Math.min(attempts - 1, 5)) };
        }
        discardSupersededFailedSubmissions(sessions);
        syncCurrentWorkDetailsAccessFromSessions(sessions);
        enforceKnownWorkDetailsAccess();
        persistSessionsCache({ coalesce: mode === 'refresh' });
        if (current(operation) && scope === currentSessionScope()) {
          state.sessions = [...sessions];
          state.sessionsScope = scope;
          syncCurrentSessionFromList();
          if (mode !== 'refresh' || fallback || window?.anchorFound === false) onWindowChanged({
            mode, fallback, anchorMissing: window?.anchorFound === false,
          });
        }
        return sessions;
      } catch (error) {
        if (error?.name === 'AbortError') return [];
        if (!current(operation)) throw error;
        indexing[scope] = null;
        if (error?.status === 401) {
          onUnauthorized(error);
          throw error;
        }
        if (error?.status === 403) {
          for (const name of scope === currentSessionScope() ? scopes : [scope]) {
            if (name !== scope) cancelScope(name);
            errors[name] = {};
            indexing[name] = null;
            clearScopeRows(name);
          }
          persistSessionsCache();
        }
        const { generation, token } = operation;
        const failure = error?.status === 403 ? 'refresh' : mode;
        errors[scope][failure] = {
          scope, query, generation, token, mode: failure, boundary: boundaryFor(scope, failure),
          cursor: operation.boundary,
          cursorInvalid: invalidCursor(error),
          message: invalidCursor(error) ? 'The session list position changed.'
            : failure === 'more' ? 'Could not load older sessions.'
            : failure === 'newer' || failure === 'latest' ? 'Could not load newer sessions.' : 'Could not update sessions.',
          transient: invalidCursor(error) || retryable(error), status: Number(error?.status) || 0,
        };
        throw error;
      } finally {
        if (operations[scope] === operation) {
          const paint = operation.renderAfter && owned(operation) && scope === currentSessionScope();
          operations[scope] = null;
          syncSelection();
          if (paint) render();
        }
      }
    }

    function clearScopeRows(scope) {
      state.sessionsByScope[scope] = [];
      state.sessionsLoadedByScope[scope] = false;
      state.sessionsNextCursorByScope[scope] = null;
      state.sessionListStatsByScope[scope] = null;
      windows[scope] = null;
      legacyWindows[scope] = false;
      missingAnchor[scope] = false;
      if (scope === currentSessionScope()) state.sessions = [];
    }

    function acceptAccessRevision(operation, value) {
      if (typeof value !== 'string' || !value || value.length > 128) return true;
      if (operation.scope !== currentSessionScope()) return false;
      if (accessRevision === value) return true;
      accessRevision = value;
      for (const scope of scopes) {
        if (scope === operation.scope) continue;
        cancelScope(scope);
        errors[scope] = {};
        indexing[scope] = null;
        clearScopeRows(scope);
      }
      return true;
    }

    function navigate(mode) {
      const scope = currentSessionScope();
      const operation = operations[scope];
      if (current(operation) && operation.mode !== mode) return Promise.resolve(copyList(state.sessions));
      return refreshSessionsList({ renderAfter: true, scope, mode: scopeMatchesQuery(scope) ? mode : 'refresh' });
    }

    function upsertRows(scope, list, session, compare) {
      const window = windows[scope];
      const index = list.findIndex((row) => row.id === session.id);
      const beforeWindow = window?.startCursor && window.first && compareListKeys(session, window.first) < 0;
      const afterWindow = window?.olderCursor && window.last && compareListKeys(session, window.last) > 0;
      if (beforeWindow || afterWindow) {
        if (index >= 0) list.splice(index, 1);
        return;
      }
      if (index >= 0) list[index] = session;
      else list.unshift(session);
      const limit = window?.size || MAX_WINDOW_SIZE;
      if (list.length > limit) {
        list.sort(compare);
        list.length = limit;
      }
    }

    function renderPagination(position = 'older') {
      const scope = currentSessionScope();
      const disabled = operations[scope]?.visible ? ' disabled' : '';
      if (position === 'newer') {
        if (!scopeMatchesQuery(scope)) return '';
        const notice = missingAnchor[scope] ? `<p class="session-list-position-note" role="status">${escapeHtml(translate('The original position is unavailable. Showing the current range.'))}</p>` : '';
        if (!boundaryFor(scope, 'newer')) return notice;
        const action = (mode, label) => errorFor(mode) ? '' : `<button class="ghost session-list-load-more" id="load-${mode}-sessions-button" data-session-list-action="${mode}" type="button"${disabled}>${escapeHtml(translate(label))}</button>`;
        const newer = windows[scope]?.newerCursor
          ? action('newer', pendingFor('newer') ? 'Loading newer sessions...' : 'Load newer sessions') : '';
        const latest = action('latest', pendingFor('latest') ? 'Loading sessions...' : 'Back to latest');
        return newer || latest ? `${notice}<div class="session-list-pagination session-list-pagination-newer">${newer}${latest}</div>` : notice;
      }
      if (state.sessionsIndexing) return `<div class="session-list-pagination" role="status">${escapeHtml(translate('Indexing sessions…'))}</div>`;
      if (pendingFor('more')) {
        return `<div class="session-list-pagination" role="status">${escapeHtml(translate('Loading older sessions...'))}</div>`;
      }
      if (errorFor('more') || !scopeMatchesQuery(scope) || !state.sessionsNextCursorByScope[scope]) {
        return '';
      }
      return `
        <div class="session-list-pagination">
          <button class="ghost session-list-load-more" type="button" id="load-more-sessions-button" data-session-list-action="more"${disabled}>
            ${icon('chevronDown', { className: 'button-icon' })}
            <span>${escapeHtml(translate('Load older sessions'))}</span>
          </button>
        </div>
      `;
    }

    return Object.freeze({
      baseListPath,
      applyStats,
      errorFor,
      hasNewer: () => Boolean(boundaryFor(currentSessionScope(), 'newer')),
      listPath,
      loadMoreSessions: () => navigate('more'),
      loadNewerSessions: () => navigate('newer'),
      loadLatestSessions: () => navigate('latest'),
      navigate,
      normalizeScope,
      pendingFor,
      queryKey,
      refreshSessionsList,
      renderPagination,
      resetAllState: (options) => {
        stopIndexPoll();
        for (const scope of scopes) {
          resetScope(scope);
        }
        accessRevision = '';
        resetAllState(state, options);
      },
      resetScope: (scope) => { resetScope(scope); syncSelection(); },
      scopeMatchesQuery,
      syncSelection,
      upsertRows,
    });
  }

  function invalidCursor(error) {
    return error?.status === 400 && error?.payload?.error === 'invalid_cursor';
  }

  function normalizeWindow(value) {
    if (!value || !Number.isInteger(value.size) || value.size < 1 || value.size > MAX_WINDOW_SIZE) return null;
    return {
      size: value.size,
      startCursor: normalizeCursor(value.startCursor),
      newerCursor: normalizeCursor(value.newerCursor),
      olderCursor: normalizeCursor(value.olderCursor),
      anchorFound: value.anchorFound,
    };
  }

  function listKey(row) {
    return row?.id ? { id: row.id, listOrderAt: row.listOrderAt } : null;
  }

  function compareListKeys(left, right) {
    return (right.listOrderAt || 0) - (left.listOrderAt || 0) || left.id.localeCompare(right.id);
  }

  function captureViewport(list, generation) {
    if (!list) return null;
    const bounds = list.getBoundingClientRect?.();
    const anchors = [];
    let offset = 0;
    if (bounds) for (const row of list.querySelectorAll('button[data-session-id]')) {
      const id = row.getAttribute('data-session-id');
      if (!id || id.startsWith('local-submission:')) continue;
      const rect = row.getBoundingClientRect();
      if (rect.bottom > bounds.top && rect.top < bounds.bottom) {
        anchors.push({ id, offset, top: rect.top - bounds.top });
        if (anchors.length >= 3) break;
      }
      offset++;
    }
    return { key: list.getAttribute('data-session-list-query'), generation, top: list.scrollTop || 0, anchors };
  }

  function restoreViewport(list, snapshot, generation, movement = '') {
    if (!list || (!snapshot && !movement)) return;
    if (movement === 'latest' || !snapshot || snapshot.generation !== generation || snapshot.key !== list.getAttribute('data-session-list-query')) {
      list.scrollTop = 0;
      return;
    }
    const style = list.style;
    const previous = style?.overflowAnchor || '';
    if (style) style.overflowAnchor = 'none';
    try {
      if (snapshot.anchors.length && (snapshot.top > 2 || movement)) {
        const rows = [...list.querySelectorAll('button[data-session-id]')];
        for (const anchor of snapshot.anchors) {
          const row = rows.find((candidate) => candidate.getAttribute('data-session-id') === anchor.id);
          if (!row) continue;
          list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top - anchor.top;
          return;
        }
      }
      list.scrollTop = snapshot.top;
    } finally {
      if (style) style.overflowAnchor = previous;
    }
  }

  function preserveControlFocus(button, generation, getGeneration) {
    const document = button.ownerDocument;
    if (document?.activeElement !== button) return () => {};
    const key = button.closest('.session-list')?.getAttribute('data-session-list-query');
    const mode = button.getAttribute('data-retry-sessions') || button.getAttribute('data-session-list-action');
    return () => {
      if (getGeneration() !== generation) return;
      const active = document.activeElement;
      const list = document.querySelector('.session-list');
      if (!list || list.getAttribute('data-session-list-query') !== key || active && active !== button && active !== document.body) return;
      const action = document.getElementById(button.id) || list.querySelector(`[data-retry-sessions="${mode}"],[data-session-list-action="${mode}"]`);
      if (action && list.contains(action) && !action.disabled) {
        action.focus({ preventScroll: true });
        return;
      }
      const viewport = captureViewport(list, generation);
      const [anchor] = viewport.anchors;
      const rows = [...list.querySelectorAll('button[data-session-id]')];
      const fallback = rows.find((row) => row.getAttribute('data-session-id') === anchor?.id) || rows[0];
      fallback?.focus({ preventScroll: true });
    };
  }

  function normalizeCursor(value) {
    return typeof value === 'string' && value ? value : null;
  }

  function normalizeSessionListStats(payload) {
    const totalCount = Number(payload?.totalCount);
    if (!Number.isInteger(totalCount) || totalCount < 0 || !Array.isArray(payload?.projectCounts)) {
      return null;
    }
    const projectCounts = [];
    const seen = new Set();
    for (const item of payload.projectCounts) {
      const projectKey = String(item?.projectKey || '').trim();
      const sessionCount = Number(item?.sessionCount);
      if (!projectKey || seen.has(projectKey) || !Number.isInteger(sessionCount) || sessionCount < 0) {
        continue;
      }
      seen.add(projectKey);
      projectCounts.push({
        projectKey,
        projectId: String(item?.projectId || '').trim(),
        projectDisplayName: String(item?.projectDisplayName || '').trim(),
        cwd: String(item?.cwd || '').trim(),
        sessionCount,
        latestAt: Math.max(0, Number(item?.latestAt) || 0),
      });
    }
    return { totalCount, projectCounts };
  }

  function resolveSubmissionOwnership({
    entry = {},
    session = null,
    currentSessionId = '',
    currentCwd = '',
    resolveProject,
    visibleProjectName,
    leafName,
  }) {
    const sessionId = String(entry.sessionId || '').trim();
    const projectId = String(entry.projectId || session?.projectId || '').trim();
    const cwd = String(
      entry.cwd
      || session?.cwd
      || (sessionId && sessionId === currentSessionId ? currentCwd : ''),
    ).trim();
    const candidate = {
      projectId,
      cwd,
      projectDisplayName: session?.projectDisplayName || '',
      projectName: session?.projectName || '',
    };
    const project = resolveProject(candidate);
    const resolvedProjectId = String(project?.id || projectId).trim();
    if (sessionId && !resolvedProjectId && !cwd) {
      return null;
    }
    return {
      projectId: resolvedProjectId,
      cwd,
      projectDisplayName: project
        ? visibleProjectName(project, resolvedProjectId)
        : leafName(candidate.projectDisplayName)
          || leafName(candidate.projectName)
          || leafName(cwd)
          || (resolvedProjectId ? visibleProjectName(null, resolvedProjectId) : visibleProjectName(null)),
    };
  }

  function summarizeWorkspaceProjects({
    projects = [],
    sessions = [],
    pendingSessions = [],
    stats = null,
    projectScope,
    projectVisibleName,
  }) {
    const normalizedStats = normalizeSessionListStats(stats);
    const authoritative = Boolean(normalizedStats);
    const aggregateStats = new Map();
    for (const item of normalizedStats?.projectCounts || []) {
      const scope = projectScope(item);
      if (!scope?.key) {
        continue;
      }
      const existing = aggregateStats.get(scope.key);
      aggregateStats.set(scope.key, existing
        ? {
            ...existing,
            sessionCount: existing.sessionCount + item.sessionCount,
            latestAt: Math.max(existing.latestAt, item.latestAt),
          }
        : { ...scope, sessionCount: item.sessionCount, latestAt: item.latestAt });
    }
    const items = new Map();
    for (const project of projects) {
      const id = String(project?.id || '').trim();
      if (!id) {
        continue;
      }
      const stat = aggregateStats.get(id);
      items.set(id, {
        key: id,
        id,
        label: projectVisibleName(project, id),
        defaultCwd: String(project?.cwd || ''),
        sessionCount: stat?.sessionCount || 0,
        latestAt: stat?.latestAt || 0,
        canCreate: project?.canCreate !== false,
        favorite: project?.favorite === true,
        source: 'managed',
        countAuthoritative: authoritative,
      });
    }
    for (const stat of aggregateStats.values()) {
      const existing = items.get(stat.key);
      if (existing) {
        existing.sessionCount = stat.sessionCount;
        existing.latestAt = Math.max(existing.latestAt, stat.latestAt);
        continue;
      }
      items.set(stat.key, {
        key: stat.key,
        id: stat.id || '',
        label: stat.label,
        defaultCwd: stat.defaultCwd || '',
        sessionCount: stat.sessionCount,
        latestAt: stat.latestAt,
        canCreate: Boolean(stat.id),
        favorite: false,
        source: stat.id ? 'managed' : 'legacy',
        countAuthoritative: true,
      });
    }
    const mergeSession = (session, pending) => {
      const scope = projectScope(session);
      if (!scope?.key) {
        return;
      }
      const existing = items.get(scope.key) || {
        key: scope.key,
        id: scope.id,
        label: scope.label,
        defaultCwd: scope.defaultCwd,
        sessionCount: 0,
        latestAt: 0,
        canCreate: Boolean(scope.id),
        favorite: false,
        source: scope.id ? 'managed' : 'legacy',
        countAuthoritative: authoritative,
      };
      existing.label = existing.label || scope.label;
      existing.defaultCwd = existing.defaultCwd || scope.defaultCwd;
      if (pending || !existing.countAuthoritative) {
        existing.sessionCount += 1;
      }
      existing.latestAt = Math.max(existing.latestAt || 0, scope.latestAt || 0);
      items.set(scope.key, existing);
    };
    sessions.forEach((session) => mergeSession(session, false));
    pendingSessions.forEach((session) => mergeSession(session, true));
    const sorted = [...items.values()].map(({ countAuthoritative: _ignored, ...item }) => item).sort((left, right) => (
      Number(Boolean(right.favorite)) - Number(Boolean(left.favorite))
      || right.sessionCount - left.sessionCount
      || right.latestAt - left.latestAt
      || String(left.label || '').localeCompare(String(right.label || ''))
    ));
    return {
      projects: sorted,
      totalCount: (normalizedStats?.totalCount ?? sessions.length) + pendingSessions.length,
    };
  }

  function transitionStatsByScope(statsByScope, {
    previous = null,
    next = null,
    projectScope,
    belongsToScope,
  }) {
    if (!statsByScope || typeof projectScope !== 'function' || typeof belongsToScope !== 'function') {
      return statsByScope;
    }
    for (const scope of scopes) {
      const scopedPrevious = previous && belongsToScope(previous, scope) ? previous : null;
      const scopedNext = next && belongsToScope(next, scope) ? next : null;
      if (!scopedPrevious && !scopedNext) {
        continue;
      }
      const adjusted = transitionSessionListStats(
        statsByScope[scope],
        scopedPrevious,
        scopedNext,
        projectScope,
      );
      if (adjusted) {
        statsByScope[scope] = adjusted;
      }
    }
    return statsByScope;
  }

  function transitionSessionListStats(stats, previous, next, projectScope) {
    const normalized = normalizeSessionListStats(stats);
    if (!normalized) {
      return null;
    }
    const projects = new Map();
    for (const item of normalized.projectCounts) {
      const scope = projectScope(item);
      if (scope?.key) {
        projects.set(scope.key, { ...item });
      }
    }
    const changeProjectCount = (session, delta) => {
      const scope = projectScope(session);
      if (!scope?.key) {
        return;
      }
      const existing = projects.get(scope.key);
      if (existing) {
        const sessionCount = existing.sessionCount + delta;
        if (sessionCount <= 0) {
          projects.delete(scope.key);
          return;
        }
        projects.set(scope.key, {
          ...existing,
          sessionCount,
          latestAt: delta > 0 ? Math.max(existing.latestAt, scope.latestAt || 0) : existing.latestAt,
        });
        return;
      }
      if (delta < 0) {
        return;
      }
      projects.set(scope.key, {
        projectKey: scope.key,
        projectId: scope.id || '',
        projectDisplayName: scope.label || '',
        cwd: scope.defaultCwd || '',
        sessionCount: delta,
        latestAt: scope.latestAt || 0,
      });
    };
    if (previous) {
      changeProjectCount(previous, -1);
    }
    if (next) {
      changeProjectCount(next, 1);
    }
    return {
      totalCount: Math.max(0, normalized.totalCount + Number(Boolean(next)) - Number(Boolean(previous))),
      projectCounts: [...projects.values()].sort((left, right) => (
        right.sessionCount - left.sessionCount
        || right.latestAt - left.latestAt
        || left.projectKey.localeCompare(right.projectKey)
      )),
    };
  }

  globalScope.CodexWebSessionPagination = Object.freeze({
    captureViewport,
    createController,
    createState,
    MAX_WINDOW_SIZE,
    normalizeSessionListStats,
    preserveControlFocus,
    resolveSubmissionOwnership,
    resetAllState,
    restoreViewport,
    summarizeWorkspaceProjects,
    transitionStatsByScope,
  });
})(globalThis);
