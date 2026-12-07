// Keep conversation settings saves available independently of the website settings page.
(function install(scope) {
  function createSessionSettingsSaver(context) {
    const pending = new Map();
    let feedback = null, feedbackTimer;
    const authenticated = input => input.identity === context.current().identity;
    const current = input => authenticated(input) && input.owner === context.current().owner;
    function show(input, phase) {
      if (!current(input)) return;
      clearTimeout(feedbackTimer);
      feedback = { input, phase };
      if (phase === 'saved') feedbackTimer = setTimeout(() => {
        feedback = null;
        if (current(input)) context.render();
      }, 3000);
      context.render();
    }
    async function run(entry) {
      let result = null;
      while (entry.next && authenticated(entry.next)) {
        const input = entry.next;
        entry.next = null;
        try {
          const payload = await context.apiFetch(`/api/sessions/${encodeURIComponent(input.sessionId)}/settings`, {
            method: 'PATCH', body: input.settings, timeoutMs: 30000, trackConnection: false,
          });
          if (!authenticated(input)) return null;
          if (payload?.session?.id !== input.sessionId) throw new Error('Invalid settings response');
          if (!entry.next && current(input)) {
            context.upsertSession(payload.session);
            show(input, 'saved');
          }
          result = payload.session;
        } catch (error) {
          // A failed/uncertain write never automatically retries, including a
          // newer edit queued behind it. Keep that latest intent for explicit retry.
          const latest = entry.next || input;
          entry.next = null;
          if (current(latest)) {
            if (current(input) && error?.status === 401) context.onAuthError(error);
            else if (!current(input) || !context.onMissing(error, input.sessionId)) show(latest, 'failed');
          }
          return null;
        }
      }
      return result;
    }
    function save(settings) {
      const input = { ...context.current(), settings };
      if (!input.sessionId) return Promise.resolve(null);
      const key = `${input.identity}:${input.sessionId}`;
      const existing = pending.get(key);
      if (existing) {
        existing.next = input;
        show(input, 'saving');
        return existing.task;
      }
      if (pending.size >= 32) { show(input, 'failed'); return Promise.resolve(null); }
      const entry = { next: input, task: null };
      pending.set(key, entry);
      show(input, 'saving');
      entry.task = run(entry).finally(() => { pending.delete(key); });
      return entry.task;
    }
    function renderFeedback() {
      if (!feedback || !current(feedback.input)) return '';
      const { t, escapeHtml } = context;
      const labels = { saving: 'Saving settings…', saved: 'Settings saved', failed: 'Settings were not saved. Retry.' };
      return `<div class="meta" role="status" aria-live="polite"${feedback.phase === 'saving' ? ' aria-busy="true"' : ''}>${escapeHtml(t(labels[feedback.phase]))}${feedback.phase === 'failed'
        ? `<button class="ghost compact-button" type="button" id="retry-session-settings">${escapeHtml(t('Retry'))}</button>` : ''}</div>`;
    }
    function bind() {
      context.listen(document.querySelector('#retry-session-settings'), 'click', () => {
        if (feedback?.phase === 'failed' && current(feedback.input)) void save(feedback.input.settings);
      });
    }
    return { save, renderFeedback, bind };
  }
  scope.CodexWebSettingsUI = { createSessionSettingsSaver };
}(globalThis));
