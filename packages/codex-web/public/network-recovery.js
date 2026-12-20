(function initializeNetworkRecovery(globalScope) {
  function retryable(error) {
    const status = Number(error?.status);
    if (status) return [408, 425, 429].includes(status) || status >= 500 && status < 600 && ![501, 505].includes(status);
    return error?.name === 'TimeoutError' || /load failed|network|fetch|terminated|abort|connection|offline/i.test(String(error?.message || error || ''));
  }

  function recoveryDelay(failures) {
    return Math.min(30000, 1000 * 2 ** (Math.min(failures, 6) - 1));
  }
  function bounded(task, { signal, timeoutMs = 12000 } = {}) {
    const controller = new AbortController();
    let timer;
    let rejectWait;
    const waiting = new Promise((_resolve, reject) => { rejectWait = reject; });
    const abort = () => {
      const error = signal?.reason || Object.assign(new Error('Request cancelled'), { name: 'AbortError' });
      controller.abort(error); rejectWait(error);
    };
    if (signal?.aborted) abort();
    else signal?.addEventListener?.('abort', abort, { once: true });
    if (timeoutMs > 0) timer = setTimeout(() => {
      const error = Object.assign(new Error('Request timed out. Try again.'), { name: 'TimeoutError' });
      controller.abort(error); rejectWait(error);
    }, timeoutMs);
    let operation;
    try { operation = controller.signal.aborted ? waiting : Promise.resolve(task(controller.signal)); } catch (error) { operation = Promise.reject(error); }
    operation.catch(() => {});
    return Promise.race([operation, waiting]).finally(() => {
      clearTimeout(timer); signal?.removeEventListener?.('abort', abort);
    });
  }

  // Share a budget across buffered frames/chunks; resolved promises do not
  // yield to browser input, painting, or timers. Abort wakes a pending task.
  function createTaskBudget(signal) {
    let work = 0, started = Date.now();
    const checkpoint = () => {
      if (++work < 32 && Date.now() - started < 8) return null;
      work = 0;
      // A chain of nested timers is clamped even when the main thread is idle.
      // Post one real task at a time, retaining the same time and work limits.
      const resume = () => { started = Date.now(); };
      if (globalScope.scheduler?.postTask) {
        return globalScope.scheduler.postTask(resume, signal ? { signal } : {}).catch(error => {
          if (!signal?.aborted) throw error;
        });
      }
      return new Promise(resolve => {
        const cancellable = signal?.aborted ? null : signal;
        const channel = globalScope.MessageChannel && new globalScope.MessageChannel();
        let timer;
        const done = () => {
          if (channel) {
            channel.port1.onmessage = null;
            channel.port1.close();
            channel.port2.close();
          } else clearTimeout(timer);
          cancellable?.removeEventListener('abort', done);
          resume();
          resolve();
        };
        if (channel) {
          channel.port1.onmessage = done;
          channel.port2.postMessage(0);
        } else timer = setTimeout(done, 0);
        cancellable?.addEventListener('abort', done, { once: true });
      });
    };
    checkpoint.waited = duration => { started += duration; };
    return checkpoint;
  }
  async function forEachCooperatively(items, visit, { signal, isCurrent }) {
    const checkpoint = createTaskBudget(signal);
    for (const item of items) {
      if (!isCurrent()) return false;
      visit(item);
      if (!isCurrent()) return false;
      const pause = checkpoint();
      if (pause) await pause;
    }
    return isCurrent();
  }
  function createTurnReplay(state, getOwner, turnId, controller, applyEvent) {
    const owner = getOwner();
    let stoppedByReplay = false, missingBase = false;
    const isCurrent = () => !missingBase && owner === getOwner() && (!state.turnId || state.turnId === turnId)
      && (state.streamAbortController === controller && !controller?.signal.aborted
        || stoppedByReplay && !state.streamAbortController);
    function visit(event) {
      const wasActive = controller && state.streamAbortController === controller && !controller.signal.aborted;
      applyEvent(event, null);
      // A missing base invalidates the rest of a snapshot, including its cursor.
      if (event.timelineRecoveryRequired) { missingBase = true; controller?.abort(); }
      // Only this replay's terminal event may stop its transport without making
      // it obsolete. Concurrent metadata calibration must still cancel replay.
      if (wasActive && ['turn.completed', 'turn.failed'].includes(event.type)
        && controller.signal.aborted && !state.streamAbortController && state.terminalTurnIds.has(turnId)) stoppedByReplay = true;
    }
    return { isCurrent, visit };
  }
  function streamResponseHeader(response, name) {
    return String(response?.headers?.get?.(name) || '').trim();
  }
  function parseStreamResetValue(value) {
    return ['1', 'true', 'yes', 'reset'].includes(String(value || '').trim().toLowerCase());
  }

  // The default exceeds the server's 4 MiB turn snapshot budget, including
  // framing/sequence metadata. Limit each frame, never cumulative turn output.
  async function consumeSse(body, onFrame, { signal, isCurrent = () => true, maxFrameChars = 8 * 1024 * 1024 } = {}) {
    const checkpoint = createTaskBudget(signal);
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let parts = [], partsChars = 0, tail = '';
    const current = () => !signal?.aborted && isCurrent();
    const cancel = () => { void reader.cancel().catch(() => {}); };
    signal?.addEventListener('abort', cancel, { once: true });
    async function append(text) {
      if (!text) return;
      const chunk = tail + text;
      tail = '';
      let pos = 0;
      const boundary = /\r?\n\r?\n/gu;
      while (current()) {
        boundary.lastIndex = pos;
        const match = boundary.exec(chunk);
        if (match) {
          if (partsChars + match.index - pos > maxFrameChars) {
            throw Object.assign(new Error('Stream connection frame exceeds the safety limit'), { name: 'SseFrameLimitError' });
          }
          const head = chunk.slice(pos, match.index);
          const frame = parts.length ? (parts.push(head), parts.join('')) : head;
          parts = []; partsChars = 0;
          pos = match.index + match[0].length;
          await onFrame(frame);
          if (!current()) return;
          const pause = checkpoint();
          if (pause) await pause;
          continue;
        }
        const rest = pos ? chunk.slice(pos) : chunk;
        const suffix = rest.slice(-3).match(/(?:\r?\n\r?|\r)$/u)?.[0].length || 0;
        if (partsChars + rest.length - suffix > maxFrameChars) {
          throw Object.assign(new Error('Stream connection frame exceeds the safety limit'), { name: 'SseFrameLimitError' });
        }
        if (rest.length > 3) {
          const keep = rest.slice(0, -3);
          if (parts.length && parts[parts.length - 1].length + keep.length <= 4096) parts[parts.length - 1] += keep;
          else parts.push(keep);
          partsChars += keep.length;
          tail = rest.slice(-3);
        } else {
          tail = rest;
        }
        return;
      }
    }
    try {
      while (current()) {
        const waitingAt = Date.now();
        const { value, done } = await reader.read();
        // Exclude network waiting, retaining work/time spent decoding ready chunks.
        checkpoint.waited(Date.now() - waitingAt);
        if (!current()) return;
        if (done) {
          await append(decoder.decode());
          const total = partsChars + tail.length;
          if (total > maxFrameChars) throw Object.assign(new Error('Stream connection frame exceeds the safety limit'), { name: 'SseFrameLimitError' });
          if (current() && total) {
            const frame = parts.length ? (parts.push(tail), parts.join('')) : tail;
            parts = []; partsChars = 0; tail = '';
            if (frame.trim()) await onFrame(frame);
          }
          return;
        }
        // Decode bounded slices even when a proxy/browser delivers one huge chunk.
        for (let offset = 0; offset < value.byteLength && current(); offset += 16384) {
          await append(decoder.decode(value.subarray(offset, offset + 16384), { stream: true }));
          if (!current()) return;
          const pause = checkpoint();
          if (pause) await pause;
        }
      }
    } finally {
      parts = []; partsChars = 0; tail = '';
      signal?.removeEventListener('abort', cancel);
      // Cancellation closes pending reads synchronously; underlying source cleanup
      // may never settle, so it must not retain this reader/connection's finally.
      cancel();
      reader.releaseLock();
    }
  }

  // Connection health is independent of a turn's success/failure and cached UI state.
  function createConnectionState({ owner, state, changed, request, canCheck, recover }) {
    const failures = new Map();
    let currentOwner = owner();
    let sequence = 0;
    let recoveredSequence = 0;
    let checking = null;
    let checkingOwner = '';
    let retryAt = 0;
    let incompleteChecks = 0;
    let feedbackOwner = '';
    let feedbackPaths = new Set();
    let syncingSince = null;
    function ticket() {
      if (currentOwner !== owner()) {
        currentOwner = owner(); failures.clear(); sequence += 1; retryAt = 0; incompleteChecks = 0;
      }
      return { owner: currentOwner, sequence, sessionId: state.sessionId };
    }
    const current = snapshot => snapshot?.owner === ticket().owner;
    function failed(scope, error, snapshot = ticket()) {
      if (!current(snapshot) || snapshot.sequence < recoveredSequence || error?.name === 'AbortError' || !retryable(error)) return;
      const previous = failures.get(scope)?.sessionId === snapshot.sessionId ? failures.get(scope) : null;
      failures.delete(scope);
      failures.set(scope, { sequence: ++sequence, status: Number(error?.status) || previous?.status || 0,
        message: error?.message, since: previous?.since ?? Date.now(), sessionId: snapshot.sessionId });
      if (failures.size > 32) failures.delete(failures.keys().next().value);
      changed();
    }
    function succeeded(scope, snapshot) {
      const failure = failures.get(scope);
      if (current(snapshot) && failure && snapshot.sequence >= failure.sequence) {
        if (state.error === failure.message) state.error = '';
        failures.delete(scope); changed();
      }
    }
    function presentation(t = value => value) {
      ticket();
      const nextOwner = `${currentOwner}:${state.sessionId || ''}`;
      if (feedbackOwner !== nextOwner) {
        feedbackOwner = nextOwner; syncingSince = null;
        feedbackPaths = new Set(['', 'admin/'].flatMap(prefix => ['', '/status', '/timeline', '/turns']
          .map(suffix => `api:/api/${prefix}sessions/${encodeURIComponent(state.sessionId || '')}${suffix}`)));
      }
      let since = null, status = 0;
      for (const [scope, failure] of failures) {
        if (scope === 'stream' && (failure.sessionId !== state.sessionId || !state.pendingTurn)) continue;
        if (scope.startsWith('api:') && scope !== 'api:/api/health' && !feedbackPaths.has(scope)) continue;
        since = Math.min(since ?? failure.since, failure.since);
        if (failure.status) status = failure.status;
      }
      const activity = state.currentSession?.turnActivity;
      const awaiting = state.pendingTurn && (['connecting', 'reconnecting'].includes(state.streamConnection)
        || state.status === 'Status awaiting sync' || activity?.turnId === state.turnId && activity?.observation === 'disconnected');
      const offline = globalScope.navigator?.onLine === false;
      if (!offline && since === null && !awaiting) {
        syncingSince = null;
        return { label: '', tone: '', detail: '' };
      }
      syncingSince ??= since ?? Date.now();
      const delayed = Date.now() - syncingSince >= 30000;
      return { label: t(offline ? 'Network offline' : delayed ? 'Sync delayed' : 'Syncing'),
        tone: offline || delayed ? 'warn' : 'muted', detail: status ? `HTTP ${status}` : '' };
    }
    const label = (t) => presentation(t).label;
    function check({ automatic = false } = {}) {
      if (!canCheck()) return Promise.resolve();
      const snapshot = ticket();
      if (checking && checkingOwner === snapshot.owner) return checking;
      if (automatic && Date.now() < retryAt) return Promise.resolve();
      checkingOwner = snapshot.owner;
      const task = (async () => {
        try {
          await request('/api/health', { trackConnection: false, timeoutMs: 5000 });
          if (!current(snapshot)) return;
          const recovering = failures.size > 0;
          if (recovering && await recover() === false) return;
          if (!current(snapshot) || sequence !== snapshot.sequence) return;
          for (const [scope, failure] of failures) {
            if (scope === 'stream' && state.pendingTurn) continue;
            if (state.error === failure.message) state.error = '';
            failures.delete(scope);
          }
          if (recovering && !failures.size) recoveredSequence = ++sequence;
          changed();
        } catch (error) { failed('probe', error, snapshot); }
      })().finally(() => {
        if (checking !== task) return;
        checking = null;
        if (!current(snapshot)) return;
        incompleteChecks = failures.size ? incompleteChecks + 1 : 0;
        retryAt = Date.now() + recoveryDelay(Math.max(1, incompleteChecks));
      });
      checking = task;
      return task;
    }
    return { ticket, failed, succeeded, label, presentation, check };
  }

  async function buildApiError(response) {
    let payload = null;
    try { payload = await response.json(); } catch {}
    return Object.assign(new Error(payload?.message || payload?.error || `HTTP ${response.status}`), { status: response.status, payload });
  }

  function createApiClient({ state, rename, connection }) {
    async function request(path, options = {}) {
      const snapshot = connection.ticket();
      const nameRequest = rename.capture();
      const scope = `api:${path.split('?')[0]}`;
      const headers = { Accept: 'application/json', ...(options.skipAuth ? {} : state.token ? { Authorization: `Bearer ${state.token}` } : {}), ...options.headers };
      if (options.body !== undefined) headers['Content-Type'] = 'application/json';
      try {
        const result = await bounded(async signal => {
          const response = await fetch(path, { method: options.method || 'GET', headers, body: options.body !== undefined ? JSON.stringify(options.body) : undefined, signal });
          if (!response.ok) throw await buildApiError(response);
          return response.status === 204 ? null : rename.reconcile(await response.json(), nameRequest);
        }, { signal: options.signal, timeoutMs: options.timeoutMs ?? ((!options.method || options.method === 'GET') ? 12000 : 0) });
        if (options.trackConnection !== false) connection.succeeded(scope, snapshot);
        return result;
      } catch (error) {
        if (options.trackConnection !== false) connection.failed(scope, error, snapshot);
        throw error;
      }
    }
    return { request };
  }
  function createAuthRecovery(context) {
    const { state, apiFetch, getGeneration, isAuthRequestCurrent, render, isCachedAuthPrincipalPending, currentSubmissionOwnerKey,
      replayActiveTurnAfterPrincipalConfirmation, resolvePendingWorkDetailsPolicy, refreshProjectsList, refreshSessionsList,
      applyGlobalSettingsPayload, initializeDefaultThreadSettingsFromCodex, restoreWorkspaceStateFromCache, applySessionSettings,
      syncRuntimeStatusFromSession, restoreTurnEventCursor, applyDefaultSettings, connectActiveTurnStream, reconcileCurrentSessionInBackground,
      drainSubmissionOutbox, handleApiError, wasWorkspaceRestored, t, escapeHtml, currentSessionScope = () => 'all',
      canRestoreAutomatically = () => globalScope.navigator?.onLine !== false && globalScope.document?.visibilityState !== 'hidden' } = context;
    let pending = null;
    let recoveryOwner = '';
    let failures = 0;
    let retryAt = 0;
    let modelsPending = null;
    let modelsKey = '';
    let scheduled = null;
    const key = () => `${getGeneration()}:${state.token}`;
    const valid = (generation, token) => isAuthRequestCurrent(generation) && state.token === token;
    const needsRecovery = () => Boolean(state.token && (recoveryOwner === key() && failures || state.authSession?.id === 'cached'));
    function restoreFeedback() {
      return { pending: pending?.owner === key() && pending.verifying, failed: recoveryOwner === key() && failures > 0 };
    }
    function cancelScheduled() {
      if (!scheduled) return;
      clearTimeout(scheduled.timer);
      scheduled.resolve(false);
      scheduled = null;
    }
    function applyStartupDefaults() {
      const retained = Object.fromEntries(Object.keys(state.draftSettingsEdited || {}).map((field) => [field, state[field]]));
      applyDefaultSettings();
      Object.assign(state, retained);
    }
    function loadModels(request = null) {
      const owner = key();
      if (modelsPending && modelsKey === owner) return modelsPending;
      const generation = getGeneration(); const token = state.token;
      state.modelsLoading = true; state.modelsError = '';
      modelsKey = owner;
      const task = (async () => {
        try {
          const payload = await (request || apiFetch('/api/models'));
          if (!valid(generation, token)) return;
          state.models = Array.isArray(payload.items) ? payload.items : [];
          initializeDefaultThreadSettingsFromCodex(payload.defaults);
          if (!state.sessionId) applyStartupDefaults();
        } catch (error) {
          if (!valid(generation, token)) return;
          state.modelsError = 'Models could not be loaded.';
          if (error?.status === 401) handleApiError(error, { auth: true });
        } finally {
          if (valid(generation, token)) { state.modelsLoading = false; render(); }
        }
      })().finally(() => { if (modelsPending === task) modelsPending = null; });
      modelsPending = task;
      return task;
    }
    function modelFeedback() {
      if (state.modelsLoading) return `<p class="meta" role="status">${escapeHtml(t('Loading models…'))}</p>`;
      return state.modelsError ? `<p class="meta" role="status">${escapeHtml(t(state.modelsError))} <button class="ghost compact-button" type="button" data-retry-models>${escapeHtml(t('Retry'))}</button></p>` : '';
    }
    function restore({ automatic = false } = {}) {
      if (!state.token) return Promise.resolve(false);
      const owner = key();
      if (recoveryOwner !== owner) {
        cancelScheduled();
        pending?.controller.abort();
        recoveryOwner = owner;
        failures = 0;
        retryAt = 0;
      }
      if (pending?.owner === owner) return pending.promise;
      if (automatic && !canRestoreAutomatically()) return Promise.resolve(false);
      const delay = retryAt - Date.now();
      if (automatic && delay > 0) {
        if (scheduled) return scheduled.promise;
        const deferred = {};
        deferred.promise = new Promise(resolve => { deferred.resolve = resolve; });
        deferred.timer = setTimeout(() => {
          scheduled = null;
          deferred.resolve(key() === owner && canRestoreAutomatically() && needsRecovery() ? restore() : false);
        }, delay);
        scheduled = deferred;
        return deferred.promise;
      }
      cancelScheduled();
      const attempt = { owner, controller: new AbortController(), verifying: true, promise: null };
      pending = attempt;
      let begin;
      attempt.promise = new Promise(resolve => { begin = resolve; })
        .finally(() => { if (pending === attempt) pending = null; });
      begin(restoreOnce(attempt));
      return attempt.promise;
    }
    async function restoreOnce(attempt) {
      const generation = getGeneration(); const token = state.token;
      const current = () => valid(generation, token);
      const { signal } = attempt.controller;
      const authError = error => { if (current() && error?.status === 401) handleApiError(error, { auth: true }); };
      if (!state.pendingTurn) { state.status = 'Restoring session'; state.statusTone = 'warn'; }
      const requests = Object.fromEntries(['auth/me', 'settings', 'models', 'projects'].map((path) => {
        const request = apiFetch(`/api/${path}`, { signal }); void request.catch(() => {}); return [path, request];
      }));
      const confirmation = requests['auth/me'].then(({ session }) => {
        if (!current() || signal.aborted) return false;
        if (!session?.id) throw new Error('Authentication session missing.');
        const wasPending = isCachedAuthPrincipalPending();
        state.authSession = session;
        failures = 0;
        retryAt = 0;
        attempt.verifying = false;
        try { localStorage.setItem('codexWebDraftOwner', JSON.stringify({ owner: currentSubmissionOwnerKey(), token })); } catch {}
        if (wasPending) replayActiveTurnAfterPrincipalConfirmation();
        resolvePendingWorkDetailsPolicy();
        if (state.status === 'Restoring session') state.status = 'Syncing sessions';
        return true;
      }).catch(error => {
        attempt.verifying = false;
        attempt.controller.abort();
        if (!current()) return false;
        if ([401, 403].includes(error?.status)) {
          handleApiError(error, { auth: true });
        } else {
          retryAt = Date.now() + recoveryDelay(++failures);
          if (state.status === 'Restoring session') state.status = 'Offline';
          render();
        }
        return false;
      });
      // Read the list alongside the identity check. The list controller owns its
      // request and waits for confirmation before applying results or errors.
      const list = refreshSessionsList({ renderAfter: true, scope: currentSessionScope(), confirmation }).catch(authError);
      // Publish the cached workspace and list loading state in one synchronous
      // render, with the network requests already in flight.
      render();
      if (!await confirmation || !current()) return false;
      try {
        void requests.settings.then((payload) => { if (current()) applyGlobalSettingsPayload(payload); }).catch(authError);
        void loadModels(requests.models);
        void refreshProjectsList({ renderAfter: true, request: requests.projects }).catch(authError);
        render();
        await list;
        if (!current()) return false;
        if (!state.sessionId) restoreWorkspaceStateFromCache();
        if (state.sessionId && state.currentSession) {
          applySessionSettings(state.currentSession);
          const runtimeStatus = syncRuntimeStatusFromSession(state.currentSession, { source: 'stale' });
          if (runtimeStatus.activeTurnId) restoreTurnEventCursor(state.sessionId, runtimeStatus.activeTurnId);
        } else applyStartupDefaults();
        if (!state.pendingTurn && state.status === 'Syncing sessions') { state.status = 'Ready'; state.statusTone = 'success'; }
        render();
        if (state.sessionId && wasWorkspaceRestored()) {
          const sessionId = state.sessionId;
          connectActiveTurnStream({ forceReconnect: true });
          void reconcileCurrentSessionInBackground().then(() => {
            if (current() && state.sessionId === sessionId) connectActiveTurnStream();
          });
        }
        void drainSubmissionOutbox({ force: true });
        return true;
      } catch (error) {
        authError(error);
        return false;
      }
    }
    return { restore, restoreFeedback, needsRecovery, loadModels, modelFeedback };
  }
  function activityLabel(state, t) {
    const a = state.currentSession?.turnActivity;
    if (!a || a.turnId !== state.turnId || !state.pendingTurn) return '';
    if (a.observation === 'disconnected') return t('Syncing');
    if (state.currentSession?.userInputRequests?.some(q => q.turnId === state.turnId && q.isBlocking && q.status === 'pending')) return t('Waiting for your answer');
    if (a.health?.status === 'retrying') return t('Model connection retrying');
    if (a.compaction === 'running') return t('Compacting context');
    const waiting = a.tools?.find(tool => ['running', 'inProgress'].includes(tool.status));
    if (waiting) return t(/collab|subAgent/u.test(waiting.kind) ? 'Waiting for agents' : 'Tool is still running');
    const quiet = Date.now() - (a.lastProgressAt || state.currentSession.turnStartedAt || Date.now());
    return quiet >= 600000 ? t('No progress for 10 minutes') : quiet >= 180000 ? t('No recent progress') : '';
  }
  function createObservationRecovery({ getState, getOwner, eligible, refresh, onChange = () => {} }) {
    let owner = '', attempted = '', lastAttempt = -Infinity, pending = false, active = '';
    const sync = () => { const next = getOwner(); if (owner !== next) { owner = next; attempted = ''; lastAttempt = -Infinity; pending = false; } };
    function invalidate() { sync(); pending = true; onChange(); }
    function confirmed() { sync(); pending = false; onChange(); }
    async function check(force = false) {
      sync();
      const state = getState(), activity = state.currentSession?.turnActivity;
      const progress = activity?.lastProgressAt || state.currentSession?.turnStartedAt;
      const key = `${state.turnId}:${progress}`;
      if (!eligible() || active === owner || (!force && !pending && (!state.pendingTurn || !progress || Date.now() - progress < 600000 || key === attempted))) return;
      if (Date.now() - lastAttempt < 30000) return;
      lastAttempt = Date.now(); attempted = key; active = owner;
      const ticket = owner;
      if (force) invalidate();
      try { const result = await refresh(); if (result && ticket === getOwner()) confirmed(); } catch { /* Existing recovery keeps cached state available. */ } finally { if (active === ticket) active = ''; }
    }
    return { check, invalidate, confirmed, isPending() { sync(); return pending; } };
  }
  globalScope.CodexWebNetworkRecovery = { createTurnReplay, forEachCooperatively, streamResponseHeader, parseStreamResetValue, bounded, consumeSse, retryable, activityLabel, createObservationRecovery, createAuthRecovery, createConnectionState, createApiClient, buildApiError };
})(globalThis);
