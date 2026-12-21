(function installCodexWebUi(globalObject) {
  const SESSION_LAYOUT_KEY = 'codexWebSessionLayout';
  const SESSION_LAYOUTS = Object.freeze(['current', 'console']);
  const DEFAULT_SESSION_LAYOUT = 'current';
  const iconPaths = Object.freeze({
    admin: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    archive: '<rect x="3" y="5" width="18" height="4" rx="1"/><path d="M5 9v10h14V9M9 13h6"/>',
    arrowLeft: '<path d="m15 18-6-6 6-6"/>',
    arrowUp: '<path d="M12 19V5m-7 7 7-7 7 7"/>',
    arrowDown: '<path d="M12 5v14m-7-7 7 7 7-7"/>',
    attachment: '<path d="m21.4 11.6-8.9 8.9a6 6 0 0 1-8.5-8.5l9.6-9.6a4 4 0 0 1 5.7 5.7l-9.6 9.6a2 2 0 0 1-2.8-2.8l8.9-8.9"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    download: '<path d="M12 3v12m0 0 5-5m-5 5-5-5M5 21h14"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h6"/>',
    folder: '<path d="M3 6h7l2 2h9v11H3Z"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    more: '<circle cx="5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1" fill="currentColor" stroke="none"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    refresh: '<path d="M20 7v5h-5"/><path d="M4 17v-5h5"/><path d="M6.1 9a7 7 0 0 1 11.7-2.5L20 12M4 12l2.2 5.5A7 7 0 0 0 18 15"/>',
    report: '<path d="M5 3h14v18H5Z"/><path d="M9 7h6M9 11h6M9 15h4"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    send: '<path d="m3 3 3.75 9L3 21l18-9L3 3Z"/><path d="M6.75 12H21"/>',
    sessions: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h6"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/>',
    star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9Z"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c.8-5 3.5-7 8-7s7.2 2 8 7"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 20c.6-4 2.6-6 6-6s5.4 2 6 6M16 5a3 3 0 0 1 0 6m0 3c3 0 4.5 2 5 6"/>',
    x: '<path d="m6 6 12 12M18 6 6 18"/>',
  });

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/gu, '&amp;')
      .replace(/</gu, '&lt;')
      .replace(/>/gu, '&gt;')
      .replace(/"/gu, '&quot;')
      .replace(/'/gu, '&#39;');
  }

  function icon(name, { className = 'ui-icon', label = '' } = {}) {
    const path = iconPaths[name] || iconPaths.file;
    const accessibility = label
      ? `role="img" aria-label="${escapeHtml(label)}"`
      : 'aria-hidden="true" focusable="false"';
    return `<svg class="${escapeHtml(className)}" viewBox="0 0 24 24" ${accessibility} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  }

  function closeButton(id, { label = 'Close', initialFocus = true } = {}) {
    return `<button class="ghost icon-button panel-close" type="button" id="${escapeHtml(id)}" aria-label="${escapeHtml(label)}"${initialFocus ? ' data-initial-focus' : ''}>${icon('x', { className: 'button-icon' })}</button>`;
  }

  function segmentedControl({ className = '', items = [] } = {}) {
    return `
      <div class="segmented-control${className ? ` ${escapeHtml(className)}` : ''}" role="group">
        ${items.map((item) => `
          <button type="button" data-sort-mode="${escapeHtml(item.value)}" aria-pressed="${String(item.pressed === true)}"${item.ariaLabel ? ` aria-label="${escapeHtml(item.ariaLabel)}"` : ''}${item.title ? ` title="${escapeHtml(item.title)}"` : ''}>
            ${item.icon ? icon(item.icon, { className: 'segmented-icon' }) : ''}
            ${item.label ? `<span>${escapeHtml(item.label)}</span>` : ''}
          </button>
        `).join('')}
      </div>
    `;
  }

  function renderJumpLatest(hidden, label) {
    return `<button class="ghost timeline-jump-latest" id="timeline-jump-latest" type="button" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}"${hidden ? ' hidden' : ''}>${icon('arrowDown', { className: 'button-icon' })}</button>`;
  }

  function hideTooltip(tooltip = globalObject.document?.querySelector('#global-tooltip')) {
    tooltip?.classList.remove('is-visible');
    tooltip?.setAttribute('aria-hidden', 'true');
  }

  function bindSidebarTooltips(sidebar, tooltip, signal) {
    hideTooltip(tooltip);
    if (!sidebar || !tooltip || !signal) {
      return;
    }
    const show = ({ currentTarget: item }) => {
      const label = item.dataset.tooltip?.trim();
      if (!label || sidebar.classList.contains('expanded')) {
        return;
      }
      const itemRect = item.getBoundingClientRect();
      tooltip.textContent = label;
      tooltip.classList.add('is-visible');
      tooltip.setAttribute('aria-hidden', 'false');
      const tooltipRect = tooltip.getBoundingClientRect();
      const right = Math.max(itemRect.right, sidebar.getBoundingClientRect().right) + 12;
      tooltip.style.left = `${Math.round(right + tooltipRect.width <= globalObject.innerWidth - 8
        ? right
        : Math.max(8, itemRect.left - tooltipRect.width - 12))}px`;
      tooltip.style.top = `${Math.round(Math.min(
        globalObject.innerHeight - tooltipRect.height - 8,
        Math.max(8, itemRect.top + ((itemRect.height - tooltipRect.height) / 2)),
      ))}px`;
    };
    const listenerOptions = { signal };
    for (const item of sidebar.querySelectorAll('[data-tooltip]')) {
      item.addEventListener('mouseenter', show, listenerOptions);
      item.addEventListener('mouseleave', () => hideTooltip(tooltip), listenerOptions);
      item.addEventListener('focus', show, listenerOptions);
      item.addEventListener('blur', () => hideTooltip(tooltip), listenerOptions);
    }
    sidebar.querySelector('.project-rail-list')?.addEventListener(
      'scroll',
      () => hideTooltip(tooltip),
      { signal, passive: true },
    );
    globalObject.addEventListener('resize', () => hideTooltip(tooltip), { signal, passive: true });
  }

  function readStoredBoolean(key) {
    try {
      const value = globalObject.localStorage.getItem(key);
      return value === null ? null : value === 'true';
    } catch (_error) { return null; }
  }

  function storeBoolean(key, value) {
    try {
      globalObject.localStorage.setItem(key, String(Boolean(value)));
    } catch (_error) {
      // The UI state still applies for this page when browser storage is unavailable.
    }
  }

  function normalizeSessionLayout(layout) {
    return SESSION_LAYOUTS.includes(layout) ? layout : DEFAULT_SESSION_LAYOUT;
  }

  function readSessionLayout() {
    try {
      return normalizeSessionLayout(globalObject.localStorage.getItem(SESSION_LAYOUT_KEY));
    } catch (_error) {
      return DEFAULT_SESSION_LAYOUT;
    }
  }

  function applySessionLayout(state, layout, options = {}) {
    const nextLayout = normalizeSessionLayout(layout);
    state.sessionLayout = nextLayout;
    globalObject.document.documentElement.dataset.sessionLayout = nextLayout;
    if (options.persist !== false) {
      globalObject.localStorage.setItem(SESSION_LAYOUT_KEY, nextLayout);
    }
    return nextLayout;
  }

  function renderConsoleSessionIntro({ ariaLabel, siteTitle, sessionLabel, modelLabel, modelStatus, directoryLabel, location } = {}) {
    return `
    <section class="console-session-intro" aria-label="${escapeHtml(ariaLabel)}">
      <div class="console-session-intro-heading">
        <span class="console-session-prompt" aria-hidden="true">&rsaquo;_</span>
        <strong data-i18n-skip>${escapeHtml(siteTitle)}</strong>
        <span>${escapeHtml(sessionLabel)}</span>
      </div>
      <dl class="console-session-meta">
        <div><dt>${escapeHtml(modelLabel)}:</dt><dd data-i18n-skip>${escapeHtml(modelStatus)}</dd></div>
        <div><dt>${escapeHtml(directoryLabel)}:</dt><dd data-i18n-skip title="${escapeHtml(location)}">${escapeHtml(location)}</dd></div>
      </dl>
    </section>
    `;
  }

  function renderConsoleComposerStatus({ tone, content, modelStatus, location, detail = '' } = {}) {
    return `
      <div class="composer-status console-composer-status" data-tone="${escapeHtml(tone)}"${detail ? ` title="${escapeHtml(detail)}"` : ''} role="status" aria-live="polite" aria-atomic="true">
        <span class="console-status-model" data-i18n-skip>${escapeHtml(modelStatus)}</span>
        <span class="console-status-separator" aria-hidden="true">·</span>
        ${content || ''}
        <span class="console-status-path" data-i18n-skip title="${escapeHtml(location)}">${escapeHtml(location)}</span>
      </div>
    `;
  }

  function positionPopover(node, trigger, above = false) {
    if (!trigger.getBoundingClientRect) return;
    const rect = trigger.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    const height = window.innerHeight;
    node.style.left = `${Math.max(8, Math.min(rect.left, width - node.offsetWidth - 8))}px`;
    node.style.top = `${Math.max(8, Math.min(above ? rect.top - node.offsetHeight - 8 : rect.bottom + 6, height - node.offsetHeight - 8))}px`;
  }

  // One transient menu and one abortable listener scope; no retained card nodes.
  function createPopoverController() {
    let active = null;
    function close(restore = false) {
      if (!active) return;
      const { node, trigger, controller } = active;
      active = null;
      controller.abort();
      node.remove();
      trigger.setAttribute('aria-expanded', 'false');
      if (restore && trigger.isConnected) trigger.focus();
    }
    function open(trigger, html, above = false) {
      const same = active?.trigger === trigger;
      close();
      if (same) return;
      const node = document.createElement('div');
      node.className = 'session-card-popover';
      node.setAttribute('role', 'menu');
      node.setAttribute('aria-label', trigger.getAttribute('aria-label') || '');
      node.innerHTML = html;
      document.body.appendChild(node);
      const controller = new AbortController();
      active = { node, trigger, controller };
      const options = { signal: controller.signal };
      trigger.setAttribute('aria-expanded', 'true');
      positionPopover(node, trigger, above);
      const items = () => [...node.querySelectorAll('button:not(:disabled)')];
      items()[0]?.focus();
      document.addEventListener('click', event => {
        if (!node.contains(event.target) && !trigger.contains(event.target)) close();
      }, options);
      document.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(true); }
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const list = items(), index = list.indexOf(document.activeElement);
          list[event.key === 'Home' ? 0 : event.key === 'End' ? list.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
        }
      }, { ...options, capture: true });
      document.addEventListener('focusin', event => { if (!node.contains(event.target) && event.target !== trigger) close(); }, options);
      document.addEventListener('scroll', event => { if (!node.contains(event.target)) close(); }, { ...options, capture: true });
      window.addEventListener('resize', () => close(), options);
      return node;
    }
    return Object.freeze({ open, close });
  }

  function createComposerRenderer(context) {
    const state = () => context.getState();
    const t = (...args) => context.translate(...args);
    const label = value => escapeHtml(t(value));
    const disabled = (value) => value ? ' disabled' : '';
    let refreshUntil = 0;
    function animateRefresh() {
      refreshUntil = Date.now() + 550;
      const button = context.document.querySelector('#composer-refresh-button');
      if (!button) return;
      button.classList.remove('is-spinning');
      void button.offsetWidth;
      button.classList.add('is-spinning');
    }

    function attachmentStatusLabel(attachment) {
      const status = String(attachment?.status || 'ready');
      if (status === 'uploading') {
        return 'Uploading';
      }
      if (status === 'failed') {
        return 'Failed';
      }
      const storage = String(attachment?.uploaded?.storage || '').trim();
      return storage === 'state' ? 'Saved' : 'Ready';
    }

    function renderAttachmentTray() {
      const attachments = Array.isArray(state().composerAttachments) ? state().composerAttachments : [];
      if (!attachments.length) {
        return '';
      }
      return `
              <div class="attachment-tray" aria-label="${label('Attachments')}" data-i18n-skip>
                ${attachments.map(renderAttachmentChip).join('')}
              </div>
      `;
    }

    function renderAttachmentChip(attachment) {
      const status = String(attachment?.status || 'ready');
      const fileName = String(attachment?.fileName || attachment?.uploaded?.fileName || 'upload');
      const sizeLabel = context.formatAttachmentSize(attachment?.sizeBytes || attachment?.uploaded?.sizeBytes || 0);
      const statusLabel = attachmentStatusLabel(attachment);
      const statusClass = status === 'failed' ? ' is-failed' : status === 'uploading' ? ' is-uploading' : '';
      const localPath = String(attachment?.uploaded?.localPath || '').trim();
      return `
                <div class="attachment-chip${statusClass}" data-attachment-id="${escapeHtml(attachment.id || '')}">
                  <button class="attachment-main attachment-open" type="button"${localPath && status === 'ready' ? ` data-session-file-path="${escapeHtml(localPath)}"` : ' disabled'}>
                    <span class="attachment-name" data-i18n-skip>${escapeHtml(fileName)}</span>
                    <span class="attachment-meta">${escapeHtml(sizeLabel)}</span>
                  </button>
                  <span class="attachment-status"${attachment.error ? ` title="${escapeHtml(attachment.error)}"` : ''}>${escapeHtml(t(statusLabel))}${status === 'uploading' ? ` ${attachment.progress || 0}%` : ''}</span>
                  ${status === 'failed' ? `<button class="ghost attachment-retry" type="button" data-attachment-retry-id="${escapeHtml(attachment.id)}">${label('Retry')}</button>` : ''}
                  <button class="ghost attachment-remove" type="button" data-attachment-remove-id="${escapeHtml(attachment.id || '')}" aria-label="${escapeHtml(t('Remove {fileName}', { fileName }))}">${icon('x', { className: 'button-icon' })}</button>
                </div>
      `;
    }

    function settingsPrefix() { return context.canConfigureNewSessionDraft() ? 'new-session' : 'composer'; }

    function renderSettingsButton({ compact = false } = {}) {
      const id = context.canConfigureNewSessionDraft() ? 'new-session-settings-button' : 'composer-model-button';
      if (compact) {
        return `<button class="ghost icon-button compact-refresh new-session-settings-button is-compact" type="button" id="${id}" aria-label="${label('Model and thinking effort')}" title="${label('Model and thinking effort')}" aria-haspopup="dialog" aria-expanded="${String(state().newSessionSettingsOpen)}">${icon('settings', { className: 'button-icon' })}<span class="visually-hidden">${label('Model and thinking effort')}</span></button>`;
      }
      return `<button class="ghost composer-model-pill" type="button" id="${id}" aria-label="${label('Model and thinking effort')}" title="${label('Model and thinking effort')}" aria-haspopup="dialog" aria-expanded="${String(state().newSessionSettingsOpen)}"><span data-i18n-skip>${escapeHtml(context.configuredSessionModelStatus())}</span>${icon('chevronDown', { className: 'button-icon' })}</button>`;
    }

    function renderSettingsPopover() {
      const current = state();
      if (!current.newSessionSettingsOpen) return '';
      const prefix = settingsPrefix();
      return `<div class="new-session-settings-popover" role="dialog" aria-label="${label('Model and thinking effort')}">
        <div class="control-group"><label for="${prefix}-model-select">Model</label>
          <select id="${prefix}-model-select" data-i18n-skip>${context.renderModelOptions(current.model)}</select></div>
        <div class="control-group"><label for="${prefix}-reasoning-select">Thinking effort</label>
          <select id="${prefix}-reasoning-select" data-i18n-skip>${context.renderReasoningOptions(current.reasoningEffort, current.model)}</select></div>
        ${context.renderSettingsFeedback()}
      </div>`;
    }

    function renderLeadingControls({ desktop = true } = {}) {
      const current = state();
      const expandButton = desktop || context.isDesktopLayout() ? '' : `<button class="ghost icon-button composer-expand-button${current.composerExpanded ? ' is-expanded' : ''}" type="button" id="composer-expand-button" aria-label="${current.composerExpanded ? 'Collapse message editor' : 'Expand message editor'}" aria-expanded="${String(current.composerExpanded)}"${current.composerCanExpand || current.composerExpanded ? '' : ' hidden'}>${icon('chevronDown', { className: 'button-icon' })}</button>`;
      const attachButton = current.composerExpanded ? '' : `<button class="ghost icon-button attach-button" type="button" id="attach-button" aria-label="Attach files" title="Attach files"${disabled(current.submissionSending || context.hasUploadingComposerAttachments())}>${icon('plus', { className: 'button-icon' })}</button>`;
      return `<div class="composer-leading-controls">${expandButton}${attachButton}${desktop ? renderSettingsButton() : ''}</div>`;
    }

    function renderTrailingControls({ desktop = true, includeNewSessionSettings = false } = {}) {
      const current = state();
      const send = `<button class="primary icon-button compact-send${!current.pendingTurn && !current.prompt.trim() ? ' is-empty' : ''}" type="submit" id="send-button" aria-label="Send" title="Send"${disabled(current.submissionSending || context.hasUploadingComposerAttachments())}>${icon('arrowUp', { className: 'button-icon' })}<span class="visually-hidden">Send</span></button>`;
      if (!desktop) {
        const settingsButton = includeNewSessionSettings && context.canConfigureNewSessionDraft() ? renderSettingsButton({ compact: true }) : '';
        return `<div class="composer-trailing-controls${settingsButton ? ' has-new-session-settings' : ''}">${settingsButton}${send}</div>`;
      }
      return `<div class="composer-trailing-controls"><button class="ghost icon-button compact-refresh${Date.now() < refreshUntil ? ' is-spinning' : ''}" type="button" id="composer-refresh-button" aria-label="Refresh session" title="Refresh session">${icon('refresh', { className: 'button-icon' })}</button>${send}</div>`;
    }

    function renderMessageEditor({ desktop = true } = {}) {
      const current = state();
      const textarea = `<textarea id="prompt-input" name="prompt" rows="1" placeholder="Message">${escapeHtml(current.prompt)}</textarea>`;
      if (!desktop) return `<div class="message-editor-shell ${context.composerStateClassName()}">${textarea}</div>`;
      return `<div class="message-editor-shell ${context.composerStateClassName()}">${textarea}<div class="composer-toolbar">${renderLeadingControls({ desktop: true })}${renderTrailingControls({ desktop: true })}</div></div>`;
    }

    function toggleSettings() {
      const current = state();
      const opening = !current.newSessionSettingsOpen;
      if (opening) context.rememberFocusReturn(context.document.activeElement);
      else context.requestFocusRestore();
      current.settingsOpen = false;
      current.newSessionSettingsOpen = opening;
      context.render();
      if (opening) context.document.querySelector(`#${settingsPrefix()}-model-select`)?.focus?.();
    }

    function bindSettings() {
      const button = context.document.querySelector('#new-session-settings-button') || context.document.querySelector('#composer-model-button');
      if (button) context.listenRendered(button, 'click', toggleSettings);
      const popover = context.document.querySelector('.new-session-settings-popover');
      if (popover && button) positionPopover(popover, button, true);
      const prefix = settingsPrefix();
      const model = context.document.querySelector(`#${prefix}-model-select`);
      const reasoning = context.document.querySelector(`#${prefix}-reasoning-select`);
      if (model) context.listenRendered(model, 'change', event => {
        context.changeModel(event.target.value);
        context.document.querySelector(`#${prefix}-reasoning-select`)?.focus?.();
      });
      if (reasoning) context.listenRendered(reasoning, 'change', event => context.changeReasoning(event.target.value));
    }

    function handleSettingsOutsideClick(event) {
      const inside = '#new-session-settings-button, #composer-model-button, .new-session-settings-popover';
      if (!state().newSessionSettingsOpen || event?.target?.closest?.(inside) || event.composedPath?.().some(node => node.matches?.(inside))) return;
      context.requestFocusRestore();
      state().newSessionSettingsOpen = false;
      context.render();
    }

    function preservePromptFocus(event) {
      const prompt = context.document.querySelector('#prompt-input');
      if (prompt && context.document.activeElement === prompt) event.preventDefault();
    }

    return Object.freeze({
      animateRefresh,
      renderAttachmentTray,
      bindSettings,
      handleSettingsOutsideClick,
      preservePromptFocus,
      renderLeadingControls,
      renderMessageEditor,
      renderSettingsPopover,
      renderTrailingControls,
    });
  }

  function createReplyActions(context) {
    const { state, t, owner, version, timelineMessageNode, isFinalAssistantTimelineItem, readerText } = context;
    const feature = globalObject.CodexWebLazyFeature.createFeature({
      globalName: 'CodexWebReplyActions', path: '/reply-actions.js' + version,
      stylesheet: '/reply-actions.css' + version, context, getOwner: owner,
    });
    let active;
    // Use the bounded display window. An older page, an unfinished turn
    // or a later user message must never promote a historical answer.
    return rendered => {
      const item = rendered && !state.pendingTurn && !state.currentSession?.timelineHasNewer && state.timelineWindowEnd == null
        && rendered.presentation.items.findLast(row => row.role === 'user' || row.role === 'assistant');
      const text = item?.role === 'assistant' && !item.streaming && !item.severity
        && (!item.lifecycle || item.lifecycle === 'completed')
        && (isFinalAssistantTimelineItem(item) || (!item.phase && (!item.meta || item.meta === 'history')))
        && readerText(item);
      if (active) {
        if (text && active.current() && active.text === text && active.item === item && active.language === state.language) return;
        active.dispose?.();
        active.slot.remove();
        active = null;
      }
      if (!text) return;
      const row = timelineMessageNode(item.id);
      if (!row?.after) return;
      const slot = document.createElement('div');
      slot.id = 'reply-actions';
      row.after(slot);
      const key = owner();
      const current = () => slot.isConnected && slot.previousElementSibling === row && key === owner();
      const entry = { slot, text, item, current, language: state.language };
      active = entry;
      async function load() {
        slot.replaceChildren();
        try {
          const view = await feature.ensure();
          if (current()) entry.dispose = view.mount(slot, text, current);
        } catch {
          if (!current()) return;
          const retry = document.createElement('button');
          retry.textContent = t('Retry');
          retry.title = t('Could not load this view. Try again.');
          retry.onclick = load;
          slot.append(retry);
        }
      }
      void load();
    };
  }

  globalObject.CodexWebUi = Object.freeze({
    createReplyActions,
    createPopoverController,
    DEFAULT_SESSION_LAYOUT,
    applySessionLayout,
    bindSidebarTooltips,
    createComposerRenderer,
    closeButton,
    hideTooltip,
    icon,
    readStoredBoolean,
    readSessionLayout,
    renderConsoleComposerStatus,
    renderConsoleSessionIntro,
    renderJumpLatest,
    normalizeSessionLayout,
    segmentedControl,
    storeBoolean,
  });
})(globalThis);
