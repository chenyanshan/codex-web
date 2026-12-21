(function installMessagePreview() {
  const PAGE_UNITS = 8 * 1024;
  const LINE_LOOKBACK = 128;
  // Allow a bounded move to a line ending, or one unit for CRLF and surrogate pairs.
  const PAGE_STEP = PAGE_UNITS - LINE_LOOKBACK - 1;
  const TAIL_UNITS = PAGE_UNITS + 1;
  const pageCount = length => Math.max(1, Math.ceil(length / PAGE_STEP));
  const chinese = {
    'Message source': '消息原文',
    'Output in progress': '正在输出',
    'Load current full message': '加载当前完整消息',
    'Copy full message': '复制全文',
    'Copy full text': '复制全文',
    'Download full message': '下载全文',
    'Download': '下载',
    'Collapse message': '收起',
    'Collapse': '收起',
    'Copy visible text': '复制可见原文',
    'Jump to latest': '回到最新',
    'Load the current message to copy or download it.': '加载当前完整消息后即可复制或下载全文。',
    'Copied visible text': '已复制可见原文',
    'Copied full message': '已复制全文',
    'Visible text is selected. Use your device’s copy action.': '已选中可见原文，可以使用设备的复制功能。',
    'Clipboard unavailable. Download the full message or copy visible text.': '剪贴板不可用。可以下载全文或复制可见原文。',
    'Download started': '已开始下载',
    'Could not download the message. Try again.': '下载失败，请重试。',
  };

  function readPage(text, requestedIndex = 0, totalLength = text.length) {
    const count = pageCount(totalLength);
    const index = Math.max(0, Math.min(count - 1, Number.isSafeInteger(requestedIndex) ? requestedIndex : 0));
    const sourceOffset = totalLength - text.length;
    function boundary(offset) {
      if (offset >= totalLength) return totalLength;
      if (offset <= 0) return 0;
      const before = text.charCodeAt(offset - sourceOffset - 1);
      const after = text.charCodeAt(offset - sourceOffset);
      for (let index = offset - sourceOffset - 1, minimum = Math.max(0, offset - sourceOffset - LINE_LOOKBACK); index >= minimum; index--) {
        const code = text.charCodeAt(index);
        if (code === 10 || code === 13 && text.charCodeAt(index + 1) !== 10) return sourceOffset + index + 1;
      }
      const dividesPair = before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
      return dividesPair || before === 13 && after === 10 ? offset - 1 : offset;
    }
    const start = boundary(index * PAGE_STEP);
    const end = boundary((index + 1) * PAGE_STEP);
    return { text: text.slice(start - sourceOffset, end - sourceOffset), index, count };
  }

  function updateTail(tail, delta) {
    return delta.length >= TAIL_UNITS ? delta.slice(-TAIL_UNITS) : (tail + delta).slice(-TAIL_UNITS);
  }

  function createRenderer(context) {
    const { readMessage, normalizeSessionTimelineItem, matchesHistoryAnchor, state } = context;
    async function readSource(preview, sessionId, { generation, shareToken, ...options } = {}) {
      const { stableIds } = globalThis.CodexWebTimelineReconciliation;
      const ids = stableIds(preview)
        .filter(id => typeof id === 'string' && id.length <= 2048).slice(0, 3);
      const anchors = ids.map(id => ({ id }));
      const matches = item => item && anchors.some(anchor => matchesHistoryAnchor(item, anchor)
        || item.role === 'assistant' && item.turnId && (item.phase === 'final_answer' || item.meta === 'final')
          && anchor.id === `assistant_${item.turnId}_final`);
      if (!ids.length) return { item: null, matches };
      let payload;
      if (shareToken) {
        const { session } = await context.readSharedSession(shareToken, options.signal);
        const found = session?.timeline?.find(matches);
        payload = { session, items: found ? [found] : [], anchorFound: Boolean(found) };
      } else {
        payload = await readMessage(sessionId, ids, options);
      }
      const item = payload.items.length === 1 ? payload.items[0] : null;
      const generations = [payload.timelineCheckpoint?.generation, payload.session?.timelineCheckpoint?.generation, item?.timeline?.generation].filter(Boolean);
      const expected = generation || preview.timeline?.generation;
      const sameGeneration = (!expected || expected === generations[0])
        && generations.every(value => value === generations[0]);
      const sameMessage = item && !item.contentPreview && item.role === preview.role && matches(item)
        && !payload.resetRequired && sameGeneration && payload.anchorFound !== false
        && (!item.timeline?.id || !preview.timeline?.id || item.timeline.id === preview.timeline.id)
        && (!item.timeline || !Number.isFinite(preview.timeline?.version) || item.timeline.version >= preview.timeline.version);
      return { session: payload.session, item: sameMessage ? item : null, matches };
    }

    async function read(preview, sessionId, options) {
      return replacements(await readSource(preview, sessionId, options));
    }

    function replacements({ session, item, matches }) {
      const { preferVersion } = globalThis.CodexWebTimelineReconciliation;
      const message = item ? normalizeSessionTimelineItem(item) : null;
      function canReplace(row) {
        if (!message || !row?.contentPreview || row.role !== message.role || !matches(row)) return false;
        if (row.timeline?.id && (row.timeline.id !== message.timeline?.id
          || row.timeline.generation !== message.timeline.generation)) return false;
        return preferVersion(row, message) === message;
      }
      const copy = row => ({ ...message, id: row.id,
        ...(row.submissionId ? { submissionId: row.submissionId, deliveryLabel: row.deliveryLabel, historyAnchorId: row.historyAnchorId } : {}) });
      const replacement = row => canReplace(row) ? copy(row) : row;
      function recoverPreview(items) {
        if (!Array.isArray(items)) return items;
        const index = items.findIndex(canReplace);
        if (index === -1) return items;
        const next = items.slice();
        next[index] = copy(items[index]);
        return next;
      }
      return { session, message, rawText: item?.text, replacement, recoverPreview };
    }
    function verifySource(session, sessionId) {
      if (session?.id && session.id !== sessionId) throw new Error(context.readFailed);
      if (session?.canViewWorkDetails === false && context.canViewCurrentWorkDetails() && context.isManagedMultiUserPrincipal()) {
        context.syncCurrentWorkDetailsAccessFromSessions([session]);
        context.refreshChatDynamicUi();
        return false;
      }
      return true;
    }

    async function restore({ id, sessionId, preview, observed, generation, signal, isCurrent, previewIndex, source }) {
      if (!isCurrent() || previewIndex() < 0) return false;
      const { session, message, replacement, recoverPreview } = source ? replacements(source)
        : await read(preview, sessionId, { signal, observed, generation });
      if (!isCurrent() || !verifySource(session, sessionId)) return false;
      if (context.hasVerifiedSessionHistory() || generation !== state.currentSession?.timelineCheckpoint?.generation) return false;
      const index = previewIndex();
      if (index < 0) return false;
      const current = state.timeline[index];
      const next = message && replacement(current);
      if (!next || next === current) throw new Error(context.readFailed);
      const viewport = { ...context.captureTimelineViewport(), shouldFollowLatest: false };
      const hadFocus = document.activeElement?.getAttribute?.('data-load-full-message') === id;
      context.replaceTimelineEntry(index, next);
      state.sessionHistoryItems = recoverPreview(state.sessionHistoryItems);
      if (Array.isArray(state.currentSession.timeline)) state.currentSession.timeline = recoverPreview(state.currentSession.timeline);
      context.refreshChatDynamicUi({ dirtyEntryIds: [id] });
      if (hadFocus) {
        const row = context.timelineMessageNode(id);
        row?.setAttribute('tabindex', '-1');
        row?.focus({ preventScroll: true });
      }
      context.restoreTimelineViewport(viewport);
      context.scheduleCurrentTimelineSave();
      return true;
    }

    let activeRead = null;
    function updateReadFeedback(id) {
      const strip = context.timelineMessageNode(id)?.querySelector('.message-preview');
      const control = strip?.querySelector('[data-load-full-message]');
      const feedback = strip?.querySelector('[role="status"]');
      if (!control || !feedback) return;
      const operation = activeRead?.id === id ? activeRead : null;
      const loading = Boolean(operation?.controller);
      const label = t(operation?.error === context.readFailed ? 'Retry loading full message' : 'Load full message');
      const status = loading ? 'Loading full message…' : operation?.error || '';
      const message = status ? t(status) : '';
      if (control.disabled === loading && control.textContent === label && feedback.textContent === message && feedback.hidden === !status) return;
      const viewport = { ...context.captureTimelineViewport(), shouldFollowLatest: false };
      control.disabled = loading;
      control.textContent = label;
      feedback.textContent = message;
      feedback.hidden = !status;
      context.restoreTimelineViewport(viewport);
    }

    function cancelRead() {
      activeRead?.controller?.abort();
      activeRead = null;
    }

    function handleReadAccessError(error, sessionId, shared) {
      if (shared && [401, 403, 404, 410].includes(error?.status)) {
        context.clearSharedRead();
        disposeAll();
        context.stopStream();
        state.sessionId = state.currentSession = null;
        state.timeline = [];
        state.reports = [];
        state.sharedSessionErrorKind = 'unavailable';
        state.status = state.error = 'Share link unavailable';
        state.statusTone = 'danger';
        context.render();
        return true;
      }
      if (error?.status === 401) {
        context.savePromptDraftForCurrentSession();
        context.handleApiError(error);
        return true;
      }
      return context.handleUnavailable(error, sessionId);
    }

    async function load(id, { refresh = false } = {}) {
      const findRow = () => context.findRow(id);
      const preview = findRow();
      const large = context.exceedsBudget(preview?.text);
      if (!preview || (!large && !preview.contentPreview && !refresh)) return false;
      const owner = context.owner(), scope = context.scope();
      const previous = activeRead;
      if (previous?.id === id && previous.owner === owner && previous.controller) return false;
      cancelRead();
      const controller = new AbortController();
      const operation = { id, owner, scope, controller, error: '' };
      activeRead = operation;
      if (previous?.id !== id && previous?.owner === owner) updateReadFeedback(previous.id);
      updateReadFeedback(id);
      const sessionId = state.sessionId || null;
      const generation = state.currentSession?.timelineCheckpoint?.generation;
      const isOwned = () => owner === context.owner() && scope === context.scope()
        && (state.currentSession?.id || null) === sessionId && generation === state.currentSession?.timelineCheckpoint?.generation;
      const isCurrent = () => activeRead === operation && isOwned() && !controller.signal.aborted;
      const localText = context.localText(preview);
      let loaded = false;
      try {
        if (!scope || navigator.onLine === false && localText === null) {
          operation.error = navigator.onLine === false ? context.offline : 'Session access must be verified first.';
          return false;
        }
        const shareToken = context.isShared() ? scope : '';
        const source = localText !== null ? { item: { text: localText } }
          : await readSource(preview, sessionId, { observed: context.isObserved(), shareToken, generation, signal: controller.signal });
        if (!isCurrent() || !verifySource(source.session, sessionId)) return false;
        const text = source.item?.text;
        if (typeof text !== 'string') throw new Error(context.readFailed);
        if (large || refresh || localText !== null || context.hasVerifiedSessionHistory() || context.exceedsBudget(text)) {
          loaded = openReader({ id, text, source: source.item, row: preview, isOwned });
          const latestRow = findRow();
          if (loaded && latestRow && latestRow !== preview && latestRow.source === 'stream') receiveLive(preview, latestRow);
        } else {
          const previewIndex = () => state.timeline.findIndex(row => row.id === id && row.contentPreview === true);
          loaded = await restore({ id, sessionId, preview, generation, isCurrent, previewIndex, source });
        }
        return loaded;
      } catch (error) {
        if (isCurrent() && !handleReadAccessError(error, sessionId, context.isShared())) {
          operation.error = navigator.onLine === false ? context.offline : context.readFailed;
        }
        return false;
      } finally {
        if (activeRead === operation) {
          operation.controller = null;
          if (loaded || !isOwned()) activeRead = null;
          if (isOwned()) updateReadFeedback(id);
        }
      }
    }

    let active = null;
    const { escapeHtml } = context;
    const t = key => (state.language === 'zh-CN' ? chinese[key] : '') || context.t(key);
    const label = key => escapeHtml(t(key));
    const button = (action, key, visible = key) => `<button type="button" class="ghost compact-button" data-action="${action}"${visible !== key ? ` aria-label="${label(key)}"` : ''}>${label(visible)}</button>`;
    function createReader(id, isOwned) {
      const root = document.createElement('section');
      root.className = 'long-message-reader';
      root.setAttribute('aria-label', t('Message source'));
      root.innerHTML = `
        <div class="long-message-toolbar">
          <span>${label('Message source')} <span data-message-streaming hidden>· ${label('Output in progress')}</span></span>
          <div class="long-message-actions">
            ${button('load', 'Load current full message')}
            ${button('copy', 'Copy full message', 'Copy full text')}
            ${button('download', 'Download full message', 'Download')}
            ${button('latest', 'Jump to latest')}
          </div>
          ${button('close', 'Collapse message', 'Collapse')}
        </div>
        <div class="long-message-feedback" role="status" hidden></div>
        <div class="long-message-recovery" hidden>${button('copy-part', 'Copy visible text')}</div>
        <div class="long-message-page" tabindex="0" role="region" aria-label="${label('Message source')}">
          <div data-message-spacer="before" aria-hidden="true"></div>
          <div data-message-window></div>
          <div data-message-spacer="after" aria-hidden="true"></div>
        </div>`;
      const controls = Object.fromEntries([...root.querySelectorAll('[data-action]')].map(node => [node.dataset.action, node]));
      const reader = {
        id, isOwned, root, controls, page: root.querySelector('.long-message-page'), feedback: root.querySelector('[role="status"]'),
        content: root.querySelector('[data-message-window]'), before: root.querySelector('[data-message-spacer="before"]'),
        after: root.querySelector('[data-message-spacer="after"]'), extent: 0, scrollFrame: null,
        recovery: root.querySelector('.long-message-recovery'), liveLabel: root.querySelector('[data-message-streaming]'), frame: null, index: 0,
        download: null, loadPending: false, followTail: false,
      };
      root.addEventListener('click', event => {
        const action = event.target.closest?.('[data-action]')?.dataset.action;
        if (action) void act(reader, action);
      });
      reader.page.addEventListener('scroll', () => {
        if (reader.page.scrollTop === reader.programScrollTop) return;
        reader.programScrollTop = null;
        if (reader.scrollFrame !== null) return;
        reader.scrollFrame = requestAnimationFrame(() => {
          reader.scrollFrame = null;
          if (!isCurrentReader(reader)) return;
          const top = reader.page.scrollTop;
          reader.followTail = top + reader.page.clientHeight >= reader.page.scrollHeight - 24;
          const nodes = [...reader.content.children];
          const visible = nodes.find(node => node.offsetTop + node.offsetHeight > top);
          const index = visible && visible.offsetTop <= top + reader.page.clientHeight
            ? Number(visible.dataset.sourceIndex) : Math.floor(top / reader.extent);
          if (index !== reader.index) drawWindow(reader, index);
          reader.controls.latest.hidden = reader.followTail || !reader.streaming;
        });
      }, { passive: true });
      return reader;
    }

    function isCurrentReader(reader) {
      return active === reader && reader.isOwned();
    }

    function setFeedback(reader, key = '', clipboardFailed = false) {
      reader.feedback.textContent = key ? t(key) : '';
      reader.feedback.hidden = !key;
      reader.recovery.hidden = !clipboardFailed;
    }

    // Scroll a continuous source with at most three 8 Ki-unit text nodes.
    // Spacers are estimates; keep the currently visible source node anchored
    // when exchanging the window. No per-message page/height cache is retained.
    function drawWindow(reader, requested, resetScroll = false, following = false) {
      const count = pageCount(reader.text.length);
      const index = Math.max(0, Math.min(count - 1, requested));
      const anchor = [...reader.content.children].find(node => node.offsetTop + node.offsetHeight > reader.page.scrollTop);
      const anchorIndex = anchor?.dataset.sourceIndex;
      const offset = anchor ? reader.page.scrollTop - anchor.offsetTop : 0;
      const start = Math.max(0, index - 1), end = Math.min(count, index + 2);
      const existing = new Map([...reader.content.children].map(node => [Number(node.dataset.sourceIndex), node]));
      const nodes = [];
      for (let at = start; at < end; at++) {
        const node = existing.get(at) || document.createElement('pre');
        node.dataset.sourceIndex = String(at);
        const text = readPage(reader.text, at).text;
        if (node.textContent !== text) node.textContent = text;
        nodes.push(node);
      }
      for (const [at, node] of existing) if (at < start || at >= end) node.remove();
      nodes.forEach((node, at) => {
        if (reader.content.children[at] !== node) reader.content.insertBefore(node, reader.content.children[at] || null);
      });
      // Keep synthetic scroll geometry within browser layout limits as well.
      reader.extent ||= Math.max(reader.page.clientHeight, reader.content.offsetHeight / nodes.length, 1);
      reader.extent = Math.min(reader.extent, 4_000_000 / count);
      reader.before.style.height = `${start * reader.extent}px`;
      reader.after.style.height = `${(count - end) * reader.extent}px`;
      reader.index = index;
      const retained = nodes.find(node => node.dataset.sourceIndex === anchorIndex);
      if (following) reader.page.scrollTop = reader.page.scrollHeight;
      else if (resetScroll) reader.page.scrollTop = nodes.find(node => Number(node.dataset.sourceIndex) === index).offsetTop;
      else if (retained) reader.page.scrollTop = retained.offsetTop + offset;
      else reader.page.scrollTop = nodes.find(node => Number(node.dataset.sourceIndex) === index).offsetTop;
      reader.programScrollTop = reader.page.scrollTop;
    }

    function drawReader(reader, { showPage = false, resetScroll = false } = {}) {
      const count = pageCount(reader.text.length);
      const following = reader.streaming && reader.followTail;
      reader.index = following ? count - 1 : Math.max(0, Math.min(count - 1, reader.index));
      if (showPage || following) {
        drawWindow(reader, reader.index, resetScroll, following);
      }
      reader.controls.latest.hidden = following || !reader.streaming;
      reader.liveLabel.hidden = !reader.streaming;
      reader.controls.load.hidden = reader.exact;
      reader.controls.load.disabled = reader.loadPending;
      reader.controls.copy.disabled = reader.controls.download.disabled = !reader.exact;
    }

    function attachReader() {
      if (!active) return false;
      const host = context.timelineMessageNode(active.id)?.querySelector('[data-message-reader]');
      if (!isCurrentReader(active) || !host) { dispose(); return false; }
      if (active.root.parentNode !== host) {
        const summary = host.querySelector('[data-message-summary]');
        if (summary) summary.hidden = true;
        host.appendChild(active.root);
      }
      return true;
    }

    function openReader({ id, text, source, row, isOwned }) {
      if (!isOwned()) return false;
      const refreshed = active?.id === id && isCurrentReader(active);
      if (!refreshed) {
        dispose();
        active = createReader(id, isOwned);
        active.followTail = row.streaming === true;
      }
      const viewport = { ...context.captureTimelineViewport(), shouldFollowLatest: false };
      const reader = active;
      reader.text = text;
      reader.lastRow = row;
      reader.version = source?.timeline?.version;
      reader.streaming = row.streaming === true && source?.lifecycle !== 'completed';
      reader.exact = true;
      if (!attachReader()) return false;
      context.readerChanged(id);
      setFeedback(reader);
      drawReader(reader, { showPage: true, resetScroll: !refreshed });
      if (!refreshed) reader.page.focus({ preventScroll: true });
      context.restoreTimelineViewport(viewport);
      return true;
    }

    function receiveLive(previous, row, delta) {
      const reader = active;
      if (!reader || reader.id !== row.id) return;
      if (!isCurrentReader(reader)) { dispose(); return; }
      const version = row.timeline?.version;
      if (Number.isFinite(version) && Number.isFinite(reader.version) && version <= reader.version) return;
      reader.version = version;
      reader.becameIncomplete ||= reader.exact;
      reader.exact = false;
      reader.streaming = row.streaming === true;
      if (reader.streaming) {
        reader.text = row.text;
      }
      reader.lastRow = row;
      if (reader.frame === null) reader.frame = requestAnimationFrame(() => {
        reader.frame = null;
        if (!isCurrentReader(reader)) return;
        if (reader.becameIncomplete && !reader.exact) setFeedback(reader, 'Load the current message to copy or download it.');
        reader.becameIncomplete = false;
        drawReader(reader);
      });
    }

    function releaseDownload(reader) {
      if (reader.download) {
        clearTimeout(reader.download.timer);
        URL.revokeObjectURL(reader.download.url);
        reader.download = null;
      }
    }

    function downloadFullMessage(reader) {
      releaseDownload(reader);
      const url = URL.createObjectURL(new Blob([reader.text], { type: 'text/markdown;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'message.md';
      reader.download = { url, timer: setTimeout(() => releaseDownload(reader), 1000) };
      reader.root.appendChild(link);
      try { link.click(); } finally { link.remove(); }
    }

    async function copy(reader, part = false) {
      const text = part ? reader.page.textContent : reader.text;
      try {
        await navigator.clipboard.writeText(text);
        if (isCurrentReader(reader)) setFeedback(reader, part ? 'Copied visible text' : 'Copied full message');
      } catch {
        if (!isCurrentReader(reader)) return;
        if (part) {
          reader.page.focus({ preventScroll: true });
          document.getSelection()?.selectAllChildren(reader.page);
          setFeedback(reader, 'Visible text is selected. Use your device’s copy action.', true);
        } else {
          setFeedback(reader, 'Clipboard unavailable. Download the full message or copy visible text.', true);
        }
      }
    }

    async function act(reader, action) {
      if (!isCurrentReader(reader)) {
        if (active === reader) dispose();
        return;
      }
      if (action === 'close') {
        const viewport = { ...context.captureTimelineViewport(), shouldFollowLatest: false };
        const trigger = reader.root.parentNode?.querySelector('[data-load-full-message]');
        if (activeRead?.id === reader.id) cancelRead();
        dispose();
        updateReadFeedback(reader.id);
        trigger?.focus({ preventScroll: true });
        context.restoreTimelineViewport(viewport);
      } else if (action === 'latest') {
        reader.followTail = true;
        reader.index = pageCount(reader.text.length) - 1;
        drawReader(reader, { showPage: true, resetScroll: true });
      } else if (action === 'load' && !reader.loadPending) {
        reader.loadPending = true;
        drawReader(reader);
        setFeedback(reader, 'Loading full message…');
        const loaded = await load(reader.id, { refresh: true });
        if (!isCurrentReader(reader)) return;
        reader.loadPending = false;
        drawReader(reader);
        if (!loaded) setFeedback(reader, navigator.onLine === false ? 'Full message unavailable offline.' : context.readFailed);
      } else if (action === 'copy-part' || action === 'copy' && reader.exact) {
        await copy(reader, action === 'copy-part');
      } else if (action === 'download' && reader.exact) {
        try {
          downloadFullMessage(reader);
          setFeedback(reader, 'Download started');
        } catch { setFeedback(reader, 'Could not download the message. Try again.'); }
      }
    }

    function dispose() {
      const reader = active;
      if (!reader) return;
      active = null;
      context.readerChanged('');
      if (reader.frame !== null) cancelAnimationFrame(reader.frame);
      if (reader.scrollFrame !== null) cancelAnimationFrame(reader.scrollFrame);
      releaseDownload(reader);
      const summary = reader.root.parentNode?.querySelector('[data-message-summary]');
      if (summary) summary.hidden = false;
      reader.root.remove();
      reader.text = '';
      reader.lastRow = null;
    }

    function disposeAll() {
      cancelRead();
      dispose();
    }

    function sync() {
      if (activeRead) {
        const { id, owner, scope } = activeRead;
        if (owner !== context.owner() || scope !== context.scope()) cancelRead();
        if (owner === context.owner()) updateReadFeedback(id);
      }
      attachReader();
    }

    function exactText(item) {
      return active?.exact && active.lastRow === item && isCurrentReader(active) ? active.text : '';
    }

    return { read, readSource, load, receiveLive, sync, disposeAll, exactText };
  }
  globalThis.CodexWebMessagePreview = { createRenderer, readPage, updateTail };
}());
