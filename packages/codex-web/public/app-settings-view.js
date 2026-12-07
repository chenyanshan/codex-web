// Website settings presentation and handlers load when Settings opens.
(function install(scope) {
  Object.assign((scope.CodexWebOptionalCopy ||= {})['zh-CN'] ||= {}, {
    'MCP configuration': 'MCP 配置',
    'Reload MCP configuration': '重新加载 MCP 配置',
    'Runtime settings could not be loaded. Reopen settings to retry.': '运行设置加载失败。请重新打开设置重试。',
    "Settings sections": "设置分区",
    "Shared server": "共享服务器",
    "Appearance and new-session defaults are saved in this browser.": "外观和新会话默认值保存在当前浏览器中。",
    "These settings apply to this Codex Web server.": "这些设置对当前 Codex Web 服务器生效。",
    "Manage your signed-in devices and access.": "管理你的登录设备与访问权限。",
    'Sign out all other devices?': '退出其他所有设备？',
    'Sign out this device?': '退出此设备？',
    'Sign out': '退出登录',
    'Sign out other devices': '退出其他设备',
    Appearance: '外观',
    Advanced: '高级',
    Language: '语言',
    English: 'English',
    'Chinese (Simplified)': '中文',
    'Website title': '网站标题',
    'Browser title': '浏览器标题',
    Theme: '主题',
    'Session layout': '会话界面',
    Retro: '复古黄',
    'Dark Gold': '黑金',
    'OLED Black': '纯粹黑',
    'Fresh Light': '清新白',
    Terminal: '终端青',
    'Message Size': '消息字号',
    Small: '小',
    Medium: '中',
    Large: '大',
    'New sessions on this device': '此设备的新会话',
  });

  function renderGroups(groups) {
    const available = groups.filter(group => group.content);
    return `<div class="settings-workspace">
      <nav class="settings-group-nav" aria-label="Settings sections">
        ${available.map(group => `<button class="ghost" type="button" data-settings-group="${group.id}">${group.title}</button>`).join('')}
      </nav>
      <main class="app-settings-page settings-content" id="settings-content">
        ${available.map(group => `<div class="settings-group" id="settings-group-${group.id}">
          <header class="settings-group-heading"><h2 tabindex="-1" id="settings-heading-${group.id}">${group.title}</h2><p class="meta">${group.description}</p></header>
          ${group.content}
        </div>`).join('')}
      </main>
    </div>`;
  }
  function bindNavigation(root, listen) {
    for (const button of root.querySelectorAll('[data-settings-group]')) {
      listen(button, 'click', () => {
        const heading = root.querySelector(`#settings-heading-${button.dataset.settingsGroup}`);
        if (!heading) return;
        heading.scrollIntoView({ block: 'start', behavior: 'instant' });
        heading.focus({ preventScroll: true });
      });
    }
  }
  function renderRuntimeSection(owner) {
    return `<section class="settings-section"><div class="settings-section-title">Advanced</div>
      <div id="runtime-version-settings" data-owned-view="runtime" data-reconcile-key="${owner}">
        <div class="settings-action-row"><span class="meta">MCP configuration</span><button class="ghost compact-button" type="button" id="runtime-reload-button" aria-describedby="runtime-reload-status" disabled>Reload MCP configuration</button></div>
        <p id="runtime-reload-status" class="meta" role="status"></p>
        <div id="runtime-version-panel"></div>
      </div></section>`;
  }

  function renderAppearanceSettings({ state, themes, escapeHtml }) {
    return `
        <section class="settings-section">
          <div class="settings-section-title">Appearance</div>
          <div class="settings-field">
            <div class="settings-field-label">Language</div>
            <div class="toggle language-toggle" role="group" aria-label="Language">
              <button type="button" data-app-language="en" aria-pressed="${String(state.language === 'en')}">English</button>
              <button type="button" data-app-language="zh-CN" aria-pressed="${String(state.language === 'zh-CN')}">中文</button>
            </div>
          </div>
          <div class="settings-field">
            <div class="settings-field-label">Theme</div>
            <div class="theme-picker" role="group" aria-label="Theme">
              ${themes.map((theme) => `
                <button class="theme-option" type="button" data-app-theme="${escapeHtml(theme.id)}" aria-pressed="${String(state.theme === theme.id)}">
                  <span class="theme-swatch" aria-hidden="true">
                    <span class="theme-swatch-surface"></span>
                    <span class="theme-swatch-accent"></span>
                  </span>
                  <span class="theme-option-name">${escapeHtml(theme.label)}</span>
                </button>
              `).join('')}
            </div>
          </div>
          <div class="settings-field">
            <div class="settings-field-label">Session layout</div>
            <div class="toggle session-layout-toggle" role="group" aria-label="Session layout">
              <button type="button" data-session-layout-mode="current" aria-pressed="${String(state.sessionLayout === 'current')}">Current</button>
              <button type="button" data-session-layout-mode="console" aria-pressed="${String(state.sessionLayout === 'console')}">Console</button>
            </div>
          </div>
          <div class="settings-field">
            <div class="settings-field-label">Message Size</div>
            <div class="toggle message-size-toggle" role="group" aria-label="Message Size">
              <button type="button" data-message-font-size="small" aria-pressed="${String(state.messageFontSize === 'small')}">Small</button>
              <button type="button" data-message-font-size="medium" aria-pressed="${String(state.messageFontSize === 'medium')}">Medium</button>
              <button type="button" data-message-font-size="large" aria-pressed="${String(state.messageFontSize === 'large')}">Large</button>
            </div>
          </div>
        </section>
    `;
  }

  function createRenderer(context) {
    const {
      state, document, UI, themes, t, escapeHtml, escapeAttribute, formatShortDateTime,
      renderThreadSettingsControls, renderAdminSettingsSection, renderWebhookSettingsSection,
      isManagedMultiUserPrincipal, isCachedAuthPrincipalPending, canSetSiteTitle, normalizeSiteTitle,
      getAuthGeneration, currentSubmissionOwnerKey, getRuntimeReloadOwner, loadRuntimeSettings,
      isAuthRequestCurrent, apiFetch, listenRendered, render, rememberFocusReturn,
      setMessageFontSize, applyLanguage, applyTheme, setSessionLayout, saveSiteTitle,
      applyDefaultThreadSettings, reasoningEffortForModel, DEFAULT_LANGUAGE, DEFAULT_MESSAGE_FONT_SIZE,
      DEFAULT_THEME, DEFAULT_SITE_TITLE, DEFAULT_COLLABORATION_MODE, DEFAULT_PERMISSION_PRESET,
      setWebhookEnabled, copyWebhookEndpoint, requestWebhookKeyRotation, cancelWebhookKeyRotation,
      rotateWebhookKey, copyWebhookKey, refreshWebhookSettings,
    } = context;

    let devicesLoad = null, titleSave = null, titleFeedback = '';
    function renderAppSettingsSections() {
      return renderGroups([
        { id: 'device', title: 'This device', description: 'Appearance and new-session defaults are saved in this browser.',
          content: `${renderAppearanceSettings({ state, themes, escapeHtml })}${renderDefaultThreadSettingsSection()}` },
        { id: 'server', title: 'Shared server', description: 'These settings apply to this Codex Web server.',
          content: `${renderSiteTitleSettingsSection()}${renderAdminSettingsSection({ title: 'Administration', showLoadingNote: true })}${renderRuntimeSettingsSection()}` },
        { id: 'account', title: 'Account', description: 'Manage your signed-in devices and access.', content: `
            ${renderWebhookSettingsSection()}
            <section class="settings-section">
              <div class="settings-section-title">Account</div>
              <button class="ghost full-width-button" id="load-auth-devices" type="button"${devicesLoad === getAuthGeneration() ? ' disabled aria-busy="true"' : ''}>${escapeHtml(t('Signed-in devices'))}</button>
              ${state.authDevicesError ? `<p role="alert">${escapeHtml(state.authDevicesError)}</p>` : ''}
              ${Array.isArray(state.authDevices) ? `<ul class="auth-devices">${state.authDevices.map((device) => `<li><span>${escapeHtml(device.deviceName || t('Device'))}${device.current ? ` · ${escapeHtml(t('This device'))}` : ''}<small>${escapeHtml(formatShortDateTime(device.lastSeenAt))}</small></span>${!device.current ? `<button class="danger" type="button" data-revoke-device="${escapeAttribute(device.id)}">${escapeHtml(t('Sign out'))}</button>` : ''}</li>`).join('')}</ul>${state.authDevices.some(device => !device.current) ? `<button class="ghost full-width-button" id="revoke-other-devices" type="button">${escapeHtml(t('Sign out other devices'))}</button>` : ''}` : ''}
              <button class="danger compact-button full-width-button" type="button" id="settings-logout-button">Log out</button>
            </section>
      ` },
      ]);
    }

    function renderDefaultThreadSettingsSection() {
      return `
            <section class="settings-section default-thread-settings-section">
              <div class="settings-section-title">New sessions on this device</div>
              ${renderThreadSettingsControls({ defaults: true })}
            </section>
      `;
    }

    function renderRuntimeSettingsSection() {
      if (isManagedMultiUserPrincipal() || isCachedAuthPrincipalPending()) return '';
      return renderRuntimeSection(escapeAttribute(
        `${getAuthGeneration()}:${state.language}:${currentSubmissionOwnerKey()}`
      ));
    }

    function renderSiteTitleSettingsSection() {
      if (!canSetSiteTitle()) {
        return '';
      }
      const siteTitle = normalizeSiteTitle(state.globalSettings.siteTitle || state.siteTitle);
      return `
            <section class="settings-section">
              <div class="settings-section-title">Website title</div>
              <div class="control-group">
                <label for="site-title-input">Browser title</label>
                <input id="site-title-input" name="siteTitle" type="text" value="${escapeAttribute(siteTitle)}" placeholder="${escapeAttribute(DEFAULT_SITE_TITLE)}">
                <button class="ghost compact-button" type="button" id="save-site-title"${titleSave === getAuthGeneration() ? ' disabled' : ''}>${escapeHtml(t('Save'))}</button>
                <span class="meta" role="status">${escapeHtml(t(titleFeedback))}</span>
              </div>
            </section>
      `;
    }

    function bindRuntimeSettings() {
      const root = document.querySelector('#runtime-version-settings');
      if (!root || root.dataset.runtimeMounted || root.dataset.loading || root.querySelector('#retry-runtime-settings')) return;
      const reloadOwner = getRuntimeReloadOwner(), token = state.token;
      const isCurrent = () => reloadOwner === getRuntimeReloadOwner() && token === state.token;
      const ownsRoot = () => root.isConnected && isCurrent();
      const status = root.querySelector('#runtime-reload-status');
      let retryButton;
      async function mount() {
        if (!ownsRoot() || root.dataset.loading) return;
        root.dataset.loading = 'true';
        if (retryButton) {
          retryButton.disabled = true;
          status.textContent = t('Retrying...');
        }
        try {
          const runtime = await loadRuntimeSettings();
          if (ownsRoot()) runtime.mountRuntimeSettings(root, { apiFetch, t, identityKey: currentSubmissionOwnerKey(), reloadOwner, isCurrent });
        } catch {
          if (!ownsRoot()) return;
          status.textContent = t('Could not load this view. Try again.');
          if (!retryButton) {
            retryButton = document.createElement('button');
            retryButton.id = 'retry-runtime-settings';
            retryButton.className = 'ghost compact-button';
            retryButton.type = 'button';
            retryButton.textContent = t('Retry');
            retryButton.addEventListener('click', mount);
            root.querySelector('#runtime-version-panel').replaceChildren(retryButton);
          }
          retryButton.disabled = false;
        } finally {
          delete root.dataset.loading;
        }
      }
      void mount();
    }

    function bindEvents() {
      bindNavigation(document, listenRendered);
      bindRuntimeSettings();
      for (const button of document.querySelectorAll('[data-message-font-size]')) {
        listenRendered(button, 'click', () => {
          setMessageFontSize(button.getAttribute('data-message-font-size') || DEFAULT_MESSAGE_FONT_SIZE);
        });
      }

      for (const button of document.querySelectorAll('[data-app-language]')) {
        listenRendered(button, 'click', () => {
          applyLanguage(button.getAttribute('data-app-language') || DEFAULT_LANGUAGE);
          render();
        });
      }
      const defaultModelSelect = document.querySelector('#default-model-select');
      if (defaultModelSelect) {
        listenRendered(defaultModelSelect, 'change', (event) => {
          applyDefaultThreadSettings({
            model: event.target.value,
            reasoningEffort: event.target.value
              ? reasoningEffortForModel(event.target.value, state.defaultThreadSettings.reasoningEffort)
              : '',
          });
          render();
        });
      }

      const defaultReasoningSelect = document.querySelector('#default-reasoning-select');
      if (defaultReasoningSelect) {
        listenRendered(defaultReasoningSelect, 'change', (event) => {
          applyDefaultThreadSettings({ reasoningEffort: event.target.value });
          render();
        });
      }

      for (const button of document.querySelectorAll('[data-app-theme]')) {
        listenRendered(button, 'click', () => {
          applyTheme(button.getAttribute('data-app-theme') || DEFAULT_THEME);
          render();
        });
      }

      for (const button of document.querySelectorAll('[data-session-layout-mode]')) {
        listenRendered(button, 'click', () => {
          setSessionLayout(button.getAttribute('data-session-layout-mode') || UI.DEFAULT_SESSION_LAYOUT);
        });
      }

      const siteTitleInput = document.querySelector('#site-title-input');
      if (siteTitleInput) {
        const saveTitle = async () => {
          const generation = getAuthGeneration();
          if (titleSave === generation) return;
          titleSave = generation; titleFeedback = '';
          const value = siteTitleInput.value;
          const button = document.querySelector('#save-site-title');
          if (button) button.disabled = true;
          try { const saved = await saveSiteTitle(value); if (isAuthRequestCurrent(generation)) titleFeedback = saved ? 'Settings saved' : 'Settings were not saved. Retry.'; }
          finally { if (titleSave === generation) titleSave = null; if (isAuthRequestCurrent(generation)) render(); }
        };
        listenRendered(document.querySelector('#save-site-title'), 'click', saveTitle);
      }
      listenRendered(document.querySelector('#webhook-retry-button'), 'click', () => void refreshWebhookSettings());

      const webhookEnabledToggle = document.querySelector('#webhook-enabled-toggle');
      if (webhookEnabledToggle) {
        listenRendered(webhookEnabledToggle, 'change', (event) => {
          rememberFocusReturn(webhookEnabledToggle);
          void setWebhookEnabled(event.target.checked === true);
        });
      }

      const webhookCopyEndpointButton = document.querySelector('#webhook-copy-endpoint-button');
      if (webhookCopyEndpointButton) {
        listenRendered(webhookCopyEndpointButton, 'click', () => {
          void copyWebhookEndpoint();
        });
      }

      const webhookRotateKeyButton = document.querySelector('#webhook-rotate-key-button');
      if (webhookRotateKeyButton) {
        listenRendered(webhookRotateKeyButton, 'click', () => {
          requestWebhookKeyRotation(webhookRotateKeyButton);
        });
      }

      const webhookRotateCancelButton = document.querySelector('#webhook-rotate-cancel-button');
      if (webhookRotateCancelButton) {
        listenRendered(webhookRotateCancelButton, 'click', cancelWebhookKeyRotation);
      }

      const webhookRotateConfirmButton = document.querySelector('#webhook-rotate-confirm-button');
      if (webhookRotateConfirmButton) {
        listenRendered(webhookRotateConfirmButton, 'click', () => {
          void rotateWebhookKey();
        });
      }

      const webhookCopyKeyButton = document.querySelector('#webhook-copy-key-button');
      if (webhookCopyKeyButton) {
        listenRendered(webhookCopyKeyButton, 'click', () => {
          void copyWebhookKey();
        });
      }

      const webhookRevealKeyButton = document.querySelector('#webhook-reveal-key-button');
      if (webhookRevealKeyButton) {
        listenRendered(webhookRevealKeyButton, 'click', () => {
          state.webhook.keyVisible = !state.webhook.keyVisible;
          render();
        });
      }

      for (const button of document.querySelectorAll('[data-default-mode]')) {
        listenRendered(button, 'click', () => {
          applyDefaultThreadSettings({ collaborationMode: button.getAttribute('data-default-mode') || DEFAULT_COLLABORATION_MODE });
          render();
        });
      }

      for (const button of document.querySelectorAll('[data-default-permission-preset]')) {
        listenRendered(button, 'click', () => {
          applyDefaultThreadSettings({ accessPreset: button.getAttribute('data-default-permission-preset') || DEFAULT_PERMISSION_PRESET });
          render();
        });
      }
      const devicesButton = document.querySelector('#load-auth-devices');
      const loadDevices = async () => {
        const generation = getAuthGeneration();
        if (devicesLoad === generation) return;
        devicesLoad = generation;
        if (devicesButton) { devicesButton.disabled = true; devicesButton.setAttribute('aria-busy', 'true'); }
        try {
          const payload = await apiFetch('/api/auth/sessions');
          if (!isAuthRequestCurrent(generation)) return;
          state.authDevices = payload.sessions; state.authDevicesError = '';
        } catch (error) { if (!isAuthRequestCurrent(generation)) return; state.authDevicesError = error.message; }
        finally { if (devicesLoad === generation) devicesLoad = null; }
        if (isAuthRequestCurrent(generation)) render();
      };
      if (devicesButton) listenRendered(devicesButton, 'click', loadDevices);
      for (const button of document.querySelectorAll('[data-revoke-device], #revoke-other-devices')) {
        listenRendered(button, 'click', async () => {
          if (button.disabled || !globalThis.confirm(t(button.id === 'revoke-other-devices' ? 'Sign out all other devices?' : 'Sign out this device?'))) return;
          const generation = getAuthGeneration();
          button.disabled = true;
          try {
            const id = button.getAttribute('data-revoke-device');
            await apiFetch(id ? `/api/auth/sessions/${encodeURIComponent(id)}` : '/api/auth/sessions/revoke-others', { method: id ? 'DELETE' : 'POST' });
            if (isAuthRequestCurrent(generation)) await loadDevices();
          } catch (error) {
            if (!isAuthRequestCurrent(generation)) return;
            state.authDevicesError = error.message;
            render();
          }
          finally { button.disabled = false; }
        });
      }
    }

    return { renderAppSettingsSections, bindEvents };
  }
  scope.CodexWebAppSettingsView = { createRenderer };
}(globalThis));
