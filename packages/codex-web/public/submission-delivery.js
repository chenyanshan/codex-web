(function initializeSubmissionDelivery(globalScope) {
  function unknownOutcome(error) {
    if (typeof error?.payload?.outcomeUnknown === 'boolean') return error.payload.outcomeUnknown;
    return !Number.isFinite(error?.status) || error.status === 408 || error.status >= 500;
  }

  function invalidAcknowledgement(message) {
    return Object.assign(new Error(message), { payload: { error: 'invalid_submission_acknowledgement', message, retryable: true, outcomeUnknown: true } });
  }

  function normalizeResponse(payload, entry) {
    const submission = payload?.submission;
    const result = payload?.result || payload;
    const commandResult = result?.type === 'command' ? result : null;
    const turnId = String(submission?.turnId || payload?.turnId || result?.turnId || '').trim();
    const legacyAccepted = !submission && Boolean(entry.sessionId && (turnId || commandResult));
    if (submission && submission.id !== entry.id) throw invalidAcknowledgement('Server acknowledgement did not match the saved message.');
    if (!submission && !legacyAccepted) throw invalidAcknowledgement('Server response did not acknowledge the saved message.');
    let status = legacyAccepted ? 'submitted' : submission.status;
    if (status === 'failed' && submission.error?.outcomeUnknown === true) status = 'outcome_unknown';
    if (!['queued', 'creating', 'starting', 'outcome_unknown', 'submitted', 'failed'].includes(status)) throw invalidAcknowledgement('Server returned an invalid submission status.');
    const sessionId = String(submission?.sessionId || payload?.session?.id || result?.session?.id || entry.sessionId || '').trim();
    if (status === 'submitted' && !sessionId) throw invalidAcknowledgement('Server acknowledgement did not include a session.');
    return { status, sessionId, turnId, clientMessageId: String(submission?.clientMessageId || ''),
      session: payload?.session || result?.session || null, commandResult,
      error: submission?.error?.message || '', errorCode: submission?.error?.code || '', retryable: submission?.error?.retryable !== false,
      manualRetryRequired: submission?.error?.manualRetryRequired === true };
  }

  function requestBody(entry) {
    return { submissionId: entry.id, text: entry.text, settings: entry.settings,
      ...(entry.sessionId ? {} : entry.projectId ? { projectId: entry.projectId } : { cwd: entry.cwd || null }),
      ...(entry.attachments.length ? { attachmentIds: entry.attachments.map(item => item.id), attachments: entry.attachments } : {}) };
  }

  function detachedEntries(entries, sessionId, owns) {
    return Array.from(entries).filter(entry => entry.detachedHistory && (entry.resolvedSessionId || entry.sessionId) === sessionId && owns(entry));
  }

  function restoreDetachedRows(rows, authority, entries, project) {
    if (!entries.length) return rows;
    const { stableIds } = globalThis.CodexWebTimelineReconciliation;
    const confirmed = new Set((authority || rows).filter(row => row?.meta !== 'pending').flatMap(stableIds));
    const pending = new Map();
    rows.forEach((row, index) => { if (row?.meta === 'pending' && row.submissionId) pending.set(row.submissionId, index); });
    let restored = rows;
    for (const entry of entries) {
      const receipt = entry.acceptedReceipt;
      const row = { ...project(entry), ...(receipt ? { deliveryLabel: 'Server received',
        ...(receipt.clientMessageId ? { clientMessageId: receipt.clientMessageId } : {}),
        ...(receipt.turnId ? { turnId: receipt.turnId } : {}),
      } : {}) };
      const index = pending.get(entry.id);
      if (stableIds(row).some(id => confirmed.has(id))) {
        if (index != null) {
          if (restored === rows) restored = rows.slice();
          restored[index] = null;
        }
        continue;
      }
      if (index != null && !rows[index].contentPreview && rows[index].deliveryLabel === row.deliveryLabel) continue;
      if (restored === rows) restored = rows.slice();
      if (index == null) restored.push(row);
      else restored[index] = row;
    }
    return restored === rows ? rows : restored.filter(Boolean);
  }

  function persistedReceipts(entries, timeline, history, project) {
    const accepted = entries.filter(entry => entry.status === 'submitted');
    if (!accepted.length) return [];
    const { stableIds } = globalThis.CodexWebTimelineReconciliation;
    const ids = new Set([...timeline, ...history].filter(row => row?.role === 'user' && row.meta !== 'pending').flatMap(stableIds));
    return accepted.filter(entry => ids.has(entry.acceptedReceipt?.clientMessageId)
      || stableIds(project(entry)).some(id => ids.has(id)));
  }

  function createController({ get, owns, save, request, controllers, generation, timeoutMs, retryDelay, schedule, changed, accepted, failed, reset, authError, storageError }) {
    const acceptedReceipts = new Map();
    async function deliver(id, { interactive = false, force = false } = {}) {
      const entry = get(id);
      if (!entry || !owns(entry) || entry.retryable === false || controllers.has(id)) return null;
      if (!force && entry.nextAttemptAt > Date.now()) { schedule(); return null; }
      const receipt = entry.acceptedReceipt || acceptedReceipts.get(id);
      const checking = Boolean(receipt) || entry.status === 'outcome_unknown';
      const owner = generation();
      const controller = new AbortController();
      controllers.set(id, controller);
      let sending = entry;
      try {
        sending = save({ ...entry, status: checking ? 'outcome_unknown' : 'sending', updatedAt: Date.now(),
          attempts: entry.attempts + (checking ? 0 : 1), confirmationAttempts: checking ? (entry.confirmationAttempts || 0) + 1 : 0,
          nextAttemptAt: 0, error: '' });
      } catch (error) {
        controllers.delete(id);
        storageError(error, { accepted: Boolean(receipt) });
        return null;
      }
      try {
        changed(sending, { interactive, checking });
        if (receipt) {
          const saved = save({ ...sending, acceptedReceipt: receipt, resolvedSessionId: receipt.sessionId, status: 'outcome_unknown' });
          const result = await accepted(saved, receipt, { submission: { id, ...receipt } }, { recovered: true });
          acceptedReceipts.delete(id);
          return result;
        }
        const payload = await request(checking ? `/api/session-submissions/${encodeURIComponent(id)}`
          : entry.sessionId ? `/api/sessions/${encodeURIComponent(entry.sessionId)}/turns` : '/api/session-submissions',
        { method: checking ? 'GET' : 'POST', ...(checking ? {} : { body: requestBody(sending),
          ...(entry.sessionId ? { headers: { 'X-Codex-Session-Response': 'summary' } } : {}) }), signal: controller.signal, timeoutMs });
        if (owner !== generation()) { reset(sending); return null; }
        if (!get(id)) return null;
        if (checking && !payload?.submission) throw invalidAcknowledgement('Server response did not acknowledge the saved message.');
        const result = normalizeResponse(payload, sending);
        if (result.status === 'submitted') {
          // Write the receipt before removing the pending submission. A crash or
          // quota error must never turn known acceptance into another POST.
          acceptedReceipts.set(id, result);
          if (acceptedReceipts.size > 50) acceptedReceipts.delete(acceptedReceipts.keys().next().value);
          sending = save({ ...sending, status: 'outcome_unknown', resolvedSessionId: result.sessionId, acceptedReceipt: result });
          const completed = await accepted(sending, result, payload, { recovered: checking });
          acceptedReceipts.delete(id);
          return completed;
        }
        if (result.status === 'failed') {
          const error = { payload: { error: result.errorCode, message: result.error || 'Request failed', retryable: result.retryable, outcomeUnknown: false, manualRetryRequired: checking || result.manualRetryRequired } };
          failed(sending, error);
        } else if (checking && payload.retryAllowed === true) {
          // Only explicit confirmation that execution never started permits POST.
          save({ ...sending, status: 'pending', nextAttemptAt: Date.now() + retryDelay(sending.attempts) });
          changed(get(id), { interactive: false, checking: false });
          schedule();
        } else {
          failed({ ...sending, resolvedSessionId: result.sessionId || sending.resolvedSessionId },
            { payload: { message: result.error, outcomeUnknown: true } });
        }
        return payload;
      } catch (error) {
        if (owner !== generation()) { reset(sending); return null; }
        if (!get(id)) { acceptedReceipts.delete(id); return null; }
        if (acceptedReceipts.has(id) || receipt) {
          // Durable state remains sending/unknown if storage is unavailable;
          // keep this page recoverable without waiting for a reload.
          Object.assign(get(id), { status: 'outcome_unknown', acceptedReceipt: acceptedReceipts.get(id) || receipt, nextAttemptAt: Date.now() + retryDelay(sending.attempts) });
          storageError(error, { accepted: true }); schedule(); return null;
        }
        if (checking && error?.status === 404 && error?.payload?.error === 'submission_not_found') {
          // Receipts can expire. A missing receipt must not silently replay an
          // old message (including one migrated from a legacy failed outbox).
          failed(sending, { payload: { message: 'No receipt was found. Review the session before retrying.', retryable: true, outcomeUnknown: false, manualRetryRequired: true } });
        } else {
          const message = error?.name === 'TimeoutError'
            ? 'Server acknowledgement timed out. Checking whether the message was received.'
            : error?.payload?.message || error?.message || 'Request failed';
          failed(sending, { ...error, message, payload: { ...error?.payload, message, outcomeUnknown: checking || unknownOutcome(error) } });
        }
        if (error?.status === 401 || error?.status === 403) authError(error);
        return null;
      } finally {
        if (controllers.get(id) === controller) controllers.delete(id);
        if (owner === generation()) changed(null, { interactive: false });
      }
    }
    return { deliver };
  }
  globalScope.CodexWebSubmissionDelivery = { createController, detachedEntries, restoreDetachedRows, persistedReceipts };
})(globalThis);
