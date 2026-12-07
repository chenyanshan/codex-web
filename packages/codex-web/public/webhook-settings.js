// Optional-view copy follows the view instead of the startup bundle.
Object.assign((globalThis.CodexWebOptionalCopy ||= {})['zh-CN'] ||= {}, {
  "Loading webhook settings...": "正在加载 Webhook 设置…",
  "Show key": "显示密钥", "Hide key": "隐藏密钥", "Regenerate": "重新生成",
  "Copied": "已复制", "Copy": "复制", "Cancel": "取消", "Retry": "重试",
  "Enable webhook": "启用 Webhook",
  "Webhook endpoint": "Webhook 接口地址",
  "Webhook key": "Webhook 密钥",
  "Regenerate key": "重新生成密钥",
  "Regenerate webhook key?": "重新生成 Webhook 密钥？",
  "Copy key": "复制密钥",
  "The current key will stop working immediately.": "当前密钥将立即失效。",
  "Webhook endpoint copied.": "Webhook 接口地址已复制。",
  "Webhook key copied.": "Webhook 密钥已复制。",
  "Webhook is disabled.": "Webhook 已停用。",
  "Webhook key is not available.": "Webhook 密钥不可用。",
  "Regenerate this legacy key once to make it copyable.": "请重新生成一次旧密钥，之后即可随时复制。",
  "Could not load webhook settings.": "无法加载 Webhook 设置。",
  "Could not update webhook settings.": "无法更新 Webhook 设置。",
  "Could not regenerate webhook key.": "无法重新生成 Webhook 密钥。",
  "Could not copy webhook endpoint.": "无法复制 Webhook 接口地址。",
  "Could not copy webhook key.": "无法复制 Webhook 密钥。"
});
// Focused presentation boundary; all application capabilities are explicit.
(function install(globalScope) {
  function createRenderer(context) {
    const { state, t, escapeHtml, translateText, escapeAttribute, createWebhookSettingsState, handleApiError, isShareContext, getAuthRequestGeneration, render, apiFetch, isAuthRequestCurrent, rememberFocusReturn, requestFocusRestore, copyTextToClipboard } = context;
const copyTimers = {};
function resetCopied(field) {
  clearTimeout(copyTimers[field]);
  const generation = getAuthRequestGeneration();
  copyTimers[field] = setTimeout(() => {
    delete copyTimers[field];
    if (isAuthRequestCurrent(generation) && state.webhook[field]) { state.webhook[field] = false; render(); }
  }, 2500);
}
function renderWebhookSettingsSection() {
  const webhook = state.webhook;
  const busy = webhook.loading || webhook.saving;
  const endpoint = webhookEndpointUrl();
  const keyValue = webhook.key || (webhook.hasKey
    ? webhookKeyHintDisplay(webhook.keyHint)
    : t('Webhook key is not available.'));
  return `
        <section class="settings-section webhook-settings-section" aria-busy="${String(busy)}">
          <div class="settings-section-title">Webhook</div>
          <label class="settings-action-row webhook-toggle-row">
            <span class="webhook-toggle-copy">
              <strong>Enable webhook</strong>
              ${!webhook.loaded && webhook.loading ? '<span class="meta">Loading webhook settings...</span>' : ''}
            </span>
            <input id="webhook-enabled-toggle" type="checkbox"${webhook.enabled ? ' checked' : ''}${!webhook.loaded || busy ? ' disabled' : ''}>
          </label>
          ${webhook.error ? `<div class="meta webhook-settings-error" role="alert">${escapeHtml(translateText(webhook.error))}</div>` : ''}
          ${webhook.error && !webhook.loaded ? `<button class="ghost compact-button" type="button" id="webhook-retry-button"${busy ? ' disabled' : ''}>${escapeHtml(t('Retry'))}</button>` : ''}
          ${webhook.loaded && !webhook.enabled ? '<div class="meta">Webhook is disabled.</div>' : ''}
          ${webhook.loaded && webhook.enabled ? `
            <div class="webhook-settings-details">
              <div class="settings-field webhook-settings-field">
                <label class="settings-field-label" for="webhook-endpoint-input">Webhook endpoint</label>
                <div class="webhook-value-row">
                  <input id="webhook-endpoint-input" class="webhook-value-input" type="text" readonly spellcheck="false" value="${escapeAttribute(endpoint)}" data-i18n-skip>
                  <button class="ghost compact-button" type="button" id="webhook-copy-endpoint-button"${!endpoint || busy ? ' disabled' : ''}>${webhook.endpointCopied ? 'Copied' : 'Copy'}</button>
                </div>
                ${webhook.endpointCopied ? '<span class="meta" role="status">Webhook endpoint copied.</span>' : ''}
              </div>
              <div class="settings-field webhook-settings-field">
                <label class="settings-field-label" for="webhook-key-input">Webhook key</label>
                <div class="webhook-value-row webhook-key-value-row">
                  <input id="webhook-key-input" class="webhook-value-input webhook-secret-input" type="${webhook.key && !webhook.keyVisible ? 'password' : 'text'}" readonly autocomplete="off" spellcheck="false" value="${escapeAttribute(keyValue)}" data-i18n-skip>
                  <div class="webhook-key-actions">
                    <button class="ghost compact-button" type="button" id="webhook-reveal-key-button" aria-pressed="${String(webhook.keyVisible === true)}"${!webhook.key || busy ? ' disabled' : ''}>${webhook.keyVisible ? 'Hide key' : 'Show key'}</button>
                    <button class="ghost compact-button" type="button" id="webhook-copy-key-button"${!webhook.key || busy ? ' disabled' : ''}>${webhook.keyCopied ? 'Copied' : 'Copy key'}</button>
                    <button class="ghost compact-button" type="button" id="webhook-rotate-key-button"${busy ? ' disabled' : ''}>Regenerate key</button>
                  </div>
                </div>
                ${webhook.keyCopied ? '<span class="meta" role="status">Webhook key copied.</span>' : ''}
                ${webhook.hasKey && !webhook.key ? '<span class="meta">Regenerate this legacy key once to make it copyable.</span>' : ''}
              </div>
            </div>
          ` : ''}
        </section>
  `;
}

function renderWebhookDialogs() {
  return renderWebhookRotateConfirmDialog();
}

function renderWebhookRotateConfirmDialog() {
  if (!state.webhookRotateConfirmOpen) {
    return '';
  }
  const saving = state.webhook.saving;
  return `
      <div class="modal-backdrop webhook-modal-backdrop" data-modal-dismiss="webhook-rotate">
        <section class="confirm-dialog webhook-dialog" role="dialog" aria-modal="true" aria-labelledby="webhook-rotate-title" data-focus-scope="webhook-rotate">
          <div>
            <h2 id="webhook-rotate-title">Regenerate webhook key?</h2>
            <p class="meta">The current key will stop working immediately.</p>
          </div>
          <div class="actions">
            <button class="ghost compact-button" type="button" id="webhook-rotate-cancel-button"${saving ? ' disabled' : ''} data-initial-focus>Cancel</button>
            <button class="danger compact-button" type="button" id="webhook-rotate-confirm-button"${saving ? ' disabled' : ''}>Regenerate</button>
          </div>
        </section>
      </div>
  `;
}

function normalizeWebhookEndpointPath(value) {
  const normalized = String(value || '').trim();
  if (!normalized.startsWith('/') || normalized.startsWith('//')) {
    return '';
  }
  try {
    const parsed = new URL(normalized, 'http://codex-web.local');
    return `${parsed.pathname}${parsed.search}`;
  } catch (_error) {
    return '';
  }
}

function normalizeWebhookKeyHint(value) {
  return typeof value === 'string' ? value.trim().slice(-6) : '';
}

function webhookKeyHintDisplay(value) {
  const hint = normalizeWebhookKeyHint(value);
  return hint ? `cwwh_...${hint}` : 'cwwh_...******';
}

function webhookEndpointUrl() {
  const endpointPath = normalizeWebhookEndpointPath(state.webhook.endpointPath);
  const origin = String(window.location?.origin || '').trim().replace(/\/+$/u, '');
  if (!endpointPath || !origin) {
    return '';
  }
  try {
    const endpoint = new URL(endpointPath, `${origin}/`);
    const expectedOrigin = new URL(`${origin}/`).origin;
    return endpoint.origin === expectedOrigin ? endpoint.toString() : '';
  } catch (_error) {
    return '';
  }
}

function applyWebhookSettingsPayload(payload) {
  const webhook = payload?.webhook && typeof payload.webhook === 'object'
    ? payload.webhook
    : {};
  state.webhook = {
    ...createWebhookSettingsState(),
    enabled: webhook.enabled === true,
    hasKey: webhook.hasKey === true,
    key: webhookResponseKey(payload),
    keyHint: normalizeWebhookKeyHint(webhook.keyHint),
    endpointPath: normalizeWebhookEndpointPath(webhook.endpointPath),
    loaded: true,
  };
  return state.webhook;
}

function webhookResponseKey(payload) {
  return typeof payload?.key === 'string' ? payload.key.trim().slice(0, 1000) : '';
}

function webhookErrorMessage(error, fallback) {
  return String(error?.payload?.message || error?.message || fallback || 'Could not update webhook settings.');
}

function handleWebhookRequestError(error, fallback, previous = state.webhook) {
  if (error?.status === 401) {
    handleApiError(error);
    return;
  }
  state.webhook = {
    ...previous,
    loading: false,
    saving: false,
    endpointCopied: false,
    keyCopied: false,
    error: webhookErrorMessage(error, fallback),
  };
}

async function refreshWebhookSettings({ renderAfter = true } = {}) {
  if (!state.authSession || isShareContext() || state.webhook.loading) {
    return null;
  }
  const requestGeneration = getAuthRequestGeneration();
  state.webhook = {
    ...state.webhook,
    loading: true,
    endpointCopied: false,
    keyCopied: false,
    error: '',
  };
  if (renderAfter) {
    render();
  }
  try {
    const payload = await apiFetch('/api/webhook');
    if (!isAuthRequestCurrent(requestGeneration)) {
      return null;
    }
    return applyWebhookSettingsPayload(payload);
  } catch (error) {
    if (!isAuthRequestCurrent(requestGeneration)) {
      return null;
    }
    handleWebhookRequestError(error, 'Could not load webhook settings.');
    return null;
  } finally {
    if (isAuthRequestCurrent(requestGeneration)) {
      state.webhook.loading = false;
      if (renderAfter) {
        render();
      }
    }
  }
}

async function setWebhookEnabled(enabled) {
  if (
    !state.authSession
    || isShareContext()
    || !state.webhook.loaded
    || state.webhook.loading
    || state.webhook.saving
  ) {
    return null;
  }
  const requestGeneration = getAuthRequestGeneration();
  const previous = { ...state.webhook };
  state.webhook = {
    ...state.webhook,
    enabled: enabled === true,
    saving: true,
    endpointCopied: false,
    keyCopied: false,
    error: '',
  };
  render();
  try {
    const payload = await apiFetch('/api/webhook', {
      method: 'PATCH',
      body: { enabled: enabled === true },
    });
    if (!isAuthRequestCurrent(requestGeneration)) {
      return null;
    }
    return applyWebhookSettingsPayload(payload);
  } catch (error) {
    if (!isAuthRequestCurrent(requestGeneration)) {
      return null;
    }
    handleWebhookRequestError(error, 'Could not update webhook settings.', previous);
    return null;
  } finally {
    if (isAuthRequestCurrent(requestGeneration)) {
      state.webhook.saving = false;
      render();
    }
  }
}

function requestWebhookKeyRotation(focusTarget = document.activeElement) {
  if (!state.webhook.loaded || !state.webhook.enabled || state.webhook.loading || state.webhook.saving) {
    return false;
  }
  rememberFocusReturn(focusTarget);
  state.webhookRotateConfirmOpen = true;
  state.webhook.error = '';
  render();
  return true;
}

function cancelWebhookKeyRotation() {
  if (!state.webhookRotateConfirmOpen || state.webhook.saving) {
    return false;
  }
  requestFocusRestore();
  state.webhookRotateConfirmOpen = false;
  render();
  return true;
}

async function rotateWebhookKey() {
  if (
    !state.authSession
    || isShareContext()
    || !state.webhookRotateConfirmOpen
    || !state.webhook.enabled
    || state.webhook.loading
    || state.webhook.saving
  ) {
    return null;
  }
  const requestGeneration = getAuthRequestGeneration();
  const previous = { ...state.webhook };
  state.webhook = {
    ...state.webhook,
    saving: true,
    endpointCopied: false,
    keyCopied: false,
    error: '',
  };
  render();
  try {
    const payload = await apiFetch('/api/webhook/rotate', { method: 'POST' });
    if (!isAuthRequestCurrent(requestGeneration)) {
      return null;
    }
    const webhook = applyWebhookSettingsPayload(payload);
    requestFocusRestore();
    state.webhookRotateConfirmOpen = false;
    if (!webhook.key) {
      state.webhook.error = 'Webhook key is not available.';
    }
    return webhook;
  } catch (error) {
    if (!isAuthRequestCurrent(requestGeneration)) {
      return null;
    }
    state.webhookRotateConfirmOpen = false;
    requestFocusRestore();
    handleWebhookRequestError(error, 'Could not regenerate webhook key.', previous);
    return null;
  } finally {
    if (isAuthRequestCurrent(requestGeneration)) {
      state.webhook.saving = false;
      render();
    }
  }
}

async function copyWebhookEndpoint() {
  const endpoint = webhookEndpointUrl();
  if (!endpoint || state.webhook.loading || state.webhook.saving) {
    return false;
  }
  const generation = getAuthRequestGeneration();
  const copied = await copyTextToClipboard(endpoint, '#webhook-endpoint-input');
  if (!isAuthRequestCurrent(generation)) return copied;
  state.webhook.endpointCopied = copied;
  if (copied) resetCopied('endpointCopied');
  state.webhook.error = copied ? '' : 'Could not copy webhook endpoint.';
  render();
  return copied;
}

async function copyWebhookKey() {
  const key = state.webhook.key || '';
  const generation = getAuthRequestGeneration();
  if (!key) {
    return false;
  }
  // A password input cannot be copied by the legacy clipboard API. Keep the
  // visible key masked while providing an off-screen, short-lived text field.
  const copyField = document.createElement('textarea');
  copyField.id = 'webhook-key-copy-buffer';
  copyField.value = key;
  copyField.readOnly = true;
  copyField.style.cssText = 'position:fixed;left:-9999px;top:0;';
  const previousFocus = document.activeElement;
  (document.querySelector('.webhook-settings-section') || document.body).appendChild(copyField);
  let copied = false;
  try {
    copied = await copyTextToClipboard(key, '#webhook-key-copy-buffer');
  } finally {
    copyField.remove();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  }
  if (!isAuthRequestCurrent(generation) || state.webhook.key !== key) {
    return copied;
  }
  state.webhook = {
    ...state.webhook,
    keyCopied: copied,
    error: copied ? '' : 'Could not copy webhook key.',
  };
  if (copied) resetCopied('keyCopied');
  render();
  return copied;
}


    return { renderWebhookSettingsSection, renderWebhookDialogs, renderWebhookRotateConfirmDialog, normalizeWebhookEndpointPath, normalizeWebhookKeyHint, webhookKeyHintDisplay, webhookEndpointUrl, applyWebhookSettingsPayload, webhookResponseKey, webhookErrorMessage, handleWebhookRequestError, refreshWebhookSettings, setWebhookEnabled, requestWebhookKeyRotation, cancelWebhookKeyRotation, rotateWebhookKey, copyWebhookEndpoint, copyWebhookKey };
  }
  globalScope.CodexWebWebhookSettings = { createRenderer };
}(globalThis));
