(function (root) {
  'use strict';

  // Keep option 2 aligned with buildV2CommandApprovalDecision: amendments take
  // precedence over session approval. The transport endpoint name is legacy.
  function actionsFor(item) {
    const summary = item.summary || {};
    const keys = Array.isArray(summary.availableDecisionKeys) ? summary.availableDecisionKeys : [];
    const actions = [];
    if (!summary.detailsIncomplete && (!keys.length || keys.includes('accept'))) actions.push({ action: 'accept', label: 'Allow once', tone: 'primary' });
    if (keys.includes('decline')) actions.push({ action: 'deny', label: 'Deny', tone: 'danger' });
    else if (keys.includes('cancel')) actions.push({ action: 'deny', label: 'Cancel turn', tone: 'danger' });
    if (summary.detailsIncomplete) return actions;
    if (item.approvalKind === 'command' && keys.includes('acceptWithExecpolicyAmendment') && summary.execPolicyAmendment?.length) {
      actions.push({ action: 'accept-for-session', label: 'Allow with command rule', scope: 'rule', tone: 'ghost' });
    } else if (keys.includes('acceptForSession')) {
      actions.push({ action: 'accept-for-session', label: 'Allow for this session', scope: 'session', tone: 'ghost' });
    }
    return actions;
  }

  function sanitizeSummary(summary, sanitize) {
    const result = sanitize(summary);
    if (!summary || typeof summary !== 'object') return result;
    // Retain existing bounds. A shortened command or scope must never look like
    // a complete request that can safely be approved from this view.
    const keys = ['command', 'reason', 'cwd', 'grantRoot', 'availableDecisionKeys', 'execPolicyAmendment', 'networkPermission', 'fileReadPermissions', 'fileWritePermissions', 'fileChanges'];
    if (summary.detailsIncomplete || keys.some(key => summary[key] != null && JSON.stringify(summary[key]) !== JSON.stringify(result[key]))) {
      // Place the marker first so the bounded object-key cache cannot evict it.
      delete result.detailsIncomplete;
      return { detailsIncomplete: true, ...result };
    }
    return result;
  }

  const reviewCache = new WeakMap();
  function reviewValue(value) {
    if (typeof value === 'string') return value;
    if (!value || typeof value !== 'object') return JSON.stringify(value, null, 2);
    if (!reviewCache.has(value)) reviewCache.set(value, JSON.stringify(value, null, 2));
    return reviewCache.get(value);
  }
  function render(item, { t, escapeHtml: e, escapeAttribute: a, phase, checking = false, checkFeedback = '', capacityReached = false, reviewOpen = false }) {
    const summary = item.summary || {};
    const status = item.expired || phase === 'expired' ? 'expired' : item.resolved || phase === 'confirmed' ? 'resolved'
      : phase === 'sending' ? 'sending' : item.decisionUncertain || phase === 'uncertain' ? 'uncertain' : capacityReached ? 'capacity' : 'pending';
    const decisionLabel = { accepted: 'Allowed', denied: 'Denied', accepted_for_session: 'Approval sent' }[summary.decision] || 'Approval resolved';
    const labels = { expired: 'Approval no longer available', resolved: decisionLabel, sending: 'Sending approval…', uncertain: 'Delivery unconfirmed', capacity: 'Too many approval decisions are awaiting confirmation.', pending: 'Waiting for your decision' };
    const title = { command: 'Run a command', file_change: 'Change files', permissions: 'Grant permissions' }[item.approvalKind] || 'Approval requested';
    const button = action => `<button type="button" class="${action.tone}" data-approval-action="${a(action.action)}" data-approval-id="${a(item.approvalId)}" ${status !== 'pending' ? 'disabled' : ''}>${e(t(action.label))}</button>`;
    const code = (label, value) => value ? `<div class="approval-operation"><span class="approval-field-label">${e(t(label))}</span><pre tabindex="0" aria-label="${a(t(label))}" data-i18n-skip><code>${e(reviewValue(value))}</code></pre></div>` : '';
    const field = (label, value) => value ? `<div class="approval-field"><span class="approval-field-label">${e(t(label))}</span><span data-i18n-skip>${e(value)}</span></div>` : '';
    const body = `${summary.reason ? `<p class="approval-reason" data-i18n-skip>${e(summary.reason)}</p>` : ''}
      ${code('Command', summary.command)}${summary.command ? `<button class="ghost compact-button approval-copy" type="button" data-copy-approval="${a(item.approvalId)}">${e(t('Copy'))}</button>` : ''}
      ${field('Working directory', summary.cwd)}
      ${field('Access root', summary.grantRoot)}
      ${summary.networkPermission != null ? field('Network access', t(summary.networkPermission ? 'Requested' : 'Not requested')) : ''}
      ${code('Read access', summary.fileReadPermissions?.length ? summary.fileReadPermissions : null)}
      ${code('Write access', summary.fileWritePermissions?.length ? summary.fileWritePermissions : null)}
      ${code('File changes', summary.fileChanges?.length ? summary.fileChanges : null)}`;
    const actions = actionsFor(item);
    const extended = actions.find(action => action.scope);
    const closed = status === 'resolved' || status === 'expired';
    const canCheck = status === 'uncertain' || status === 'capacity' || phase === 'expired' || phase === 'confirmed' && capacityReached;
    const feedback = canCheck && checkFeedback ? e(t(checkFeedback)) : '';
    return `<article class="approval-card is-${status}" data-approval-card="${a(item.approvalId)}" aria-busy="${status === 'sending' || canCheck && checking}">
      <header class="approval-heading"><h3>${e(t(title))}</h3><span class="approval-state"${feedback ? '' : ' role="status"'} tabindex="-1">${e(t(labels[status]))}</span></header>
      ${closed ? `<details class="approval-review"${reviewOpen ? ' open' : ''}><summary>${e(t('Review request'))}</summary>${body}${code('Command rule', summary.execPolicyAmendment?.length ? summary.execPolicyAmendment : null)}</details>` : body}
      ${canCheck ? `<div class="approval-feedback"><p${feedback ? ' role="status"' : ' hidden'}>${feedback}</p><button class="ghost" type="button" data-check-approval="${a(item.approvalId)}"${checking ? ' aria-disabled="true"' : ''}>${e(t(checking ? 'Checking approval status…' : 'Check approval status'))}</button></div>` : ''}
      ${summary.detailsIncomplete ? `<p class="approval-feedback">${e(t('Request details exceed the display limit. Approval is unavailable here.'))}</p>` : ''}
      ${!closed ? `<div class="approval-actions">${actions.filter(action => !action.scope).map(button).join('')}</div>
      ${extended ? `<div class="approval-scope">${extended.scope === 'rule' ? `${code('Command rule', summary.execPolicyAmendment)}<p>${e(t('This also approves the command rule shown above.'))}</p>` : `<p>${e(t('Allow matching requests for this session.'))}</p>`}${button(extended)}</div>` : ''}` : ''}
    </article>`;
  }

  const MAX_APPROVAL_DECISIONS = 32;
  function createController(context) {
    const { state, t, escapeHtml, escapeAttribute, getGeneration, recoveryOwnerKey,
      apiFetch, readApprovalStatus, isCachedAuthPrincipalPending, isReadOnlySession,
      sessionTurns, isTerminalTurnStatus, handleApiError, handleMissingSession,
      replaceApprovalProjection, setSessionSummaryActivity, renderWorkspace, changed, timeoutMs } = context;
    const approvalDecisions = new Map();
    let approvalStatusCheck = null;

    function renderApproval(item) {
      const key = approvalDecisionKey(item);
      const decision = approvalDecisions.get(key);
      const check = approvalStatusCheck?.key === key && approvalStatusCheck.owner === recoveryOwnerKey() ? approvalStatusCheck : null;
      return render(item, { t, escapeHtml, escapeAttribute,
        reviewOpen: typeof CSS !== 'undefined' && document.querySelector(`[data-approval-card="${CSS.escape(item.approvalId)}"] .approval-review`)?.open,
        phase: decision?.phase, checking: check?.pending, checkFeedback: check?.feedback, capacityReached: [...approvalDecisions.values()].filter(decision => !['confirmed', 'expired'].includes(decision.phase)).length >= MAX_APPROVAL_DECISIONS });
    }

    function evictResolved() {
      if (approvalDecisions.size < MAX_APPROVAL_DECISIONS) return;
      for (const [key, decision] of approvalDecisions) {
        if (decision.phase === 'confirmed' || decision.phase === 'expired') {
          decision.controller.abort(); approvalDecisions.delete(key);
        }
      }
    }
    function clearApprovalDecisions() {
      for (const decision of approvalDecisions.values()) decision.controller.abort();
      approvalDecisions.clear();
      approvalStatusCheck = null;
    }

    function approvalDecisionKey({ approvalId, turnId }) {
      return JSON.stringify([getGeneration(), state.sessionId, turnId, approvalId]);
    }

    function retireApprovalDecisions(sessionId, turnId) {
      for (const [key, decision] of approvalDecisions) {
        if (decision.sessionId !== sessionId || turnId && decision.turnId !== turnId) continue;
        retireApprovalDecision(key, decision, Boolean(turnId));
      }
    }

    function retireApprovalDecision(key, decision, terminal) {
      approvalDecisions.delete(key);
      decision.controller.abort();
      if (terminal && state.sessionId === decision.sessionId) {
        closeTerminalApproval(decision.approvalId, decision.turnId, decision.phase !== 'confirmed');
      }
      changed();
    }

    function closeTerminalApproval(approvalId, turnId, expired) {
      const approval = state.approvals.get(approvalId);
      if (approval?.turnId === turnId && !approval.resolved) {
        replaceApprovalProjection(approvalId, { resolved: true, expired, decisionUncertain: false });
      }
    }

    function hasTerminalApprovalTurn(session, turnId) {
      if (session.activeTurnId === turnId) return false;
      const turn = session.latestTurn?.id === turnId ? session.latestTurn : sessionTurns(session).find(candidate => candidate?.id === turnId);
      return isTerminalTurnStatus(turn?.status);
    }

    function reconcileApprovalDecisions(session) {
      for (const [key, decision] of approvalDecisions) {
        if (decision.sessionId === session?.id && hasTerminalApprovalTurn(session, decision.turnId)) {
          retireApprovalDecision(key, decision, true);
        }
      }
    }

    async function checkApprovalStatus(trigger) {
      const approvalId = trigger.getAttribute('data-check-approval');
      const item = state.approvals.get(approvalId);
      if (!item?.turnId || !state.authSession || isCachedAuthPrincipalPending() || isReadOnlySession(state.currentSession)) return;
      const key = approvalDecisionKey(item);
      const sessionId = state.sessionId;
      const owner = recoveryOwnerKey();
      if (approvalDecisions.get(key)?.phase === 'sending' || approvalStatusCheck?.owner === owner && approvalStatusCheck.pending) return;
      const check = { key, owner, pending: true, feedback: '' };
      const owns = () => approvalStatusCheck === check && owner === recoveryOwnerKey() && state.approvals.get(approvalId)?.turnId === item.turnId;
      const focusStatus = () => {
        const card = document.querySelector(`[data-approval-card="${CSS.escape(approvalId)}"]`);
        (card?.querySelector('[data-check-approval]') || card?.querySelector('.approval-state'))?.focus({ preventScroll: true });
      };
      const restoreFocus = document.activeElement === trigger;
      approvalStatusCheck = check;
      changed();
      renderWorkspace();
      if (restoreFocus) focusStatus();
      try {
        const payload = await readApprovalStatus(sessionId, item);
        if (!owns()) return;
        if (payload?.session?.id !== sessionId) { check.feedback = 'Could not check approval status.'; return; }
        if (payload.decision) {
          applyApprovalResolution(approvalId, item.turnId, payload.decision);
          return;
        }
        if (hasTerminalApprovalTurn(payload.session, item.turnId)) {
          retireApprovalDecisions(sessionId, item.turnId);
          closeTerminalApproval(approvalId, item.turnId, true);
        } else if (approvalDecisions.get(key)?.phase !== 'confirmed') {
          check.feedback = 'The result is still unconfirmed. You can check again later.';
        }
      } catch (error) {
        if (!owns() || error?.name === 'AbortError') return;
        if (error?.status === 401) handleApiError(error);
        else if (!handleMissingSession(error, '', sessionId, { accessDenied: error?.status === 403 })) check.feedback = 'Could not check approval status.';
      } finally {
        check.pending = false;
        if (owns()) {
          const shouldRestoreFocus = document.activeElement?.getAttribute('data-check-approval') === approvalId;
          changed();
          renderWorkspace();
          if (shouldRestoreFocus) focusStatus();
        }
      }
    }

    async function resolveApproval(approvalId, action) {
      const generation = getGeneration();
      const owner = recoveryOwnerKey();
      const sessionId = state.sessionId;
      const item = state.approvals.get(approvalId);
      if (!approvalId || !action || !item?.turnId || item.resolved || item.decisionUncertain || !state.authSession
        || isCachedAuthPrincipalPending() || isReadOnlySession(state.currentSession)) return;
      const key = approvalDecisionKey(item);
      evictResolved();
      if (approvalDecisions.has(key) || approvalDecisions.size >= MAX_APPROVAL_DECISIONS) return;
      if (!actionsFor(item).some((option) => option.action === action)) return;
      const ownsVisibleApproval = () => generation === getGeneration() && state.sessionId === sessionId
        && state.approvals.get(approvalId)?.turnId === item.turnId;
      const isCurrent = () => ownsVisibleApproval() && owner === recoveryOwnerKey();
      const controller = new AbortController();
      const decision = { approvalId, sessionId, turnId: item.turnId, controller, phase: 'sending' };
      approvalDecisions.set(key, decision);
      changed();
      renderWorkspace();
      try {
        await apiFetch(`/api/approvals/${encodeURIComponent(approvalId)}/${action}`, {
          method: 'POST', signal: controller.signal, timeoutMs, trackConnection: false,
        });
        if (approvalDecisions.get(key) !== decision) return;
        decision.phase = 'confirmed';
        if (!isCurrent()) return;
        replaceApprovalProjection(approvalId, { resolved: true, decisionUncertain: false });
        const hasPendingApproval = [...state.approvals.values()].some((approval) => approval?.resolved === false);
        setSessionSummaryActivity(sessionId, state.pendingTurn ? (hasPendingApproval ? 'waiting_approval' : 'running') : null, state.turnId);
        state.status = 'Approval sent';
        state.statusTone = 'warn';
      } catch (error) {
        if (approvalDecisions.get(key) !== decision) return;
        // A lost reply is not permission to send the decision again. SSE or a fresh
        // session snapshot can confirm it; this request is never automatically retried.
        if (!error?.status || error.status === 408 || error.status >= 500) decision.phase = 'uncertain';
        else if ([404, 409].includes(error.status)) decision.phase = 'expired';
        if (!isCurrent()) return;
        if (decision.phase === 'uncertain') replaceApprovalProjection(approvalId, { decisionUncertain: true });
        else if (decision.phase === 'expired') replaceApprovalProjection(approvalId, { resolved: true, expired: true });
        else if (!state.approvals.get(approvalId)?.resolved) handleApiError(error);
      } finally {
        if (approvalDecisions.get(key) === decision) {
          if (decision.phase === 'sending') approvalDecisions.delete(key);
          if (ownsVisibleApproval()) { changed(); renderWorkspace(); }
        }
      }
    }

    function applyApprovalResolution(approvalId, turnId, outcome) {
      const key = approvalDecisionKey({ approvalId, turnId });
      const decision = approvalDecisions.get(key);
      if (decision) {
        approvalDecisions.delete(key);
        decision.controller.abort();
        changed();
      }
      const approval = state.approvals.get(approvalId);
      if (approval && approval.turnId === turnId) {
        replaceApprovalProjection(approvalId, { resolved: true, expired: false, decisionUncertain: false,
          summary: { ...approval.summary, decision: outcome } }, true);
      }
    }

    return { renderApproval, resolveApproval, checkApprovalStatus, retireApprovalDecisions, reconcileApprovalDecisions,
      applyApprovalResolution, clearApprovalDecisions };
  }

  root.CodexWebApprovalUi = { actionsFor, render, sanitizeSummary, createController };
})(globalThis);
