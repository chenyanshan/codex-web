const APP_BUILD_ID = '__CODEX_WEB_BUILD_ID__';
const UI = globalThis.CodexWebUi || {
  icon: () => '',
  segmentedControl: () => '',
};
const SESSION_PAGINATION_API = globalThis.CodexWebSessionPagination;
const TIMELINE_SYNC = globalThis.CodexWebTimelineReconciliation;
const {
  fileNameFromPath,
  formatAttachmentSize,
  mergeTimelineAttachments,
  normalizeTimelineAttachments,
  parseAttachmentPromptText,
} = globalThis.CodexWebAttachments;
const {
  decodeHtmlEntityText,
  isLegacyReportPath,
  isSessionFilePath,
  stripSessionFileLocationSuffix,
} = globalThis.CodexWebMarkdown;
const MARKDOWN_RENDERER = globalThis.CodexWebMarkdown.createRenderer({
  canRenderSessionFileLink: (value) => canRenderSessionFileLink(value),
});
const TOKEN_KEY = 'codexWebToken';
const SESSIONS_CACHE_KEY = 'codexWebSessionsCache';
const TIMELINE_CACHE_KEY = 'codexWebTimelineCache';
const WORKSPACE_STATE_KEY = 'codexWebWorkspaceState';
const TIMELINE_CACHE_VERSION = 3;
const FULL_MESSAGE_READ_FAILED = 'Could not load the full message.';
const FULL_MESSAGE_OFFLINE = 'Full message unavailable offline.';
const QUEUED_MESSAGES_KEY = 'codexWebQueuedMessages';
const SUBMISSION_OUTBOX_KEY = 'codexWebSubmissionOutbox';
const SUBMISSION_OUTBOX_ENTRY_PREFIX = `${SUBMISSION_OUTBOX_KEY}:`;
const SUBMISSION_OUTBOX_VERSION = 1;
const THEME_KEY = 'codexWebTheme';
const SITE_TITLE_KEY = 'codexWebSiteTitle';
const DEFAULT_THREAD_SETTINGS_KEY = 'codexWebDefaultThreadSettings';
const DEFAULT_THREAD_SETTINGS_VERSION_KEY = 'codexWebDefaultThreadSettingsVersion';
const DEFAULT_THREAD_SETTINGS_VERSION = '2';
const MESSAGE_FONT_SIZE_KEY = 'codexWebMessageFontSize';
const LANGUAGE_KEY = 'codexWebLanguage';
const DESKTOP_SIDEBAR_KEY = 'codexWebDesktopSidebarExpanded';
const MAX_TIMELINE_CACHE_SESSIONS = 5;
const MAX_TIMELINE_CACHE_ITEMS = 80;
const MAX_TIMELINE_CACHE_MAP_ITEMS = 24;
const MAX_TIMELINE_ITEM_TEXT = 12000;
const MAX_TIMELINE_SUMMARY_TEXT = 4000;
const MAX_TIMELINE_SUMMARY_ARRAY_ITEMS = 24;
const MAX_TIMELINE_SUMMARY_OBJECT_KEYS = 32;
const MAX_TIMELINE_SUMMARY_DEPTH = 4;
const MAX_SUBMISSION_OUTBOX_ITEMS = 50;
const SUBMISSION_RETRY_BASE_MS = 5_000;
const SUBMISSION_RETRY_MAX_MS = 5 * 60_000;
const SUBMISSION_REQUEST_TIMEOUT_MS = 30_000;
const MAX_PENDING_TURN_STOPS = 32;
const SUBMISSION_VISIBLE_FAILURE_ATTEMPT = 3;
const MIN_HYDRATED_COMPLETE_EXCHANGES = 2;
const DEFAULT_MODEL = '';
const DEFAULT_REASONING_EFFORT = '';
const LEGACY_DEFAULT_MODEL = 'gpt-5.4';
const LEGACY_DEFAULT_REASONING_EFFORT = 'xhigh';
const FALLBACK_REASONING_EFFORTS = ['low', 'medium', 'high', 'xhigh'];
const DEFAULT_COLLABORATION_MODE = 'default';
const DEFAULT_PERMISSION_PRESET = 'full-access';
const DEFAULT_APPROVAL_POLICY = 'never';
const DEFAULT_SANDBOX_MODE = 'danger-full-access';
const THEMES = Object.freeze([
  { id: 'retro', label: 'Retro', chromeColor: '#fcf9f2' },
  { id: 'dark-gold', label: 'Dark Gold', chromeColor: '#18181a' },
  { id: 'oled-black', label: 'OLED Black', chromeColor: '#000000' },
  { id: 'fresh-light', label: 'Fresh Light', chromeColor: '#f4f5f7' },
  { id: 'terminal', label: 'Terminal', chromeColor: '#11151a' },
]);
const THEME_IDS = THEMES.map((theme) => theme.id);
const DEFAULT_THEME = 'fresh-light';
const DEFAULT_SITE_TITLE = 'Codex Web';
const DEFAULT_MESSAGE_FONT_SIZE = 'medium';
const DEFAULT_LANGUAGE = 'en';
const SUPPORTED_LANGUAGES = ['en', 'zh-CN'];
const PROMPT_TEXTAREA_MAX_HEIGHT = 116;
const DESKTOP_PROMPT_TEXTAREA_MAX_HEIGHT = 220;
const PROMPT_EXPAND_LINE_THRESHOLD = 4;
const STREAM_STALE_MS = 30_000;
const STREAM_RECOVERY_CHECK_MS = 10_000;
const STREAM_HANDSHAKE_TIMEOUT_MS = 12_000;
const STREAM_RETRY_BASE_MS = 1_000;
const STREAM_RETRY_MAX_MS = 30_000;
const STREAM_RETRY_JITTER = 0.25;
const SESSION_RECONCILE_TIMEOUT_MS = 12_000;
const SESSION_TIMELINE_PAGE_TIMEOUT_MS = 12_000;
const APP_VERSION_CHECK_COOLDOWN_MS = 15_000;
const TIMELINE_PERSIST_DEBOUNCE_MS = 750;
const LOCAL_TURN_SYNC_GRACE_MS = 10_000;
const SESSION_DETAIL_CACHE_FRESH_MS = 3 * 60_000;
const DESKTOP_WORKSPACE_MIN_WIDTH = 980;
const EDGE_SWIPE_START_PX = 24;
const EDGE_SWIPE_TRIGGER_PX = 72;
const EDGE_SWIPE_MAX_VERTICAL_PX = 48;
const TIMELINE_FOLLOW_LATEST_TOLERANCE_PX = 24;
const NON_RUNTIME_STATUS_LABELS = new Set([
  'Checking auth',
  'Loading',
  'Restoring session',
  'Syncing sessions',
  'Logging in',
  'Login required',
  'Refreshing',
  'Starting session',
  'Loading session',
  'Starting turn',
  'Waiting for first response',
  'Request failed',
  'Stream failed',
  'Approval sent',
  'Approval resolved',
  'Interrupt requested',
  'Session archived',
  'Session favorited',
  'Favorite removed',
  'Creating share link',
  'Share link copied',
  'Share link ready',
  'Uploading attachment',
  'Attachment uploaded',
  'Upload failed',
]);
const UI_TRANSLATIONS = globalThis.CodexWebCopy;

const INITIAL_SITE_TITLE = normalizeSiteTitle(readBootstrapSiteTitle() || readOptionalStoredValue(SITE_TITLE_KEY));

const { pruneWorkMaps, serializeTimelineCache, deserializeTimelineCacheEntry, takeTimelineCacheSnapshot, takeHistoryCacheSnapshot, takeWorkCacheSnapshot, historyCacheBounds, restoredHistoryFields, isCacheMapPair, sanitizeCacheValue, cloneTimelineItem, fullHydratedTimelineFromSession, timelineTurnId, timelineProjectionIdentity, dedupeTimelineProjectionEntries, normalizeSessionTimeline, normalizeSessionTimelineItem } = globalThis.CodexWebTimelineModel.createModel({
  MAX_TIMELINE_CACHE_ITEMS,
  MAX_TIMELINE_CACHE_MAP_ITEMS,
  MAX_TIMELINE_ITEM_TEXT,
  MAX_TIMELINE_SUMMARY_TEXT,
  MAX_TIMELINE_SUMMARY_ARRAY_ITEMS,
  MAX_TIMELINE_SUMMARY_OBJECT_KEYS,
  MAX_TIMELINE_SUMMARY_DEPTH,
  normalizeStreamCursor,
  restrictedFinalAssistantItemsForTurn,
  timelineRoleForThreadItem,
  isFailureTurnStatus,
  runtimeTurnErrorMessage,
  firstInputForSession,
  restrictedFinalAssistantTimelineIndexes,
  sessionTurns,
  assistantTimelineEntryId,
  assistantProjectionMeta,
  normalizeAssistantProjectionPhase,
  isTurnInterruptTimeoutMessage,
  timelineMessageIdentity,
  normalizeTimelineMessageDisplay,
  isBackgroundMcpTransportFailure,
  isRecoverableToolRouterFailure,
  publicRuntimeTurnFailureMessage
});

const state = {
  token: readOptionalStoredValue(TOKEN_KEY) || '',
  authSession: null,
  models: [],
  codexConfigDefaults: { model: '', reasoningEffort: '' },
  projects: [],
  projectsLoaded: false,
  newProjectId: '',
  admin: {
    loading: false,
    loaded: false,
    settings: null,
    projects: [],
    users: [],
    roles: [],
    sessions: [],
    page: 'sessions',
    filterUserId: '',
    filterProjectId: '',
    filterState: 'all',
    editingProjectId: '',
    editingRoleId: '',
    editingUserId: '',
    editorKind: '',
    notice: '',
    sessionsNextCursor: null,
    sessionsHasMore: false,
    sessionsPage: 0,
    observedSessionError: '',
    observedSession: null,
    observedSessionLoading: false,
  },
  ...SESSION_PAGINATION_API.createState(),
  sessionArchiveOverrides: new Map(),
  reports: [],
  currentSessionFile: null,
  currentSessionFilePath: '',
  currentSessionFileContent: '',
  currentSessionFileBlob: null,
  currentSessionFileObjectUrl: '',
  currentSessionFileLoading: false,
  currentSessionFileError: '',
  currentSession: null,
  sessionId: null,
  activeSubmissionId: '',
  chatReturnView: 'sessions',
  draftSessionActive: false,
  view: 'sessions',
  selectedProjectKey: '',
  selectedProjectId: '',
  selectedProjectLabel: '',
  mobileSidebarOpen: false,
  desktopSidebarExpanded: UI.readStoredBoolean?.(DESKTOP_SIDEBAR_KEY) ?? null,
  desktopSettingsOpen: false,
  desktopOverlay: null,
  theme: normalizeTheme(readOptionalStoredValue(THEME_KEY)),
  sessionLayout: UI.readSessionLayout(),
  siteTitle: INITIAL_SITE_TITLE,
  globalSettings: {
    siteTitle: INITIAL_SITE_TITLE,
    canSetSiteTitle: false,
    publicSharesEnabled: false,
    loaded: false,
  },
  webhook: createWebhookSettingsState(),
  webhookRotateConfirmOpen: false,
  messageFontSize: normalizeMessageFontSize(readOptionalStoredValue(MESSAGE_FONT_SIZE_KEY)),
  language: normalizeLanguage(readOptionalStoredValue(LANGUAGE_KEY)),
  defaultThreadSettings: loadDefaultThreadSettings(),
  sortMode: 'time',
  sessionsScope: 'all',
  archiveConfirmSessionId: null,
  cwd: '',
  newCwd: '',
  turnId: null,
  pendingTurn: false,
  submissionSending: false,
  setupRequired: false,
  setupMessage: '',
  loginError: '',
  sharedSessionErrorKind: '',
  error: '',
  status: 'Checking auth',
  statusTone: 'warn',
  prompt: '',
  promptDrafts: new Map(),
  composerAttachments: [],
  queuedMessages: loadQueuedMessages(),
  expandedQueuedMessageId: '',
  submissionOutbox: loadSubmissionOutbox(),
  queuedMessageSending: false,
  composerCanExpand: false,
  composerExpanded: false,
  timelineShouldFollowLatest: true,
  model: DEFAULT_MODEL,
  reasoningEffort: DEFAULT_REASONING_EFFORT,
  collaborationMode: DEFAULT_COLLABORATION_MODE,
  settingsOpen: false,
  newSessionSettingsOpen: false,
  permissionPreset: DEFAULT_PERMISSION_PRESET,
  approvalPolicy: DEFAULT_APPROVAL_POLICY,
  sandboxMode: DEFAULT_SANDBOX_MODE,
  timeline: [],
  timelineProjectionComplete: true,
  sessionHistoryItems: [],
  sessionHistoryStartIndex: 0,
  sessionHistoryPending: false,
  sessionStatusPending: false,
  timelineCache: loadTimelineCache(),
  batches: new Map(),
  approvals: new Map(),
  streamAbortController: null,
  streamIncludesWorkDetails: false,
  locallyStartedTurnId: null,
  locallyStartedTurnAt: 0,
  latestTurnId: '',
  lastTurnEventSequence: null,
  lastTurnEventEpoch: '',
  lastTurnEventAt: 0,
  terminalTurnIds: new Set(),
  streamWasBackgrounded: false,
  shareDialog: null,
  workDetailsOpen: false,
  workDetailsTurnId: '',
  workDetailsPolicyPendingSessionId: '',
};

const { formatShortDate, formatShortDateTime, translateUi, t, translateText, localizeUiHtml, localizeUiHtmlOutsideProtectedHtml, restoreProtectedUiContentBlocks, protectUiContentBlocks, findProtectedUiContentRanges, isProtectedUiContentTag, hasHtmlClass, hasHtmlAttribute, localizeElement, localizeFragment, unescapeBasicHtml, decodeHtmlCodePoint } = globalThis.CodexWebLocalization.createRenderer({
  state,
  UI_TRANSLATIONS,
  normalizeLanguage,
  DEFAULT_LANGUAGE,
  escapeAttribute,
  escapeHtml
});

const SESSION_FILE_UI = globalThis.CodexWebLazyFeature.createFeature({
  stylesheet: `/session-file-viewer.css?v=${encodeURIComponent(APP_BUILD_ID)}`,
  globalName: "CodexWebFileViewer", path: "/session-file-viewer.js" + `?v=${encodeURIComponent(APP_BUILD_ID)}`,
  getOwner: () => authRequestGeneration, onError: handleApiError,
  asyncMethods: [], fallbacks: {},
  context: {
  localizeFragment,
  localizeElement,
  state,
  fileNameFromPath,
  t,
  sessionActivityState,
  escapeAttribute,
  escapeHtml,
  formatAttachmentSize,
  renderMarkdown, apiFetch, copyTextToClipboard, loadIsCurrent: isActiveSessionFileLoad, getOwner: () => recoveryOwnerKey(),
  isShareContext, render: () => renderSessionFileWithScrollPreserved(() => {}), onAuthError: handleApiError, listen: listenRendered,
}
});
const { loadResolvedSessionFile, bindFullDownload, discardFullDownload, renderDesktopSessionFileOverlay, renderSessionFileViewer, renderSessionFileViewerContent, normalizeSessionFile, sessionFilePlaceholder, sessionFileProtocolError, sessionFileErrorCode, decodeSessionFilePath, createTextFileBlob, createSessionFileObjectUrl, revokeSessionFileObjectUrl } = SESSION_FILE_UI;

const WEBHOOK_UI = globalThis.CodexWebLazyFeature.createFeature({
  globalName: "CodexWebWebhookSettings", path: "/webhook-settings.js" + `?v=${encodeURIComponent(APP_BUILD_ID)}`,
  getOwner: () => authRequestGeneration, onError: handleApiError,
  asyncMethods: ["refreshWebhookSettings"], fallbacks: {"renderWebhookSettingsSection": "<p class=\"meta\" role=\"status\">Loading webhook settings...</p>"},
  context: {
  state,
  t,
  escapeHtml,
  translateText,
  escapeAttribute,
  createWebhookSettingsState,
  handleApiError,
  isShareContext,
  getAuthRequestGeneration: () => authRequestGeneration,
  render,
  apiFetch,
  isAuthRequestCurrent,
  rememberFocusReturn,
  requestFocusRestore,
  copyTextToClipboard
}
});
const { renderWebhookSettingsSection, renderWebhookDialogs, renderWebhookRotateConfirmDialog, normalizeWebhookEndpointPath, normalizeWebhookKeyHint, webhookKeyHintDisplay, webhookEndpointUrl, applyWebhookSettingsPayload, webhookResponseKey, webhookErrorMessage, handleWebhookRequestError, refreshWebhookSettings, setWebhookEnabled, requestWebhookKeyRotation, cancelWebhookKeyRotation, rotateWebhookKey, copyWebhookEndpoint, copyWebhookKey } = WEBHOOK_UI;

const SESSION_PAGINATION = SESSION_PAGINATION_API.createController({
  state,
  apiFetch,
  getAuthRequestGeneration: () => authRequestGeneration,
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
  translate: t,
  escapeHtml,
  icon: (...args) => UI.icon(...args),
  onUnauthorized: error => handleApiError(error, { auth: true }),
  captureAnchor: captureSessionListAnchor,
  onWindowChanged: ({ mode }) => { sessionListMovement = mode; },
  isManaged: isMultiUserMode,
});

const COMPOSER_UI = UI.createComposerRenderer({
  formatAttachmentSize,
  translate: t,
  pendingQueuedMessagesForCurrentSession,
  queuedMessagesForCurrentSession,
  currentQueuedSessionId,
  removeQueuedMessage,
  renderChatWithTimelineRestored,
  copyTextToClipboard,
  getState: () => state,
  document,
  escapeHtml,
  canConfigureNewSessionDraft,
  composerStateClassName,
  hasUploadingComposerAttachments,
  isDesktopLayout,
  renderModelOptions,
  renderReasoningOptions,
  reasoningEffortForModel,
  listenRendered,
  render,
  rememberFocusReturn,
  requestFocusRestore,
});

const UPLOADS = globalThis.CodexWebAttachmentUpload.createController({
  current: () => ({ owner: currentDraftOwnerKey(), key: currentPromptDraftKey(), generation: authRequestGeneration, token: state.token,
    path: state.sessionId ? `/api/sessions/${encodeURIComponent(state.sessionId)}/attachments` : `/api/session-submission-attachments?${isMultiUserMode() ? `projectId=${encodeURIComponent(currentNewProjectId())}` : `cwd=${encodeURIComponent(state.cwd.trim())}`}` }),
  attachments: () => state.composerAttachments,
  normalize: normalizeUploadedAttachment,
  changed: (scope, items, progressOnly) => {
    const visible = currentPromptDraftKey() === scope.key;
    if (visible) state.composerAttachments = items;
    if (progressOnly) {
      if (visible) for (const attachment of items.filter(item => item.status === 'uploading')) {
        const node = document.querySelector(`[data-attachment-id="${attachment.id}"] .attachment-status`);
        if (node) node.textContent = `${t('Uploading')} ${attachment.progress || 0}%`;
      }
      return;
    }
    const saved = promptDraftStore.read(scope.owner)[scope.key];
    promptDraftStore.write(scope.owner, scope.key, { prompt: visible ? state.prompt : saved?.prompt || '', attachments: items, updatedAt: Date.now() });
    if (!visible) return;
    const failed = items.find(item => item.status === 'failed');
    state.error = failed?.error || '';
    if (!state.pendingTurn) { state.status = items.some(item => item.status === 'uploading') ? 'Uploading attachment' : failed ? 'Upload failed' : 'Attachment uploaded'; state.statusTone = failed ? 'danger' : 'success'; }
    renderChatAtLatestIfFollowing(() => {});
  },
});

const adminAssetVersion = `?v=${encodeURIComponent(APP_BUILD_ID)}`;
const ADMIN_UI = globalThis.CodexWebLazyFeature.createFeature({
  globalName: 'CodexWebAdminUi',
  path: `/admin-ui.js${adminAssetVersion}`,
  stylesheet: `/admin-ui.css${adminAssetVersion}`,
  dependencies: [
    { globalName: 'CodexWebAdminData', path: `/admin-data.js${adminAssetVersion}` },
    { globalName: 'CodexWebAdminEditor', path: `/admin-editor.js${adminAssetVersion}` },
  ],
  getOwner: () => authRequestGeneration,
  context: {
    state, sessionDisplayTitle, document, t, escapeHtml, escapeAttribute,
    localizeElement, localizeFragment, renderPageNav, renderAdminSettingsSection,
    projectVisibleName, formatShortDateTime, shorten, isDesktopLayout,
    renderChatContent: options => localizeFragment(renderChatContent(options)),
    apiFetch, isAdminPrincipal, getGeneration: () => authRequestGeneration, isAuthRequestCurrent,
    handleApiError, render, listenRendered, cancelSessionOpen, openAdminObservedSession,
  },
});
const RUNTIME_SETTINGS = globalThis.CodexWebLazyFeature.createFeature({
  globalName: 'CodexWebRuntimeSettings', path: `/runtime-settings.js?v=${encodeURIComponent(APP_BUILD_ID)}`,
});

const appSettingsContext = {
  state, document, UI, themes: THEMES, t, escapeHtml, escapeAttribute, formatShortDateTime,
  renderThreadSettingsControls, renderAdminSettingsSection, renderWebhookSettingsSection,
  isManagedMultiUserPrincipal, isCachedAuthPrincipalPending, canSetSiteTitle, normalizeSiteTitle,
  getAuthGeneration: () => authRequestGeneration, currentSubmissionOwnerKey,
  getRuntimeReloadOwner: () => runtimeReloadOwner, loadRuntimeSettings: () => RUNTIME_SETTINGS.ensure(),
  isAuthRequestCurrent, apiFetch, listenRendered, render, rememberFocusReturn,
  setMessageFontSize, applyLanguage, applyTheme, setSessionLayout, saveSiteTitle,
  applyDefaultThreadSettings, reasoningEffortForModel, DEFAULT_LANGUAGE, DEFAULT_MESSAGE_FONT_SIZE,
  DEFAULT_THEME, DEFAULT_SITE_TITLE, DEFAULT_COLLABORATION_MODE, DEFAULT_PERMISSION_PRESET,
  setWebhookEnabled, copyWebhookEndpoint, requestWebhookKeyRotation, cancelWebhookKeyRotation,
  rotateWebhookKey, copyWebhookKey, refreshWebhookSettings,
};
const APP_SETTINGS = globalThis.CodexWebLazyFeature.createFeature({
  globalName: 'CodexWebAppSettingsView', path: `/app-settings-view.js${adminAssetVersion}`,
  stylesheet: `/settings-ui.css${adminAssetVersion}`, context: appSettingsContext,
});
let appSettingsView = null;
let appSettingsLoadFailed = false;

const app = document.querySelector('#app');
let composerResizeObserver = null;
let composerOffsetRun = 0;
let observedComposer = null, observedHeader = null;
let composerOffsetValues = [];
let composerStatusNode = null, composerStatusHtml = '';
let composerErrorNode = null, composerErrorHtml = '';
let boundTimeline = null;
let resizeFrame = null;
let resizeFollowLatest = false;
let renderedDesktopLayout = null;
let pullToRefreshCleanup = null;
let edgeSwipeStart = null;
let promptFocusRestoreTimer = null;
let promptFocusLayoutTimer = null;
let promptRestoreRun = 0;
let sessionListViewport = null;
let sessionListMovement = '';
let timelineScrollTrackingElement = null;
let timelinePagingIntent = null;
let sessionFileTimelineSnapshot = null;
let chatTimelineForegroundSnapshot = null;
let chatTimelineViewportSnapshot = null;
let nextTimelineRestoreSnapshot = null;
let sharedSessionLoadPromise = null;
let streamRecoveryTimer = null;
let streamRecoveryPromise = null;
let streamRecoveryKey = '';
let sessionReconcileKey = '';
let sessionReconcileRetry = { owner: '', failures: 0, after: 0 };
let timelineRevision = 0;
let timelineContentRevision = 0;
let submissionDeliveryRevision = 0;
let approvalDecisionRevision = 0;
const displayTimelineIndexes = new WeakMap();
const orderedTimelineGenerations = new WeakMap();
const SESSION_HISTORY_POOL = globalThis.CodexWebSessionHistoryWindow.createWindow();
const authoritativeHistoryRows = new WeakSet();
let sessionHistoryPoolOwner = '';
const HISTORY_ANCHOR_UNAVAILABLE = 'Reading position could not be restored. Retry or return to latest.';
const deferredCanonicalUsers = new Map();
let pendingLatestSessionOpen = null;
const recoveryOwnerKey = () => `${authRequestGeneration}:${sessionNavigationGeneration}:${state.sessionId || ''}`;
const SESSION_SETTINGS = globalThis.CodexWebSettingsUI.createSessionSettingsSaver({
  current: () => ({ identity: `${authRequestGeneration}:${state.token}`, owner: recoveryOwnerKey(), sessionId: state.sessionId }),
  apiFetch, upsertSession, t, escapeHtml, listen: listenRendered, onAuthError: handleApiError,
  onMissing: (error, sessionId) => handleMissingSession(error, '', sessionId),
  render: () => withTimelineScrollPreserved(() => render()),
});
let sessionReconcilePromise = null;
let sessionReconcileForceDetail = false;
let streamReconnectTimer = null;
let streamReconnectAttempt = 0;
let activeStreamTurnId = '';
let workspaceRestoredFromCache = false;
let passiveDesktopSessionId = '';
let appVersionCheckPromise = null;
let lastAppVersionCheckAt = 0;
let timelinePersistTimer = null;
let chatDynamicUiFramePending = false;
let chatTimelineDirty = false;
let turnReplayPresentation = null;
const dirtyTimelineEntryIds = new Set();
let sessionFileLoadAbortController = null;
let sessionTimelinePageRequest = null;
let activeMessageReaderId = '';
const MESSAGE_RENDER_LIMIT = 24 * 1024;
const largeMessagePreviews = new WeakMap();
let renderEventController = null;
let timelineEventController = null;
const { renderApproval, resolveApproval, checkApprovalStatus, retireApprovalDecisions, reconcileApprovalDecisions, applyApprovalResolution, clearApprovalDecisions }
  = globalThis.CodexWebApprovalUi.createController({
    state, t, escapeHtml, escapeAttribute, getGeneration: () => authRequestGeneration, recoveryOwnerKey,
    apiFetch, readApprovalStatus: (sessionId, item) => loadSessionOpenData.readApprovalStatus(sessionId, item),
    isCachedAuthPrincipalPending, isReadOnlySession, sessionTurns, isTerminalTurnStatus, handleApiError, handleMissingSession,
    replaceApprovalProjection, setSessionSummaryActivity, renderWorkspace: render,
    changed: () => { approvalDecisionRevision++; }, timeoutMs: SUBMISSION_REQUEST_TIMEOUT_MS,
  });
const pendingTurnStops = new Set();
let lastTurnStopError = null;
let authRequestGeneration = 0;
let runtimeReloadOwner = {};
let sessionNavigationGeneration = 0;
let backgroundSessionAttentionRequest = null;
let backgroundSessionAttentionOffset = 0;
const adminObservedRequests = globalThis.CodexWebRequestContext.createRequestContext();
const sessionOpenRequests = globalThis.CodexWebRequestContext.createRequestContext();
// Delay the storage getter until a controller's guarded operation. Failures
// still reach its normal persistence checks, including unsaved-draft feedback.
const browserStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: (key) => localStorage.removeItem(key),
};
const promptDraftStore = globalThis.CodexWebDrafts.createStore(browserStorage);
const SESSION_READING = globalThis.CodexWebSessionReading.createController({
  getSessionId: () => state.sessionId || '', getOwner: currentDraftOwnerKey,
  getTimeline: () => {
    const timeline = document.querySelector('#timeline');
    return timeline?.getAttribute('data-session-id') === String(state.sessionId || '') ? timeline : null;
  },
  resolveAnchorId: id => visibleTimelineItems().find(item => item.id === id || item.timeline?.aliases?.includes(id))?.id || id,
  getFollowing: () => state.timelineShouldFollowLatest,
  setFollowing: (following) => { state.timelineShouldFollowLatest = following; syncReadingControls(); },
  isLatestWindow: () => state.timelineWindowEnd == null && state.currentSession?.timelineHasNewer !== true,
  storage: browserStorage,
});
function cancelSessionOpen() {
  sessionNavigationGeneration++;
  backgroundSessionAttentionRequest?.controller.abort();
  backgroundSessionAttentionRequest = null;
  MESSAGE_PREVIEW.disposeAll(); dismissWorkDetails(); clearMarkdownCache(); loadSessionOpenData.cancel(); SESSION_READING.flush();
  sessionOpenRequests.cancel(); adminObservedRequests.cancel(); state.admin.observedSessionLoading = false;
  SESSION_RENAME.invalidate(); state.sessionHistoryPending = false; state.sessionStatusPending = false;
}

let lastViewportWidth = typeof window?.innerWidth === 'number' ? window.innerWidth : 0;
let lastViewportHeight = typeof window?.innerHeight === 'number' ? window.innerHeight : 0;
let activeFocusScopeKey = '';
let focusReturnTarget = null;
let pendingFocusRestore = false;
let submissionDrainPromise = null;
let submissionRetryTimer = null;
let lastConnectionFeedback = '';
const submissionRequestControllers = new Map();
const SUBMISSION_DELIVERY = globalThis.CodexWebSubmissionDelivery.createController({
  get: id => state.submissionOutbox.get(id), owns: submissionBelongsToCurrentOwner,
  save: upsertSubmissionOutboxEntry, request: apiFetch, controllers: submissionRequestControllers,
  generation: () => authRequestGeneration, timeoutMs: SUBMISSION_REQUEST_TIMEOUT_MS,
  retryDelay: submissionRetryDelay, schedule: scheduleSubmissionRetry,
  changed: (entry, { interactive, checking }) => {
    state.submissionSending = interactive;
    if (!entry) return;
    if (isActiveNewSessionSubmission(entry) || state.sessionId === entry.sessionId) {
      state.status = checking ? 'Confirm send result' : entry.status === 'pending' ? 'Waiting to send' : 'Sending to server';
      state.statusTone = 'warn'; state.error = '';
      renderChatAtLatestIfFollowing(() => {});
    } else renderSessionListAfterBackgroundUpdate();
  },
  accepted: (entry, result, payload, options) => {
    state.submissionSending = false;
    return completeDeliveredSubmission(entry, result, payload, options);
  },
  failed: (entry, error) => {
    state.submissionSending = false;
    if (isSteerSubmissionEntry(entry) && isActiveTurnNotSteerableError(error) && error?.payload?.outcomeUnknown !== true) {
      error = { ...error, payload: { ...error?.payload, retryable: true, manualRetryRequired: true, outcomeUnknown: false,
        message: 'Could not add to the current turn. Your message is saved; you can retry.' } };
    }
    failSubmissionDelivery(entry, error, { wasActiveDraft: isActiveNewSessionSubmission(entry) });
  },
  reset: resetSubmissionAfterAuthChange, authError: handleApiError,
  storageError: (error, { accepted = false } = {}) => { state.error = error?.message || 'Could not save this message for delivery.'; state.status = accepted ? 'Server received' : 'Send failed'; state.statusTone = accepted ? 'warn' : 'danger'; render(); },
});

let retainedTimeline = null;
let renderedTimeline = null;
let timelineRenderPass = null;
const TIMELINE_DOM_WINDOW = 80;
const markdownResultCache = new Map();
const MAX_MARKDOWN_CACHE_BYTES = 4 * 1024 * 1024;
let markdownResultCacheBytes = 0;
let promptDraftPersistTimer = null;

const SESSION_RENAME = globalThis.CodexWebLazyFeature.createFeature({
  globalName: 'CodexWebSessionRename', path: `/session-rename.js${adminAssetVersion}`,
  getOwner: recoveryOwnerKey, asyncMethods: ['open'],
  onError: () => handleApiError(new Error('Could not load this view. Try again.')),
  context: {
    state, t, escapeHtml, escapeAttribute, render, listen: listenRendered, apiFetch, canRename: canRenameSession,
    rememberFocus: rememberFocusReturn, restoreFocus: requestFocusRestore,
    applyName(id, title) {
      const update = (session) => session?.id === id ? { ...session, title } : session;
      state.currentSession = update(state.currentSession);
      state.sessions = state.sessions.map(update);
      for (const scope of Object.keys(state.sessionsByScope)) state.sessionsByScope[scope] = state.sessionsByScope[scope].map(update);
      persistSessionsCache();
    },
  },
});

const SESSION_ATTENTION = globalThis.CodexWebSessionAttention.createController({ storage: browserStorage, owner: currentDraftOwnerKey });

const loadSessionOpenData = globalThis.CodexWebSessionLoader.createLoader({
  state, apiFetch, isFatalSessionOpenError, timelinesHaveStableOverlap, mergeLatestTimelineHistory, getOwner: recoveryOwnerKey,
});
const MESSAGE_PREVIEW = globalThis.CodexWebLazyFeature.createFeature({
  globalName: 'CodexWebMessagePreview', path: `/message-preview.js?v=${encodeURIComponent(APP_BUILD_ID)}`,
  getOwner: recoveryOwnerKey,
  stylesheet: `/message-preview.css?v=${encodeURIComponent(APP_BUILD_ID)}`,
  context: {
    state, readMessage: loadSessionOpenData.readMessage, normalizeSessionTimelineItem, matchesHistoryAnchor,
    hasVerifiedSessionHistory, canViewCurrentWorkDetails, isManagedMultiUserPrincipal, syncCurrentWorkDetailsAccessFromSessions,
    captureTimelineViewport, replaceTimelineEntry, refreshChatDynamicUi, timelineMessageNode,
    restoreTimelineViewport, scheduleCurrentTimelineSave, readFailed: FULL_MESSAGE_READ_FAILED,
    t, escapeHtml, readerChanged: id => { activeMessageReaderId = id; },
    readSharedSession: (token, signal) => apiFetch(`/api/share/${encodeURIComponent(token)}/session`, { signal, skipAuth: true }),
    owner: recoveryOwnerKey, scope: messagePreviewScope, offline: FULL_MESSAGE_OFFLINE,
    isShared: isShareContext, isObserved: isAdminObservedSession, exceedsBudget: exceedsMessageRenderBudget,
    findRow: id => visibleTimelineItems().find(item => item.id === id),
    localText(item) {
      const entry = state.submissionOutbox.get(item.submissionId);
      return submissionBelongsToCurrentOwner(entry) ? entry.text : null;
    },
    render, stopStream, savePromptDraftForCurrentSession, handleApiError,
    clearSharedRead: () => { sharedSessionLoadPromise = null; },
    handleUnavailable: (error, sessionId) => (error?.status === 403 || isMissingSessionError(error))
      && handleMissingSession(error, '', sessionId, { accessDenied: true }),
  },
});

const CONNECTION = globalThis.CodexWebNetworkRecovery.createConnectionState({
  state, owner: () => `${authRequestGeneration}:${state.token}`, request: apiFetch,
  changed: () => { syncComposerStatusDisplay(); syncComposerErrorDisplay(); },
  canCheck: () => state.token && state.authSession && !isShareContext() && document.visibilityState !== 'hidden',
  recover: async () => {
    const sessionId = state.sessionId;
    if (!sessionId) return true;
    const session = await refreshCurrentSessionStatus();
    return state.sessionId === sessionId && session?.id === sessionId;
  },
});
const API_CLIENT = globalThis.CodexWebNetworkRecovery.createApiClient({ state, connection: CONNECTION, rename: {
  capture: () => SESSION_RENAME.capture() || { revision: 0, token: state.token },
  reconcile: (payload, request) => SESSION_RENAME.reconcile(payload, request) || payload,
} });
const { buildApiError, streamResponseHeader, parseStreamResetValue, forEachCooperatively, createTurnReplay } = globalThis.CodexWebNetworkRecovery;

const AUTH_RECOVERY = globalThis.CodexWebNetworkRecovery.createAuthRecovery({
  state, apiFetch, getGeneration: () => authRequestGeneration, isAuthRequestCurrent, render, isCachedAuthPrincipalPending,
  currentSubmissionOwnerKey, replayActiveTurnAfterPrincipalConfirmation, resolvePendingWorkDetailsPolicy,
  refreshProjectsList, refreshSessionsList, applyGlobalSettingsPayload, initializeDefaultThreadSettingsFromCodex,
  restoreWorkspaceStateFromCache, applySessionSettings, syncRuntimeStatusFromSession, restoreTurnEventCursor,
  applyDefaultSettings, connectActiveTurnStream, reconcileCurrentSessionInBackground, drainSubmissionOutbox,
  handleApiError, currentSessionScope, wasWorkspaceRestored: () => workspaceRestoredFromCache, t, escapeHtml,
});

let workView = null;
let workContentRevision = 0;
let workDialogGeneration = 0;
let workViewError = '';
let workViewLoadPromise = null;
let workViewLoadAttempts = 0;
let workStylesPromise = null;
let workStylesLoaded = false;
let cachedSettingsDrawer = null;
const OBSERVATION_RECOVERY = globalThis.CodexWebNetworkRecovery.createObservationRecovery({
  getState: () => state, getOwner: recoveryOwnerKey,
  eligible: () => Boolean(state.authSession && !isCachedAuthPrincipalPending() && state.sessionId && navigator.onLine !== false && document.visibilityState !== 'hidden'),
  refresh: () => refreshCurrentSessionMetadata(), onChange: () => syncQuestionView(),
});
const QUESTIONS = globalThis.CodexWebLazyFeature.createFeature({
  globalName: 'CodexWebOwnedQuestionView', path: `/user-input-view.js?v=${encodeURIComponent(APP_BUILD_ID)}`,
  getOwner: questionOwnerKey, asyncMethods: ['sync'], manualRetry: true, fallbacks: { focused: null },
  onError: () => { const node = document.querySelector('#user-input-questions'); if (node && !node.querySelector('[data-question-retry]')) { node.hidden = false; node.innerHTML = `<p class="meta">${escapeHtml(t('Questions could not be loaded.'))}</p><button class="ghost" data-question-retry>${escapeHtml(t('Retry'))}</button>`; node.querySelector('button')?.addEventListener('click', () => { QUESTIONS.retry(); node.replaceChildren(); syncQuestionView(); }); } },
  context: {
  globalName: 'CodexWebUserInput', factory: 'createUserInputView', selector: '#user-input-questions',
  stylesheet: `/user-input-view.css?v=${encodeURIComponent(APP_BUILD_ID)}`,
  getOwner: questionOwnerKey, getRequests: () => state.currentSession?.userInputRequests || [],
  getVerified: () => !OBSERVATION_RECOVERY.isPending() && navigator.onLine !== false && !AUTH_RECOVERY.needsRecovery() && !state.sessionStatusPending && !state.sessionStatusError,
  context: { apiFetch, getIdentity: () => currentSubmissionOwnerKey(), getSessionId: () => state.sessionId, t },
} });

bootstrap();
applyTheme(state.theme, { persist: false });
UI.applySessionLayout(state, state.sessionLayout, { persist: false });
applySiteTitle(state.siteTitle, { persist: false });
applyMessageFontSize(state.messageFontSize, { persist: false });
applyLanguage(state.language, { persist: false });
registerServiceWorker();
setupPwaPullToRefresh();
setupEdgeSwipeBackNavigation();
setupAppVersionRefresh();
setupStreamRecoveryWatchdog();
setInterval(refreshRuntimeFeedback, 1000);
document.addEventListener('visibilitychange', onVisibilityChange);
document.addEventListener('click', handleSessionSettingsOutsideClick);
document.addEventListener('click', COMPOSER_UI.handleSettingsOutsideClick);
document.addEventListener('keydown', handleFocusScopeKeydown);
window.addEventListener('resize', handleWindowResize);
window.addEventListener('pagehide', () => { SESSION_READING.remember(); SESSION_READING.flush(); });
window.addEventListener('pageshow', onPageResume);
window.addEventListener('focus', onPageResume);
window.addEventListener('online', onNetworkOnline);
window.addEventListener('storage', onSubmissionStorageChange);
window.addEventListener('pagehide', flushScheduledTimelineSave);
window.addEventListener('pagehide', () => savePromptDraftForCurrentSession());
globalThis.CodexWebBoot?.ready();

// Optional UI state must not prevent the login screen from loading. Outbox
// writes keep their own strict failure handling; these helpers never write it.
function readOptionalStoredValue(key) {
  try { return localStorage.getItem(key); } catch (_error) { return null; }
}

function removeOptionalStoredValue(key) {
  try { localStorage.removeItem(key); } catch (_error) { /* Storage may be denied. */ }
}

function bootstrap() {
  if (isShareRoute()) {
    render();
    void loadSharedSessionFromLocation();
    return;
  }
  if (!state.token) {
    render();
    setLoggedOut();
    return;
  }
  state.authSession = createCachedAuthSession();
  state.sessionsLoading = true;
  state.sessionsLoadingScope = currentSessionScope();
  state.status = 'Loading';
  state.statusTone = 'warn';
  restoreSessionsFromCacheForScope('all');
  restoreWorkspaceStateFromCache();
  render();
  void restoreAuth();
  if (workspaceRestoredFromCache) {
    connectActiveTurnStream({ forceReconnect: true });
  }
}

function isShareRoute() {
  return /^\/share\/[^/]+$/u.test(window.location?.pathname || '');
}

function shareTokenFromLocation() {
  const match = String(window.location?.pathname || '').match(/^\/share\/([^/]+)$/u);
  try { return match?.[1] ? decodeURIComponent(match[1]) : ''; } catch (_error) { return ''; }
}

async function loadSharedSessionFromLocation() {
  if (sharedSessionLoadPromise) {
    return sharedSessionLoadPromise;
  }
  sharedSessionLoadPromise = loadSharedSessionFromLocationOnce().then((session) => {
    if (!session) sharedSessionLoadPromise = null;
    return session;
  }).catch((error) => {
    sharedSessionLoadPromise = null;
    throw error;
  });
  return sharedSessionLoadPromise;
}

async function loadSharedSessionFromLocationOnce() {
  const token = shareTokenFromLocation();
  if (!token) {
    setLoggedOut('Shared session not found');
    return null;
  }
  state.token = '';
  state.authSession = {
    id: 'share',
    createdAt: '',
    lastSeenAt: '',
    principal: {
      mode: 'share',
      isAdmin: false,
    },
  };
  state.status = 'Loading session';
  state.statusTone = 'warn';
  state.sharedSessionErrorKind = '';
  state.error = '';
  state.view = 'chat';
  state.chatReturnView = 'sessions';
  render();
  try {
    const payload = await apiFetch(`/api/share/${encodeURIComponent(token)}/session`, { skipAuth: true });
    const session = {
      ...(payload?.session || {}),
      mode: payload?.mode || 'share',
      readOnly: true,
    };
    state.sessionId = session.id;
    state.currentSession = session;
    state.cwd = '';
    state.reports = normalizeReports({ items: payload?.reports });
    state.timelineCache = new Map();
    applySessionSettings(session);
    restoreTimelineForSession(session, { fullHistory: true });
    syncRuntimeStatusFromSession(session);
    state.timelineShouldFollowLatest = true;
    state.status = 'Ready';
    state.statusTone = 'success';
    state.error = '';
    render();
    scrollTimelineToBottom();
    return session;
  } catch (error) {
    state.currentSession = null;
    state.sessionId = null;
    state.timeline = [];
    state.timelineCache = new Map();
    state.reports = [];
    state.cwd = '';
    clearSessionFileState();
    state.sharedSessionErrorKind = [401, 403, 404, 410].includes(error?.status) ? 'unavailable' : 'temporary';
    state.error = state.sharedSessionErrorKind === 'unavailable' ? 'Share link unavailable' : 'Shared session could not load';
    state.status = state.error;
    state.statusTone = 'danger';
    render();
    return null;
  }
}

function restoreAuth(options) { return AUTH_RECOVERY.restore(options); }

function createCachedAuthSession() {
  return {
    id: 'cached',
    createdAt: '',
    lastSeenAt: '',
  };
}

function readWorkspaceState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(WORKSPACE_STATE_KEY) || 'null');
    const sessionId = typeof parsed?.sessionId === 'string' ? parsed.sessionId.trim() : '';
    return {
      view: parsed?.view === 'chat' && sessionId ? 'chat' : 'sessions',
      sessionId,
      summary: parsed?.owner && parsed.owner === currentDraftOwnerKey() && parsed.summary?.id === sessionId
        ? normalizeSessions({ items: [parsed.summary] })[0] : null,
      draft: parsed?.draft && parsed?.owner === currentDraftOwnerKey() ? parsed.draft : null,
    };
  } catch (_error) {
    removeOptionalStoredValue(WORKSPACE_STATE_KEY);
    return { view: 'sessions', sessionId: '' };
  }
}

function restoreWorkspaceStateFromCache() {
  const saved = readWorkspaceState();
  if (saved.draft && typeof saved.draft.cwd === 'string' && !isShareRoute()) {
    state.cwd = saved.draft.cwd; state.newProjectId = saved.draft.projectId || '';
    state.sessionId = null; state.currentSession = null; state.draftSessionActive = true;
    state.view = isDesktopLayout() ? 'sessions' : 'chat';
    restorePromptDraftForSession(currentPromptDraftKey());
    return true;
  }
  if (saved.view !== 'chat' || !saved.sessionId || isShareRoute()) {
    return false;
  }
  const session = state.sessions.find((item) => item.id === saved.sessionId) || saved.summary;
  if (!session || isReadOnlySession(session)) {
    return false;
  }
  state.sessionId = session.id;
  state.currentSession = session;
  state.cwd = session.cwd || '';
  state.view = 'chat';
  state.chatReturnView = 'sessions';
  state.draftSessionActive = false;
  restorePromptDraftForSession(session.id);
  applySessionSettings(session);
  restoreTimelineForSession(session, { ...readOnlyTimelineRestoreOptions(session), latest: true });
  const runtimeStatus = syncRuntimeStatusFromSession(session, { source: 'stale' });
  if (runtimeStatus.activeTurnId) {
    restoreTurnEventCursor(session.id, runtimeStatus.activeTurnId);
  }
  setTimelineOpenPositionForSession(session);
  pendingLatestSessionOpen = { owner: recoveryOwnerKey(), snapshot: latestTimelineViewportSnapshot() };
  workspaceRestoredFromCache = true;
  passiveDesktopSessionId = '';
  return true;
}

function persistWorkspaceState({ view = state.view, sessionId = state.sessionId } = {}) {
  if (!state.token || isShareContext()) {
    return;
  }
  const normalizedSessionId = String(sessionId || '').trim();
  const canRestoreChat = view === 'chat'
    && normalizedSessionId
    && state.chatReturnView !== 'admin'
    && !normalizedSessionId.startsWith('local-submission:')
    && !isReadOnlySession(state.currentSession);
  try {
    localStorage.setItem(WORKSPACE_STATE_KEY, JSON.stringify({
      view: canRestoreChat ? 'chat' : 'sessions',
      sessionId: canRestoreChat ? normalizedSessionId : '',
      summary: canRestoreChat && state.currentSession?.id === normalizedSessionId
        ? serializeSessionSummaryForCache(state.currentSession) : null,
      savedAt: Date.now(),
      owner: currentDraftOwnerKey(),
      draft: state.draftSessionActive ? { cwd: state.cwd, projectId: state.newProjectId } : null,
    }));
  } catch (error) {
    console.warn('[codex-web] workspace state persist failed', error);
  }
}

function clearWorkspaceState() {
  removeOptionalStoredValue(WORKSPACE_STATE_KEY);
}

function setLoggedOut(message = '') {
  clearTimeout(promptDraftPersistTimer); promptDraftPersistTimer = null;
  state.draftStorageFailed = false;
  clearApprovalDecisions();
  state.draftSettingsEdited = {};
  cancelSessionOpen();
  SESSION_READING.clear();
  UPLOADS.clear();
  authRequestGeneration += 1;
  runtimeReloadOwner = {};
  workspaceRestoredFromCache = false;
  passiveDesktopSessionId = '';
  resetSendingSubmissionsAfterAuthChange();
  for (const controller of submissionRequestControllers.values()) {
    controller.abort();
  }
  submissionRequestControllers.clear();
  submissionDrainPromise = null;
  if (submissionRetryTimer) {
    clearTimeout(submissionRetryTimer);
    submissionRetryTimer = null;
  }
  cancelSessionFileLoad();
  clearSessionFileState();
  clearScheduledTimelineSave();
  removeOptionalStoredValue(SESSIONS_CACHE_KEY);
  removeOptionalStoredValue(TIMELINE_CACHE_KEY);
  clearWorkspaceState();
  state.authSession = null;
  sessionListViewport = null;
  sessionListMovement = '';
  SESSION_PAGINATION.resetAllState({ incrementRequestId: true });
  state.sessionArchiveOverrides = new Map();
  state.reports = [];
  state.projects = [];
  state.projectsLoaded = false;
  state.newProjectId = '';
  ADMIN_UI.clear();
  state.admin = {
    loading: false,
    loaded: false,
    settings: null,
    projects: [],
    users: [],
    roles: [],
    sessions: [],
    page: 'sessions',
    filterUserId: '',
    filterProjectId: '',
    filterState: 'all',
    editingProjectId: '',
    editingRoleId: '',
    editingUserId: '',
    observedSession: null,
    observedSessionLoading: false,
  };
  state.sessionId = null;
  state.currentSession = null;
  state.activeSubmissionId = '';
  state.draftSessionActive = false;
  state.view = 'sessions';
  state.selectedProjectKey = '';
  state.selectedProjectId = '';
  state.selectedProjectLabel = '';
  state.mobileSidebarOpen = false;
  state.desktopSettingsOpen = false;
  state.desktopOverlay = null;
  state.shareDialog = null;
  state.webhook = createWebhookSettingsState();
  state.webhookRotateConfirmOpen = false;
  dismissWorkDetails();
  state.workDetailsPolicyPendingSessionId = '';
  state.globalSettings = {
    siteTitle: state.siteTitle,
    canSetSiteTitle: false,
    publicSharesEnabled: false,
    loaded: false,
  };
  state.authDevices = null;
  state.sortMode = 'time';
  state.sessionsScope = 'all';
  state.archiveConfirmSessionId = null;
  state.cwd = '';
  state.newCwd = '';
  state.turnId = null;
  state.pendingTurn = false;
  state.submissionSending = false;
  state.lastTurnEventSequence = null;
  state.lastTurnEventEpoch = '';
  state.lastTurnEventAt = 0;
  state.terminalTurnIds = new Set();
  state.streamWasBackgrounded = false;
  state.streamIncludesWorkDetails = false;
  state.timeline = [];
  resetSessionHistoryWindow();
  state.timelineCache = new Map();
  state.batches = new Map();
  state.approvals = new Map();
  state.status = 'Login required';
  state.statusTone = 'warn';
  state.error = '';
  state.loginError = message;
  state.prompt = '';
  state.promptDrafts = new Map();
  state.composerAttachments = [];
  applyDefaultSettings();
  stopStream();
  render();
}

function isAuthRequestCurrent(requestGeneration) {
  return requestGeneration === authRequestGeneration;
}

function questionOwnerKey() {
  return state.authSession && !isCachedAuthPrincipalPending() && state.sessionId && !isReadOnlySession(state.currentSession)
    ? JSON.stringify([currentSubmissionOwnerKey(), state.sessionId]) : '';
}
function renderQuestionSlot(owner = questionOwnerKey()) {
  return owner ? `<div id="user-input-questions" data-reconcile-key="${escapeAttribute(owner)}" data-owned-view="questions" hidden></div>` : '';
}
function destroyQuestionView() { QUESTIONS.destroy(); }
function syncQuestionView() {
  if (state.currentSession?.userInputRequests?.length || globalThis.CodexWebOwnedQuestionView) QUESTIONS.sync();
}

function timelinePresentation() {
  const index = displayTimelineIndex();
  const owner = questionOwnerKey();
  const hasEarlier = hasMoreSessionHistory(index.length);
  return { items: index.select(state.timelineWindowEnd), owner, hasEarlier, context: [
    authRequestGeneration, sessionNavigationGeneration, state.sessionId, state.language, state.sessionLayout,
    isShareContext(), isReadOnlySession(state.currentSession), canViewCurrentWorkDetails(), owner, hasEarlier,
    state.sessionHistoryError, state.sessionStatusError, state.sessionHistoryPending, state.sessionStatusPending,
    sessionTimelinePageRequest?.direction, approvalDecisionRevision, submissionDeliveryRevision,
  ] };
}

function sameTimelineContext(previous, next) {
  return previous && next.context.every((value, index) => value === previous.context[index]);
}

function sameTimelineItems(previous, next) {
  return previous === next || previous.length === next.length && next.every((item, index) => item === previous[index]);
}

function render() {
  composerStatusNode = composerErrorNode = null;
  composerStatusHtml = composerErrorHtml = '';
  renderedDesktopLayout = isDesktopLayout();
  rememberSessionListScroll();
  if (sessionHistoryPoolOwner && !hasVerifiedSessionHistory()) {
    if (state.sessionHistoryItems === SESSION_HISTORY_POOL.snapshot().items) state.sessionHistoryItems = [];
    if (!state.sessionId && !state.activeSubmissionId) state.timeline = [];
    clearSessionHistoryPool();
  }
  const questionFocus = QUESTIONS.focused();
  const oldTimeline = document.querySelector('#timeline');
  const viewport = SESSION_READING.isCurrent(nextTimelineRestoreSnapshot) ? nextTimelineRestoreSnapshot : captureTimelineViewport();
  const promptRestoreSnapshot = capturePromptRestoreState();
  const workReading = workView?.readingState();
  beginRenderEventBindings();
  detachTimelineScrollTracking();
  clearManagedInert();
  if (state.setupRequired) {
    renderedTimeline = null;
    workView?.dispose();
    destroyQuestionView();
    app.innerHTML = '';
    app.appendChild(renderSetup());
    bindGlobalEvents();
    bindTimelineActionEvents();
    resetComposerOffset();
    return;
  }
  if (!state.authSession) {
    renderedTimeline = null;
    workView?.dispose();
    destroyQuestionView();
    cachedSettingsDrawer = null;
    app.innerHTML = '';
    app.appendChild(renderLogin());
    bindGlobalEvents();
    bindTimelineActionEvents();
    resetComposerOffset();
    return;
  }
  markVisibleSessionResultRead();
  const pass = { previousNode: oldTimeline, presentation: null };
  timelineRenderPass = pass;
  try {
    const nextMain = renderMain();
    const nextDrawer = nextMain.querySelector?.('.settings-drawer');
    const liveDrawer = app.querySelector?.('.settings-drawer');
    if (liveDrawer && !nextDrawer) { liveDrawer.remove(); cachedSettingsDrawer = liveDrawer; }
    if (nextDrawer && cachedSettingsDrawer) {
      reconcileWorkspaceNode(cachedSettingsDrawer, nextDrawer);
      nextDrawer.replaceWith(cachedSettingsDrawer);
      cachedSettingsDrawer = null;
    }
    if (app.firstElementChild) reconcileWorkspaceNode(app.firstElementChild, nextMain);
    else app.appendChild(nextMain);

    // A layout change may replace an ancestor of the retained timeline.
    const nextTimeline = document.querySelector('#timeline');
    if (retainedTimeline && nextTimeline && nextTimeline !== retainedTimeline) nextTimeline.replaceChildren(...retainedTimeline.childNodes);
    renderedTimeline = nextTimeline && pass.presentation ? { node: nextTimeline, presentation: pass.presentation } : null;
  } finally {
    timelineRenderPass = null;
    retainedTimeline = null;
  }
  bindGlobalEvents();
  bindTimelineActionEvents();
  syncQuestionView();
  if (questionFocus?.isConnected) questionFocus.focus({ preventScroll: true });
  syncWorkDetailsDialogContent(workReading);
  syncFocusScope();
  const timeline = document.querySelector('#timeline');
  if (timeline) {
    syncComposerOffset();
    attachTimelineScrollTracking({ updateInitial: false });
    syncTimelineHistoryBoundary();
    restoreTimelineViewport(viewport);
  } else {
    resetComposerOffset();
  }
  if (state.view === 'sessions') {
    restoreSessionListScroll();
  } else if (isDesktopWorkspaceView()) {
    restoreSessionListScroll();
  }
  schedulePromptRestore(promptRestoreSnapshot);
}

function reconcileWorkspaceNode(current, next) {
  if (current.nodeType !== next.nodeType || current.nodeName !== next.nodeName || current.id !== next.id
    || current.getAttribute?.('data-reconcile-key') !== next.getAttribute?.('data-reconcile-key')) {
    current.replaceWith(next);
    return;
  }
  if (current.nodeType === 3) { if (current.nodeValue !== next.nodeValue) current.nodeValue = next.nodeValue; return; }
  if (current.nodeType !== 1) return;
  if (current.hasAttribute('data-owned-view') && current.getAttribute('data-owned-view') === next.getAttribute('data-owned-view')) return;
  for (const attribute of [...current.attributes]) if (!next.hasAttribute(attribute.name)) current.removeAttribute(attribute.name);
  for (const attribute of next.attributes) if (current.getAttribute(attribute.name) !== attribute.value) current.setAttribute(attribute.name, attribute.value);
  if (current.id === 'timeline' && retainedTimeline === current) return;
  if (current.id === 'prompt-input') {
    if (current.value !== state.prompt) current.value = state.prompt;
    return;
  }
  const selectedValue = next.nodeName === 'SELECT' ? next.value : null;
  const desired = [...next.childNodes];
  for (let index = 0; index < desired.length; index += 1) {
    const target = desired[index];
    let existing = current.childNodes[index];
    if (target.id && existing?.id !== target.id) {
      const keyed = [...current.children].find((child) => child.id === target.id);
      if (keyed) { current.insertBefore(keyed, existing || null); existing = keyed; }
    }
    if (existing) reconcileWorkspaceNode(existing, target);
    else current.appendChild(target);
  }
  if (current.nodeName === 'SELECT') current.value = selectedValue;
  if (current.nodeName === 'INPUT') {
    if (['checkbox', 'radio'].includes(current.type)) current.checked = next.checked;
    else if (current.readOnly) current.value = next.value;
  }
  while (current.childNodes.length > desired.length) {
    const removed = current.lastChild;
    removed.remove();
  }
}

function rememberFocusReturn(element = document.activeElement) {
  if (!element) {
    return;
  }
  const id = String(element.id || '').trim();
  if (id) {
    focusReturnTarget = { id };
    return;
  }
  for (const attribute of ['data-session-archive-request-id', 'data-session-id', 'data-session-file-path']) {
    const value = element.getAttribute?.(attribute);
    if (value) {
      focusReturnTarget = { attribute, value };
      return;
    }
  }
}

function requestFocusRestore() {
  pendingFocusRestore = true;
  activeFocusScopeKey = '';
}

function activeFocusScope() {
  if (SESSION_RENAME.isOpen()) return { key: 'session-rename', element: document.querySelector('[data-focus-scope="session-rename"]') };
  if (state.webhookRotateConfirmOpen) {
    return { key: 'webhook-rotate', element: document.querySelector('[data-focus-scope="webhook-rotate"]') };
  }
  if (state.workDetailsOpen) {
    return { key: 'work-details', element: document.querySelector('[data-focus-scope="work-details"]') };
  }
  if (state.shareDialog?.url) {
    return { key: 'share-dialog', element: document.querySelector('[data-focus-scope="share-dialog"]') };
  }
  if (state.archiveConfirmSessionId) {
    return { key: 'archive-dialog', element: document.querySelector('[data-focus-scope="archive-dialog"]') };
  }
  if (state.desktopOverlay === 'file') {
    return { key: 'session-file', element: document.querySelector('[data-focus-scope="session-file"]') };
  }
  if (state.mobileSidebarOpen) {
    return { key: 'mobile-projects', element: document.querySelector('[data-focus-scope="mobile-projects"]') };
  }
  if (state.settingsOpen) {
    return { key: 'session-settings', element: document.querySelector('[data-focus-scope="session-settings"]') };
  }
  if (state.desktopSettingsOpen) {
    return { key: 'desktop-settings', element: document.querySelector('[data-focus-scope="desktop-settings"]') };
  }
  return { key: '', element: null };
}

function syncFocusScope() {
  clearManagedInert();
  const scope = activeFocusScope();
  const shouldRestore = pendingFocusRestore;
  if (scope.element) {
    makeBackgroundInert(scope.element);
  }
  if (shouldRestore) {
    pendingFocusRestore = false;
    activeFocusScopeKey = scope.key;
    const returnTarget = focusReturnTarget;
    focusReturnTarget = null;
    requestAnimationFrame(() => {
      (resolveFocusReturnTarget(returnTarget) || focusFallbackElement())?.focus?.();
    });
    return;
  }
  if (!scope.element) {
    activeFocusScopeKey = scope.key;
    return;
  }
  if (
    scope.key === activeFocusScopeKey
    && scope.element.contains?.(document.activeElement) === true
  ) {
    return;
  }
  activeFocusScopeKey = scope.key;
  requestAnimationFrame(() => {
    const latest = activeFocusScope();
    if (latest.key !== scope.key || !latest.element) {
      return;
    }
    const initial = latest.element.querySelector?.('[data-initial-focus]')
      || focusableElements(latest.element)[0]
      || latest.element;
    if (initial === latest.element && !latest.element.hasAttribute?.('tabindex')) {
      latest.element.setAttribute?.('tabindex', '-1');
    }
    initial.focus?.();
  });
}

function makeBackgroundInert(scope) {
  let current = scope;
  while (current && current !== app) {
    const parent = current.parentElement;
    if (!parent) {
      break;
    }
    for (const sibling of parent.children || []) {
      if (sibling !== current) {
        markManagedInert(sibling);
      }
    }
    current = parent;
  }
}

function markManagedInert(element) {
  if (!element || element.hasAttribute?.('data-codex-managed-inert')) {
    return;
  }
  element.setAttribute?.('data-codex-managed-inert', 'true');
  element.setAttribute?.('data-codex-previous-inert', String(Boolean(element.inert)));
  const previousAriaHidden = element.getAttribute?.('aria-hidden');
  element.setAttribute?.('data-codex-previous-aria-hidden', previousAriaHidden == null ? '' : previousAriaHidden);
  element.inert = true;
  element.setAttribute?.('aria-hidden', 'true');
}

function clearManagedInert() {
  for (const element of document.querySelectorAll('[data-codex-managed-inert]')) {
    const previousInert = element.getAttribute?.('data-codex-previous-inert') === 'true';
    const previousAriaHidden = element.getAttribute?.('data-codex-previous-aria-hidden');
    element.inert = previousInert;
    if (previousAriaHidden) {
      element.setAttribute?.('aria-hidden', previousAriaHidden);
    } else {
      element.removeAttribute?.('aria-hidden');
    }
    element.removeAttribute?.('data-codex-managed-inert');
    element.removeAttribute?.('data-codex-previous-inert');
    element.removeAttribute?.('data-codex-previous-aria-hidden');
  }
}

function focusableElements(scope) {
  if (!scope?.querySelectorAll) {
    return [];
  }
  return [...scope.querySelectorAll('a[href], button:not([disabled]), summary, iframe, input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter((element) => {
      if (element.hidden || element.inert === true || element.getAttribute?.('aria-hidden') === 'true') return false;
      if (element.matches?.(':disabled')) return false;
      if (element.hasAttribute?.('tabindex') && Number(element.getAttribute('tabindex')) < 0) return false;
      if (element.closest?.('[hidden], [inert], [aria-hidden="true"]')) return false;
      if (element.getClientRects && !element.getClientRects().length) return false;
      const visibility = window.getComputedStyle?.(element)?.visibility;
      if (visibility === 'hidden' || visibility === 'collapse') return false;
      for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        if (ancestor.tagName === 'DETAILS' && !ancestor.open) {
          const summary = [...ancestor.children].find(child => child.tagName === 'SUMMARY');
          if (summary !== element && !summary?.contains(element)) return false;
        }
        if (ancestor === scope) break;
      }
      return true;
    });
}

function resolveFocusReturnTarget(target) {
  if (!target) {
    return null;
  }
  if (target.id) {
    return document.querySelector(`#${target.id}`);
  }
  if (target.attribute && target.value) {
    return [...document.querySelectorAll(`[${target.attribute}]`)]
      .find((element) => element.getAttribute?.(target.attribute) === target.value) || null;
  }
  return null;
}

function focusFallbackElement() {
  return document.querySelector('#settings-toggle')
    || document.querySelector('#mobile-sidebar-toggle-button')
    || document.querySelector('#open-new-session-button')
    || document.querySelector('main');
}

function handleFocusScopeKeydown(event) {
  if (event.target?.closest?.('dialog[open]')) return;
  if (event.key === 'Escape' && closeFocusScope()) {
    event.preventDefault?.();
    event.stopPropagation?.();
    return;
  }
  if (event.key !== 'Tab') {
    return;
  }
  const scope = activeFocusScope().element;
  if (!scope) {
    return;
  }
  const focusable = focusableElements(scope);
  if (!focusable.length) {
    event.preventDefault?.();
    scope.focus?.();
    return;
  }
  const currentIndex = focusable.indexOf(document.activeElement);
  if (event.shiftKey && currentIndex <= 0) {
    event.preventDefault?.();
    focusable.at(-1)?.focus?.();
  } else if (!event.shiftKey && (currentIndex < 0 || currentIndex === focusable.length - 1)) {
    event.preventDefault?.();
    focusable[0]?.focus?.();
  }
}

function closeFocusScope(kind = '') {
  if ((!kind || kind === 'session-rename') && SESSION_RENAME.isOpen()) { SESSION_RENAME.close(); return true; }
  if ((!kind || kind === 'webhook-rotate') && state.webhookRotateConfirmOpen) {
    cancelWebhookKeyRotation();
    return true;
  }
  if ((!kind || kind === 'work-details') && state.workDetailsOpen) {
    closeWorkDetails();
    return true;
  }
  if ((!kind || kind === 'share') && state.shareDialog?.url) {
    closeShareDialog();
    return true;
  }
  if ((!kind || kind === 'archive') && state.archiveConfirmSessionId) {
    cancelArchiveSession();
    return true;
  }
  if ((!kind || kind === 'session-file') && (state.desktopOverlay === 'file' || state.view === 'file')) {
    closeSessionFileViewer();
    return true;
  }
  if ((!kind || kind === 'mobile-projects') && state.mobileSidebarOpen) {
    closeMobileSidebar();
    return true;
  }
  if ((!kind || kind === 'settings') && state.settingsOpen) {
    requestFocusRestore();
    state.settingsOpen = false;
    withTimelineScrollPreserved(() => render());
    return true;
  }
  if ((!kind || kind === 'new-session-settings') && state.newSessionSettingsOpen) {
    requestFocusRestore();
    state.newSessionSettingsOpen = false;
    render();
    return true;
  }
  if ((!kind || kind === 'desktop-settings') && state.desktopSettingsOpen) {
    requestFocusRestore();
    state.desktopSettingsOpen = false;
    render();
    return true;
  }
  return false;
}

function closeShareDialog() {
  if (!state.shareDialog) {
    return;
  }
  requestFocusRestore();
  state.shareDialog = null;
  render();
}

function resetSessionHistoryWindow() {
  cancelSessionTimelinePageLoad();
  if (sessionHistoryPoolOwner && !state.sessionId) state.timeline = [];
  clearSessionHistoryPool();
  state.timelineWindowEnd = null;
  state.sessionHistoryRetryDirection = null;
  state.sessionHistoryItems = [];
  state.sessionHistoryStartIndex = 0;
  state.timelineShouldFollowLatest = true;
}

function currentPromptDraftKey() {
  return state.sessionId || (state.draftSessionActive ? `draft:${state.newProjectId || state.cwd || 'default'}` : '');
}

function currentDraftOwnerKey() {
  if (state.authSession?.principal) return currentSubmissionOwnerKey();
  try {
    const saved = JSON.parse(localStorage.getItem('codexWebDraftOwner') || 'null');
    return saved?.token === state.token ? saved.owner : '';
  } catch { return ''; }
}
function persistPromptDrafts({ preserveOnAuthExpiry = false } = {}) {
  clearTimeout(promptDraftPersistTimer);
  promptDraftPersistTimer = null;
  const owner = currentDraftOwnerKey();
  const key = currentPromptDraftKey();
  if (!owner || !key) return;
  const attachments = (state.composerAttachments || []).filter((item) => item.status === 'ready' && item.uploaded?.localPath);
  const draft = { prompt: state.prompt || '', attachments, updatedAt: Date.now() };
  const saved = promptDraftStore.write(owner, key, draft);
  const changed = state.draftStorageFailed !== !saved;
  state.draftStorageFailed = !saved;
  if (state.draftSessionActive) persistWorkspaceState();
  if (changed) syncComposerStatusDisplay();
  return saved || preserveOnAuthExpiry && promptDraftStore.remember(owner, key, draft);
}
function savePromptDraftForCurrentSession() {
  const key = currentPromptDraftKey();
  if (!key) return;
  const prompt = String(state.prompt || '');
  if (prompt) setBoundedEntry(state.promptDrafts, key, prompt, 50);
  else state.promptDrafts.delete(key);
  // Flush the departing draft synchronously; ordinary typing is debounced below.
  persistPromptDrafts();
}
function schedulePromptDraftSave() {
  clearTimeout(promptDraftPersistTimer);
  promptDraftPersistTimer = setTimeout(savePromptDraftForCurrentSession, 300);
}
function restorePromptDraftForSession(sessionId) {
  const owner = currentDraftOwnerKey();
  const recovered = state.authSession?.principal ? promptDraftStore.recovered(owner, sessionId) : undefined;
  const draft = recovered === undefined ? promptDraftStore.read(owner)[sessionId] : recovered;
  state.prompt = state.promptDrafts.get(sessionId) ?? draft?.prompt ?? '';
  state.composerAttachments = UPLOADS.restore(owner, sessionId, Array.isArray(draft?.attachments) ? draft.attachments : []);
  if (recovered) state.draftStorageFailed = true;
}
function clearPromptDraftForCurrentSession() {
  const owner = currentDraftOwnerKey();
  const key = currentPromptDraftKey();
  UPLOADS.clearDraft(owner, key);
  if (key) state.promptDrafts.delete(key);
  state.prompt = '';
  clearTimeout(promptDraftPersistTimer);
  promptDraftPersistTimer = null;
  const cleared = promptDraftStore.write(owner, key, null);
  if (!cleared && owner && key && state.authSession?.principal) {
    state.draftStorageFailed = !promptDraftStore.remember(owner, key, null);
  }
  resetComposerExpansionState();
}

function resetComposerExpansionState() {
  state.composerCanExpand = false;
  state.composerExpanded = false;
}

function migrateDraftPromptToSession(sessionId) {
  if (!sessionId) {
    return;
  }
  const draftKey = `draft:${state.newProjectId || state.cwd || 'default'}`;
  if (state.promptDrafts.has(draftKey) && !state.promptDrafts.has(sessionId)) {
    setBoundedEntry(state.promptDrafts, sessionId, state.promptDrafts.get(draftKey) || '', 50);
  }
  state.promptDrafts.delete(draftKey);
}

function currentQueuedSessionId() {
  return state.sessionId || '';
}

function queuedMessagesForSession(sessionId) {
  if (!sessionId) {
    return [];
  }
  const messages = state.queuedMessages.get(sessionId);
  return Array.isArray(messages) ? messages : [];
}

function queuedMessagesForCurrentSession() {
  return queuedMessagesForSession(currentQueuedSessionId());
}

function pendingQueuedMessagesForSession(sessionId) {
  return queuedMessagesForSession(sessionId).filter((message) => message?.sending !== true);
}

function pendingQueuedMessagesForCurrentSession() {
  return pendingQueuedMessagesForSession(currentQueuedSessionId());
}

function enqueueQueuedMessage(sessionId, text) {
  const normalizedText = String(text || '').trim();
  if (!sessionId || !normalizedText) {
    return null;
  }
  const previous = queuedMessagesForSession(sessionId);
  if (previous.length >= 20 || !state.queuedMessages.has(sessionId) && state.queuedMessages.size >= 50) return null;
  const message = {
    id: `queued_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    text: normalizedText,
    createdAt: new Date().toISOString(),
  };
  state.queuedMessages.set(sessionId, [...previous, message]);
  if (!persistQueuedMessages()) {
    if (previous.length) state.queuedMessages.set(sessionId, previous);
    else state.queuedMessages.delete(sessionId);
    return null;
  }
  return message;
}

function setQueuedMessageSending(sessionId, messageId, sending, { renderAfter = false } = {}) {
  if (!sessionId || !messageId) {
    return false;
  }
  const messages = queuedMessagesForSession(sessionId);
  let changed = false;
  const nextMessages = messages.map((message) => {
    if (message.id !== messageId) {
      return message;
    }
    changed = true;
    return {
      ...message,
      sending: Boolean(sending),
    };
  });
  if (!changed) {
    return false;
  }
  state.queuedMessages.set(sessionId, nextMessages);
  persistQueuedMessages();
  if (renderAfter) {
    render();
  }
  return true;
}

function restoreStaleQueuedMessagesForSession(sessionId) {
  if (!sessionId || state.pendingTurn || state.queuedMessageSending) {
    return false;
  }
  const messages = queuedMessagesForSession(sessionId);
  let changed = false;
  const nextMessages = messages.map((message) => {
    if (message?.sending !== true) {
      return message;
    }
    changed = true;
    return {
      ...message,
      sending: false,
    };
  });
  if (!changed) {
    return false;
  }
  state.queuedMessages.set(sessionId, nextMessages);
  persistQueuedMessages();
  return true;
}

function removeQueuedMessage(sessionId, messageId) {
  if (!sessionId || !messageId) {
    return;
  }
  const nextMessages = queuedMessagesForSession(sessionId).filter((message) => message.id !== messageId);
  if (nextMessages.length) {
    state.queuedMessages.set(sessionId, nextMessages);
  } else {
    state.queuedMessages.delete(sessionId);
  }
  persistQueuedMessages();
  render();
}

function renderSetup() {
  const shell = document.createElement('div');
  shell.className = 'shell';
  shell.innerHTML = localizeFragment(`
    <div class="center-screen">
      <section class="panel stack">
        <div>
          <h1>${escapeHtml(t('Setup required'))}</h1>
          <p class="meta">${escapeHtml(translateText(state.setupMessage || 'Password not configured.'))}</p>
        </div>
        <pre class="command">codex-web auth set-password</pre>
      </section>
    </div>
  `);
  return localizeElement(shell);
}

function renderLogin() {
  const shell = document.createElement('div');
  shell.className = 'shell';
  shell.innerHTML = localizeFragment(`
    <div class="center-screen">
      <form class="panel stack" id="login-form">
        <div>
          <h1>${escapeHtml(state.siteTitle)}</h1>
          <p class="meta">${escapeHtml(t('Password login for this device.'))}</p>
        </div>
        <div class="field">
          <label for="username">${escapeHtml(t('Username'))}</label>
          <input id="username" name="username" type="text" autocomplete="username">
        </div>
        <div class="field">
          <label for="password">${escapeHtml(t('Password'))}</label>
          <input id="password" name="password" type="password" autocomplete="current-password" required>
        </div>
        ${state.loginError ? `<p class="meta" style="color: var(--danger);">${escapeHtml(translateText(state.loginError))}</p>` : ''}
        <div class="actions">
          <button class="primary primary-action" type="submit">${escapeHtml(t('Log in'))}</button>
        </div>
      </form>
    </div>
  `);
  return localizeElement(shell);
}

function renderMain() {
  if (isShareView()) {
    return renderSharedSessionPage();
  }
  if (isDesktopWorkspaceView()) {
    return renderDesktopWorkspace();
  }
  if (state.view === 'settings') {
    return renderAppSettings();
  }
  if (state.view === 'admin') {
    return renderAdminConsole();
  }
  if (state.view === 'file') {
    return renderSessionFileViewer();
  }
  if (state.view === 'new') {
    return renderNewSession();
  }
  if (state.view === 'chat') {
    return renderChat();
  }
  return renderSessionList();
}

function isShareView() {
  return state.authSession?.principal?.mode === 'share'
    || state.currentSession?.mode === 'share'
    || isShareRoute();
}

function isShareContext() {
  return isShareView();
}

function renderSharedSessionPage() {
  const shell = document.createElement('div');
  shell.className = 'shell shared-session-shell';
  const loading = state.status === 'Loading session' && !state.currentSession;
  const retryable = state.sharedSessionErrorKind === 'temporary';
  const fileOpen = state.currentSession && state.view === 'file';
  shell.innerHTML = localizeFragment(`
    <div class="shared-session-page${fileOpen ? ' shared-file-page' : ''}">
      ${fileOpen ? renderSessionFileViewerContent() : state.currentSession ? `
        <main class="timeline shared-session-timeline" id="timeline" data-session-id="${escapeAttribute(state.sessionId || '')}" data-i18n-skip>${renderTimeline()}</main>
          ${UI.renderJumpLatest(state.timelineShouldFollowLatest, t('Back to latest'))}
      ` : `
        <main class="shared-session-empty">
          ${loading ? `<div class="empty-state" role="status">${escapeHtml(t('Loading session'))}</div>` : `
            <section class="shared-session-error" role="status">
              <h1>${escapeHtml(t(retryable ? 'Shared session could not load' : 'Share link unavailable'))}</h1>
              <p>${escapeHtml(t(retryable ? 'Check your connection and try again.' : 'Ask the sender for a new share link.'))}</p>
              ${retryable ? `<button type="button" class="primary" id="shared-session-retry-button">${escapeHtml(t('Try again'))}</button>` : ''}
            </section>`}
        </main>
      `}
    </div>
  `);
  return localizeElement(shell);
}

function renderDesktopWorkspace() {
  ensureDesktopActiveSession();
  const shell = document.createElement('div');
  shell.className = 'shell desktop-shell';
  shell.innerHTML = localizeFragment(`
    <div class="desktop-workspace${state.desktopSidebarExpanded ? ' sidebar-expanded' : ''}">
      ${renderDesktopProjectRail()}
      ${renderDesktopSessionPane()}
      <div class="desktop-workspace-pane-stack">
        ${renderDesktopChatPane()}
        ${state.desktopSettingsOpen ? renderDesktopSettingsPanel() : ''}
        ${state.desktopOverlay === 'file' ? renderDesktopSessionFileOverlay() : ''}
      </div>
    </div>
    ${renderArchiveConfirmModal()}${SESSION_RENAME.render()}
    ${renderWebhookDialogs()}
  `);
  return localizeElement(shell);
}

function renderDesktopProjectRail() {
  const sidebarLabel = state.desktopSidebarExpanded ? t('Collapse sidebar') : t('Expand sidebar');
  return `
    <aside class="desktop-project-rail${state.desktopSidebarExpanded ? ' expanded' : ''}" id="main-sidebar" aria-label="${escapeAttribute(t('Projects'))}">
      <header class="project-rail-header">
        <span class="project-rail-brand-mark" aria-hidden="true">${escapeHtml(projectMonogram(state.siteTitle))}</span>
        <div class="project-rail-brand" data-i18n-skip>${escapeHtml(state.siteTitle)}</div>
      </header>
      <nav class="project-rail-list" aria-label="${escapeAttribute(t('Projects'))}" data-i18n-skip>
        ${renderWorkspaceProjectList()}
      </nav>
      <div class="project-rail-footer">
        ${renderWorkspaceRailActions()}
        <button class="project-rail-action desktop-sidebar-toggle" type="button" id="desktop-sidebar-toggle-button" data-tooltip="${escapeAttribute(sidebarLabel)}" aria-label="${escapeAttribute(sidebarLabel)}" aria-expanded="${String(state.desktopSidebarExpanded)}">${UI.icon('arrowLeft', { className: 'project-rail-action-icon desktop-sidebar-toggle-icon' })}<span>${escapeHtml(sidebarLabel)}</span></button>
      </div>
    </aside>
  `;
}

function renderDesktopSessionPane() {
  return `
    <section class="desktop-session-pane">
      ${renderSessionListHeader({ desktop: true })}
      ${renderAdminConsoleLoadError()}
      <main class="session-list desktop-session-list" ${sessionListAttributes()}>${renderSessionCards()}</main>
    </section>
  `;
}

function renderDesktopChatPane() {
  if (state.view === 'new') {
    return `
      <section class="desktop-chat-pane desktop-new-pane">
        ${renderNewSessionContent({ desktop: true })}
      </section>
    `;
  }
  if (!state.currentSession && !state.sessionId && !state.cwd && !state.draftSessionActive) {
    return `
      <section class="desktop-chat-pane desktop-empty-pane">
        <div class="desktop-empty-state">
          <h2>No active session</h2>
          <p class="meta">Select a session in the middle pane or start a new one.</p>
          <button class="primary primary-action" type="button" id="desktop-empty-new-session-button">Start a new session</button>
        </div>
      </section>
    `;
  }
  return `
    <section class="desktop-chat-pane">
      ${renderChatContent({ desktop: true })}
    </section>
  `;
}

function ensureDesktopActiveSession() {
  if (!isDesktopLayout() || state.view === 'new' || state.sessionId || state.currentSession || state.draftSessionActive) {
    return;
  }
  const [firstSession] = sortedSessions();
  if (!firstSession) {
    return;
  }
  state.sessionId = firstSession.id;
  state.currentSession = firstSession;
  state.cwd = firstSession.cwd || '';
  passiveDesktopSessionId = firstSession.id;
  applySessionSettings(firstSession);
  restoreTimelineForSession(firstSession, { latest: true });
  setTimelineOpenPositionForSession(firstSession);
  syncRuntimeStatusFromSession(firstSession, { source: 'stale' });
}

function hasDesktopPointer() {
  return typeof window?.matchMedia === 'function'
    ? window.matchMedia('(hover: hover) and (pointer: fine)').matches
    : false;
}

function isDesktopLayout() {
  const viewportWidth = typeof window?.innerWidth === 'number' ? window.innerWidth : 0;
  const viewportHeight = typeof window?.innerHeight === 'number' ? window.innerHeight : 0;
  return hasDesktopPointer()
    && viewportWidth >= DESKTOP_WORKSPACE_MIN_WIDTH
    && viewportWidth > viewportHeight;
}

function isDesktopWorkspaceView() {
  return isDesktopLayout() && ['sessions', 'chat', 'new'].includes(state.view);
}

function handleWindowResize() {
  if (renderedDesktopLayout !== isDesktopLayout()) {
    if (resizeFrame !== null) { cancelAnimationFrame(resizeFrame); resizeFrame = null; }
    const follow = resizeFollowLatest; resizeFollowLatest = false;
    return applyWindowResize(follow);
  }
  if (resizeFrame !== null) return;
  resizeFollowLatest = state.timelineShouldFollowLatest && state.currentSession?.timelineHasNewer !== true;
  resizeFrame = requestAnimationFrame(() => { resizeFrame = null; const follow = resizeFollowLatest; resizeFollowLatest = false; applyWindowResize(follow); });
}

function applyWindowResize(wasFollowing = false) {
  const prevW = lastViewportWidth, prevH = lastViewportHeight;
  const nextW = typeof window?.innerWidth === 'number' ? window.innerWidth : prevW;
  const nextH = typeof window?.innerHeight === 'number' ? window.innerHeight : prevH;
  lastViewportWidth = nextW; lastViewportHeight = nextH;
  if (isMobileKeyboardResize(prevW, prevH, nextW, nextH)) return;
  const viewport = { ...captureTimelineViewport(), shouldFollowLatest: (wasFollowing || state.timelineShouldFollowLatest) && state.currentSession?.timelineHasNewer !== true };
  const before = [state.view, state.desktopOverlay, state.mobileSidebarOpen, state.desktopSettingsOpen];
  handleLayoutResize();
  const after = [state.view, state.desktopOverlay, state.mobileSidebarOpen, state.desktopSettingsOpen];
  if (renderedDesktopLayout !== isDesktopLayout() || before.some((v, i) => v !== after[i])) renderSessionFileWithScrollPreserved(() => {});
  else measureComposerOffset(true);
  restoreTimelineViewport(viewport);
}

function isMobileKeyboardResize(previousWidth, previousHeight, nextWidth, nextHeight) {
  if (hasDesktopPointer() || isDesktopLayout() || previousWidth <= 0 || previousHeight <= 0) {
    return false;
  }
  if (previousWidth !== nextWidth || previousHeight === nextHeight) {
    return false;
  }
  return isTextEntryElement(document.activeElement);
}

function isTextEntryElement(element) {
  const tagName = String(element?.tagName || '').toLowerCase();
  return tagName === 'textarea'
    || tagName === 'select'
    || (tagName === 'input' && !['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'].includes(String(element?.type || '').toLowerCase()));
}

function handleLayoutResize() {
  if (state.admin.observedSession && state.chatReturnView === 'admin' && ['chat', 'admin'].includes(state.view)) {
    state.view = isDesktopLayout() ? 'admin' : 'chat';
    return;
  }
  if (['admin', 'settings', 'new'].includes(state.view)) return;
  if (state.view === 'file' && (!isDesktopLayout() || isAdminObservedSession())) return;
  if (isDesktopLayout()) {
    state.mobileSidebarOpen = false;
    if (state.view === 'file') {
      state.view = 'sessions';
      state.desktopOverlay = 'file';
    }
    return;
  }
  passiveDesktopSessionId = '';
  state.desktopSettingsOpen = false;
  if (state.desktopOverlay === 'file') {
    state.desktopOverlay = null;
    state.view = 'file';
    return;
  }
  state.desktopOverlay = null;
  if (state.sessionId || state.draftSessionActive) {
    state.view = 'chat';
    return;
  }
  state.view = 'sessions';
}

function renderSessionList() {
  const shell = document.createElement('div');
  shell.className = 'shell';
  shell.innerHTML = localizeFragment(`
    ${renderMobileProjectDrawer()}
    <div class="screen page-screen">
      ${renderSessionListHeader()}
      ${renderAdminConsoleLoadError()}
      <main class="session-list" ${sessionListAttributes()}>${renderSessionCards()}</main>
    </div>
    ${renderArchiveConfirmModal()}${SESSION_RENAME.render()}
  `);
  return localizeElement(shell);
}

function renderSessionListHeader({ desktop = false } = {}) {
  const sortToggle = renderSessionSortToggle({ mobile: !desktop });
  if (!desktop) {
    return `
      <header class="topbar page-topbar mobile-session-topbar">
        <div class="topbar-main">
          <button class="ghost page-back-button mobile-sidebar-toggle-button" type="button" id="mobile-sidebar-toggle-button" aria-label="Projects">${renderSidebarButtonIcon()}</button>
          <div class="mobile-session-actions">
            ${sortToggle}
            <button class="ghost icon-button mobile-new-session-button" type="button" id="open-new-session-button" aria-label="New session" title="New session">${UI.icon('plus', { className: 'button-icon' })}</button>
          </div>
        </div>
      </header>
  `;
  }
  return `
      <header class="topbar page-topbar desktop-session-pane-topbar">
        <div class="session-pane-toolbar">
          ${sortToggle}
          <button class="ghost icon-button mobile-new-session-button" type="button" id="open-new-session-button" aria-label="New session" title="New session">${UI.icon('plus', { className: 'button-icon' })}</button>
        </div>
      </header>
  `;
}

function renderSessionSortToggle({ mobile = false } = {}) {
  return UI.segmentedControl({
    className: `sort-toggle${mobile ? ' mobile-session-sort-toggle' : ''}`,
    items: [
      { value: 'favorites', label: t('Favorites'), pressed: state.sortMode === 'favorites' },
      { value: 'time', label: t('Recents'), pressed: state.sortMode === 'time' },
      {
        value: 'archived',
        label: '',
        icon: 'archive',
        ariaLabel: t('Archived sessions'),
        title: t('Archived sessions'),
        pressed: state.sortMode === 'archived',
      },
    ],
  });
}

function renderAppSettings() {
  const shell = document.createElement('div');
  shell.className = 'shell';
  shell.innerHTML = localizeFragment(`
    <div class="screen page-screen settings-mobile-screen">
      <header class="settings-global-header"><h2>Settings</h2>${UI.closeButton('back-to-list-button')}</header>
      ${renderAppSettingsSections()}
    </div>
    ${renderWebhookDialogs()}
  `);
  return localizeElement(shell);
}

function renderDesktopSettingsPanel() {
  return `
    <div class="settings-modal-backdrop" data-modal-dismiss="desktop-settings">
    <aside class="${appSettingsView ? 'desktop-settings-panel' : 'confirm-dialog'}" role="dialog" aria-modal="true" aria-labelledby="desktop-settings-title" data-focus-scope="desktop-settings">
      <header class="${appSettingsView ? 'desktop-panel-header' : 'panel-heading'}">
        <h2 id="desktop-settings-title">Settings</h2>
        ${UI.closeButton('desktop-settings-close-button')}
      </header>
      ${renderAppSettingsSections()}
    </aside>
    </div>
  `;
}

function renderAppSettingsSections() {
  if (appSettingsView) return appSettingsView.renderAppSettingsSections();
  if (appSettingsLoadFailed) {
    return `<div class="history-load-error" role="alert"><span>${escapeHtml(t('Could not load this view. Try again.'))}</span><button class="ghost" type="button" id="retry-app-settings">${escapeHtml(t('Retry'))}</button></div>`;
  }
  return `<p class="history-load-pending" role="status">${escapeHtml(t('Loading settings…'))}</p>`;
}

function renderAdminSettingsSection({ title = 'System', showLoadingNote = false } = {}) {
  if (!isAdminPrincipal()) {
    return '';
  }
  const adminSettingsLoaded = state.admin.settings !== null;
  return `
        <section class="settings-section${title === 'System' ? ' admin-summary-section' : ''}">
          <div class="settings-section-title">${escapeHtml(title)}</div>
          <label class="settings-action-row admin-toggle-row">
            <span class="meta">Multi-user mode</span>
            <input id="admin-multi-user-toggle" type="checkbox"${state.admin.settings?.multiUserEnabled === true ? ' checked' : ''}${adminSettingsLoaded && !state.admin.settingsSaving ? '' : ' disabled'}>
          </label>
          ${adminSettingsLoaded ? `<div class="admin-mode-label"><span class="status-dot"></span>${escapeHtml(t(state.admin.settings?.multiUserEnabled === true ? 'Trusted team mode' : 'Single-user mode'))}</div>` : ''}
          ${showLoadingNote && !adminSettingsLoaded && !state.admin.settingsLoadError ? '<div class="meta">Loading admin settings...</div>' : ''}
          ${showLoadingNote && !adminSettingsLoaded && state.admin.settingsLoadError ? `<div class="admin-resource-error" role="alert"><span data-i18n-skip>${escapeHtml(t(state.admin.settingsLoadError))}</span><button class="ghost" type="button" id="retry-admin-settings">${escapeHtml(t('Retry'))}</button></div>` : ''}
          ${state.admin.settingsSaving ? `<div class="meta" role="status">${escapeHtml(t('Saving...'))}</div>` : ''}
          ${state.admin.settingsError ? `<div class="admin-editor-error" role="alert" data-i18n-skip>${escapeHtml(state.admin.settingsError)}</div>` : ''}
        </section>
  `;
}

function renderAdminConsole() {
  return ADMIN_UI.renderAdminConsole();
}

function renderAdminConsoleLoadError() {
  return state.admin.consoleLoadError && isAdminPrincipal()
    ? `<div class="history-load-error" role="alert"><span>${escapeHtml(t('Could not load this view. Try again.'))}</span><button class="ghost" type="button" id="retry-admin-console">${escapeHtml(t('Retry'))}</button></div>`
    : '';
}

function renderBackButtonIcon() {
  return UI.icon('arrowLeft', { className: 'button-icon button-icon-back' });
}


function renderMoreButtonIcon() {
  return UI.icon('more', { className: 'button-icon button-icon-more' });
}

function renderSidebarButtonIcon() {
  return UI.icon('menu', { className: 'button-icon button-icon-sidebar' });
}

function renderNewSession() {
  const shell = document.createElement('div');
  shell.className = 'shell';
  shell.innerHTML = localizeFragment(`
    ${renderMobileProjectDrawer()}
    <div class="screen page-screen">
      ${renderNewSessionContent()}
    </div>
  `);
  return localizeElement(shell);
}

function renderNewSessionContent({ desktop = false } = {}) {
  const sessionTargetPicker = renderNewSessionTargetPicker();
  const startDisabled = isMultiUserMode() && !currentNewProjectId();
  return `
    ${desktop
      ? `
        <header class="topbar chat-topbar desktop-chat-topbar">
          <div class="chat-nav">
            <div class="chat-nav-spacer" aria-hidden="true"></div>
            <div class="chat-title-stack">
              <div class="project-title">New Session</div>
              <div class="goal-status" data-status="unknown">${escapeHtml(currentProjectScopeTitle())}</div>
            </div>
            <div class="chat-nav-spacer" aria-hidden="true"></div>
          </div>
        </header>
      `
      : `
        ${renderPageNav('New Session')}
      `}
    <main class="new-session-page${desktop ? ' desktop-new-session-page' : ''}">
      <div class="new-session-hero">
        <h1 class="new-session-heading" data-i18n-skip>${escapeHtml(t('Start a new session'))}</h1>
        <form class="panel stack new-session-card bg-shared ring-theme" id="new-session-form">
          ${sessionTargetPicker}
          <div class="actions new-session-actions">
            <button class="ghost compact-button new-session-secondary-button" type="button" id="new-session-cancel-button">Back</button>
            <button class="primary ${desktop ? 'compact-button' : 'primary-action'} new-session-start-button" type="submit"${startDisabled ? ' disabled' : ''}>Start</button>
          </div>
        </form>
      </div>
    </main>
  `;
}

function renderNewSessionTargetPicker() {
  if (isMultiUserMode()) {
    return renderMultiUserNewSessionProjectPicker();
  }
  return renderNewSessionPathPicker();
}

function renderMultiUserNewSessionProjectPicker() {
  if (!state.projectsLoaded) {
    return `
      <div class="field">
        <label>Project</label>
        <div class="meta">Loading projects...</div>
      </div>
    `;
  }
  const projects = availableProjects();
  if (!projects.length) {
    return `
      <div class="field">
        <label for="new-project-select">Project</label>
        <select id="new-project-select" name="projectId" disabled>
          <option value="">No projects available</option>
        </select>
        <div class="meta">Ask an admin to assign a project before starting a session.</div>
      </div>
    `;
  }
  const currentProjectId = state.newProjectId || projects[0]?.id || '';
  return `
        <div class="field">
          <label for="new-project-select">Project</label>
          <select id="new-project-select" name="projectId" data-i18n-skip>
            ${projects.map((project) => `
              <option value="${escapeAttribute(project.id)}"${project.id === currentProjectId ? ' selected' : ''} data-i18n-skip>${escapeHtml(projectVisibleName(project, project.id))}</option>
            `).join('')}
          </select>
        </div>
  `;
}

function renderNewSessionPathPicker() {
  return `
        <div class="field">
          <label for="new-cwd-input">Project path</label>
          <textarea id="new-cwd-input" name="cwd" rows="3" placeholder="Use server default">${escapeHtml(state.newCwd || state.cwd)}</textarea>
        </div>
        ${renderPathChoices()}
  `;
}

function renderChat() {
  const shell = document.createElement('div');
  shell.className = 'shell';
  shell.innerHTML = localizeFragment(`
    <div class="screen">
      ${renderChatContent()}
    </div>
    ${renderArchiveConfirmModal()}${SESSION_RENAME.render()}
  `);
  return localizeElement(shell);
}

function renderChatContent({ desktop = false } = {}) {
  const composerClassName = composerStateClassName();
  const readOnly = isReadOnlySession(state.currentSession);
  const emptyDraft = canConfigureNewSessionDraft();
  return `
      <header class="topbar chat-topbar${desktop ? ' desktop-chat-topbar' : ''}">
        <div class="chat-nav">
          ${desktop ? '<div class="chat-nav-spacer" aria-hidden="true"></div>' : `<button class="ghost chat-back-button" type="button" id="back-to-list-button" aria-label="Sessions">${renderBackButtonIcon()}</button>`}
          <div class="chat-title-stack">
            <div class="project-title" title="${escapeAttribute(sessionDisplayTitle(state.currentSession))}" data-i18n-skip>${escapeHtml(sessionDisplayTitle(state.currentSession))}</div><div class="chat-context-row"><div class="chat-project-context" data-i18n-skip>${escapeHtml(projectNameForSession(state.currentSession, state.cwd))}</div>
            ${isAdminObservedSession() ? `<span class="admin-status-badge">${escapeHtml(t('Read only'))}</span>` : ''}
            ${renderGoalStatus()}
            ${desktop ? renderRuntimeFeedback() : ''}</div>
          </div>
          ${renderChatHeaderActions({ readOnly })}
        </div>
      </header>
      ${emptyDraft
        ? renderNewSessionEmptyState(composerClassName, { desktop })
        : `
          <main class="timeline" id="timeline" data-session-id="${escapeAttribute(state.sessionId || '')}" data-observer="${isAdminObservedSession()}" data-i18n-skip>${renderTimeline()}</main>
          ${UI.renderJumpLatest(state.timelineShouldFollowLatest, t('Back to latest'))}
          ${readOnly ? renderReadOnlyComposerNotice(state.currentSession) : renderComposer(composerClassName, { desktop })}
        `}
      ${renderShareDialog()}
      ${renderWorkDetailsDialog()}
  `;
}

function renderNewSessionEmptyState(composerClassName, { desktop = false } = {}) {
  const intro = state.sessionLayout === 'console'
    ? renderConsoleSessionIntro()
    : '<h1 class="new-session-slogan" data-i18n-skip>AI 只是工具，其回答未必正确无误。</h1>';
  return `
      <main class="new-session-empty-state">
        ${intro}
        ${renderComposer(composerClassName, { desktop, centered: true })}
      </main>
  `;
}

function renderConsoleSessionIntro() {
  const location = currentSessionLocation();
  return UI.renderConsoleSessionIntro({
    ariaLabel: t('Session context'),
    siteTitle: state.siteTitle,
    sessionLabel: t('New Session'),
    modelLabel: t('Model'),
    modelStatus: configuredSessionModelStatus(),
    directoryLabel: t('Directory'),
    location,
  });
}

function canConfigureNewSessionDraft() {
  return Boolean(
    state.draftSessionActive
      && !state.sessionId
      && !state.activeSubmissionId
      && state.timeline.length === 0
      && !state.pendingTurn,
  );
}

function renderChatHeaderActions({ readOnly }) {
  const canOpenSettings = !readOnly;
  if (!canOpenSettings) {
    return '<div class="chat-nav-spacer" aria-hidden="true"></div>';
  }
  return `
          <div class="chat-header-actions">
            ${!readOnly && state.pendingTurn && state.turnId ? `<button class="ghost icon-button chat-stop-button" id="visible-stop-button" type="button" aria-label="${escapeAttribute(t('Stop'))}" title="${escapeAttribute(t('Stop'))}"${stopTurnBusyAttributes()}>${UI.icon('stop', { className: 'button-icon' })}</button>` : ''}
            ${canOpenSettings ? `<button class="ghost icon-button settings-toggle-button" type="button" id="settings-toggle" aria-label="Session menu" title="Session menu" aria-expanded="${String(state.settingsOpen)}">${renderMoreButtonIcon()}</button>` : ''}
          </div>
  `;
}

function canShareCurrentSession() {
  return Boolean(
    state.globalSettings.publicSharesEnabled === true
      && state.authSession?.principal?.mode === 'multi'
      && state.sessionId
      && !state.draftSessionActive
      && !isReadOnlySession(state.currentSession),
  );
}

function canShowShareCurrentSession() {
  return Boolean(
    state.sessionId
      && !state.draftSessionActive
      && !isReadOnlySession(state.currentSession),
  );
}

function shareUnavailableReason() {
  if (!state.globalSettings.loaded) {
    return 'Checking sharing availability';
  }
  if (state.globalSettings.publicSharesEnabled !== true) {
    return 'Public sharing is disabled';
  }
  if (state.authSession?.principal?.mode !== 'multi') {
    return 'Available in trusted-team mode';
  }
  return '';
}

function renderShareDialog() {
  if (!state.shareDialog?.url) {
    return '';
  }
  return `
      <div class="modal-backdrop share-modal-backdrop" data-modal-dismiss="share">
        <section class="confirm-dialog share-dialog" role="dialog" aria-modal="true" aria-labelledby="share-dialog-title" data-focus-scope="share-dialog">
          <div>
            <div class="panel-heading"><h2 id="share-dialog-title">Share link</h2>${UI.closeButton('close-share-dialog-button', { initialFocus: false })}</div>
            <p class="meta">${escapeHtml(state.shareDialog.copied ? 'Copied to clipboard.' : 'Copy this read-only session link.')}</p>
          </div>
          <input id="share-link-input" class="share-link-input" type="text" readonly value="${escapeAttribute(state.shareDialog.url)}" data-initial-focus>
          <div class="actions">
            <button class="ghost compact-button" type="button" id="copy-share-link-button">Copy</button>
          </div>
        </section>
      </div>
  `;
}

function renderWorkDetailsDialog() {
  if (!state.workDetailsOpen || !state.workDetailsTurnId || !canViewCurrentWorkDetails()) {
    return '';
  }
  return `
      <div class="modal-backdrop work-details-backdrop" data-modal-dismiss="work-details">
        <section class="confirm-dialog work-details-dialog" role="dialog" aria-modal="true" aria-labelledby="work-details-title" data-focus-scope="work-details">
          <header class="work-details-header">
            <h2 id="work-details-title">${escapeHtml(t('Turn activity'))}</h2>
            ${UI.closeButton('close-work-details-button', { label: 'Close work details' })}
          </header>
          <div class="work-details-list" data-owned-view="work-details" data-i18n-skip data-reconcile-key="${escapeAttribute(workDetailsOwner())}">
            <p class="meta" role="status">${escapeHtml(t('Loading work details…'))}</p>
          </div>
        </section>
      </div>
  `;
}

function renderComposer(composerClassName, { desktop = false, centered = false } = {}) {
  const desktopComposer = desktop || hasDesktopPointer();
  const centeredClassName = centered ? ' is-centered' : '';
  return `
      <div class="composer-wrap ${composerClassName}${centeredClassName}">
        <div style="display:contents">${state.composerExpanded || centered ? '' : renderComposerStatus()}</div>
        <div style="display:contents">${renderQueuedMessages()}</div>
        <form class="composer bg-shared ring-theme ${composerClassName}${centeredClassName}" id="composer-form">
          <div id="session-settings-slot" style="display:contents">${state.settingsOpen && !state.composerExpanded ? renderSettingsDrawer() : ''}</div>
          <div style="display:contents">${COMPOSER_UI.renderSettingsPopover()}</div>
          <div style="display:contents">${state.error && !state.composerExpanded ? `<div class="composer-error" role="alert">${escapeHtml(shorten(state.error, 96))}</div>` : ''}</div>
          <div style="display:contents">${renderAttachmentTray()}</div>
          <input class="visually-hidden" id="attachment-input" type="file" multiple aria-label="Upload files">
          <div class="compact-composer-row">
            ${desktopComposer ? '' : COMPOSER_UI.renderLeadingControls()}
            ${COMPOSER_UI.renderMessageEditor({ desktop: desktopComposer })}
            ${desktopComposer ? '' : COMPOSER_UI.renderTrailingControls({ includeNewSessionSettings: true })}
          </div>
        </form>
      </div>
  `;
}

function renderQueuedMessages() {
  return COMPOSER_UI.renderQueuedMessages();
}

async function sendNextQueuedMessage(sessionId = state.sessionId) {
  if (!sessionId
    || sessionId !== state.sessionId
    || state.currentSession?.id !== sessionId
    || state.queuedMessageSending
    || state.pendingTurn
    || isReadOnlySession(state.currentSession)) {
    return false;
  }
  const [message] = pendingQueuedMessagesForSession(sessionId);
  if (!message) {
    return false;
  }
  state.queuedMessageSending = true;
  setQueuedMessageSending(sessionId, message.id, true, { renderAfter: true });
  try {
    await sendComposerMessage(message.text, {
      queuedMessageId: message.id,
      sessionId,
      includeComposerAttachments: false,
    });
    return true;
  } finally {
    state.queuedMessageSending = false;
  }
}

function renderReadOnlyComposerNotice(session) {
  if (isAdminObservedSession(session)) return '';
  const mode = session?.mode === 'share' ? 'Shared link' : 'Observer mode';
  return `
      <div class="composer-wrap read-only-composer-wrap">
        <div class="read-only-banner">
          <strong>${escapeHtml(mode)}</strong>
          <span>Read only</span>
        </div>
      </div>
  `;
}

function renderRuntimeFeedback(live = true) {
  if (!state.sessionId) return '';
  const [label, timing] = feedbackText();
  return `<div class="runtime-feedback"${live ? ' role="status"' : ''} title="${escapeAttribute(CONNECTION.presentation().detail)}">${escapeHtml(label)}<span class="runtime-timing">${escapeHtml(timing)}</span></div>`;
}
function feedbackText() {
  const s = state.currentSession || {}, now = Date.now(), age = (v) => v ? Math.max(0, Math.floor((now - v) / 1e3)) : null;
  const d = (v, name) => v == null ? '' : ` · ${t(name)} ${v >= 60 ? `${v / 60 | 0}m ${v % 60}s` : `${v}s`}`;
  const c = state.pendingTurn ? state.streamConnection === 'connected' ? 'Connected' : 'Syncing' : 'Turn finished';
  return [CONNECTION.label(t) || t(c), d(age(state.pendingTurn && s.turnStartedAt), 'Elapsed') + d(age(s.lastBusinessActivityAt), 'Last work activity')];
}
function refreshRuntimeFeedback() {
  if (document.visibilityState === 'hidden') return;
  for (const node of document.querySelectorAll('.runtime-feedback')) syncFeedback(node);
  const feedback = CONNECTION.presentation();
  const key = `${feedback.label}:${feedback.tone}:${feedback.detail}`;
  if (key !== lastConnectionFeedback) { lastConnectionFeedback = key; syncComposerStatusDisplay(); }
}
function syncFeedback(feedback) {
  if (!feedback) return;
  const [label, timing] = feedbackText(), text = feedback.firstChild, timingNode = feedback.querySelector('.runtime-timing');
  if (!text || !timingNode) return;
  if (text.nodeValue !== label) text.nodeValue = label;
  if (timingNode.textContent !== timing) timingNode.textContent = timing;
  const detail = CONNECTION.presentation().detail;
  if (feedback.getAttribute?.('title') !== detail) feedback.setAttribute?.('title', detail);
}

function renderGoalStatus(details = false) {
  const goal = state.currentSession?.goal;
  const objective = String(goal?.objective || '').trim();
  if (!objective) {
    return '';
  }
  const { status, label } = goalStatusDisplay(goal.status);
  if (details) return `<details><summary>${escapeHtml(t(label))}</summary><div class="goal-objective" data-i18n-skip>${escapeHtml(objective)}</div></details>`;
  return `
    <div class="goal-status" data-status="${escapeAttribute(status)}" data-i18n-skip>
      <span>${escapeHtml(t(label))}</span>
      <span class="goal-objective">${escapeHtml(objective)}</span>
    </div>
  `;
}

function goalStatusDisplay(status) {
  const normalized = normalizeGoalStatus(status);
  if (normalized === 'paused') {
    return { status: 'paused', label: 'Goal paused' };
  }
  if (normalized === 'done') {
    return { status: 'done', label: 'Goal done' };
  }
  if (normalized === 'blocked') {
    return { status: 'blocked', label: 'Goal blocked' };
  }
  if (normalized === 'active') {
    return { status: 'active', label: 'Goal active' };
  }
  return { status: 'unknown', label: `Goal ${String(status || '').trim() || 'set'}` };
}

function normalizeGoalStatus(status) {
  const normalized = String(status || '').trim().toLowerCase().replace(/[\s_-]+/gu, '');
  if (!normalized || normalized === 'active' || normalized === 'running' || normalized === 'inprogress') {
    return 'active';
  }
  if (normalized === 'pause' || normalized === 'paused') {
    return 'paused';
  }
  if (['done', 'complete', 'completed', 'success', 'succeeded', 'finished'].includes(normalized)) {
    return 'done';
  }
  if (['blocked', 'failed', 'cancelled', 'canceled'].includes(normalized)) {
    return 'blocked';
  }
  return 'unknown';
}

function renderPageNav(title, options = {}) {
  const backId = options.backId || 'back-to-list-button';
  const skipTitleI18n = options.skipTitleI18n === true;
  return `
    <header class="topbar page-topbar">
      <div class="page-nav">
        <button class="ghost page-back-button" type="button" id="${escapeAttribute(backId)}" aria-label="Back">${renderBackButtonIcon()}</button>
        <div class="page-title"${skipTitleI18n ? ' data-i18n-skip' : ''}>${escapeHtml(title)}</div>
        <div class="page-nav-spacer" aria-hidden="true"></div>
      </div>
    </header>
  `;
}

function composerStateClassName() {
  if (state.composerExpanded) {
    return 'is-expanded';
  }
  if (state.composerCanExpand) {
    return 'is-expandable';
  }
  return '';
}

function renderAttachmentTray() {
  return COMPOSER_UI.renderAttachmentTray();
}

function hasUploadingComposerAttachments() {
  return (Array.isArray(state.composerAttachments) ? state.composerAttachments : [])
    .some((attachment) => attachment?.status === 'uploading');
}

function hasFailedComposerAttachments() {
  return (Array.isArray(state.composerAttachments) ? state.composerAttachments : [])
    .some((attachment) => attachment?.status === 'failed');
}

function readyComposerAttachments() {
  return (Array.isArray(state.composerAttachments) ? state.composerAttachments : [])
    .filter((attachment) => attachment?.status === 'ready' && attachment.uploaded)
    .map((attachment) => attachment.uploaded);
}

function normalizeTimelineMessageDisplay(role, text, attachments) {
  const rawText = typeof text === 'string' ? text.trim() : '';
  const parsed = role === 'user'
    ? parseAttachmentPromptText(rawText)
    : { text: rawText, attachments: [] };
  return {
    text: parsed.text,
    attachments: mergeTimelineAttachments(
      normalizeTimelineAttachments(attachments),
      parsed.attachments,
    ),
  };
}

function sessionListAttributes() {
  return `aria-busy="${String(isCurrentSessionScopeLoading())}" data-session-list-query="${escapeAttribute(SESSION_PAGINATION.queryKey(currentSessionScope()))}" data-i18n-skip`;
}

function renderSessionCards() {
  markVisibleSessionResultRead();
  const sessions = sortedSessions();
  const auth = AUTH_RECOVERY.restoreFeedback();
  const authFeedback = auth.pending || auth.failed
    ? `<div class="session-list-error" role="status"><span>${escapeHtml(t(auth.pending ? 'Restoring connection...' : 'Connection could not be restored.'))}</span><button class="ghost compact-button" type="button" id="retry-auth-button"${auth.pending ? ' disabled' : ''}>${escapeHtml(t('Retry connection'))}</button></div>`
    : '';
  if (!sessions.length) {
    if (authFeedback) return authFeedback;
    if (isCurrentSessionScopeLoading()) {
      return `<div class="history-load-pending" role="status">${escapeHtml(t('Loading sessions...'))}</div>`;
    }
    const error = renderSessionsError();
    if (error) return error;
    if (state.sessionsIndexing) return SESSION_PAGINATION.renderPagination();
    const message = state.sortMode === 'favorites'
      ? 'No favorites yet.'
      : state.sortMode === 'archived'
        ? 'No archived sessions yet.'
        : 'No sessions yet.';
    return SESSION_PAGINATION.renderPagination('newer') + `<div class="empty-state">${escapeHtml(t(message))}</div>`;
  }
  const refreshError = renderSessionsError({ compact: true });
  const loadMoreError = renderSessionsError({ compact: true, mode: 'more' });
  const submissions = new Map();
  for (const entry of pendingSubmissionEntries()) {
    const id = entry.resolvedSessionId || entry.sessionId;
    if (!submissions.has(id)) submissions.set(id, []);
    submissions.get(id).push(entry);
  }
  const cards = sessions.map((session) => {
    const activityState = sessionActivityState(session);
    const pendingDelivery = session.localSubmission === true
      ? null
      : pendingSubmissionForSessionCard(session, submissions.get(session.id) || []);
    const deliveryState = session.localSubmission === true ? session.deliveryState : pendingDelivery?.status || '';
    const deliveryFailureVisible = session.localSubmission === true
      ? session.deliveryFailureVisible === true
      : submissionFailureIsVisible(pendingDelivery);
    const attentionState = deliveryState === 'outcome_unknown' || (deliveryState === 'failed' && deliveryFailureVisible)
      ? deliveryState : activityState || (SESSION_ATTENTION.unread(session) ? 'unread' : '');
    const favorite = isFavoriteSession(session);
    const favoriteLabel = t(favorite ? 'Unfavorite' : 'Favorite');
    const archiveLabel = t(session.archived === true ? 'Unarchive' : 'Archive');
    const latestPreview = sessionLatestPreview(session);
    return `
      <article class="session-card${state.sessionId === session.id || state.activeSubmissionId === session.submissionId ? ' is-active' : ''}"${activityState ? ` data-activity-state="${escapeAttribute(activityState)}"` : ''}${deliveryState ? ` data-delivery-state="${escapeAttribute(deliveryState)}"` : ''}>
        <button class="session-card-open" type="button" data-session-id="${escapeAttribute(session.id)}">
          <span class="session-card-main">
            <span class="session-card-title-row">
              <span class="session-title" data-i18n-skip>${escapeHtml(sessionDisplayTitle(session))}</span>
              ${renderSessionAttentionDot(attentionState, attentionState === deliveryState ? submissionDeliveryLabel(deliveryState) : '')}
            </span>
            ${latestPreview ? `<span class="session-preview" data-i18n-skip>${escapeHtml(latestPreview)}</span>` : ''}
          </span>
          <span class="session-card-meta">
            <span class="session-project" data-i18n-skip>${escapeHtml(projectNameForSession(session))}</span>
            <span aria-hidden="true">&middot;</span>
            <span>${escapeHtml(formatShortDateTime(lastInputAtForSession(session)))}</span>
          </span>
        </button>
        ${session.localSubmission === true ? `
          <div class="session-card-actions submission-session-actions">
            ${session.deliveryState === 'outcome_unknown' || (session.deliveryFailureVisible === true && session.retryable !== false) ? `<button class="ghost compact-button" type="button" data-submission-retry-id="${escapeAttribute(session.submissionId)}" aria-label="${escapeAttribute(t(session.deliveryState === 'outcome_unknown' ? 'Confirm send result' : 'Retry send'))}"><span aria-hidden="true">&#8635;</span></button>` : ''}
            ${!['sending', 'outcome_unknown'].includes(session.deliveryState) ? `<button class="ghost compact-button" type="button" data-submission-cancel-id="${escapeAttribute(session.submissionId)}" aria-label="${escapeAttribute(t('Cancel send'))}" title="${escapeAttribute(t('Cancel send'))}"><span aria-hidden="true">&times;</span></button>` : ''}
          </div>
        ` : `
          <div class="session-card-actions">
            <button class="ghost compact-button session-favorite" type="button" data-session-favorite-id="${escapeAttribute(session.id)}" aria-label="${escapeAttribute(favoriteLabel)}" title="${escapeAttribute(favoriteLabel)}" aria-pressed="${String(favorite)}"><span class="session-action-symbol" aria-hidden="true">${favorite ? '&#9733;' : '&#9734;'}</span></button>
            ${session.archived === true
              ? `<button class="ghost compact-button session-archive" type="button" data-session-unarchive-id="${escapeAttribute(session.id)}" aria-label="${escapeAttribute(archiveLabel)}" title="${escapeAttribute(archiveLabel)}">${renderUnarchiveActionIcon()}</button>`
              : `<button class="ghost compact-button session-archive" type="button" data-session-archive-request-id="${escapeAttribute(session.id)}"${isSessionArchiveBlocked(session.id) ? ' disabled' : ''} aria-label="${escapeAttribute(archiveLabel)}" title="${escapeAttribute(archiveLabel)}">${renderArchiveActionIcon()}</button>`}
          </div>
        `}
      </article>
    `;
  }).join('');
  return authFeedback + refreshError + SESSION_PAGINATION.renderPagination('newer')
    + renderSessionsError({ compact: true, mode: 'newer' }) + renderSessionsError({ compact: true, mode: 'latest' })
    + cards + loadMoreError + SESSION_PAGINATION.renderPagination();
}

function pendingSubmissionForSessionCard(session, entries = pendingSubmissionEntries()) {
  const lastAcceptedInputAt = Math.max(0, Number(session?.lastInputAt) || 0);
  let latest = null;
  for (const entry of entries) {
    if ((entry.resolvedSessionId || entry.sessionId) !== session?.id) {
      continue;
    }
    if (entry.status !== 'outcome_unknown' && lastAcceptedInputAt > Number(entry.updatedAt || 0)) {
      continue;
    }
    if (!latest || Number(entry.updatedAt || 0) >= Number(latest.updatedAt || 0)) {
      latest = entry;
    }
  }
  return latest;
}

function renderSessionsError({ compact = false, mode = 'refresh' } = {}) {
  const error = SESSION_PAGINATION.errorFor(mode);
  if (!error) return '';
  const pending = SESSION_PAGINATION.pendingFor(mode);
  const message = error.status === 403 ? 'Session list access denied.' : error.message;
  return `
    <div class="session-list-error${compact ? ' is-compact' : ''}" data-tone="${error.transient ? 'warn' : 'danger'}" role="${error.transient ? 'status' : 'alert'}">
      <span>${escapeHtml(t(message))}</span>
      <button class="ghost compact-button" type="button" id="retry-sessions${mode === 'refresh' ? '' : `-${mode}`}-button" data-retry-sessions="${mode}"${pending ? ' disabled' : ''}>${escapeHtml(t(pending ? 'Retrying...' : 'Retry'))}</button>
      ${error.cursorInvalid && mode !== 'latest' && (mode === 'more' || !SESSION_PAGINATION.hasNewer()) ? `<button class="ghost compact-button" type="button" data-session-list-action="latest"${pending ? ' disabled' : ''}>${escapeHtml(t('Back to latest'))}</button>` : ''}
    </div>
  `;
}

function sessionDisplayTitle(session) {
  return normalizeSessionCardText(session?.title)
    || normalizeSessionCardText(session?.firstUserInput)
    || normalizeSessionCardText(session?.preview)
    || t('New Session');
}

function sessionLatestPreview(session) {
  const latest = normalizeSessionCardText(session?.lastUserInput)
    || normalizeSessionCardText(session?.firstUserInput)
    || normalizeSessionCardText(session?.preview);
  return latest === sessionDisplayTitle(session) ? '' : latest;
}

function normalizeSessionCardText(value) {
  const rawText = String(value || '').trim();
  if (!rawText) {
    return '';
  }
  const parsed = parseAttachmentPromptText(rawText);
  const displayText = String(parsed.text || '').replace(/\s+/gu, ' ').trim();
  const truncatedAttachmentIndex = parsed.attachments.length === 0
    ? displayText.search(/\s+Attachments:\s+\d+\.\s+(?:image|file|voice message|video|attachment)\s+path:\s+/iu)
    : -1;
  if (truncatedAttachmentIndex >= 0) {
    const promptText = displayText.slice(0, truncatedAttachmentIndex).trim();
    return promptText === 'User sent attachments without additional text.' ? '' : promptText;
  }
  if (displayText) {
    return displayText;
  }
  return parsed.attachments
    .map((attachment) => String(attachment.fileName || '').trim())
    .filter(Boolean)
    .join(', ');
}

function sessionActivityState(session) {
  if (session?.id === state.sessionId && state.pendingTurn) {
    const waitingApproval = [...state.approvals.values()].some((approval) => approval?.resolved === false);
    if (waitingApproval || session.activityState === 'waiting_approval') {
      return 'waiting_approval';
    }
    return session.activityState === 'stale' ? 'stale' : 'running';
  }
  if (session?.id === state.sessionId && !state.sessionStatusPending && state.currentSession?.id === session.id) {
    if (state.status === 'Ready' && !state.currentSession.activeTurnId) return null;
    if (state.status === 'Turn failed') return 'failed';
  }
  return sessionActivityStateFromSummary(session);
}

function renderSessionAttentionDot(status, deliveryLabel = '') {
  if (!status) return '';
  const label = t(deliveryLabel || { running: 'Running', waiting_approval: 'Needs approval', failed: 'Failed', stale: 'No recent activity', unread: 'Completed · Unread', outcome_unknown: 'Confirm send result' }[status] || 'Waiting to send');
  return `<span class="session-attention-state" data-state="${escapeAttribute(status)}" role="img" aria-label="${escapeAttribute(label)}" title="${escapeAttribute(label)}"></span>`;
}

function markVisibleSessionResultRead() {
  if (document.visibilityState === 'hidden' || !state.sessionId || state.pendingTurn
    || state.sessionHistoryPending || state.sessionHistoryError || isPassivelySelectedDesktopSession()
    || state.desktopSettingsOpen || state.desktopOverlay || !state.timelineShouldFollowLatest || state.currentSession?.timelineHasNewer
    || state.view === 'new' || !(state.view === 'chat' || isDesktopWorkspaceView())) return false;
  const session = state.currentSession;
  const turn = SESSION_ATTENTION.latestTurn(session);
  if (!turn?.id || !state.timeline.some(item => item.role === 'assistant' && timelineTurnId(item) === turn.id)) return false;
  return SESSION_ATTENTION.markRead(session);
}

function setSessionSummaryActivity(sessionId, activityState, activeTurnId = '') {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId) {
    return false;
  }
  const normalizedActivity = ['running', 'waiting_approval', 'failed', 'stale'].includes(activityState)
    ? activityState
    : null;
  const normalizedTurnId = String(activeTurnId || '').trim();
  let changed = false;
  const update = (session) => {
    if (!session || session.id !== normalizedSessionId) {
      return session;
    }
    const previousActivity = sessionActivityStateFromSummary(session);
    const previousTurnId = String(session.activeTurnId || '').trim();
    const nextTurnId = ['running', 'waiting_approval', 'stale'].includes(normalizedActivity) ? (normalizedTurnId || previousTurnId) : '';
    if (previousActivity === normalizedActivity && previousTurnId === nextTurnId) {
      return session;
    }
    changed = true;
    const next = {
      ...session,
      activeTurnId: nextTurnId || null,
    };
    if (normalizedActivity) {
      next.activityState = normalizedActivity;
    } else {
      next.activityState = null;
    }
    return next;
  };

  state.sessions = state.sessions.map(update);
  for (const scope of Object.keys(state.sessionsByScope)) {
    state.sessionsByScope[scope] = (state.sessionsByScope[scope] || []).map(update);
  }
  state.currentSession = update(state.currentSession);
  return changed;
}

function sessionActivityStateFromSummary(session) {
  const latest = SESSION_ATTENTION.latestTurn(session);
  if (session?.activityState === 'failed' || session?.activityState === 'waiting_approval') return session.activityState;
  if (session?.activityState === 'running' && !session.activeTurnId && !session.latestTurn) return 'running';
  if (latest && (!session?.activeTurnId || session.activeTurnId === latest.id)) {
    if (isFailureTurnStatus(latest.status)) return 'failed';
    if (isSuccessTurnStatus(latest.status) || isInterruptedTurnStatus(latest.status)) return null;
  }
  if (['running', 'waiting_approval', 'failed', 'stale'].includes(session?.activityState)) {
    return session.activityState;
  }
  return String(session?.activeTurnId || '').trim() ? 'running' : null;
}

function recordSessionTerminalTurn(turnId, status) {
  if (!state.sessionId || !turnId) return;
  const update = session => session?.id === state.sessionId ? { ...session, latestTurn: { id: turnId, status } } : session;
  state.currentSession = update(state.currentSession);
  state.sessions = state.sessions.map(update);
  for (const scope of Object.keys(state.sessionsByScope)) state.sessionsByScope[scope] = state.sessionsByScope[scope].map(update);
}

function renderArchiveActionIcon() {
  return `
    <svg class="session-action-icon" viewBox="0 0 1024 1024" aria-hidden="true" focusable="false">
      <path d="M224 322.6h576c16.6 0 30-13.4 30-30s-13.4-30-30-30H224c-16.6 0-30 13.4-30 30s13.5 30 30 30zM290.1 178.4h443.8c16.6 0 30-13.4 30-30s-13.4-30-30-30H290.1c-16.6 0-30 13.4-30 30s13.4 30 30 30zM629.6 613.9H394.4c-16.6 0-30 13.4-30 30s13.4 30 30 30h235.2c16.6 0 30-13.4 30-30s-13.4-30-30-30z"></path>
      <path d="M850.3 403.9H173.7c-33 0-60 27-60 60v360c0 33 27 60 60 60h676.6c33 0 60-27 60-60v-360c0-33-27-60-60-60zM850.2 823.7l-.1.1H173.9l-.1-.1V464l.1-.1h676.2l.1.1v359.7z"></path>
    </svg>
  `;
}

function renderUnarchiveActionIcon() {
  return `
    <svg class="session-action-icon session-action-icon-stroke" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="3" y="4" width="18" height="4" rx="1"></rect>
      <path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8"></path>
      <path d="m9 14 3-3 3 3"></path>
      <path d="M12 11v7"></path>
    </svg>
  `;
}

function renderArchiveConfirmModal() {
  const session = knownSessionSummary(state.archiveConfirmSessionId);
  if (!session) {
    return '';
  }
  return `
    <div class="modal-backdrop" data-modal-dismiss="archive">
      <section class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="archive-confirm-title" data-focus-scope="archive-dialog">
        <div>
          <h2 id="archive-confirm-title">Archive session?</h2>
          <p class="meta" data-i18n-skip>${escapeHtml(projectNameForSession(session))}</p>
          <p class="meta"${previewInputForSession(session) ? ' data-i18n-skip' : ''}>${escapeHtml(shorten(previewInputForSession(session), 120) || 'No prompt preview')}</p>
        </div>
        <div class="actions">
          <button class="ghost compact-button" type="button" id="archive-cancel-button" data-initial-focus>Cancel</button>
          <button class="danger compact-button" type="button" data-session-archive-confirm-id="${escapeAttribute(session.id)}">Archive</button>
        </div>
      </section>
    </div>
  `;
}

function renderPathChoices() {
  const paths = uniqueSessionPaths();
  if (!paths.length) {
    return '';
  }
  return `
    <div class="path-choices" data-i18n-skip>
      ${paths.map((cwd) => `
        <button type="button" class="path-choice" data-cwd-choice="${escapeAttribute(cwd)}">
          <span data-i18n-skip>${escapeHtml(projectNameFromCwd(cwd))}</span>
          <small data-i18n-skip>${escapeHtml(shorten(cwd, 62))}</small>
        </button>
      `).join('')}
    </div>
  `;
}

function renderSettingsDrawer() {
  return `
    <div class="settings-drawer" role="dialog" aria-modal="true" aria-label="Session settings" data-focus-scope="session-settings">
      <div class="settings-drawer-header">
        <span class="settings-drawer-title">Current session</span>
        ${UI.closeButton('settings-drawer-close', { label: 'Close session menu' })}
      </div>
      ${!isDesktopLayout() ? `<div class="session-context">
        <strong data-i18n-skip>${escapeHtml(sessionDisplayTitle(state.currentSession))}</strong>
        <div data-i18n-skip>${escapeHtml(projectNameForSession(state.currentSession, state.cwd))}</div>
        ${renderGoalStatus(true)}${renderRuntimeFeedback(false)}
      </div>` : ''}
      <div id="session-settings-feedback">${SESSION_SETTINGS.renderFeedback()}</div>
      ${renderStopTurnSettingsControl()}
      ${renderSessionActionsSettingsSection()}
      <div class="settings-drawer-section">
        <div class="settings-drawer-section-title">Model and reasoning</div>
        <div class="settings-card settings-options-card">
          ${renderThreadSettingsControls({ modelOnly: true })}
        </div>
      </div>
      <div class="settings-drawer-section">
        <div class="settings-drawer-section-title">Behavior and permissions</div>
        <div class="settings-card settings-options-card settings-behavior-card">
          ${renderThreadSettingsControls({ behaviorOnly: true })}
        </div>
      </div>
    </div>
  `;
}

function renderThreadSettingsControls({ defaults = false, modelOnly = false, behaviorOnly = false } = {}) {
  const prefix = defaults ? 'default-' : '';
  const settings = defaults ? state.defaultThreadSettings : state;
  const accessPreset = defaults ? defaultThreadAccessPreset() : state.permissionPreset;
  const modelControls = `
        <label class="settings-option-row" for="${prefix}model-select">
          <span class="settings-option-label">Model</span>
          <span class="settings-select-shell">
            <select id="${prefix}model-select" name="${defaults ? 'defaultModel' : 'model'}" data-i18n-skip>${renderModelOptions(settings.model)}</select>
          </span>
        </label>
        <label class="settings-option-row" for="${prefix}reasoning-select">
          <span class="settings-option-label">Reasoning</span>
          <span class="settings-select-shell">
            <select id="${prefix}reasoning-select" name="${defaults ? 'defaultReasoningEffort' : 'reasoningEffort'}" data-i18n-skip>
              ${renderReasoningOptions(settings.reasoningEffort, settings.model)}
            </select>
          </span>
        </label>
  ` + AUTH_RECOVERY.modelFeedback();
  const modeAttribute = defaults ? 'data-default-mode' : 'data-mode';
  const permissionAttribute = defaults ? 'data-default-permission-preset' : 'data-permission-preset';
  const behaviorControls = `
        <div class="control-group thread-setting-wide settings-option-row">
          <label class="settings-option-label" id="${prefix}mode-label">Mode</label>
          <div class="toggle" role="group" aria-labelledby="${prefix}mode-label">
            <button type="button" ${modeAttribute}="default" aria-pressed="${String(settings.collaborationMode === 'default')}">Default</button>
            <button type="button" ${modeAttribute}="plan" aria-pressed="${String(settings.collaborationMode === 'plan')}">Plan</button>
          </div>
        </div>
        <div class="control-group thread-setting-wide settings-option-row">
          <label class="settings-option-label" id="${prefix}permissions-label">Permissions</label>
          <div class="toggle permission-toggle" role="group" aria-labelledby="${prefix}permissions-label">
            <button type="button" ${permissionAttribute}="read-only" aria-pressed="${String(accessPreset === 'read-only')}">Read only</button>
            <button type="button" ${permissionAttribute}="default" aria-pressed="${String(accessPreset === 'default')}">Ask before changes</button>
            <button type="button" ${permissionAttribute}="full-access" aria-pressed="${String(accessPreset === 'full-access')}">Full access</button>
          </div>
        </div>
  `;
  return `<div class="thread-settings-grid">${behaviorOnly ? behaviorControls : modelOnly ? modelControls : `${modelControls}${behaviorControls}`}</div>`;
}

function renderSessionActionsSettingsSection() {
  const controls = [
    renderShareSettingsControl(),
    renderSessionManagementControl(),
  ].filter(Boolean).join('');
  if (!controls) {
    return '';
  }
  return `
      <div class="settings-card settings-drawer-actions">
        ${controls}
      </div>
  `;
}

function renderStopTurnSettingsControl() {
  const running = Boolean(state.pendingTurn && state.turnId);
  return `
      <div class="settings-card settings-stop-row" data-session-state="${running ? 'running' : 'idle'}">
        <span class="settings-session-state">
          <span class="settings-session-state-dot" aria-hidden="true"></span>
          <strong>${running ? 'Current session is running' : 'Current session is idle'}</strong>
        </span>
        ${running ? `<button class="danger compact-button" type="button" id="stop-button" aria-label="Stop current turn"${stopTurnBusyAttributes()}>Stop</button>` : ''}
      </div>
  `;
}

function canRenameSession() {
  return Boolean(state.sessionId && !state.draftSessionActive && !isShareContext() && !isReadOnlySession(state.currentSession)
    && state.currentSession?.canRename !== false && (state.authSession?.principal?.mode !== 'multi' || state.currentSession?.canRename === true));
}

function renderSessionManagementControl() {
  if (!state.sessionId || state.draftSessionActive) {
    return '';
  }
  if (isReadOnlySession(state.currentSession)) return '<div class="settings-action-row"><strong>Session</strong><button class="ghost compact-button" type="button" id="refresh-session-button">Refresh</button></div>';
  return `
      <div class="settings-action-row">
        <strong>Session</strong>
        <button class="ghost compact-button" type="button" id="refresh-session-button">Refresh</button>
        ${canRenameSession() ? '<button class="ghost compact-button" type="button" id="rename-session-button">Rename</button>' : ''}
        <button class="ghost compact-button" type="button" data-session-archive-request-id="${escapeAttribute(state.sessionId)}"${state.pendingTurn ? ' disabled' : ''}>Archive</button>
      </div>
  `;
}

function renderShareSettingsControl() {
  if (!canShowShareCurrentSession()) {
    return '';
  }
  const unavailableReason = shareUnavailableReason();
  return `
      <div class="settings-action-row">
        <strong>Share</strong>
        <button class="ghost compact-button" type="button" id="share-session-button"${unavailableReason ? ` disabled aria-describedby="share-unavailable-reason" title="${escapeAttribute(t(unavailableReason))}"` : ''}>Share</button>
        ${unavailableReason ? `<span class="visually-hidden" id="share-unavailable-reason">${escapeHtml(t(unavailableReason))}</span>` : ''}
      </div>
  `;
}

function renderTimeline(presentation = timelinePresentation()) {
  if (timelineRenderPass) {
    timelineRenderPass.presentation = presentation;
    if (timelineRenderPass.previousNode?.nodeType === 1 && renderedTimeline?.node === timelineRenderPass.previousNode
      && sameTimelineContext(renderedTimeline.presentation, presentation)
      && sameTimelineItems(renderedTimeline.presentation.items, presentation.items)) {
      retainedTimeline = timelineRenderPass.previousNode;
      return '';
    }
  }
  const { items: visibleItems, owner, hasEarlier } = presentation;
  const historyNotice = state.sessionHistoryError || state.sessionStatusError ? `<div class="history-load-error" role="status"><span>${[state.sessionHistoryError, state.sessionStatusError].filter(Boolean).map((error) => escapeHtml(t(error))).join(' ')}</span><button type="button" class="ghost" id="retry-session-history">${escapeHtml(t('Retry'))}</button></div>` : !visibleItems.length && (state.sessionHistoryPending || state.sessionStatusPending) ? `<div class="history-load-pending meta" role="status">${escapeHtml(t(state.sessionHistoryPending ? 'Loading history…' : 'Refreshing execution status…'))}</div>` : '';
  if (!visibleItems.length) {
    return (historyNotice || `<div class="empty-state">${escapeHtml(t('No context yet.'))}</div>`) + renderQuestionSlot(owner);
  }
  const loading = `<div class="timeline-window-control meta" role="status" data-timeline-page-loading aria-busy="true">${escapeHtml(t('Loading history…'))}</div>`;
  const earlier = sessionTimelinePageRequest?.direction === 'before' ? loading : hasEarlier || state.sessionHistoryPending || state.sessionHistoryError ? '' : `<div class="timeline-history-end meta" hidden>${escapeHtml(t('Beginning of conversation'))}</div>`;
  const newer = sessionTimelinePageRequest?.direction === 'after' ? loading : '';
  return historyNotice + earlier + visibleItems.map((item) => renderTimelineItem(item)).join('') + newer + renderQuestionSlot(owner);
}

function displayTimelineIndex() {
  const replay = turnReplayPresentation;
  const timeline = isDeepVerifiedHistory() ? state.sessionHistoryItems
    : replay?.isCurrent() && replay.restricted === shouldRestrictCurrentTurnEvents() ? replay.timeline : state.timeline;
  let index = displayTimelineIndexes.get(timeline);
  if (!index) {
    index = globalThis.CodexWebTimelineModel.createDisplayIndex(timeline, isDisplayTimelineItem, TIMELINE_DOM_WINDOW);
    displayTimelineIndexes.set(timeline, index);
  }
  return index;
}

function isDisplayTimelineItem(item) {
  if (!item || item.kind === 'work') return false;
  if (item.kind !== 'message') return true;
  if (item.role === 'system' && (isTurnInterruptTimeoutMessage(item.text)
    || isBackgroundMcpTransportFailure(item.text) || isRecoverableToolRouterFailure(item.text))) return false;
  // A parsed attachment footer can hide the text only when it produces an attachment.
  return Boolean((typeof item.text === 'string' && (item.text.length > MESSAGE_RENDER_LIMIT || item.text.trim())) || normalizeTimelineAttachments(item.attachments).length);
}

function visibleTimelineItems() {
  return displayTimelineIndex().select(state.timelineWindowEnd);
}
function moveTimelineWindow(direction) {
  const count = displayTimelineIndex().length;
  const end = Math.min(count, state.timelineWindowEnd ?? count);
  if (direction > 0 && end === count && state.currentSession?.timelineHasNewer) return loadOlderSessionTimelinePage('after');
  const snapshot = captureTimelineViewport();
  snapshot.shouldFollowLatest = false;
  state.timelineWindowEnd = direction < 0 ? Math.max(TIMELINE_DOM_WINDOW, end - 60) : Math.min(count, end + 60);
  if (state.timelineWindowEnd >= count) state.timelineWindowEnd = null;
  state.timelineShouldFollowLatest = false;
  render();
  restoreTimelineViewport(snapshot);
}

function portableActivityStatus() { return globalThis.CodexWebNetworkRecovery.activityLabel(state, t); }

async function loadTurnDiff(turnId, { signal } = {}) {
  const owner = workDetailsOwner();
  const payload = await apiFetch(`/api/sessions/${encodeURIComponent(state.sessionId)}/turns/${encodeURIComponent(turnId)}/diff`, { signal });
  if (owner !== workDetailsOwner() || !canViewCurrentWorkDetails()) throw new Error('Session changed');
  return payload.diff ?? null;
}

function renderComposerStatus() {
  if (canConfigureNewSessionDraft() && !state.draftStorageFailed) return '';
  const label = state.draftStorageFailed ? t('Draft could not be saved on this device.') : localizedComposerStatusLabel();
  const canOpenWork = canViewCurrentWorkDetails() && hasWorkDetailsForTurn(state.workDetailsTurnId || latestWorkDetailsTurnId());
  const content = canOpenWork
    ? `<button class="composer-status-action" type="button" id="open-work-details-button" aria-haspopup="dialog" aria-expanded="${String(state.workDetailsOpen)}" aria-label="${escapeAttribute(`${label}. ${t('Work details')}`)}"><span>${escapeHtml(label)}</span><span class="composer-status-disclosure" aria-hidden="true">›</span></button>`
    : `<span>${escapeHtml(label)}</span>`;
  if (state.sessionLayout === 'console') {
    const cwd = currentSessionLocation();
    return UI.renderConsoleComposerStatus({
      tone: composerStatusTone(),
      content,
      modelStatus: configuredSessionModelStatus(),
      location: cwd,
      detail: CONNECTION.presentation().detail,
    });
  }
  const detail = CONNECTION.presentation().detail;
  return `<div class="composer-status${canOpenWork ? ' can-open-work' : ''}" data-tone="${escapeAttribute(composerStatusTone())}"${detail ? ` title="${escapeAttribute(detail)}"` : ''} role="status" aria-live="polite" aria-atomic="true">${content}</div>`;
}

function configuredSessionModelStatus() {
  const configuredModel = state.model || state.codexConfigDefaults.model || t('Codex default');
  const configuredReasoning = state.reasoningEffort || state.codexConfigDefaults.reasoningEffort || '';
  return [configuredModel, configuredReasoning].filter(Boolean).join(' · ');
}

function currentSessionLocation() {
  return state.cwd || state.currentSession?.cwd || t('New Session');
}

function composerStatusLabel() {
  if (state.submissionSending) {
    return 'Sending to server';
  }
  if (state.pendingTurn) {
    if (state.status === 'Status awaiting sync') return 'Working|Status awaiting sync';
    if (state.status === 'Stream paused') {
      return state.streamConnection === 'connected' ? 'Working' : 'Syncing';
    }
    const activity = currentSafeWorkActivityLabel();
    return activity ? `Working|${activity}` : 'Working';
  }
  if (state.statusTone === 'danger') {
    return 'Failed';
  }
  if (state.status === 'Ready') {
    return 'Ready';
  }
  if (state.status === 'Turn stopped') {
    return 'Stopped';
  }
  return state.status || 'Idle';
}

function localizedComposerStatusLabel() {
  if (state.statusTone === 'danger') return t(state.pendingTurn ? state.status || 'Failed' : 'Failed');
  return CONNECTION.label(t) || portableActivityStatus() || composerStatusLabel().split('|').map((part) => t(part)).join(' · ');
}

function composerStatusTone() {
  if (state.draftStorageFailed || state.statusTone === 'danger') return 'danger';
  const connection = CONNECTION.presentation();
  if (connection.label) return connection.tone;
  if (state.submissionSending) {
    return 'warn';
  }
  if (state.pendingTurn) {
    return 'work';
  }
  return state.statusTone;
}

function exceedsMessageRenderBudget(text, markdown = true, html = null) {
  if (typeof text !== 'string') return false;
  if (text.length > MESSAGE_RENDER_LIMIT) return true;
  if (!markdown || text.length < 200) return false;
  // Bound the actual markup, not blank lines or literal pipes in a report.
  // Both parsing and cached HTML remain bounded by MESSAGE_RENDER_LIMIT.
  let elements = 0;
  for (const _ of (html ?? renderMarkdown(text)).matchAll(/<[a-z][^>]*>/gu)) if (++elements > 1024) return true;
  return false;
}

function largeMessagePreview(item) {
  if (!item) return null;
  if (!largeMessagePreviews.has(item)) largeMessagePreviews.set(item, exceedsMessageRenderBudget(item.text, item.role !== 'user' && item.streaming !== true)
    ? item.text.slice(0, 768).split(/\r\n?|\n/u, 12).join('\n').replace(/[\uD800-\uDBFF]$/u, '') : null);
  return largeMessagePreviews.get(item);
}

function renderTimelineItem(item) {
  if (item.kind === 'message') {
    const excerpt = largeMessagePreview(item);
    const large = excerpt !== null;
    const usesMarkdown = (item.role === 'assistant' || item.role === 'system') && item.streaming !== true;
    const display = normalizeTimelineMessageDisplay(item.role, large ? '' : item.text, item.attachments);
    const body = large ? `<p class="message-text" data-message-excerpt>${escapeHtml(excerpt)}</p>` : usesMarkdown
      ? `<div class="message-text markdown-body">${renderMarkdown(display.text)}</div>`
      : display.text
        ? `<p class="message-text">${escapeHtml(display.text)}</p>`
        : '';
    const attachments = renderMessageAttachments(display.attachments);
    const submission = item.submissionId ? state.submissionOutbox.get(item.submissionId) : null;
    const meta = item.meta || '';
    const deliveryFailed = item.role === 'user' && (
      submissionFailureIsVisible(submission)
      || (!submission && item.deliveryLabel === 'Send failed')
    );
    return `
      <article class="card message-card ${escapeHtml(item.role)}${item.label === '/goal' ? ' goal-message' : ''}${item.severity === 'error' ? ' error-message' : ''}${item.meta === 'reasoning-summary' ? ' reasoning-summary' : ''}${deliveryFailed ? ' delivery-failed' : ''}" data-timeline-id="${escapeAttribute(item.id || '')}">
        <div class="card-header">
          <span class="card-title">${escapeHtml(t(item.label))}</span>
          <span class="card-kind">${escapeHtml(t(meta))}</span>
        </div>
        ${item.severity === 'error' ? `<span class="error-badge">${escapeHtml(t('Error'))}</span>` : ''}
        ${large || item.contentPreview === true
          ? `<div data-message-reader><div data-message-summary>${renderMessagePreview(item.id, large, item.contentPreview)}${body}</div></div>` : body}
        ${attachments}
        ${renderSubmissionDeliveryActions(item, submission)}
      </article>
    `;
  }
  if (item.kind === 'work') {
    return '';
  }
  if (item.kind === 'batch') {
    return `
      <article class="card">
        <div class="card-header">
          <span class="card-title"${item.title === 'Batch' ? '' : ' data-i18n-skip'}>${escapeHtml(item.title === 'Batch' ? t('Batch') : item.title)}</span>
          <span class="card-kind">${escapeHtml(t(item.status || item.batchKind))}</span>
        </div>
        ${renderSummary(item.summary)}
      </article>
    `;
  }
  if (item.kind === 'approval') return renderApproval(item);
  return `
    <article class="card">
      <div class="card-header">
        <span class="card-title" data-i18n-skip>${escapeHtml(item.title)}</span>
        <span class="card-kind" data-i18n-skip>${escapeHtml(item.meta || '')}</span>
      </div>
      <p class="meta">${escapeHtml(item.text || '')}</p>
    </article>
  `;
}

function renderMessagePreview(id, large, cached) {
  return `<div class="message-preview"><span>${escapeHtml(t(cached ? 'Saved message preview' : 'Message source'))}</span>${id
    ? `<button type="button" class="ghost compact-button" data-load-full-message="${escapeAttribute(id)}">${escapeHtml(t('Load full message'))}</button>` : ''}
    <span class="message-preview-feedback" role="status" hidden></span></div>`;
}

function submissionDeliveryLabel(status) {
  if (status === 'outcome_unknown') return 'Confirm send result';
  if (status === 'sending') {
    return 'Sending to server';
  }
  if (status === 'failed') {
    return 'Send failed';
  }
  if (status === 'submitted') {
    return 'Server received';
  }
  return 'Saved on this device';
}

function renderSubmissionDeliveryActions(item, submission) {
  if (item?.role === 'user' && submission?.status === 'outcome_unknown') {
    return `<div class="submission-confirmation" role="status"><button type="button" class="ghost compact-button" data-submission-retry-id="${escapeAttribute(submission.id)}">${escapeHtml(t('Confirm send result'))}</button><span>${escapeHtml(t('The message may already be running. Checking automatically.'))}</span></div>`;
  }
  const failed = submissionFailureIsVisible(submission)
    || (!submission && item?.deliveryLabel === 'Send failed');
  if (item?.role !== 'user' || !failed) {
    return item?.role === 'user' && isSteerSubmissionEntry(submission) && ['pending', 'sending'].includes(submission.status)
      ? `<div class="submission-confirmation" role="status">${escapeHtml(t(submissionDeliveryLabel(submission.status)))}</div>` : '';
  }
  const retryLabel = `${t('Send failed')}. ${t('Retry send')}`;
  const indicator = submission && submission.retryable !== false
    ? `<button class="submission-retry-button" type="button" data-submission-retry-id="${escapeAttribute(submission.id)}" aria-label="${escapeAttribute(retryLabel)}" title="${escapeAttribute(t('Retry send'))}"><span aria-hidden="true">&#8635;</span></button>`
    : `<span class="submission-failed-indicator" role="img" aria-label="${escapeAttribute(t('Send failed'))}" title="${escapeAttribute(t('Send failed'))}"><span aria-hidden="true">!</span></span>`;
  const cancel = submission
    ? `<button class="submission-cancel-button" type="button" data-submission-cancel-id="${escapeAttribute(submission.id)}" aria-label="${escapeAttribute(t('Cancel send'))}" title="${escapeAttribute(t('Cancel send'))}"><span aria-hidden="true">&times;</span></button>`
    : '';
  return `
        ${submission?.error ? `<div class="submission-confirmation" role="status">${escapeHtml(translateText(submission.error))}</div>` : ''}
        <div class="submission-delivery-actions">
          ${indicator}
          ${cancel}
        </div>
  `;
}

function submissionFailureIsVisible(submission) {
  if (!submission || submission.status !== 'failed') {
    return false;
  }
  return submission.manualRetryRequired === true || submission.retryable === false
    || Number(submission.attempts || 0) >= SUBMISSION_VISIBLE_FAILURE_ATTEMPT;
}

function renderMessageAttachments(attachments) {
  const normalized = normalizeTimelineAttachments(attachments);
  if (!normalized.length) {
    return '';
  }
  return `
        <div class="message-attachments" aria-label="Message attachments">
          ${normalized.map(renderMessageAttachment).join('')}
        </div>
  `;
}

function renderMessageAttachment(attachment) {
  const kindLabel = attachment.kind === 'image' ? t('Image') : t('File');
  const fileName = attachment.fileName || fileNameFromPath(attachment.localPath) || 'upload';
  const meta = [
    typeof attachment.sizeBytes === 'number' && attachment.sizeBytes > 0 ? formatAttachmentSize(attachment.sizeBytes) : '',
    attachment.mimeType || '',
  ].filter(Boolean).join(' · ');
  const canOpen = Boolean(attachment.localPath && canRenderSessionFileLink(attachment.localPath));
  return `
            <button class="message-attachment ${attachment.kind === 'image' ? 'is-image' : 'is-file'}" type="button"${canOpen ? ` data-session-file-path="${escapeAttribute(attachment.localPath)}"` : ' disabled'}>
              <span class="message-attachment-kind">${escapeHtml(kindLabel)}</span>
              <span class="message-attachment-name" data-i18n-skip>${escapeHtml(fileName)}</span>
              ${meta ? `<span class="message-attachment-meta" data-i18n-skip>${escapeHtml(meta)}</span>` : ''}
              ${canOpen ? '<span class="message-attachment-open" aria-hidden="true">›</span>' : ''}
            </button>
  `;
}

function getWorkView() {
  return workView ||= globalThis.CodexWebWorkView?.createRenderer({ icon: UI.icon, loadTurnDiff, startCase, t, escapeHtml, escapeAttribute, shorten, inlineWorkTimelineId, hasSummaryValue, MAX_TIMELINE_SUMMARY_TEXT });
}

function hasSummaryValue(value) {
  if (value == null) {
    return false;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }
  return true;
}

function currentSafeWorkActivityLabel() {
  if ([...state.approvals.values()].some((approval) => approval?.resolved === false)) {
    return 'Needs approval';
  }
  const turnId = String(state.turnId || '').trim();
  if (!turnId) {
    return '';
  }
  const batches = [...state.batches.values()].filter((batch) => batch?.turnId === turnId);
  const active = [...batches].reverse().find((batch) => {
    const status = String(batch?.status || '').trim().toLowerCase();
    return !status || status === 'started' || status === 'running' || status === 'pending';
  });
  if (active?.batchKind === 'command') {
    return 'Running command';
  }
  if (active?.batchKind === 'file_change') {
    return 'Editing files';
  }
  if (active?.batchKind === 'permission') {
    return 'Needs approval';
  }
  return active ? 'Using tool' : '';
}

function latestWorkDetailsTurnId() {
  return state.pendingTurn && state.turnId || state.latestTurnId || latestSessionTurnId();
}

function hasWorkDetailsForTurn(turnId) {
  if (!turnId) return false;
  for (const entries of [state.batches, state.approvals]) {
    for (const entry of entries.values()) if (entry?.turnId === turnId) return true;
  }
  return false;
}

function latestSessionTurnId() {
  const turns = Array.isArray(state.currentSession?.thread?.turns)
    ? state.currentSession.thread.turns
    : [];
  const latestTurn = turns.at(-1);
  return String(latestTurn?.id || latestTurn?.turnId || '').trim();
}

function canViewCurrentWorkDetails() {
  return canViewWorkDetailsForSession(state.currentSession);
}

function canViewWorkDetailsForSession(session) {
  if (!session || isShareContext()) {
    return false;
  }
  const principal = state.authSession?.principal;
  if (principal?.isAdmin === true || principal?.mode === 'single') {
    return true;
  }
  if (principal?.mode !== 'multi') {
    return false;
  }
  if (
    session.canViewWorkDetails === false
    || !state.projectsLoaded
    || state.workDetailsPolicyPendingSessionId === session.id
  ) {
    return false;
  }
  const projectId = String(session.projectId || '').trim();
  if (!projectId) {
    return false;
  }
  const project = state.projects.find((item) => String(item?.id || '').trim() === projectId);
  return project?.canViewWorkDetails === true;
}

function enforceCurrentWorkDetailsAccess() {
  if (globalThis.CodexWebMessagePreview) MESSAGE_PREVIEW.sync();
  if (sessionHistoryPoolOwner && !hasVerifiedSessionHistory()) {
    if (state.currentSession?.timelineHasNewer) state.timeline = state.sessionHistoryItems.slice();
    clearSessionHistoryPool();
  }
  if (canViewCurrentWorkDetails()) {
    restartTurnStreamForCurrentAudience();
    return;
  }
  const shouldPersistSanitization = shouldSanitizeRestrictedSession(state.currentSession);
  const shouldDeferPolicy = shouldDeferWorkDetailsPolicy(state.currentSession);
  const authPrincipalPending = isCachedAuthPrincipalPending();
  if (!shouldPersistSanitization && !shouldDeferPolicy) {
    dismissWorkDetails();
    return;
  }
  const session = state.currentSession;
  if (shouldDeferPolicy && state.sessionId) {
    state.workDetailsPolicyPendingSessionId = state.sessionId;
  } else if (state.workDetailsPolicyPendingSessionId === state.sessionId) {
    state.workDetailsPolicyPendingSessionId = '';
  }
  dismissWorkDetails();
  const verifiedHistory = hasVerifiedSessionHistory();
  if (!verifiedHistory) {
    state.timeline = authPrincipalPending
      ? sanitizeUnverifiedTimelineEntries(state.timeline, session)
      : sanitizeRestrictedTimelineEntries(state.timeline, session);
    state.sessionHistoryItems = authPrincipalPending
      ? sanitizeUnverifiedTimelineEntries(state.sessionHistoryItems, session)
      : sanitizeRestrictedTimelineEntries(state.sessionHistoryItems, session);
    state.sessionHistoryStartIndex = visibleStartIndexForTimeline(state.sessionHistoryItems, state.timeline);
  }
  state.batches = authPrincipalPending ? new Map() : sanitizeRestrictedWorkBatches(state.batches);
  state.approvals = authPrincipalPending ? new Map() : sanitizeRestrictedApprovals(state.approvals);
  if (state.error) {
    state.error = 'Turn failed';
  }
  if (state.currentSession) {
    state.currentSession = sanitizeRestrictedSessionDetails(state.currentSession, verifiedHistory);
    if (verifiedHistory) exposeVerifiedHistoryPage(state.currentSession);
  }
  if (shouldPersistSanitization && sanitizeCachedWorkDetailsForSession(state.sessionId, session)) {
    persistTimelineCache();
  }
  restartTurnStreamForCurrentAudience();
}

function restartTurnStreamForCurrentAudience() {
  if (!state.streamAbortController) {
    return;
  }
  const shouldIncludeWorkDetails = !shouldRestrictCurrentTurnEvents();
  if (state.streamIncludesWorkDetails === shouldIncludeWorkDetails) {
    return;
  }
  const turnId = String(state.turnId || '').trim();
  const shouldReconnect = Boolean(state.pendingTurn && turnId);
  if (!state.streamIncludesWorkDetails && shouldIncludeWorkDetails) {
    resetTurnEventCursorForReplay();
  }
  stopStream();
  if (shouldReconnect) {
    void streamTurnEvents(turnId, { forceReconnect: true });
  }
}

function replayActiveTurnAfterPrincipalConfirmation() {
  if (!state.pendingTurn || !state.turnId || !state.sessionId) {
    return false;
  }
  resetTurnEventCursorForReplay();
  return connectActiveTurnStream({ forceReconnect: true });
}

function resetTurnEventCursorForReplay() {
  state.lastTurnEventSequence = null;
  state.lastTurnEventEpoch = '';
  if (!state.sessionId) {
    return;
  }
  const cached = state.timelineCache.get(state.sessionId);
  if (!cached || !Object.prototype.hasOwnProperty.call(cached, 'streamCursor')) {
    return;
  }
  const next = { ...cached };
  delete next.streamCursor;
  state.timelineCache.set(state.sessionId, next);
  persistTimelineCache();
}

function enforceKnownWorkDetailsAccess() {
  const sessions = [
    state.currentSession,
    ...state.sessions,
    ...Object.values(state.sessionsByScope || {}).flat(),
  ].filter(Boolean);
  const seen = new Set();
  let changed = false;
  for (const session of sessions) {
    if (!session?.id || seen.has(session.id)) {
      continue;
    }
    seen.add(session.id);
    if (shouldSanitizeRestrictedSession(session)) {
      changed = sanitizeCachedWorkDetailsForSession(session.id, session) || changed;
    }
  }
  enforceCurrentWorkDetailsAccess();
  if (changed) {
    persistTimelineCache();
  }
}

function shouldSanitizeRestrictedSession(session) {
  if (!session || isShareContext()) {
    return false;
  }
  const principal = state.authSession?.principal;
  if (principal?.isAdmin === true || principal?.mode === 'single') {
    return false;
  }
  if (principal?.mode !== 'multi') {
    return false;
  }
  if (session.canViewWorkDetails === false) {
    return true;
  }
  if (!state.projectsLoaded) {
    return false;
  }
  return !canViewWorkDetailsForSession(session);
}

function shouldDeferWorkDetailsPolicy(session) {
  const principal = state.authSession?.principal;
  return Boolean(
    session
    && !isShareContext()
    && (
      isCachedAuthPrincipalPending()
      || (
        principal?.mode === 'multi'
        && principal.isAdmin !== true
        && session.canViewWorkDetails !== false
        && (
          !state.projectsLoaded
          || state.workDetailsPolicyPendingSessionId === session.id
        )
      )
    ),
  );
}

function isCachedAuthPrincipalPending() {
  return state.authSession?.id === 'cached' && !state.authSession?.principal;
}

function sanitizeUnverifiedTimelineEntries(entries, session = null) {
  return sanitizeRestrictedTimelineEntries(entries, session)
    .filter((item) => item?.kind === 'message');
}

function resolvePendingWorkDetailsPolicy() {
  const pendingSessionId = state.workDetailsPolicyPendingSessionId;
  if (!pendingSessionId || pendingSessionId !== state.sessionId || !state.currentSession) {
    state.workDetailsPolicyPendingSessionId = '';
    return;
  }
  state.workDetailsPolicyPendingSessionId = '';
  if (canViewCurrentWorkDetails()) {
    const snapshot = captureTimelineViewport();
    restoreTimelineForSession(state.currentSession, readOnlyTimelineRestoreOptions(state.currentSession));
    setTimelineOpenPositionForSession(state.currentSession, snapshot);
    return;
  }
  enforceCurrentWorkDetailsAccess();
}

function sanitizeCachedWorkDetailsForSession(sessionId, session = null) {
  if (!sessionId) {
    return false;
  }
  const cached = state.timelineCache.get(sessionId);
  if (!cached) {
    return false;
  }
  state.timelineCache.set(sessionId, {
    ...cached,
    validatedAt: 0,
    historyComplete: false,
    timeline: sanitizeRestrictedTimelineEntries(cached.timeline, session),
    history: sanitizeRestrictedTimelineEntries(cached.history, session),
    batches: sanitizeRestrictedWorkBatches(cached.batches),
    approvals: sanitizeRestrictedApprovals(cached.approvals),
  });
  return true;
}

function sanitizeRestrictedSessionDetails(session, verifiedHistory = false) {
  if (!session || typeof session !== 'object') {
    return session;
  }
  const turns = Array.isArray(session.thread?.turns)
    ? session.thread.turns.map((turn) => ({
      id: turn?.id,
      status: turn?.status,
      error: turn?.error ? 'Turn failed' : turn?.error,
      items: restrictedConversationItemsForTurn(turn),
    }))
    : [];
  return {
    ...session,
    ...(session.thread ? { thread: { turns } } : {}),
    ...(!verifiedHistory && Array.isArray(session.timeline)
      ? { timeline: sanitizeRestrictedTimelineEntries(session.timeline, session) }
      : {}),
  };
}

function restrictedConversationItemsForTurn(turn) {
  const items = Array.isArray(turn?.items) ? turn.items : [];
  const finalItems = new Set(restrictedFinalAssistantItemsForTurn(turn));
  return items
    .filter((item) => isUserConversationItem(item) || finalItems.has(item))
    .map((item) => ({
      ...(item?.itemId || item?.id ? { itemId: item.itemId || item.id } : {}),
      type: item?.type,
      role: item?.role,
      phase: item?.phase,
      text: item?.text,
    }));
}

function restrictedFinalAnswerTextCounts(session) {
  const counts = new Map();
  for (const turn of session?.thread?.turns || []) {
    for (const item of restrictedFinalAssistantItemsForTurn(turn)) {
      const value = String(item?.text || '').trim();
      if (value) {
        counts.set(value, (counts.get(value) || 0) + 1);
      }
    }
  }
  return counts;
}

function restrictedFinalAssistantTimelineIndexes(entries, session) {
  const remainingByText = restrictedFinalAnswerTextCounts(session);
  const allowed = new Set();
  const timeline = Array.isArray(entries) ? entries : [];
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const item = timeline[index];
    if (item?.kind !== 'message' || item.role !== 'assistant') {
      continue;
    }
    const text = String(item.text || '').trim();
    const remaining = remainingByText.get(text) || 0;
    if (!text || remaining <= 0) {
      continue;
    }
    allowed.add(index);
    remainingByText.set(text, remaining - 1);
  }
  return allowed;
}

function restrictedFinalAssistantItemsForTurn(turn) {
  const assistantItems = (Array.isArray(turn?.items) ? turn.items : []).filter(isAssistantConversationItem);
  const explicitFinals = assistantItems.filter((item) => String(item?.phase || '').trim().toLowerCase() === 'final_answer');
  if (explicitFinals.length || !isSuccessTurnStatus(turn?.status)) {
    return explicitFinals;
  }
  for (let index = assistantItems.length - 1; index >= 0; index -= 1) {
    if (!String(assistantItems[index]?.phase || '').trim()) {
      return [assistantItems[index]];
    }
  }
  return [];
}

function isUserConversationItem(item) {
  const role = String(item?.role || '').trim().toLowerCase();
  const type = String(item?.type || '').replace(/[^a-z]/giu, '').toLowerCase();
  return role === 'user' || (!role && type.includes('user') && type.includes('message'));
}

function isAssistantConversationItem(item) {
  const role = String(item?.role || '').trim().toLowerCase();
  const type = String(item?.type || '').replace(/[^a-z]/giu, '').toLowerCase();
  const assistantRole = role === 'assistant' || (!role && (type.includes('assistant') || type.includes('agent')));
  return assistantRole && (!type || type === 'message' || type.includes('message'));
}

function sanitizeRestrictedTimelineEntries(entries, session = null, verifiedHistory = false) {
  const timeline = Array.isArray(entries) ? entries : [];
  const allowedFinalIndexes = restrictedFinalAssistantTimelineIndexes(timeline, session);
  return timeline.flatMap((item, index) => {
    if (item?.kind === 'approval') {
      return [sanitizeRestrictedApproval(item)];
    }
    if (item?.kind !== 'message') {
      return [];
    }
    if (item.role === 'user') {
      return verifiedHistory ? [item] : [cloneTimelineItem(item)].filter(Boolean);
    }
    if (item.role === 'system') {
      return item.severity === 'error'
        ? [{
          id: item.id || 'restricted_turn_error',
          kind: 'message',
          role: 'system',
          label: 'Error',
          meta: 'failed',
          text: 'Turn failed',
          severity: 'error',
          ...(verifiedHistory ? { timeline: item.timeline } : {}),
        }]
        : [];
    }
    if (item.role !== 'assistant') {
      return [];
    }
    const text = String(item.text || '').trim();
    const meta = String(item.meta || '').trim().toLowerCase();
    const explicitlyFinal = meta === 'final' || meta === 'final_answer';
    if (!text || (!explicitlyFinal && !allowedFinalIndexes.has(index))) {
      return [];
    }
    return [{
      id: item.id || `restricted_assistant_${text.slice(0, 24)}`,
      kind: 'message',
      role: 'assistant',
      label: 'Assistant',
      meta: 'final',
      phase: 'final_answer',
      text,
      ...(timelineTurnId(item) ? { turnId: timelineTurnId(item) } : {}),
      ...(typeof item.itemId === 'string' && item.itemId ? { itemId: item.itemId } : {}),
      ...(typeof item.projectionKey === 'string' && item.projectionKey ? { projectionKey: item.projectionKey } : {}),
      ...(item.contentPreview === true ? { contentPreview: true } : {}),
      ...(verifiedHistory ? { timeline: item.timeline } : {}),
      lifecycle: 'completed',
    }];
  });
}

function sanitizeRestrictedApprovals(value) {
  const entries = value instanceof Map
    ? [...value.entries()]
    : Array.isArray(value)
      ? value.filter(isCacheMapPair)
      : [];
  return new Map(entries.map(([approvalId, approval]) => [approvalId, sanitizeRestrictedApproval(approval)]));
}

function sanitizeRestrictedApproval(approval) {
  return {
    id: typeof approval?.id === 'string' ? approval.id : `approval_${approval?.approvalId || ''}`,
    kind: 'approval',
    approvalId: typeof approval?.approvalId === 'string' ? approval.approvalId : '',
    approvalKind: typeof approval?.approvalKind === 'string' ? approval.approvalKind : '',
    turnId: typeof approval?.turnId === 'string' ? approval.turnId : '',
    summary: sanitizeRestrictedApprovalSummary(approval?.summary),
    resolved: approval?.resolved === true,
  };
}

function sanitizeRestrictedApprovalSummary(summary) {
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) {
    return {};
  }
  const result = {};
  if (summary.detailsIncomplete === true) result.detailsIncomplete = true;
  const availableDecisionKeys = Array.isArray(summary.availableDecisionKeys)
    ? summary.availableDecisionKeys.filter((key) => typeof key === 'string' && key.trim())
    : [];
  if (availableDecisionKeys.length) {
    result.availableDecisionKeys = availableDecisionKeys;
  }
  for (const key of ['command', 'reason', 'grantRoot']) {
    if (typeof summary[key] === 'string' && summary[key].trim()) {
      result[key] = summary[key];
    }
  }
  if (typeof summary.networkPermission === 'boolean') {
    result.networkPermission = summary.networkPermission;
  }
  for (const key of ['fileReadPermissions', 'fileWritePermissions', 'execPolicyAmendment']) {
    const values = Array.isArray(summary[key])
      ? summary[key].filter((value) => typeof value === 'string' && value.trim()).map((value) => value.trim())
      : [];
    if (values.length) {
      result[key] = values;
    }
  }
  if (Array.isArray(summary.fileChanges)) {
    result.fileChanges = summary.fileChanges.map((change) => {
      if (typeof change === 'string') {
        return change.trim() ? change : null;
      }
      if (!change || typeof change !== 'object' || Array.isArray(change)) {
        return null;
      }
      return Object.fromEntries(
        ['path', 'target']
          .filter((key) => Object.prototype.hasOwnProperty.call(change, key))
          .map((key) => [key, sanitizeCacheValue(change[key])]),
      );
    }).filter(Boolean);
  }
  return result;
}

function syncProjectWorkDetailsCapability(session) {
  const principal = state.authSession?.principal;
  if (principal?.mode !== 'multi' || principal.isAdmin === true || session?.canViewWorkDetails !== false) {
    return;
  }
  const projectId = String(session.projectId || '').trim();
  if (!projectId) {
    return;
  }
  state.projects = state.projects.map((project) => (
    String(project?.id || '').trim() === projectId
      ? { ...project, canViewWorkDetails: false }
      : project
  ));
}

function sanitizeRestrictedWorkBatches(value) {
  const entries = value instanceof Map
    ? [...value.entries()]
    : Array.isArray(value)
      ? value.filter(isCacheMapPair)
      : [];
  return new Map(entries.map(([batchId, batch]) => [batchId, {
    id: typeof batch?.id === 'string' ? batch.id : `batch_${batchId}`,
    kind: 'batch',
    turnId: typeof batch?.turnId === 'string' ? batch.turnId : '',
    batchId: typeof batch?.batchId === 'string' ? batch.batchId : batchId,
    batchKind: ['command', 'file_change', 'permission'].includes(batch?.batchKind) ? batch.batchKind : 'unknown',
    title: safeWorkTitleForKind(batch?.batchKind),
    status: typeof batch?.status === 'string' ? batch.status : '',
    summary: {},
  }]));
}

function safeWorkTitleForKind(kind) {
  if (kind === 'command') {
    return 'Running command';
  }
  if (kind === 'file_change') {
    return 'Editing files';
  }
  if (kind === 'permission') {
    return 'Needs approval';
  }
  return 'Using tool';
}

async function openWorkDetails(trigger = document.activeElement, turnId = '') {
  turnId ||= latestWorkDetailsTurnId();
  if (!canViewCurrentWorkDetails() || !hasWorkDetailsForTurn(turnId)) {
    return;
  }
  rememberFocusReturn(trigger);
  workDialogGeneration += 1;
  state.workDetailsTurnId = turnId;
  state.workDetailsOpen = true;
  workViewError = '';
  const owner = workDetailsOwner();
  render();
  if (!getWorkView() || !workStylesLoaded) {
    try {
      workViewLoadPromise ||= import(`/work-details-view.js?v=${encodeURIComponent(APP_BUILD_ID)}&attempt=${++workViewLoadAttempts}`).catch(error => { workViewLoadPromise = null; throw error; });
      workStylesPromise ||= globalThis.CodexWebLazyFeature.loadStylesheet(`/work-details-view.css?v=${encodeURIComponent(APP_BUILD_ID)}`)
        .then(() => { workStylesLoaded = true; }, error => { workStylesPromise = null; throw error; });
      await Promise.all([workViewLoadPromise, workStylesPromise]);
    } catch {
      if (owner === workDetailsOwner()) workViewError = 'Could not load work details. Close and try again.';
    }
    if (owner === workDetailsOwner()) syncWorkDetailsDialogContent();
  }
}

function workDetailsOwner() {
  return `${recoveryOwnerKey()}:${workDialogGeneration}`;
}

function dismissWorkDetails() {
  if (!state.workDetailsOpen) return;
  workDialogGeneration += 1;
  state.workDetailsOpen = false;
  state.workDetailsTurnId = '';
  workView?.dispose();
}

function closeWorkDetails() {
  if (!state.workDetailsOpen) return;
  requestFocusRestore();
  dismissWorkDetails();
  render();
}

function renderSummary(summary) {
  const entries = Object.entries(summary || {}).filter(([, value]) => hasSummaryValue(value));
  if (!entries.length) {
    return `<p class="meta">${escapeHtml(t('No additional details.'))}</p>`;
  }
  return `<div class="summary-list">${entries.map(([key, value]) => `
    <div class="summary-item">
      <strong>${escapeHtml(t(startCase(key)))}</strong>
      <span data-i18n-skip>${escapeHtml(formatSummaryValue(value))}</span>
    </div>
  `).join('')}</div>`;
}

function renderModelOptions(currentValue = state.model) {
  const current = currentValue || '';
  const options = [{ id: '', label: t('Use Codex default') }];
  if (!state.models.length) {
    if (current) {
      options.push({ id: current, label: current });
    }
  } else {
    for (const model of state.models) {
      options.push({
        id: modelId(model),
        label: modelLabel(model),
      });
    }
    if (current && !options.some((option) => option.id === current)) {
      options.unshift({ id: current, label: current });
    }
  }
  return options.map((option) => {
    const value = option.id || '';
    const selected = value === current ? ' selected' : '';
    const fallbackLabel = !state.models.length && !current ? t(option.label) : option.label;
    return `<option value="${escapeAttribute(value)}"${selected} data-i18n-skip>${escapeHtml(fallbackLabel)}</option>`;
  }).join('');
}

function renderReasoningOptions(currentValue = state.reasoningEffort, modelValue = state.model) {
  const selected = reasoningEffortForModel(modelValue, currentValue);
  const options = uniqueStrings([
    ...reasoningEffortsForModel(modelValue),
    selected,
  ]);
  const inherited = selected ? '' : ' selected';
  return `<option value=""${inherited} data-i18n-skip>${escapeHtml(t('Use Codex default'))}</option>${renderOptions(options, selected)}`;
}

function renderOptions(values, current) {
  return values.map((value) => {
    const selected = value === current ? ' selected' : '';
    const label = value === 'xhigh' ? 'xhigh' : startCase(value);
    return `<option value="${escapeAttribute(value)}"${selected} data-i18n-skip>${escapeHtml(label)}</option>`;
  }).join('');
}

function modelId(model) {
  return normalizeNonEmptyString(model?.id)
    || normalizeNonEmptyString(model?.model)
    || normalizeNonEmptyString(model?.name)
    || '';
}

function modelLabel(model) {
  return normalizeNonEmptyString(model?.label)
    || normalizeNonEmptyString(model?.displayName)
    || normalizeNonEmptyString(model?.model)
    || normalizeNonEmptyString(model?.id)
    || normalizeNonEmptyString(model?.name)
    || 'Unnamed model';
}

function findModelInfo(modelValue) {
  const target = normalizeNonEmptyString(modelValue);
  if (!target) {
    return null;
  }
  return state.models.find((model) => {
    const ids = [
      model?.id,
      model?.model,
      model?.name,
    ].map(normalizeNonEmptyString);
    return ids.includes(target);
  }) || null;
}

function codexDefaultModelInfo() {
  return state.models.find((model) => model?.isDefault === true) || state.models[0] || null;
}

function reasoningEffortsForModel(modelValue) {
  const model = findModelInfo(modelValue);
  const supported = normalizeReasoningEffortList(model?.supportedReasoningEfforts);
  const defaultEffort = normalizeNonEmptyString(model?.defaultReasoningEffort);
  if (supported.length) {
    return uniqueStrings([...supported, defaultEffort]);
  }
  return uniqueStrings([defaultEffort, ...FALLBACK_REASONING_EFFORTS]);
}

function reasoningEffortForModel(modelValue, effortValue) {
  const model = findModelInfo(modelValue);
  const requested = normalizeNonEmptyString(effortValue);
  if (!requested) {
    return '';
  }
  const supported = normalizeReasoningEffortList(model?.supportedReasoningEfforts);
  if (!supported.length) {
    return requested || normalizeNonEmptyString(model?.defaultReasoningEffort) || DEFAULT_REASONING_EFFORT;
  }
  if (requested && supported.includes(requested)) {
    return requested;
  }
  return normalizeNonEmptyString(model?.defaultReasoningEffort) || supported[0] || DEFAULT_REASONING_EFFORT;
}

function normalizeReasoningEffortList(values) {
  if (!Array.isArray(values)) {
    return [];
  }
  return uniqueStrings(values.map((entry) => {
    if (typeof entry === 'string') {
      return entry;
    }
    return entry?.reasoningEffort;
  }));
}

function uniqueStrings(values) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    const normalized = normalizeNonEmptyString(value);
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function normalizeNonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function beginRenderEventBindings() {
  renderEventController?.abort();
  timelineEventController?.abort();
  renderEventController = new AbortController();
  timelineEventController = null;
  boundTimeline = null;
}

function beginTimelineEventBindings() {
  timelineEventController?.abort();
  timelineEventController = new AbortController();
}

function listenRendered(target, type, listener, options = {}) {
  listenWithSignal(target, type, listener, options, renderEventController?.signal);
}

function listenTimeline(target, type, listener, options = {}) {
  listenWithSignal(target, type, listener, options, timelineEventController?.signal);
}

function listenWithSignal(target, type, listener, options, signal) {
  if (!target || !signal) {
    return;
  }
  const normalizedOptions = typeof options === 'boolean'
    ? { capture: options, signal }
    : { ...(options || {}), signal };
  target.addEventListener(type, listener, normalizedOptions);
}

function bindGlobalEvents() {
  listenRendered(document.querySelector('#rename-session-button'), 'click', () => { void SESSION_RENAME.open(); });
  SESSION_RENAME.bind();
  listenRendered(document.querySelector('#shared-session-retry-button'), 'click', () => { void loadSharedSessionFromLocation(); });
  for (const button of document.querySelectorAll('[data-retry-models]')) listenRendered(button, 'click', () => { void AUTH_RECOVERY.loadModels(); });
  const loginForm = document.querySelector('#login-form');
  if (loginForm) {
    listenRendered(loginForm, 'submit', onLoginSubmit);
  }

  const composerForm = document.querySelector('#composer-form');
  if (composerForm) {
    listenRendered(composerForm, 'submit', onComposerSubmit);
  }

  COMPOSER_UI.bindQueuedMessages();

  for (const button of document.querySelectorAll('[data-submission-retry-id]')) {
    if (button.closest('#timeline')) {
      continue;
    }
    listenRendered(button, 'click', () => {
      void retrySubmission(button.getAttribute('data-submission-retry-id') || '');
    });
  }

  for (const button of document.querySelectorAll('[data-submission-cancel-id]')) {
    if (button.closest('#timeline')) {
      continue;
    }
    listenRendered(button, 'click', () => {
      cancelSubmission(button.getAttribute('data-submission-cancel-id') || '');
    });
  }

  const logoutButton = document.querySelector('#logout-button');
  if (logoutButton) {
    listenRendered(logoutButton, 'click', onLogout);
  }

  const settingsLogoutButton = document.querySelector('#settings-logout-button');
  if (settingsLogoutButton) {
    listenRendered(settingsLogoutButton, 'click', onLogout);
  }

  const openAppSettingsButton = document.querySelector('#open-app-settings-button');
  if (openAppSettingsButton) {
    listenRendered(openAppSettingsButton, 'click', () => {
      openAppSettingsPage();
    });
  }

  const openNewSessionButton = document.querySelector('#open-new-session-button');
  if (openNewSessionButton) {
    listenRendered(openNewSessionButton, 'click', () => {
      openNewSessionPage();
    });
  }

  const openAdminConsoleButton = document.querySelector('#open-admin-console-button');
  if (openAdminConsoleButton) {
    listenRendered(openAdminConsoleButton, 'click', () => {
      void openAdminConsole();
    });
  }
  const retryAdminConsole = document.querySelector('#retry-admin-console');
  if (retryAdminConsole) listenRendered(retryAdminConsole, 'click', openAdminConsole);
  const retryAdminSettings = document.querySelector('#retry-admin-settings');
  if (retryAdminSettings) listenRendered(retryAdminSettings, 'click', refreshAdminSettings);

  const visibleStopButton = document.querySelector('#visible-stop-button');
  if (visibleStopButton) listenRendered(visibleStopButton, 'click', onStopTurn);
  const stopButton = document.querySelector('#stop-button');
  if (stopButton) {
    listenRendered(stopButton, 'click', onStopTurn);
  }

  bindComposerStatusAction();

  const closeWorkDetailsButton = document.querySelector('#close-work-details-button');
  if (closeWorkDetailsButton) {
    listenRendered(closeWorkDetailsButton, 'click', closeWorkDetails);
  }

  if (state.view === 'settings' || state.desktopSettingsOpen) {
    if (appSettingsView) appSettingsView.bindEvents();
    else listenRendered(document.querySelector('#retry-app-settings'), 'click', loadAppSettingsView);
  }

  const composerRefreshButton = document.querySelector('#composer-refresh-button');
  if (composerRefreshButton) {
    listenRendered(composerRefreshButton, 'click', () => {
      void handleComposerRefresh();
    });
  }

  COMPOSER_UI.bindSettings();
  SESSION_SETTINGS.bind();

  const attachButton = document.querySelector('#attach-button');
  const attachmentInput = document.querySelector('#attachment-input');
  if (attachButton) {
    listenRendered(attachButton, 'click', openAttachmentPicker);
  }
  if (attachmentInput) {
    listenRendered(attachmentInput, 'change', handleAttachmentInputChange);
  }

  for (const button of document.querySelectorAll('[data-attachment-remove-id]')) {
    listenRendered(button, 'click', () => {
      removeComposerAttachment(button.getAttribute('data-attachment-remove-id') || '');
    });
  }

  for (const button of document.querySelectorAll('[data-attachment-retry-id]')) listenRendered(button, 'click', () => { void UPLOADS.retry(button.dataset.attachmentRetryId); });

  const mobileSidebarToggleButton = document.querySelector('#mobile-sidebar-toggle-button');
  if (mobileSidebarToggleButton) {
    listenRendered(mobileSidebarToggleButton, 'click', () => {
      rememberFocusReturn(mobileSidebarToggleButton);
      setMobileSidebarOpen(true);
    });
  }

  const desktopSidebarToggleButton = document.querySelector('#desktop-sidebar-toggle-button');
  if (desktopSidebarToggleButton) {
    listenRendered(desktopSidebarToggleButton, 'click', () => {
      state.desktopSidebarExpanded = !state.desktopSidebarExpanded;
      UI.storeBoolean?.(DESKTOP_SIDEBAR_KEY, state.desktopSidebarExpanded);
      UI.hideTooltip?.();
      const sidebar = document.querySelector('#main-sidebar');
      const workspace = sidebar?.closest('.desktop-workspace');
      const sidebarLabel = state.desktopSidebarExpanded ? t('Collapse sidebar') : t('Expand sidebar');
      sidebar?.classList.toggle('expanded', state.desktopSidebarExpanded);
      workspace?.classList.toggle('sidebar-expanded', state.desktopSidebarExpanded);
      desktopSidebarToggleButton.setAttribute('aria-expanded', String(state.desktopSidebarExpanded));
      desktopSidebarToggleButton.setAttribute('aria-label', sidebarLabel);
      desktopSidebarToggleButton.dataset.tooltip = sidebarLabel;
      const visibleLabel = desktopSidebarToggleButton.querySelector('span');
      if (visibleLabel) {
        visibleLabel.textContent = sidebarLabel;
      }
    });
  }

  const mobileDrawerCloseButton = document.querySelector('#mobile-drawer-close-button');
  if (mobileDrawerCloseButton) {
    listenRendered(mobileDrawerCloseButton, 'click', closeMobileSidebar);
  }

  const mobileProjectDrawerBackdrop = document.querySelector('#mobile-drawer-backdrop');
  if (mobileProjectDrawerBackdrop) {
    listenRendered(mobileProjectDrawerBackdrop, 'click', (event) => {
      if (event.target !== mobileProjectDrawerBackdrop) {
        return;
      }
      closeMobileSidebar();
    });
  }

  for (const button of document.querySelectorAll('[data-project-scope-key]')) {
    listenRendered(button, 'click', () => {
      void selectProjectScope(button.getAttribute('data-project-scope-key') || '');
    });
  }

  for (const button of document.querySelectorAll('[data-project-favorite-id]')) {
    listenRendered(button, 'click', (event) => {
      event.stopPropagation();
      void toggleProjectFavorite(button.getAttribute('data-project-favorite-id') || '');
    });
  }

  const desktopEmptyNewSessionButton = document.querySelector('#desktop-empty-new-session-button');
  if (desktopEmptyNewSessionButton) {
    listenRendered(desktopEmptyNewSessionButton, 'click', () => {
      openNewSessionPage();
    });
  }

  const desktopSettingsCloseButton = document.querySelector('#desktop-settings-close-button');
  if (desktopSettingsCloseButton) {
    listenRendered(desktopSettingsCloseButton, 'click', () => {
      requestFocusRestore();
      state.desktopSettingsOpen = false;
      render();
    });
  }

  const shareSessionButton = document.querySelector('#share-session-button');
  if (shareSessionButton) {
    listenRendered(shareSessionButton, 'click', () => {
      void shareCurrentSession();
    });
  }

  const copyShareLinkButton = document.querySelector('#copy-share-link-button');
  if (copyShareLinkButton) {
    listenRendered(copyShareLinkButton, 'click', () => {
      void copyShareLink(state.shareDialog?.url || '');
    });
  }

  const closeShareDialogButton = document.querySelector('#close-share-dialog-button');
  if (closeShareDialogButton) {
    listenRendered(closeShareDialogButton, 'click', closeShareDialog);
  }

  for (const backdrop of document.querySelectorAll('[data-modal-dismiss]')) {
    listenRendered(backdrop, 'click', (event) => {
      if (event.target === backdrop) {
        event.stopPropagation?.();
        closeFocusScope(backdrop.getAttribute('data-modal-dismiss') || '');
      }
    });
  }

  for (const control of document.querySelectorAll('[data-session-file-path]')) {
    if (control.closest?.('#timeline')) {
      continue;
    }
    listenRendered(control, 'click', (event) => {
      event.preventDefault();
      void openSessionFileByPath(control.getAttribute('data-session-file-path') || '', {
        basePath: control.closest?.('.session-file-document') ? state.currentSessionFilePath : '',
      });
    });
  }

  const closeSessionFileButton = document.querySelector('#close-session-file-button');
  if (closeSessionFileButton) {
    listenRendered(closeSessionFileButton, 'click', closeSessionFileViewer);
  }

  const retrySessionFileButton = document.querySelector('#retry-session-file-button');
  if (retrySessionFileButton) {
    listenRendered(retrySessionFileButton, 'click', () => {
      void openSessionFileByPath(state.currentSessionFilePath, { preserveSnapshot: true, resolved: true });
    });
  }

  const backToListButton = document.querySelector('#back-to-list-button');
  if (backToListButton) {
    listenRendered(backToListButton, 'click', () => {
      showSessionList();
    });
  }

  const newSessionCancelButton = document.querySelector('#new-session-cancel-button');
  if (newSessionCancelButton) {
    listenRendered(newSessionCancelButton, 'click', () => {
      showSessionList();
    });
  }

  bindSessionCardEvents();

  for (const button of document.querySelectorAll('[data-sort-mode]')) {
    listenRendered(button, 'click', () => {
      void setSessionSortMode(button.getAttribute('data-sort-mode') || 'favorites');
    });
  }

  for (const button of document.querySelectorAll('[data-session-archive-confirm-id]')) {
    listenRendered(button, 'click', () => {
      void archiveSession(button.getAttribute('data-session-archive-confirm-id') || '');
    });
  }

  const archiveCancelButton = document.querySelector('#archive-cancel-button');
  if (archiveCancelButton) {
    listenRendered(archiveCancelButton, 'click', () => {
      cancelArchiveSession();
    });
  }

  const newSessionForm = document.querySelector('#new-session-form');
  if (newSessionForm) {
    listenRendered(newSessionForm, 'submit', onNewSessionSubmit);
  }

  const newCwdInput = document.querySelector('#new-cwd-input');
  if (newCwdInput) {
    listenRendered(newCwdInput, 'input', (event) => {
      state.newCwd = event.target.value;
    });
  }

  const newProjectSelect = document.querySelector('#new-project-select');
  if (newProjectSelect) {
    listenRendered(newProjectSelect, 'change', (event) => {
      state.newProjectId = event.target.value;
    });
  }

  if (state.view === 'admin' || state.view === 'settings' || state.desktopSettingsOpen) ADMIN_UI.bindEvents();

  for (const button of document.querySelectorAll('[data-cwd-choice]')) {
    listenRendered(button, 'click', () => {
      state.newCwd = button.getAttribute('data-cwd-choice') || '';
      render();
    });
  }

  const latestButton = document.querySelector('#timeline-jump-latest');
  if (latestButton) listenRendered(latestButton, 'click', jumpToLatestTimeline);
  bindFullDownload();
  const retryHistory = document.querySelector('#retry-session-history');
  const refreshSession = document.querySelector('#refresh-session-button');
  if (refreshSession) listenRendered(refreshSession, 'click', () => { state.settingsOpen = false; void handleComposerRefresh(); });
  if (retryHistory) listenRendered(retryHistory, 'click', () => {
    if (state.sessionHistoryRetryDirection) return void loadOlderSessionTimelinePage(state.sessionHistoryRetryDirection);
    const { sessionHistoryError: history, sessionStatusError: status } = state;
    if (history || status) void handleComposerRefresh(history && status ? '' : history ? 'history' : 'status');
  });
  const promptInput = document.querySelector('#prompt-input');
  if (promptInput) {
    listenRendered(promptInput, 'touchstart', syncPromptFocusLayout, { passive: true });
    listenRendered(promptInput, 'focus', syncPromptFocusLayout);
    listenRendered(promptInput, 'keydown', handlePromptKeydown);
    listenRendered(promptInput, 'paste', (event) => {
      void handlePromptPaste(event);
    });
    listenRendered(promptInput, 'input', (event) => {
      state.prompt = event.target.value;
      schedulePromptDraftSave();
      syncPromptInputLayout(event.target);
    });
    updateComposerExpansionState(promptInput);
    autoGrowPromptInput(promptInput);
  }

  const settingsToggle = document.querySelector('#settings-toggle');
  if (settingsToggle) {
    listenRendered(settingsToggle, 'click', toggleSettingsDrawer);
  }

  const settingsDrawerClose = document.querySelector('#settings-drawer-close');
  if (settingsDrawerClose) {
    listenRendered(settingsDrawerClose, 'click', toggleSettingsDrawer);
  }

  const composerExpandButton = document.querySelector('#composer-expand-button');
  if (composerExpandButton) {
    listenRendered(composerExpandButton, 'pointerdown', COMPOSER_UI.preservePromptFocus);
    listenRendered(composerExpandButton, 'click', toggleComposerExpanded);
  }

  const modelSelect = document.querySelector('#model-select');
  if (modelSelect) {
    listenRendered(modelSelect, 'change', (event) => {
      if (!state.sessionId) state.draftSettingsEdited = { ...state.draftSettingsEdited, model: true, reasoningEffort: true };
      state.model = event.target.value;
      state.reasoningEffort = state.model
        ? reasoningEffortForModel(state.model, state.reasoningEffort)
        : '';
      withTimelineScrollPreserved(() => render());
      void updateSessionSettings();
    });
  }

  const reasoningSelect = document.querySelector('#reasoning-select');
  if (reasoningSelect) {
    listenRendered(reasoningSelect, 'change', (event) => {
      if (!state.sessionId) state.draftSettingsEdited = { ...state.draftSettingsEdited, reasoningEffort: true };
      state.reasoningEffort = event.target.value;
      void updateSessionSettings();
    });
  }

  for (const button of document.querySelectorAll('[data-mode]')) {
    listenRendered(button, 'click', () => {
      if (!state.sessionId) state.draftSettingsEdited = { ...state.draftSettingsEdited, collaborationMode: true };
      state.collaborationMode = button.getAttribute('data-mode') || 'default';
      void updateSessionSettings();
      render();
    });
  }

  for (const button of document.querySelectorAll('[data-permission-preset]')) {
    listenRendered(button, 'click', () => {
      if (!state.sessionId) state.draftSettingsEdited = { ...state.draftSettingsEdited, permissionPreset: true, approvalPolicy: true, sandboxMode: true };
      applyPermissionPreset(button.getAttribute('data-permission-preset') || 'default');
      void updateSessionSettings();
      render();
    });
  }

  UI.bindSidebarTooltips?.(
    document.querySelector('#main-sidebar'),
    document.querySelector('#global-tooltip'),
    renderEventController?.signal,
  );
}

function bindSessionCardEvents(root = document) {
  listenRendered(root, 'click', (event) => {
    const button = event.target?.closest?.([
      '[data-retry-sessions]',
      '#retry-auth-button',
      '[data-session-list-action]',
      'button[data-session-id]',
      '[data-session-favorite-id]',
      '[data-session-archive-request-id]',
      '[data-session-unarchive-id]',
    ].join(','));
    if (!button || button.disabled || (root !== document && !root.contains?.(button))) {
      return;
    }
    if (button.id === 'retry-auth-button') {
      void restoreAuth();
      return;
    }
    const action = button.getAttribute('data-retry-sessions') || button.getAttribute('data-session-list-action');
    if (action) {
      const restoreFocus = SESSION_PAGINATION_API.preserveControlFocus(button, authRequestGeneration, () => authRequestGeneration);
      const navigation = action === 'refresh'
        ? refreshSessionsList({ renderAfter: true, scope: currentSessionScope() })
        : action === 'more' ? loadMoreSessions() : SESSION_PAGINATION.navigate(action);
      void navigation.catch(() => {}).finally(restoreFocus);
      return;
    }
    const sessionId = button.getAttribute('data-session-id');
    if (sessionId) {
      rememberSessionListScroll();
      void selectSession(sessionId);
      return;
    }
    const favoriteSessionId = button.getAttribute('data-session-favorite-id');
    if (favoriteSessionId) {
      void toggleSessionFavorite(favoriteSessionId);
      return;
    }
    const archiveSessionId = button.getAttribute('data-session-archive-request-id');
    if (archiveSessionId) {
      requestArchiveSession(archiveSessionId);
      return;
    }
    const unarchiveSessionId = button.getAttribute('data-session-unarchive-id');
    if (unarchiveSessionId) {
      void unarchiveSession(unarchiveSessionId);
    }
  });
}

function openAttachmentPicker() {
  document.querySelector('#attachment-input')?.click?.();
}

function resetComposerOffset() {
  composerOffsetRun += 1;
  if (composerResizeObserver) {
    composerResizeObserver.disconnect();
    composerResizeObserver = null;
  }
  observedComposer = observedHeader = null;
  composerOffsetValues = [];
  document.documentElement.style.removeProperty('--composer-offset');
}

function syncComposerOffset() { measureComposerOffset(); }

function measureComposerOffset(force = false) {
  const composerWrap = document.querySelector('.composer-wrap');
  if (!composerWrap) { resetComposerOffset(); return; }
  const header = document.querySelector('.chat-topbar');
  if (!force && observedComposer === composerWrap && observedHeader === header && composerResizeObserver) return;
  const run = ++composerOffsetRun;
  requestAnimationFrame(() => {
    if (run !== composerOffsetRun) return;
    const applyComposerOffset = () => {
      if (document.querySelector('.composer-wrap') !== composerWrap) return;
      const h = Math.ceil(composerWrap.getBoundingClientRect().height), hh = document.querySelector('.chat-topbar')?.getBoundingClientRect?.().height || 80;
      const v = [h, hh, Math.max(220, h + 16)], style = document.documentElement.style;
      let changed = false;
      if (v[0] !== composerOffsetValues[0]) { style.setProperty('--composer-height', `${v[0]}px`); changed = true; }
      if (v[1] !== composerOffsetValues[1]) { style.setProperty('--chat-header-height', `${v[1]}px`); changed = true; }
      if (v[2] !== composerOffsetValues[2]) { style.setProperty('--composer-offset', `${v[2]}px`); changed = true; }
      composerOffsetValues = v;
      if (changed) syncTimelineHistoryBoundary();
    };
    applyComposerOffset();
    if ((observedComposer !== composerWrap || observedHeader !== header) && 'ResizeObserver' in window) {
      composerResizeObserver?.disconnect();
      observedComposer = composerWrap; observedHeader = header;
      composerResizeObserver = new ResizeObserver(applyComposerOffset);
      composerResizeObserver.observe(composerWrap);
      if (header) composerResizeObserver.observe(header);
    }
  });
}

function toggleSettingsDrawer() {
  const opening = !state.settingsOpen;
  if (opening) {
    rememberFocusReturn(document.activeElement);
  } else {
    requestFocusRestore();
  }
  state.settingsOpen = opening;
  withTimelineScrollPreserved(() => render());
}

function handleSessionSettingsOutsideClick(event) {
  if (!state.settingsOpen) {
    return;
  }
  const target = event?.target;
  const inside = '#settings-toggle, .settings-drawer, .modal-backdrop';
  if (state.shareDialog?.url || state.archiveConfirmSessionId || target?.closest?.(inside)
    || event?.composedPath?.().some(node => node.matches?.(inside))) {
    return;
  }
  requestFocusRestore();
  state.settingsOpen = false;
  withTimelineScrollPreserved(() => render());
}

function toggleComposerExpanded() {
  if (!state.composerCanExpand && !state.composerExpanded) {
    return;
  }
  state.composerExpanded = !state.composerExpanded;
  state.settingsOpen = false;
  withTimelineBottomOffsetPreserved(() => {
    syncComposerPresentation();
    const promptInput = document.querySelector('#prompt-input');
    if (promptInput) {
      autoGrowPromptInput(promptInput);
    }
    syncComposerOffset();
  });
}

function updateComposerExpansionState(textarea) {
  if (!textarea) {
    return;
  }
  const styles = window.getComputedStyle?.(textarea);
  const lineHeight = Number.parseFloat(styles?.lineHeight || textarea.style?.lineHeight || '') || 22;
  const paddingTop = Number.parseFloat(styles?.paddingTop || '0') || 0;
  const paddingBottom = Number.parseFloat(styles?.paddingBottom || '0') || 0;
  const contentHeight = Math.max(0, textarea.scrollHeight - paddingTop - paddingBottom);
  const visibleLineCount = Math.ceil(contentHeight / Math.max(1, lineHeight));
  const hasPromptText = typeof textarea.value !== 'string' || textarea.value.length > 0;
  const canExpand = hasPromptText && visibleLineCount >= PROMPT_EXPAND_LINE_THRESHOLD;
  if (canExpand === state.composerCanExpand) {
    return;
  }
  state.composerCanExpand = canExpand;
  if (!canExpand) {
    state.composerExpanded = false;
  }
  withTimelineBottomOffsetPreserved(() => {
    syncComposerPresentation();
    autoGrowPromptInput(textarea);
    syncComposerOffset();
  });
}

function syncComposerPresentation() {
  const composerForm = document.querySelector('#composer-form');
  const composerWrap = document.querySelector('.composer-wrap');
  const messageEditor = document.querySelector('.message-editor-shell');
  const composerClassName = composerStateClassName();
  const classTargets = [composerWrap, composerForm, messageEditor];
  for (const target of classTargets) {
    if (!target?.classList) {
      continue;
    }
    target.classList.remove('is-expandable', 'is-expanded');
    if (composerClassName) {
      target.classList.add(composerClassName);
    }
  }
  const settingsToggle = document.querySelector('#settings-toggle');
  if (settingsToggle) {
    settingsToggle.setAttribute('aria-expanded', String(state.settingsOpen));
  }
  const composerExpandButton = document.querySelector('#composer-expand-button');
  if (composerExpandButton) {
    const showExpandButton = state.composerCanExpand || state.composerExpanded;
    composerExpandButton.hidden = !showExpandButton;
    composerExpandButton.setAttribute('aria-expanded', String(state.composerExpanded));
    composerExpandButton.setAttribute('aria-label', state.composerExpanded ? 'Collapse message editor' : 'Expand message editor');
    composerExpandButton.classList?.toggle?.('is-expanded', state.composerExpanded);
    composerExpandButton.innerHTML = UI.icon('chevronDown', { className: 'button-icon' });
  }
  syncComposerAttachButton();
}

function syncComposerAttachButton() {
  const attachButton = document.querySelector('#attach-button');
  if (state.composerExpanded) {
    attachButton?.remove?.();
    return;
  }
  const leadingControls = document.querySelector('.composer-leading-controls');
  if (!leadingControls) {
    return;
  }
  const attachDisabled = state.pendingTurn || hasUploadingComposerAttachments();
  if (attachButton) {
    attachButton.disabled = attachDisabled;
    return;
  }
  const button = htmlToElement(`<button class="ghost icon-button attach-button" type="button" id="attach-button" aria-label="Attach files" title="Attach files"${attachDisabled ? ' disabled' : ''}>${UI.icon('attachment', { className: 'button-icon' })}</button>`);
  listenRendered(button, 'click', openAttachmentPicker);
  leadingControls.appendChild(button);
}

function refreshChatDynamicUi({ dirtyEntryIds = [], timelineChanged = true } = {}) {
  if (markVisibleSessionResultRead()) refreshVisibleSessionCards();
  if (state.view !== 'chat' && !(state.view === 'sessions' && isDesktopLayout())) {
    return false;
  }
  const timeline = document.querySelector('#timeline');
  if (!timeline) {
    render();
    return false;
  }
  const questionFocus = QUESTIONS.focused();
  if (timelineChanged) {
    const next = timelinePresentation();
    const previous = renderedTimeline?.node === timeline ? renderedTimeline.presentation : null;
    const sameContext = sameTimelineContext(previous, next);
    if (!sameContext || !sameTimelineItems(previous.items, next.items)) {
      if (boundTimeline !== timeline) beginTimelineEventBindings();
      if (!sameContext || !updateTimelineProjectionDom(timeline, dirtyEntryIds, previous.items, next.items)) {
        timeline.innerHTML = renderTimeline(next);
      }
      renderedTimeline = { node: timeline, presentation: next };
      bindTimelineActionEvents({ reset: false });
    }
  }
  syncQuestionView();
  if (questionFocus?.isConnected) questionFocus.focus({ preventScroll: true });
  syncComposerStatusDisplay();
  syncWorkDetailsDialogContent();
  syncComposerErrorDisplay();
  syncTimelineHistoryBoundary();
  syncComposerOffset();
  return true;
}

function updateTimelineProjectionDom(timeline, dirtyEntryIds, previousItems, visibleItems) {
  const ids = new Set(dirtyEntryIds);
  if (!ids.size || !timeline?.querySelectorAll || timeline.querySelector?.('.empty-state')) {
    return false;
  }
  if (previousItems.length > visibleItems.length || visibleItems.length - previousItems.length > 1
    || previousItems.some((item, index) => item.id !== visibleItems[index].id)
    || visibleItems.some((item, index) => item !== previousItems[index] && !ids.has(item.id))) return false;
  const templateProbe = document.createElement?.('template');
  if (!templateProbe?.content) {
    return false;
  }
  if (ids.size === 1) {
    const id = ids.values().next().value;
    const index = visibleItems.findIndex(item => item.id === id);
    if (index < 0 || visibleItems[index] === previousItems[index]) return true;
    const item = visibleItems[index];
    const last = timeline.lastElementChild;
    const current = last?.getAttribute('data-timeline-id') === id ? last
      : timeline.querySelector(`[data-timeline-id="${CSS.escape(id)}"]`);
    if (current && patchStreamMessage(current, item, previousItems[index])) return true;
    const replacement = htmlToElement(renderTimelineItem(item));
    if (!replacement) return false;
    if (current) current.replaceWith(replacement);
    else {
      if (index !== visibleItems.length - 1) return false;
      const loading = sessionTimelinePageRequest?.direction === 'after' && timeline.querySelector('[data-timeline-page-loading]');
      timeline.insertBefore(replacement, loading || timeline.querySelector('#user-input-questions'));
    }
    return true;
  }
  const visibleById = new Map(visibleItems.map((item, index) => [item.id, { item, previous: previousItems[index] }]));
  const nodesById = new Map(
    [...timeline.querySelectorAll('[data-timeline-id]')]
      .map((node) => [node.getAttribute('data-timeline-id') || '', node])
      .filter(([id]) => id),
  );
  for (const id of ids) {
    const row = visibleById.get(id);
    if (!row || row.item === row.previous) continue;
    const { item, previous } = row;
    const current = nodesById.get(id);
    if (current && patchStreamMessage(current, item, previous)) {
      continue;
    }
    const replacement = htmlToElement(renderTimelineItem(item));
    if (!replacement) {
      return false;
    }
    if (current?.replaceWith) {
      current.replaceWith(replacement);
      nodesById.set(id, replacement);
      continue;
    }
    if (visibleItems.at(-1)?.id !== id || !timeline.appendChild) {
      return false;
    }
    const loadingAfter = sessionTimelinePageRequest?.direction === 'after' && timeline.querySelector('[data-timeline-page-loading]');
    timeline.insertBefore(replacement, loadingAfter || timeline.querySelector('#user-input-questions'));
    nodesById.set(id, replacement);
  }
  return true;
}

function patchStreamMessage(node, item, previous) {
  if (!node?.matches?.('.message-card') || item?.kind !== 'message'
    || (item.role !== 'assistant' && item.role !== 'system')
    || !previous || previous.role !== item.role || previous.label !== item.label
    || previous.meta !== item.meta || previous.severity !== item.severity) return false;
  const preview = largeMessagePreview(item);
  const oldPreview = largeMessagePreview(previous);
  if (preview !== null || oldPreview !== null) {
    const excerpt = node.querySelector?.('[data-message-excerpt]');
    if (!excerpt || preview === null || oldPreview === null || item.attachments?.length || previous.attachments?.length) return false;
    if (preview !== oldPreview) excerpt.textContent = preview;
    return true;
  }
  if (!item.streaming || !previous.streaming) return false;
  const textNode = node.querySelector?.('.message-text'), nextText = typeof item.text === 'string' ? item.text.trim() : '';
  if (!textNode || textNode.classList?.contains('markdown-body') || item.attachments?.length
    || node.querySelector?.('.message-attachments') || !nextText) return false;
  textNode.textContent = nextText;
  return true;
}
function syncWorkDetailsDialogContent(reading) {
  const list = document.querySelector('.work-details-list');
  if (!list || !state.workDetailsOpen || !canViewCurrentWorkDetails()) {
    workView?.dispose();
    return;
  }
  const view = workStylesLoaded && !workViewError ? getWorkView() : null;
  if (!view) {
    const status = t(workViewError || 'Loading work details…');
    const message = list.querySelector('[role="status"]');
    if (message && message.textContent !== status) message.textContent = status;
    return;
  }
  view.update(list, currentWorkDetailsSnapshot(), reading);
}

function currentWorkDetailsSnapshot() {
  const turnId = state.workDetailsTurnId;
  const activity = state.currentSession?.turnActivity;
  return {
    owner: workDetailsOwner(), turnId, revision: workContentRevision, language: state.language,
    activity: activity?.turnId === turnId ? activity : null,
    running: state.pendingTurn && state.turnId === turnId,
    batches: state.batches, approvals: state.approvals, timeline: state.timeline,
  };
}

function refreshVisibleSessionCards() {
  const sessionList = document.querySelector('.desktop-session-list')
    || (state.view === 'sessions' ? document.querySelector('.session-list') : null);
  if (!sessionList) {
    return false;
  }
  const viewport = SESSION_PAGINATION_API.captureViewport(sessionList, authRequestGeneration);
  sessionList.setAttribute('aria-busy', String(isCurrentSessionScopeLoading()));
  sessionList.innerHTML = renderSessionCards();
  SESSION_PAGINATION_API.restoreViewport(sessionList, viewport, authRequestGeneration);
  return true;
}

function scheduleChatDynamicUiRefresh(entryId = '', timelineChanged = true) {
  chatTimelineDirty ||= timelineChanged;
  if (entryId) {
    dirtyTimelineEntryIds.add(entryId);
  }
  if (chatDynamicUiFramePending) {
    return;
  }
  chatDynamicUiFramePending = true;
  requestAnimationFrame(() => {
    chatDynamicUiFramePending = false;
    const dirtyEntryIds = [...dirtyTimelineEntryIds];
    dirtyTimelineEntryIds.clear();
    const timelineChanged = chatTimelineDirty;
    chatTimelineDirty = false;
    refreshChatDynamicUi({ dirtyEntryIds, timelineChanged });
    scrollTimelineToBottomIfFollowingLatest();
  });
}

function syncComposerStatusDisplay() {
  syncFeedback(document.querySelector('.runtime-feedback'));
  const stop = document.querySelector('#visible-stop-button');
  if (stop) stop.hidden = !state.pendingTurn || !state.turnId;
  if (pendingTurnStops.size) syncStopTurnButtons();
  const composerWrap = document.querySelector('.composer-wrap');
  if (!composerWrap) {
    return;
  }
  const current = composerWrap.querySelector?.('.composer-status');
  if (state.composerExpanded) {
    composerStatusNode = null; composerStatusHtml = '';
    current?.remove?.();
    return;
  }
  const statusHtml = renderComposerStatus();
  if (!statusHtml) {
    composerStatusNode = null; composerStatusHtml = '';
    current?.remove?.();
    return;
  }
  if (current) {
    if (current === composerStatusNode && composerStatusHtml === statusHtml || current.outerHTML === statusHtml) {
      composerStatusNode = current; composerStatusHtml = statusHtml; return;
    }
    current.outerHTML = statusHtml;
    composerStatusNode = composerWrap.querySelector('.composer-status');
    composerStatusHtml = statusHtml;
    return;
  }
  const composerForm = document.querySelector('#composer-form');
  if (composerForm && composerWrap.insertBefore) {
    composerWrap.insertBefore(htmlToElement(statusHtml), composerForm);
    composerStatusNode = composerWrap.querySelector('.composer-status');
    composerStatusHtml = statusHtml;
  }
}

function bindComposerStatusAction() {
  listenRendered(document, 'click', event => {
    const button = event.target?.closest?.('#open-work-details-button');
    if (button) openWorkDetails(button);
  });
}

function syncComposerErrorDisplay() {
  const composerForm = document.querySelector('#composer-form');
  if (!composerForm) {
    return;
  }
  const current = composerForm.querySelector?.('.composer-error');
  if (!state.error || state.composerExpanded) {
    composerErrorNode = null; composerErrorHtml = '';
    current?.remove?.();
    return;
  }
  const errorHtml = localizeFragment(`<div class="composer-error" role="alert">${escapeHtml(shorten(state.error, 96))}</div>`);
  if (current) {
    if (current === composerErrorNode && composerErrorHtml === errorHtml || current.outerHTML === errorHtml) {
      composerErrorNode = current; composerErrorHtml = errorHtml; return;
    }
    current.outerHTML = errorHtml;
    composerErrorNode = composerForm.querySelector('.composer-error');
    composerErrorHtml = errorHtml;
    return;
  }
  const row = composerForm.querySelector?.('.compact-composer-row');
  if (row && composerForm.insertBefore) {
    composerForm.insertBefore(htmlToElement(errorHtml), row);
    composerErrorNode = composerForm.querySelector('.composer-error');
    composerErrorHtml = errorHtml;
  }
}

async function handleAttachmentInputChange(event) {
  const files = Array.from(event?.target?.files || []);
  if (event?.target) {
    event.target.value = '';
  }
  if (!files.length) {
    return;
  }
  await handleComposerAttachmentFiles(files);
}

async function handlePromptPaste(event) {
  if (!hasDesktopPointer()) {
    return false;
  }
  const files = clipboardFilesFromPasteEvent(event);
  if (!files.length) {
    return false;
  }
  event?.preventDefault?.();
  await handleComposerAttachmentFiles(files);
  return true;
}

function clipboardFilesFromPasteEvent(event) {
  const directFiles = Array.from(event?.clipboardData?.files || []).filter(Boolean);
  if (directFiles.length) {
    return directFiles;
  }
  const files = [];
  for (const item of Array.from(event?.clipboardData?.items || [])) {
    if (item?.kind !== 'file') {
      continue;
    }
    const file = item.getAsFile?.();
    if (file) {
      files.push(file);
    }
  }
  return files;
}

async function handleComposerAttachmentFiles(files) {
  const normalizedFiles = Array.from(files || []).filter(Boolean);
  if (!normalizedFiles.length) {
    return false;
  }
  if (state.pendingTurn) {
    state.error = 'Wait for the current turn to finish before attaching files.';
    state.status = 'Turn running';
    state.statusTone = 'warn';
    renderChatAtLatestIfFollowing(() => {});
    return false;
  }
  if (hasUploadingComposerAttachments()) {
    state.error = 'Wait for the current attachment upload to finish.';
    state.status = 'Uploading attachment';
    state.statusTone = 'warn';
    renderChatAtLatestIfFollowing(() => {});
    return false;
  }
  if (normalizedFiles.length + state.composerAttachments.length > 20) {
    state.error = 'You can attach up to 20 files.';
    state.status = 'Upload failed'; state.statusTone = 'warn';
    renderChatAtLatestIfFollowing(() => {});
    return false;
  }
  await uploadComposerAttachments(normalizedFiles);
  return true;
}

async function uploadComposerAttachments(files) {
  if (!state.sessionId && isMultiUserMode() && !currentNewProjectId()) throw new Error('No projects are available for this account.');
  return UPLOADS.add(files);
}

function removeComposerAttachment(attachmentId) { UPLOADS.remove(attachmentId); }

function normalizeUploadedAttachment(uploaded, fallback) {
  return {
    id: String(uploaded.id || fallback.id),
    kind: uploaded.kind === 'image' ? 'image' : 'file',
    fileName: String(uploaded.fileName || fallback.fileName || 'upload'),
    mimeType: typeof uploaded.mimeType === 'string' ? uploaded.mimeType : fallback.mimeType || null,
    sizeBytes: Number.isFinite(uploaded.sizeBytes) ? Number(uploaded.sizeBytes) : fallback.sizeBytes || 0,
    storage: uploaded.storage === 'state' ? 'state' : 'project',
    localPath: String(uploaded.localPath || ''),
    displayPath: typeof uploaded.displayPath === 'string' ? uploaded.displayPath : undefined,
  };
}

function htmlToElement(html) {
  const template = document.createElement('template');
  template.innerHTML = String(html || '').trim();
  return template.content.firstElementChild;
}

function bindTimelineActionEvents({ reset = true } = {}) {
  const timeline = document.querySelector('#timeline');
  if (globalThis.CodexWebMessagePreview) MESSAGE_PREVIEW.sync();
  if (!timeline || (timeline === boundTimeline && !timelineEventController?.signal.aborted)) return;
  if (boundTimeline || !timelineEventController || timelineEventController.signal.aborted) beginTimelineEventBindings();
  boundTimeline = timeline;
  listenTimeline(timeline, 'click', event => {
    const control = event.target?.closest?.('[data-copy-approval], [data-approval-action], [data-check-approval], [data-submission-retry-id], [data-submission-cancel-id], [data-load-full-message], [data-session-file-path], [data-work-details-turn]');
    if (!control || !timeline.contains(control) || control.disabled) return;
    if (control.hasAttribute('data-copy-approval')) void copyTextToClipboard(state.approvals.get(control.getAttribute('data-copy-approval'))?.summary?.command || '');
    else if (control.hasAttribute('data-approval-action')) void resolveApproval(control.getAttribute('data-approval-id'), control.getAttribute('data-approval-action'));
    else if (control.hasAttribute('data-check-approval')) void checkApprovalStatus(control);
    else if (control.hasAttribute('data-submission-retry-id')) void retrySubmission(control.getAttribute('data-submission-retry-id') || '');
    else if (control.hasAttribute('data-submission-cancel-id')) cancelSubmission(control.getAttribute('data-submission-cancel-id') || '');
    else if (control.hasAttribute('data-load-full-message')) void loadFullMessage(control);
    else if (control.hasAttribute('data-session-file-path')) {
      event.preventDefault();
      void openSessionFileByPath(control.getAttribute('data-session-file-path') || '');
    } else openWorkDetails(control, control.getAttribute('data-work-details-turn') || '');
  });
}

function timelineMessageNode(id) {
  for (const row of document.querySelector('#timeline')?.querySelectorAll('[data-timeline-id]') || []) {
    if (row.getAttribute('data-timeline-id') === id) return row;
  }
  return null;
}

function messagePreviewScope() {
  return isShareContext() ? shareTokenFromLocation() : state.sessionId ? sessionHistoryOwner()
    : state.authSession?.principal ? currentSubmissionOwnerKey() : '';
}

async function loadFullMessage(button) {
  const owner = recoveryOwnerKey();
  const id = button.getAttribute('data-load-full-message');
  button.disabled = true;
  try {
    const reader = await MESSAGE_PREVIEW.ensure();
    if (owner === recoveryOwnerKey()) await reader.load(id);
  } catch {
    if (owner !== recoveryOwnerKey()) return;
    const status = timelineMessageNode(id)?.querySelector('.message-preview-feedback');
    if (status) {
      status.textContent = t(navigator.onLine === false ? FULL_MESSAGE_OFFLINE : FULL_MESSAGE_READ_FAILED);
      status.hidden = false;
    }
  } finally {
    button.disabled = false;
  }
}

function rememberSessionListScroll() {
  sessionListViewport = SESSION_PAGINATION_API.captureViewport(document.querySelector('.session-list'), authRequestGeneration)
    || sessionListViewport;
}

function restoreSessionListScroll() {
  const list = document.querySelector('.session-list');
  if (!list) return;
  SESSION_PAGINATION_API.restoreViewport(list, sessionListViewport, authRequestGeneration, sessionListMovement);
  sessionListViewport = null;
  sessionListMovement = '';
}

function captureSessionListAnchor() {
  const viewport = SESSION_PAGINATION_API.captureViewport(document.querySelector('.session-list'), authRequestGeneration);
  if (viewport?.anchors[0] && viewport.key === SESSION_PAGINATION.queryKey(currentSessionScope())) {
    return { ...viewport.anchors[0], scrolled: viewport.top > 2 };
  }
  return null;
}

function captureTimelineViewport() {
  const prompt = capturePromptRestoreState();
  return { ...SESSION_READING.capture(), hadPromptFocus: prompt?.hadFocus === true,
    promptSelectionStart: prompt?.selectionStart ?? null, promptSelectionEnd: prompt?.selectionEnd ?? null,
    promptSelectionDirection: prompt?.selectionDirection || 'none' };
}

function restoreTimelineViewport(snapshot) {
  if (!snapshot || !SESSION_READING.restore(snapshot)) return;
  restorePromptRestoreState({ hadFocus: snapshot.hadPromptFocus === true,
    selectionStart: snapshot.promptSelectionStart, selectionEnd: snapshot.promptSelectionEnd,
    selectionDirection: snapshot.promptSelectionDirection });
}

function renderChatWithTimelineRestored(callback) {
  const snapshot = nextTimelineRestoreSnapshot || captureTimelineViewport();
  nextTimelineRestoreSnapshot = null;
  callback();
  render();
  restoreTimelineViewport(snapshot);
}

function latestTimelineViewportSnapshot() {
  return { ...captureTimelineViewport(), bottomOffset: 0, shouldFollowLatest: true };
}

function renderChatAtLatest(callback) {
  const snapshot = latestTimelineViewportSnapshot();
  state.timelineShouldFollowLatest = true;
  callback();
  render();
  restoreTimelineViewport(snapshot);
}

function renderChatAtLatestIfFollowing(callback) {
  const snapshot = captureTimelineViewport();
  const shouldFollowLatest = snapshot.shouldFollowLatest;
  callback();
  render();
  restoreTimelineViewport({
    ...snapshot,
    bottomOffset: shouldFollowLatest ? 0 : snapshot.bottomOffset,
    shouldFollowLatest,
  });
}

function captureSessionFileViewerViewport() {
  const fileViewer = document.querySelector('.session-file-viewer');
  if (!fileViewer) {
    return null;
  }
  return {
    scrollTop: fileViewer.scrollTop || 0,
  };
}

function restoreSessionFileViewerViewport(snapshot) {
  if (!snapshot) {
    return;
  }
  requestAnimationFrame(() => {
    const fileViewer = document.querySelector('.session-file-viewer');
    if (fileViewer) {
      fileViewer.scrollTop = Math.max(0, Number(snapshot.scrollTop || 0));
    }
  });
}

function renderSessionFileWithScrollPreserved(callback) {
  const snapshot = captureSessionFileViewerViewport();
  callback();
  render();
  restoreSessionFileViewerViewport(snapshot);
}

function withTimelineScrollPreserved(callback) {
  const snapshot = captureTimelineViewport();
  callback();
  restoreTimelineViewport(snapshot);
}

function withTimelineBottomOffsetPreserved(callback) {
  withTimelineScrollPreserved(callback);
}

function scheduleTimelineViewportRestore(snapshot) {
  requestAnimationFrame(() => restoreTimelineViewport(snapshot));
}

function protectPromptFocusScroll() {
  const snapshot = captureTimelineViewport();
  scheduleTimelineViewportRestore(snapshot);
  if (promptFocusRestoreTimer) clearTimeout(promptFocusRestoreTimer);
  promptFocusRestoreTimer = setTimeout(() => {
    scheduleTimelineViewportRestore(snapshot);
    promptFocusRestoreTimer = null;
  }, 160);
}

function syncPromptFocusLayout(eventOrTextarea) {
  passiveDesktopSessionId = '';
  const textarea = eventOrTextarea?.target ?? eventOrTextarea;
  protectPromptFocusScroll();
  syncPromptInputLayout(textarea);
  requestAnimationFrame(() => {
    syncPromptInputLayout(textarea);
  });
  if (promptFocusLayoutTimer) {
    clearTimeout(promptFocusLayoutTimer);
  }
  promptFocusLayoutTimer = setTimeout(() => {
    syncPromptInputLayout(textarea);
    promptFocusLayoutTimer = null;
  }, 180);
}

function syncPromptInputLayout(textarea) {
  if (!textarea) {
    return;
  }
  updateComposerExpansionState(textarea);
  autoGrowPromptInput(textarea);
  syncComposerOffset();
}

function handlePromptKeydown(event) {
  return;
}

function autoGrowPromptInput(textarea) {
  if (!textarea?.style) {
    return;
  }
  if (state.composerExpanded) {
    textarea.style.height = '';
    return;
  }
  textarea.style.height = 'auto';
  const maxHeight = hasDesktopPointer() ? DESKTOP_PROMPT_TEXTAREA_MAX_HEIGHT : PROMPT_TEXTAREA_MAX_HEIGHT;
  const nextHeight = Math.min(textarea.scrollHeight, maxHeight);
  textarea.style.height = `${Math.max(38, nextHeight)}px`;
}

function capturePromptRestoreState() {
  const promptInput = document.querySelector('#prompt-input');
  if (!promptInput) {
    return null;
  }
  const hadFocus = document.activeElement === promptInput;
  const selectionStart = Number.isFinite(promptInput.selectionStart) ? Number(promptInput.selectionStart) : null;
  const selectionEnd = Number.isFinite(promptInput.selectionEnd) ? Number(promptInput.selectionEnd) : null;
  return {
    hadFocus,
    node: promptInput, value: promptInput.value,
    selectionStart,
    selectionEnd,
    selectionDirection: typeof promptInput.selectionDirection === 'string' ? promptInput.selectionDirection : 'none',
  };
}

function schedulePromptRestore(snapshot) {
  promptRestoreRun += 1;
  const run = promptRestoreRun;
  if (!snapshot?.hadFocus) {
    return;
  }
  // Retained controls already preserve their selection. A delayed restore would
  // overwrite typing or a selection the user made since this render.
  if (document.querySelector('#prompt-input') === snapshot.node) return;
  requestAnimationFrame(() => {
    if (run !== promptRestoreRun) {
      return;
    }
    restorePromptRestoreState(snapshot);
  });
}

function restorePromptRestoreState(snapshot) {
  if (!snapshot?.hadFocus) {
    return;
  }
  const promptInput = document.querySelector('#prompt-input');
  if (!promptInput || promptInput.value !== snapshot.value) {
    return;
  }
  promptInput.focus?.();
  if (typeof promptInput.setSelectionRange !== 'function') {
    return;
  }
  const valueLength = String(promptInput.value || '').length;
  const selectionStart = clampPromptSelectionIndex(snapshot.selectionStart, valueLength);
  const selectionEnd = clampPromptSelectionIndex(snapshot.selectionEnd, valueLength);
  promptInput.setSelectionRange(selectionStart, selectionEnd, snapshot.selectionDirection || 'none');
}

function clampPromptSelectionIndex(value, max) {
  const normalizedMax = Math.max(0, Number(max) || 0);
  if (!Number.isFinite(value)) {
    return normalizedMax;
  }
  return Math.max(0, Math.min(normalizedMax, Number(value)));
}

function attachTimelineScrollTracking({ updateInitial = true } = {}) {
  const timeline = document.querySelector('#timeline');
  if (!timeline || timelineScrollTrackingElement === timeline) {
    return;
  }
  detachTimelineScrollTracking();
  timeline.addEventListener('scroll', updateTimelineFollowState, { passive: true });
  timeline.addEventListener('wheel', handleTimelineWheel, { passive: false });
  for (const type of ['touchstart', 'touchmove', 'pointerdown', 'keydown']) timeline.addEventListener(type, handleTimelineInput, { passive: true });
  timelineScrollTrackingElement = timeline;
  if (updateInitial) {
    updateTimelineFollowState();
  }
}

function detachTimelineScrollTracking() {
  if (!timelineScrollTrackingElement) {
    return;
  }
  timelineScrollTrackingElement.removeEventListener('scroll', updateTimelineFollowState);
  timelineScrollTrackingElement.removeEventListener('wheel', handleTimelineWheel);
  for (const type of ['touchstart', 'touchmove', 'pointerdown', 'keydown']) timelineScrollTrackingElement.removeEventListener(type, handleTimelineInput);
  timelineScrollTrackingElement = null;
  timelinePagingIntent = null;
}

function handleTimelineWheel(event) {
  handleTimelineInput({ type: 'wheel', deltaY: event.deltaY });
  if (autoPageTimeline()) event?.preventDefault?.();
}

function handleTimelineInput(event) {
  resizeFollowLatest = false;
  SESSION_READING.input();
  const timeline = document.querySelector('#timeline');
  if (!timeline) return;
  let direction = 0;
  const touchY = event.touches?.[0]?.clientY;
  if (event.type === 'wheel') direction = Math.sign(event.deltaY || 0);
  if (event.type === 'keydown') {
    if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || event.key === ' ' && event.shiftKey) direction = -1;
    if (['ArrowDown', 'PageDown', 'End'].includes(event.key) || event.key === ' ' && !event.shiftKey) direction = 1;
    if (!direction) return;
  }
  if (isPassivelySelectedDesktopSession()) {
    passiveDesktopSessionId = '';
    syncReadingControls();
  }
  if (event.type === 'touchmove' && touchY != null && timelinePagingIntent?.touchY != null) {
    direction = Math.sign(timelinePagingIntent.touchY - touchY);
  }
  // At the very top, let the PWA pull gesture own its loading indicator.
  // Normal swipes preload before reaching this boundary.
  if (event.type === 'touchmove' && direction < 0 && timeline.scrollTop <= 0 && isStandalonePwa()) {
    timelinePagingIntent = null;
    return;
  }
  timelinePagingIntent = { sessionId: state.sessionId, timeline, direction, top: timeline.scrollTop, touchY };
  if (event.type !== 'wheel' && direction) autoPageTimeline();
}

function autoPageTimeline() {
  const intent = timelinePagingIntent;
  const timeline = document.querySelector('#timeline');
  if (!intent || intent.sessionId !== state.sessionId || intent.timeline !== timeline || !timeline) return false;
  const direction = intent.direction || Math.sign(timeline.scrollTop - intent.top);
  if (!direction) return false;
  const distance = direction < 0 ? timeline.scrollTop : timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop;
  if (distance > Math.max(240, timeline.clientHeight)) return false;
  // Consume before rendering: anchor restoration must not recursively page.
  // A failed or pending request waits for a new gesture or an explicit retry.
  timelinePagingIntent = null;
  if (sessionTimelinePageRequest || state.sessionHistoryPending || state.sessionHistoryError) return false;
  if (direction < 0) return hasMoreSessionHistory() ? showMoreSessionHistory() : false;
  const count = displayTimelineIndex().length;
  if ((state.timelineWindowEnd ?? count) >= count && !state.currentSession?.timelineHasNewer) return false;
  moveTimelineWindow(1);
  return true;
}

function updateTimelineFollowState() {
  const timeline = document.querySelector('#timeline');
  if (!timeline) {
    return;
  }
  SESSION_READING.scrolled();
  rememberCurrentTimelineViewport();
  autoPageTimeline();
}

function scrollTimelineToBottomIfFollowingLatest() {
  const ok = () => state.timelineShouldFollowLatest && state.timelineWindowEnd == null && !state.currentSession?.timelineHasNewer;
  const el = ok() && document.querySelector('#timeline');
  if (!el) return;
  el.scrollTop = el.scrollHeight;
  const sid = state.sessionId;
  requestAnimationFrame(() => { if (state.sessionId === sid && document.querySelector('#timeline') === el && ok()) el.scrollTop = el.scrollHeight; });
}

async function onLoginSubmit(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const username = String(form.get('username') || '');
  const password = String(form.get('password') || '');
  state.loginError = '';
  state.status = 'Logging in';
  state.statusTone = 'warn';
  const requestGeneration = authRequestGeneration;
  render();
  try {
    const payload = await apiFetch('/api/auth/login', {
      method: 'POST',
      skipAuth: true,
      body: { username, password },
    });
    if (!isAuthRequestCurrent(requestGeneration)) {
      return;
    }
    localStorage.setItem(TOKEN_KEY, payload.token);
    state.token = payload.token;
    state.authSession = payload.session || createCachedAuthSession();
    state.sessionsLoading = true;
    state.sessionsLoadingScope = currentSessionScope();
    state.setupRequired = false;
    state.setupMessage = '';
    state.status = 'Syncing sessions';
    state.statusTone = 'warn';
    render();
    void restoreAuth();
  } catch (error) {
    if (!isAuthRequestCurrent(requestGeneration)) {
      return;
    }
    handleApiError(error, { login: true });
  }
}

async function onLogout() {
  const owner = currentDraftOwnerKey();
  const revocation = apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  try {
    removeOptionalStoredValue(TOKEN_KEY);
    removeOptionalStoredValue(SESSIONS_CACHE_KEY);
    removeOptionalStoredValue(TIMELINE_CACHE_KEY);
  } catch (_error) {}
  state.token = '';
  setLoggedOut();
  promptDraftStore.clear(owner);
  await revocation;
}

function showSessionList() {
  if (state.view === 'admin') {
    const sessionId = state.admin.returnSessionId;
    state.admin.returnSessionId = '';
    state.admin.observedSession = null;
    state.admin.observedSessionLoading = false;
    state.chatReturnView = 'sessions';
    if (sessionId && state.sessions.some(session => session.id === sessionId)) {
      void selectSession(sessionId);
      return;
    }
    state.sessionId = null;
    state.currentSession = null;
    resetTurnState();
    resetSessionHistoryWindow();
  }
  cancelSessionOpen();
  savePromptDraftForCurrentSession();
  saveCurrentTimeline();
  stopStream();
  state.newSessionSettingsOpen = false;
  const returnView = state.chatReturnView;
  rememberSessionListScroll();
  if (returnView === 'admin' && isAdminPrincipal()) {
    state.view = 'admin';
    state.chatReturnView = 'sessions';
    state.sessionId = null;
    state.currentSession = null;
    state.admin.observedSession = null;
    state.admin.observedSessionLoading = false;
    state.cwd = '';
    state.draftSessionActive = false;
    state.turnId = null;
    state.pendingTurn = false;
    state.composerExpanded = false;
    state.composerAttachments = [];
    state.mobileSidebarOpen = false;
    state.desktopSettingsOpen = false;
    state.desktopOverlay = null;
    cancelSessionFileLoad();
    clearSessionFileState();
    sessionFileTimelineSnapshot = null;
    state.error = '';
    resetTurnState();
    resetSessionHistoryWindow();
    persistWorkspaceState({ view: 'sessions', sessionId: '' });
    render();
    return;
  }
  state.view = 'sessions';
  cancelSessionFileLoad();
  clearSessionFileState();
  sessionFileTimelineSnapshot = null;
  state.archiveConfirmSessionId = null;
  state.mobileSidebarOpen = false;
  state.desktopSettingsOpen = false;
  state.desktopOverlay = null;
  if (!isDesktopLayout()) {
    state.sessionId = null;
    state.currentSession = null;
    state.draftSessionActive = false;
    state.turnId = null;
    state.pendingTurn = false;
    state.composerExpanded = false;
    state.composerAttachments = [];
    resetTurnState();
    resetSessionHistoryWindow();
  }
  state.error = '';
  state.chatReturnView = 'sessions';
  persistWorkspaceState(isDesktopLayout() && state.sessionId
    ? { view: 'chat', sessionId: state.sessionId }
    : { view: 'sessions', sessionId: '' });
  render();
}

function openAppSettingsPage() {
  state.webhook.keyVisible = false;
  cancelSessionOpen();
  savePromptDraftForCurrentSession();
  saveCurrentTimeline();
  state.archiveConfirmSessionId = null;
  cancelSessionFileLoad();
  clearSessionFileState();
  sessionFileTimelineSnapshot = null;
  state.mobileSidebarOpen = false;
  state.error = '';
  if (isDesktopLayout()) {
    persistWorkspaceState(state.sessionId
      ? { view: 'chat', sessionId: state.sessionId }
      : { view: 'sessions', sessionId: '' });
    rememberFocusReturn(document.activeElement);
    state.view = 'sessions';
    state.desktopSettingsOpen = true;
    state.desktopOverlay = null;
    void loadAppSettingsView();
    return;
  }
  persistWorkspaceState({ view: 'sessions', sessionId: '' });
  stopStream();
  state.view = 'settings';
  state.sessionId = null;
  state.currentSession = null;
  resetTurnState();
  void loadAppSettingsView();
}

async function loadAppSettingsView() {
  const identity = authRequestGeneration;
  const navigation = sessionNavigationGeneration;
  const owns = () => isAuthRequestCurrent(identity) && navigation === sessionNavigationGeneration
    && (state.view === 'settings' || state.desktopSettingsOpen);
  appSettingsLoadFailed = false;
  render();
  if (!appSettingsView) {
    try {
      const view = await APP_SETTINGS.ensure();
      if (!owns()) return;
      appSettingsView = view;
    } catch {
      if (owns()) {
        appSettingsLoadFailed = true;
        render();
      }
      return;
    }
    render();
  }
  if (!state.webhook.loaded && !state.webhook.loading) {
    void refreshWebhookSettings();
  }
  if (isAdminPrincipal() && state.admin.settings === null) {
    void refreshAdminSettings();
  }
}

async function refreshAdminSettings() {
  const owner = recoveryOwnerKey();
  const owns = () => owner === recoveryOwnerKey() && isAdminPrincipal()
    && (state.view === 'settings' || state.desktopSettingsOpen);
  if (state.admin.settingsLoadError) {
    state.admin.settingsLoadError = '';
    render();
  }
  try {
    const admin = await ADMIN_UI.ensure();
    if (owns()) await admin.refreshAdminSettings(owns);
  } catch {
    if (owns()) {
      state.admin.settingsLoadError = 'Could not load this view. Try again.';
      render();
    }
  }
}

async function openAdminConsole() {
  cancelSessionOpen();
  const navigation = sessionNavigationGeneration, generation = authRequestGeneration;
  if (!isAdminPrincipal()) {
    return;
  }
  const owns = () => navigation === sessionNavigationGeneration && isAuthRequestCurrent(generation) && isAdminPrincipal();
  let admin;
  try {
    admin = await ADMIN_UI.ensure();
  } catch {
    if (owns()) {
      state.mobileSidebarOpen = false;
      state.admin.consoleLoadError = true;
      render();
    }
    return;
  }
  if (!owns()) return;
  state.admin.consoleLoadError = false;
  savePromptDraftForCurrentSession();
  saveCurrentTimeline();
  state.admin.returnSessionId = isAdminObservedSession() ? '' : state.sessionId;
  state.admin.observedSession = null;
  state.admin.observedSessionLoading = false;
  state.chatReturnView = 'sessions';
  stopStream();
  cancelSessionFileLoad();
  clearSessionFileState();
  sessionFileTimelineSnapshot = null;
  state.mobileSidebarOpen = false;
  state.view = 'admin';
  state.sessionId = null;
  state.currentSession = null;
  resetTurnState();
  state.error = '';
  persistWorkspaceState({ view: 'sessions', sessionId: '' });
  render();
  await admin.refreshAdminConsole({ renderAfter: true });
}

function openNewSessionPage() {
  state.draftSettingsEdited = {};
  cancelSessionOpen();
  savePromptDraftForCurrentSession();
  saveCurrentTimeline();
  if (!state.projectsLoaded) {
    void refreshProjectsList({ renderAfter: true });
  }
  initializeNewProjectSelection();
  seedNewSessionTargetFromSelection();
  state.mobileSidebarOpen = false;
  state.activeSubmissionId = '';
  state.newSessionSettingsOpen = false;
  if (isDesktopLayout()) {
    applyDefaultSettings();
    state.view = 'new';
    state.desktopSettingsOpen = false;
    state.desktopOverlay = null;
    state.archiveConfirmSessionId = null;
    cancelSessionFileLoad();
    clearSessionFileState();
    sessionFileTimelineSnapshot = null;
    state.composerAttachments = [];
    state.error = '';
    persistWorkspaceState({ view: 'sessions', sessionId: '' });
    render();
    return;
  }
  stopStream();
  applyDefaultSettings();
  state.view = 'new';
  state.archiveConfirmSessionId = null;
  state.sessionId = null;
  state.currentSession = null;
  cancelSessionFileLoad();
  clearSessionFileState();
  sessionFileTimelineSnapshot = null;
  state.composerAttachments = [];
  resetTurnState();
  state.error = '';
  persistWorkspaceState({ view: 'sessions', sessionId: '' });
  render();
}

function onNewSessionSubmit(event) {
  state.draftSettingsEdited = {};
  event.preventDefault();
  cancelSessionOpen();
  savePromptDraftForCurrentSession();
  const form = new FormData(event.currentTarget);
  const selectedProjectId = isMultiUserMode() ? String(form.get('projectId') || state.newProjectId || '').trim() : '';
  if (isMultiUserMode() && !selectedProjectId) {
    state.error = 'No projects are available for this account.';
    render();
    return;
  }
  saveCurrentTimeline();
  stopStream();
  cancelSessionFileLoad();
  clearSessionFileState();
  sessionFileTimelineSnapshot = null;
  applyDefaultSettings();
  state.view = isDesktopLayout() ? 'sessions' : 'chat';
  state.chatReturnView = 'sessions';
  state.desktopSettingsOpen = false;
  state.desktopOverlay = null;
  state.archiveConfirmSessionId = null;
  state.mobileSidebarOpen = false;
  state.sessionId = null;
  state.currentSession = null;
  state.activeSubmissionId = '';
  state.draftSessionActive = true;
  state.newProjectId = selectedProjectId;
  state.cwd = selectedProjectId ? '' : state.newCwd.trim();
  state.prompt = '';
  state.composerAttachments = [];
  state.composerExpanded = false;
  state.settingsOpen = false;
  state.newSessionSettingsOpen = false;
  resetTurnState();
  restorePromptDraftForSession(currentPromptDraftKey());
  state.status = 'Ready';
  state.statusTone = 'success';
  state.error = '';
  render();
}

async function selectSession(sessionId) {
  cancelSessionOpen();
  state.draftSettingsEdited = {};
  SESSION_RENAME.invalidate();
  const navigation = sessionOpenRequests.start();
  const requestGeneration = authRequestGeneration;
  const controller = navigation.controller;
  const isCurrent = () => isAuthRequestCurrent(requestGeneration)
    && navigation.isCurrent() && state.sessionId === sessionId
    && !controller.signal.aborted;
  state.sessionHistoryError = '';
  state.sessionStatusError = '';
  state.sessionHistoryPending = true;
  state.sessionStatusPending = true;
  const localSubmission = pendingSubmissionSessionSummaries()
    .find((session) => session.id === sessionId);
  if (localSubmission) {
    openPendingSubmission(localSubmission.submissionId);
    return;
  }
  const nextSession = state.sessions.find((session) => session.id === sessionId) || null;
  if (!nextSession) {
    openNewSessionPage();
    return;
  }
  passiveDesktopSessionId = '';
  savePromptDraftForCurrentSession();
  saveCurrentTimeline();
  stopStream();
  cancelSessionFileLoad();
  clearSessionFileState();
  sessionFileTimelineSnapshot = null;
  resetTurnState();
  resetSessionHistoryWindow();
  state.sessionId = nextSession.id;
  state.currentSession = nextSession;
  state.activeSubmissionId = '';
  state.draftSessionActive = false;
  state.archiveConfirmSessionId = null;
  state.cwd = nextSession.cwd || '';
  restorePromptDraftForSession(nextSession.id);
  applySessionSettings(nextSession);
  restoreTimelineForSession(nextSession, { ...readOnlyTimelineRestoreOptions(nextSession), latest: true });
  SESSION_READING.input();
  setTimelineOpenPositionForSession(nextSession);
  const openingReading = latestTimelineViewportSnapshot();
  const cachedTimeline = state.timelineCache.get(nextSession.id);
  const hasCachedTimeline = state.timeline.length > 0;
  const useFreshDetailCache = hasCachedTimeline && canUseFreshSessionDetailCache(nextSession, cachedTimeline);
  const restoredRuntimeStatus = syncRuntimeStatusFromSession(nextSession, { source: 'stale' });
  state.view = isDesktopLayout() ? 'sessions' : 'chat';
  state.chatReturnView = 'sessions';
  state.mobileSidebarOpen = false;
  state.desktopSettingsOpen = false;
  state.desktopOverlay = null;
  state.composerExpanded = false;
  state.settingsOpen = false;
  state.newSessionSettingsOpen = false;
  state.error = '';
  state.status = restoredRuntimeStatus.changed && restoredRuntimeStatus.activeTurnId
    ? 'Turn running'
    : useFreshDetailCache
      ? 'Ready'
      : hasCachedTimeline
        ? 'Refreshing'
        : 'Loading session';
  state.statusTone = useFreshDetailCache ? 'success' : 'warn';
  setTimelineOpenPositionForSession(nextSession);
  persistWorkspaceState({ view: 'chat', sessionId: nextSession.id });
  render();
  scrollTimelineToOpenPositionForSession(nextSession);
  if (useFreshDetailCache && restoredRuntimeStatus.activeTurnId && state.turnId) {
    restoreTurnEventCursor(nextSession.id, state.turnId);
    connectActiveTurnStream({ forceReconnect: true });
  }
  if (useFreshDetailCache) {
    state.sessionHistoryPending = false; state.sessionStatusPending = false;
    render();
    return;
  }
  let requestTimelineRevision = timelineRevision;
  const requestTimelineGeneration = state.currentSession?.timelineCheckpoint?.generation;
  let historyApplied = false;
  let historyReported = false, statusReported = false;
  let executionSignature = '';
  let progressApplied = false;
  const applyProgress = async (payload) => {
    if (!isCurrent() || !payload?.session) return;
    progressApplied = true;
    if (!payload.compact && Array.isArray(payload.session.timeline)) Object.assign(payload.session, { timelineComplete: true, timelineHasNewer: false, timelineNextBefore: null, timelineNextAfter: null });
    // A sibling may finish after Retry has already replaced the failed result.
    const historyRecovered = historyReported && payload.historyError && !state.sessionHistoryError;
    const statusRecovered = statusReported && payload.statusError && !state.sessionStatusError;
    const reportHistory = !historyReported && !payload.historyPending;
    const reportStatus = !statusReported && !payload.statusPending;
    const settlePending = () => {
      if (reportHistory) { historyReported = true; state.sessionHistoryPending = false; }
      if (reportStatus) { statusReported = true; state.sessionStatusPending = false; }
    };
    const revisionCurrent = requestTimelineRevision === timelineRevision;
    if (!revisionCurrent && !canMergeCanonicalResponse(payload, requestTimelineGeneration)) {
      settlePending();
      renderChatWithTimelineRestored(() => {});
      return;
    }
    if (reportHistory) state.sessionHistoryError = payload.historyError || '';
    if (reportStatus) state.sessionStatusError = payload.statusError || '';
    if (!revisionCurrent || statusRecovered) retainCurrentExecutionFields(payload.session);
    const hasHistory = !payload.compact || payload.hasTimelineData;
    const hasStatus = !payload.compact || payload.hasStatusData;
    if (historyRecovered) retainCurrentHistoryFields(payload.session);
    else if (historyApplied && hasVerifiedSessionHistory()) {
      // The combined status update still includes the original history page.
      exposeVerifiedHistoryPage(payload.session);
      const current = state.currentSession.timelineCheckpoint;
      const opening = payload.session.timelineCheckpoint;
      if (current && (!opening || opening.generation !== current.generation || opening.revision < current.revision)) {
        payload.session.timelineCheckpoint = current;
      }
    }
    const viewport = captureTimelineViewport();
    upsertSession(payload.session);
    const session = state.currentSession;
    state.cwd = session.cwd || '';
    applySessionSettings(session);
    const firstHistory = hasHistory && !historyApplied;
    if (firstHistory) {
      if (!installVerifiedHistoryPage(session, payload.timelinePage, { initial: true, fullHistory: isReadOnlySession(session) })) {
        if (isReadOnlySession(session)) restoreTimelineForSession(session, { fullHistory: true });
        else hydrateCurrentTimelineFromSession(session);
      }
      historyApplied = true;
      saveCurrentTimeline({ validatedSession: session });
    }
    let runtimeChanged = false;
    const nextExecution = JSON.stringify([hasStatus, session.activeTurnId, session.latestTurn, session.activityState, session.lastBusinessActivityAt, session.thread?.turns]);
    if (!statusRecovered && (hasStatus || payload.hasTimelineData) && nextExecution !== executionSignature) {
      executionSignature = nextExecution;
      const runtimeStatus = syncRuntimeStatusFromSession(session, { source: hasStatus ? 'detail' : 'stale' });
      runtimeChanged = runtimeStatus.changed;
      if (runtimeStatus.activeTurnId && state.turnId) {
        restoreTurnEventCursor(sessionId, state.turnId, { onlyIfUnset: true });
        await applySessionTurnSnapshot(payload.turnSnapshot, state.turnId);
        if (isCurrent()) connectActiveTurnStream();
      }
    }
    if (!isCurrent()) return;
    requestTimelineRevision = timelineRevision;
    settlePending();
    if (!statusRecovered) state.error = '';
    if (!statusRecovered && !runtimeChanged && !state.pendingTurn && state.statusTone !== 'danger' && !isRuntimeStatusLabel(state.status)) {
      const pending = state.sessionStatusPending || state.sessionHistoryPending;
      state.status = pending ? 'Refreshing' : 'Ready';
      state.statusTone = pending || state.sessionHistoryError || state.sessionStatusError ? 'warn' : 'success';
    }
    if (firstHistory && SESSION_READING.isCurrent(openingReading)) {
      setTimelineOpenPositionForSession(session, openingReading); render(); scrollTimelineToOpenPositionForSession(session, openingReading);
    } else {
      nextTimelineRestoreSnapshot = viewport;
      renderChatWithTimelineRestored(() => {});
      nextTimelineRestoreSnapshot = null;
    }
  };
  try {
    await loadSessionOpenData(nextSession, { signal: controller.signal, onProgress: applyProgress });
  } catch (error) {
    if (!isCurrent()) return;
    if (handleMissingSession(error, '', sessionId, { accessDenied: error?.status === 403 })) return;
    if (error?.status === 401) { handleApiError(error); return; }
    if (!progressApplied) {
      state.sessionHistoryError = hasCachedTimeline ? 'History could not be synchronized. Cached messages are shown.' : 'History could not be loaded. Retry to recover your messages.';
      state.sessionStatusError = 'Execution status could not be refreshed.';
    }
    state.sessionHistoryPending = false; state.sessionStatusPending = false;
    state.status = state.pendingTurn ? 'Turn running' : 'Refresh failed';
    state.statusTone = 'warn'; render();
  } finally { if (isCurrent()) navigation.finish(); }
}

function mergeLatestTimelineHistory(cached, incoming) {
  return dedupeTimelineProjectionEntries(TIMELINE_SYNC.mergeLatestHistory(
    cached, incoming, timelineContinuityIdentities,
  ));
}

function timelinesHaveStableOverlap(first, second) {
  const firstIdentities = new Set(
    (Array.isArray(first) ? first : []).flatMap(timelineContinuityIdentities),
  );
  return firstIdentities.size > 0 && (Array.isArray(second) ? second : [])
    .some((item) => timelineContinuityIdentities(item).some((identity) => firstIdentities.has(identity)));
}

function timelineContinuityIdentities(item) {
  if (!item || typeof item !== 'object') {
    return [];
  }
  const identities = TIMELINE_SYNC.stableIds(item).map(id => `id:${id}`);
  const projectionKey = typeof item.projectionKey === 'string' ? item.projectionKey.trim() : '';
  const turnId = timelineTurnId(item);
  const itemId = typeof item.itemId === 'string' ? item.itemId.trim() : '';
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  if (projectionKey) {
    identities.push(`projection:${projectionKey}`);
  }
  if (turnId && itemId) {
    identities.push(`item:${turnId}\u0000${itemId}`);
  }
  if (id) {
    identities.push(`id:${id}`);
  }
  return identities;
}

function isFatalSessionOpenError(error) {
  return error?.name === 'AbortError'
    || error?.status === 401
    || error?.status === 403
    || isMissingSessionError(error);
}

async function applySessionTurnSnapshot(snapshot, turnId) {
  if (!snapshot || String(snapshot.turnId || '') !== String(turnId || '')) {
    return false;
  }
  const throughSequence = Number(snapshot.throughSequence);
  const sameEpoch = !snapshot.epoch || !state.lastTurnEventEpoch || snapshot.epoch === state.lastTurnEventEpoch;
  const sameGeneration = !snapshot.timelineCheckpoint?.generation || !state.currentSession?.timelineCheckpoint?.generation
    || snapshot.timelineCheckpoint.generation === state.currentSession.timelineCheckpoint.generation;
  if (sameEpoch && sameGeneration
    && Number.isFinite(throughSequence)
    && state.lastTurnEventSequence != null
    && Number(state.lastTurnEventSequence) >= throughSequence) {
    return false;
  }
  return applyTurnStreamControl({
    type: 'stream.reset',
    reset: true,
    epoch: snapshot.epoch,
    timelineCheckpoint: snapshot.timelineCheckpoint,
    snapshot: {
      complete: snapshot.complete === true,
      throughSequence: snapshot.throughSequence,
      events: Array.isArray(snapshot.events) ? snapshot.events : [],
    },
  }, turnId, state.streamAbortController, { alreadyHydrated: false });
}

function submissionTimelineItem(entry) {
  return {
    id: `local_user_${entry.id}`,
    kind: 'message',
    role: 'user',
    label: 'You',
    meta: 'pending',
    text: entry.text,
    submissionId: entry.id,
    ...(globalThis.CodexWebSubmissionIdentity ? { clientMessageId: globalThis.CodexWebSubmissionIdentity.clientMessageId(entry.id) } : {}),
    historyAnchorId: state.sessionHistoryItems.findLast(item => item.meta !== 'pending')?.id || '@start',
    ...(entry.attachments.length ? { attachments: entry.attachments } : {}),
  };
}

function openPendingSubmission(submissionId) {
  const entry = state.submissionOutbox.get(submissionId);
  if (!entry || !submissionBelongsToCurrentOwner(entry)) {
    return false;
  }
  savePromptDraftForCurrentSession();
  saveCurrentTimeline();
  stopStream();
  resetTurnState();
  state.activeSubmissionId = entry.id;
  state.sessionId = null;
  state.currentSession = null;
  state.draftSessionActive = true;
  state.newSessionSettingsOpen = false;
  state.cwd = entry.cwd;
  state.newProjectId = entry.projectId || state.newProjectId;
  applySessionSettings({ settings: entry.settings });
  state.timeline = [submissionTimelineItem(entry)];
  state.prompt = '';
  state.composerAttachments = [];
  state.view = isDesktopLayout() ? 'sessions' : 'chat';
  state.chatReturnView = 'sessions';
  const visibleFailure = submissionFailureIsVisible(entry);
  state.status = entry.status === 'failed' && !visibleFailure
    ? 'Waiting to send'
    : submissionDeliveryLabel(entry.status);
  state.statusTone = visibleFailure ? 'danger' : 'warn';
  state.error = visibleFailure ? entry.error : '';
  render();
  scrollTimelineToBottom();
  return true;
}

function renderSessionListAfterBackgroundUpdate() {
  if (state.view !== 'sessions' && !isDesktopWorkspaceView()) {
    return;
  }
  rememberSessionListScroll();
  render();
}

async function onComposerSubmit(event) {
  event.preventDefault();
  passiveDesktopSessionId = '';
  if (state.submissionSending) {
    return;
  }
  const unresolved = pendingSubmissionEntries().find(entry => entry.status === 'outcome_unknown'
    && (entry.sessionId ? entry.sessionId === state.sessionId : entry.resolvedSessionId === state.sessionId || entry.id === state.activeSubmissionId));
  if (unresolved) {
    await deliverSubmission(unresolved.id, { interactive: true, force: true });
    return;
  }
  const text = state.prompt.trim();
  if (!text) {
    return;
  }
  if (hasUploadingComposerAttachments()) {
    state.error = 'Wait for uploads to finish before sending.';
    state.status = 'Uploading attachment';
    state.statusTone = 'warn';
    renderChatAtLatestIfFollowing(() => {});
    return;
  }
  if (hasFailedComposerAttachments()) {
    state.error = 'Remove failed uploads before sending.';
    state.status = 'Upload failed';
    state.statusTone = 'danger';
    renderChatAtLatestIfFollowing(() => {});
    return;
  }
  if (state.pendingTurn && state.sessionId) {
    if (readyComposerAttachments().length) {
      state.error = 'Attachments cannot be queued while a turn is running.';
      state.status = 'Turn running';
      state.statusTone = 'warn';
      renderChatAtLatestIfFollowing(() => {});
      return;
    }
    if (isSlashCommandText(text)) {
      queueMessageUntilTurnCompletes(state.sessionId, text);
      return;
    }
    await steerRunningTurn(text);
    return;
  }
  await sendComposerMessage(text);
}

async function steerRunningTurn(text) {
  const sessionId = String(state.sessionId || '').trim();
  const normalizedText = String(text || '').trim();
  if (!sessionId || !normalizedText) {
    return null;
  }
  return sendDurableComposerMessage(normalizedText, {
    sessionId,
    includeComposerAttachments: false,
    submissionIdPrefix: 'steer:',
  });
}

function queueMessageUntilTurnCompletes(sessionId, text) {
  const queued = enqueueQueuedMessage(sessionId, text);
  if (state.sessionId !== sessionId) {
    return;
  }
  if (!queued) {
    state.error = 'Message could not be queued. Your draft is preserved.';
    state.statusTone = 'warn';
    renderChatAtLatestIfFollowing(() => {});
    return;
  }
  if (String(state.prompt || '').trim() === String(text || '').trim()) {
    clearPromptDraftForCurrentSession();
  }
  state.status = state.pendingTurn ? 'Turn running' : 'Starting turn';
  state.statusTone = 'warn';
  state.error = '';
  renderChatAtLatestIfFollowing(() => {});
}

function isActiveTurnNotSteerableError(error) {
  const payload = error?.payload;
  const code = String(
    payload?.code
      || payload?.error?.code
      || payload?.error
      || '',
  ).trim();
  return code === 'active_turn_not_steerable'
    || code === 'activeTurnNotSteerable'
    || code === 'turn_conflict';
}

function isSlashCommandText(text) {
  const normalized = String(text || '').trim().toLowerCase();
  return normalized === '/help' || normalized === '/goal' || normalized.startsWith('/goal ');
}

async function sendComposerMessage(text, options = {}) {
  return sendDurableComposerMessage(text, options);
}

function createComposerSubmission(text, {
  queuedMessageId = '',
  sessionId: preferredSessionId = '',
  includeComposerAttachments = true,
  submissionIdPrefix = '',
} = {}) {
  const existing = queuedMessageId
    ? pendingSubmissionEntries().find((entry) => entry.queuedMessageId === queuedMessageId)
    : null;
  if (existing) {
    return existing;
  }
  const ownerKey = currentSubmissionOwnerKey();
  if (!ownerKey) {
    throw new Error('Sign in before sending a message.');
  }
  if (ownedSubmissionEntries().length >= MAX_SUBMISSION_OUTBOX_ITEMS) {
    throw new Error('Too many messages are waiting to send. Retry or cancel one before sending another.');
  }
  const sessionId = String(preferredSessionId || state.sessionId || '').trim();
  const existingSessionOwnership = sessionId ? submissionOwnership({ sessionId }) : null;
  const attachments = includeComposerAttachments ? readyComposerAttachments() : [];
  return upsertSubmissionOutboxEntry({
    id: `${submissionIdPrefix}${createSubmissionId()}`,
    ownerKey,
    text,
    status: 'pending',
    sessionId,
    ...(state.sessionId === sessionId && state.currentSession?.timelineHasNewer ? { detachedHistory: true } : {}),
    projectId: sessionId ? existingSessionOwnership?.projectId || '' : currentNewProjectId(),
    cwd: sessionId ? existingSessionOwnership?.cwd || '' : state.cwd.trim(),
    settings: collectSettings(),
    attachments,
    createdAt: Date.now(),
    listOrderAt: Math.max(Date.now(), ...sessionListCandidates().map(session => sessionListOrderAt(session) + 1)),
    updatedAt: Date.now(),
    attempts: 0,
    nextAttemptAt: 0,
    error: '',
    retryable: true,
    queuedMessageId,
  });
}

async function sendDurableComposerMessage(text, options = {}) {
  let submission;
  try {
    submission = createComposerSubmission(text, options);
  } catch (error) {
    state.error = error?.message || 'Could not save this message for delivery.';
    state.status = 'Send failed';
    state.statusTone = 'danger';
    render();
    return null;
  }
  const optimisticUserEntry = submissionTimelineItem(submission);
  if (!isSteerSubmissionEntry(submission)) {
    state.lastTurnEventSequence = null;
    state.lastTurnEventEpoch = '';
    state.lastTurnEventAt = Date.now();
    state.streamWasBackgrounded = false;
  }
  appendOrReplace(optimisticUserEntry, (item) => item?.submissionId === submission.id);
  if (state.sessionId) {
    saveCurrentTimeline();
  }
  clearPromptDraftForCurrentSession();
  state.composerAttachments = [];
  state.activeSubmissionId = state.sessionId ? '' : submission.id;
  state.newSessionSettingsOpen = false;
  renderChatAtLatest(() => {});
  return deliverSubmission(submission.id, { interactive: true });
}

function deliverSubmission(submissionId, options = {}) {
  return SUBMISSION_DELIVERY.deliver(submissionId, options);
}

function isActiveNewSessionSubmission(entry) {
  return Boolean(
    entry
    && !entry.sessionId
    && state.activeSubmissionId === entry.id
  );
}

function completeDeliveredSubmission(entry, normalized, payload, { recovered = false } = {}) {
  const sessionId = normalized.sessionId;
  const detached = entry.detachedHistory || (state.sessionId === sessionId
    ? state.currentSession?.timelineHasNewer === true : state.timelineCache.get(sessionId)?.hasNewer === true);
  const session = normalized.session || knownSessionSummary(sessionId) || {
    id: sessionId, projectId: entry.projectId, cwd: entry.cwd, settings: entry.settings,
    firstUserInput: entry.text, lastUserInput: entry.text, lastInputAt: entry.createdAt,
  };
  if (!entry.sessionId && sessionId && !knownSessionSummary(sessionId)) {
    transitionSessionListStats(null, session || {
      id: sessionId,
      projectId: entry.projectId,
      cwd: entry.cwd,
      settings: entry.settings,
    });
  }
  if (session) {
    upsertSession(session);
  }
  const shouldAdoptSession = Boolean(sessionId && (
    entry.sessionId
      ? state.sessionId === entry.sessionId
      : state.sessionId === sessionId || !state.sessionId && state.draftSessionActive && isActiveNewSessionSubmission(entry)
  ));
  const continuesActiveTurn = Boolean(
    isSteerSubmissionEntry(entry)
    && shouldAdoptSession
    && state.pendingTurn
    && state.turnId
    && state.turnId === normalized.turnId
  );
  if (shouldAdoptSession) {
    state.sessionId = sessionId;
    state.activeSubmissionId = '';
    state.draftSessionActive = false;
    state.currentSession = state.currentSession?.id === sessionId ? state.currentSession : session || {
      id: sessionId,
      cwd: entry.cwd,
      settings: entry.settings,
    };
    state.cwd = state.currentSession.cwd || entry.cwd || state.cwd;
    migrateDraftPromptToSession(sessionId);
    if (!recovered) optimisticallyUpdateSessionInput(entry.text);
  }
  const timelineEntryIndex = state.timeline.findIndex((item) => item?.submissionId === entry.id);
  const timelineEntry = state.timeline[timelineEntryIndex];
  if (timelineEntry) {
    replaceTimelineEntry(timelineEntryIndex, { ...timelineEntry, deliveryLabel: 'Server received',
      ...(normalized.clientMessageId ? { clientMessageId: normalized.clientMessageId } : {}),
      ...(normalized.turnId ? { turnId: normalized.turnId } : {}),
    });
  }
  const deferred = deferredCanonicalUsers.get(normalized.clientMessageId);
  if (deferred) {
    deferredCanonicalUsers.delete(normalized.clientMessageId);
    if (deferred.owner === recoveryOwnerKey() && state.sessionId === sessionId) upsertCanonicalUserMessage(deferred.event);
  }
  if (normalized.clientMessageId) {
    const confirmed = state.timeline.find(item => item.timeline?.id && TIMELINE_SYNC.stableIds(item).includes(normalized.clientMessageId));
    if (confirmed) upsertCanonicalUserMessage(confirmed);
  }
  if (detached) {
    const { turnId, clientMessageId } = normalized;
    // Deep history caches contain only contiguous authority. The existing outbox
    // owns acceptance until a matching user message is durably checkpointed.
    upsertSubmissionOutboxEntry({ ...entry, status: 'submitted', detachedHistory: true, resolvedSessionId: sessionId,
      acceptedReceipt: { status: 'submitted', sessionId, turnId, clientMessageId }, retryable: false });
  } else {
    markCachedSubmissionDelivered(entry, sessionId, normalized.turnId, normalized.clientMessageId);
    if (shouldAdoptSession) saveCurrentTimeline({ requireDurable: true });
    removeSubmissionOutboxEntry(entry.id);
  }
  if (entry.queuedMessageId && sessionId) {
    removeQueuedMessage(sessionId, entry.queuedMessageId);
  }
  if (shouldAdoptSession) {
    saveCurrentTimeline();
  }
  if (normalized.commandResult) {
    if (shouldAdoptSession) {
      handleCommandResult({ ...normalized.commandResult, session: normalized.session }, entry.id);
    }
    renderSessionListAfterBackgroundUpdate();
    if (!normalized.turnId) {
      return payload;
    }
  }
  if (normalized.turnId) {
    if (recovered) {
      if (shouldAdoptSession) {
        state.error = '';
        syncRuntimeStatusFromSession(session, { source: 'stale' });
        void refreshCurrentSessionMetadata({ hydrateTimeline: true }).then(() => connectActiveTurnStream());
        renderChatAtLatestIfFollowing(() => {});
      } else renderSessionListAfterBackgroundUpdate();
      return payload;
    }
    setSessionSummaryActivity(sessionId, 'running', normalized.turnId);
    if (shouldAdoptSession) {
      state.turnId = normalized.turnId;
      state.latestTurnId = normalized.turnId;
      state.pendingTurn = true;
      state.status = 'Turn running';
      state.statusTone = 'warn';
      state.error = '';
      renderChatAtLatest(() => {});
      if (!continuesActiveTurn) {
        state.lastTurnEventSequence = null;
        state.lastTurnEventEpoch = '';
        state.lastTurnEventAt = Date.now();
        state.streamWasBackgrounded = false;
        markLocallyStartedTurn(normalized.turnId);
        void streamTurnEvents(normalized.turnId);
      }
    } else {
      renderSessionListAfterBackgroundUpdate();
    }
  }
  return payload;
}

function markCachedSubmissionDelivered(entry, sessionId, turnId, clientMessageId) {
  if (!sessionId || state.sessionId === sessionId) return;
  const cached = state.timelineCache.get(sessionId) || { savedAt: Date.now(), timeline: [], history: [], batches: new Map(), approvals: new Map(), historyComplete: false };
  const delivered = { ...submissionTimelineItem(entry), deliveryLabel: 'Server received',
    historyAnchorId: cached.history?.at(-1)?.id || '@start',
    ...(turnId ? { turnId } : {}), ...(clientMessageId ? { clientMessageId } : {}) };
  const mark = items => {
    const source = Array.isArray(items) ? items : [];
    const confirmed = clientMessageId && source.find(item => item.meta !== 'pending' && TIMELINE_SYNC.stableIds(item).includes(clientMessageId));
    if (confirmed) return TIMELINE_SYNC.upsertUserMessage([...source, delivered], confirmed, mergeTimelineAttachments);
    return source.some(item => item.submissionId === entry.id)
      ? source.map(item => item.submissionId === entry.id ? { ...item, ...delivered, historyAnchorId: item.historyAnchorId || delivered.historyAnchorId } : item)
      : [...source, delivered];
  };
  const markedTimeline = takeTimelineCacheSnapshot(mark(cached.timeline));
  const markedHistory = mark(cached.history);
  const { timeline: history, complete: historyUntruncated } = takeTimelineCacheSnapshot(markedHistory);
  const bounds = historyCacheBounds(cached, history.length, markedHistory.length);
  state.timelineCache.set(sessionId, {
    ...cached,
    savedAt: Date.now(),
    timeline: markedTimeline.timeline,
    history,
    checkpointComplete: cached.checkpointComplete === true && markedTimeline.complete,
    historyComplete: !bounds.historyTrimmed && cached.historyComplete === true && historyUntruncated && history.length === markedHistory.length,
    ...bounds,
  });
  persistTimelineCacheCheckpoint({ requireDurable: true });
}

function failSubmissionDelivery(entry, error, { wasActiveDraft = false } = {}) {
  const message = String(error?.payload?.message || error?.message || 'Request failed');
  const unknown = error?.payload?.outcomeUnknown === true;
  const retryable = unknown || isSubmissionDeliveryRetryable(error);
  const manualRetryRequired = error?.payload?.manualRetryRequired === true;
  const retrySilently = retryable && !manualRetryRequired && entry.attempts < SUBMISSION_VISIBLE_FAILURE_ATTEMPT;
  const failed = upsertSubmissionOutboxEntry({
    ...entry,
    status: unknown ? 'outcome_unknown' : 'failed',
    outcomeKnown: !unknown,
    manualRetryRequired,
    updatedAt: Date.now(),
    error: message,
    retryable,
    nextAttemptAt: unknown || retrySilently ? Date.now() + submissionRetryDelay(entry.attempts + (entry.confirmationAttempts || 0)) : 0,
  });
  if (entry.queuedMessageId && entry.sessionId) {
    setQueuedMessageSending(entry.sessionId, entry.queuedMessageId, false);
  }
  const visible = state.timeline.find((item) => item?.submissionId === entry.id);
  if (!visible && wasActiveDraft) {
    state.timeline = [submissionTimelineItem(failed)];
  }
  if (wasActiveDraft || state.sessionId === entry.sessionId) {
    const preservesActiveTurn = Boolean(
      state.sessionId === entry.sessionId
      && state.pendingTurn
    );
    if (!preservesActiveTurn) {
      state.pendingTurn = false;
    }
    state.status = preservesActiveTurn
      ? 'Turn running'
      : unknown ? 'Confirm send result' : retrySilently
        ? 'Waiting to send'
        : 'Send failed';
    state.statusTone = preservesActiveTurn || unknown || retrySilently ? 'warn' : 'danger';
    state.error = preservesActiveTurn || unknown || retrySilently ? '' : message;
    renderChatAtLatestIfFollowing(() => {});
  } else {
    renderSessionListAfterBackgroundUpdate();
  }
  if (unknown || retrySilently) {
    scheduleSubmissionRetry();
  }
}

function isSteerSubmissionEntry(entry) {
  return String(entry?.id || '').startsWith('steer:');
}

function isSubmissionDeliveryRetryable(error) {
  if (typeof error?.payload?.retryable === 'boolean') {
    return error.payload.retryable;
  }
  if (!Number.isFinite(error?.status)) {
    return true;
  }
  if (error.status === 409) {
    return error?.payload?.error === 'turn_conflict';
  }
  return error.status === 408
    || error.status === 425
    || error.status === 429
    || error.status >= 500;
}

function resetSubmissionAfterAuthChange(entry) {
  const current = state.submissionOutbox.get(entry?.id);
  if (!current || current.status !== 'sending') {
    return false;
  }
  try {
    upsertSubmissionOutboxEntry({
      ...current,
      status: 'outcome_unknown',
      updatedAt: Date.now(),
      nextAttemptAt: 0,
      error: '',
      retryable: true,
    });
    return true;
  } catch (error) {
    console.warn('[codex-web] could not reset submission after auth change', error);
    return false;
  }
}

function resetSendingSubmissionsAfterAuthChange() {
  for (const entry of state.submissionOutbox.values()) {
    if (entry.status === 'sending') {
      resetSubmissionAfterAuthChange(entry);
    }
  }
}

function submissionRetryDelay(attempts) {
  return Math.min(
    SUBMISSION_RETRY_MAX_MS,
    SUBMISSION_RETRY_BASE_MS * (2 ** Math.max(0, Math.min(6, attempts - 1))),
  );
}

function handleCommandResult(result, submissionId = '') {
  stopStream();
  state.pendingTurn = false;
  state.turnId = null;
  state.lastTurnEventSequence = null;
  state.lastTurnEventEpoch = '';
  state.streamWasBackgrounded = false;
  state.lastTurnEventAt = 0;
  state.status = 'Ready';
  state.statusTone = 'success';
  state.error = '';
  const savedCommand = commandResultTimelineMessage(result);
  if (savedCommand) {
    const verified = hasVerifiedSessionHistory();
    upsertSession(result.session);
    if (state.sessionId === result.session.id) {
      state.currentSession = state.currentSession?.id === result.session.id ? state.currentSession : result.session;
      state.cwd = result.session.cwd || state.cwd;
      if (verified) {
        if (hasVerifiedSessionHistory() && !shouldRestrictCurrentTurnEvents()) {
          appendOrReplace({ ...savedCommand, source: 'stream' }, item => item.id === savedCommand.id);
          if (savedCommand.timeline) orderCanonicalTimeline(state.currentSession?.timelineCheckpoint || null);
        }
        void refreshCurrentSessionMetadata({ hydrateTimeline: true });
      } else hydrateCurrentTimelineFromSession(result.session);
    }
    saveCurrentTimeline();
    renderChatAtLatestIfFollowing(() => {});
    return;
  }
  const command = result?.command || {};
  const message = String(command.message || 'Command completed.');
  const id = `command_${command.name || 'slash'}_${submissionId || result?.turnId || Date.now()}`;
  appendOrReplace({
    id,
    kind: 'message',
    role: 'system',
    label: command.name ? `/${command.name}` : 'Command',
    meta: command.action || 'completed',
    text: message,
  }, item => item.id === id);
  saveCurrentTimeline();
  renderChatAtLatestIfFollowing(() => {});
}

function commandResultTimelineMessage(result) {
  const items = result?.session?.timeline;
  if (!Array.isArray(items)) return null;
  const commandName = String(result?.command?.name || '');
  const commandMessage = String(result?.command?.message || '').trim();
  return normalizeSessionTimelineItem(items.findLast(item => item?.kind === 'message' && item.role === 'system'
    && (!commandName || item.label === `/${commandName}`)
    && (!commandMessage || typeof item.text === 'string' && item.text.trim() === commandMessage)));
}

async function ensureSession() {
  if (state.sessionId) {
    return state.sessionId;
  }
  state.status = 'Starting session';
  render();
  const projectId = currentNewProjectId();
  if (isMultiUserMode() && !projectId) {
    const error = new Error('No projects are available for this account.');
    error.status = 400;
    error.payload = {
      error: 'project_required',
      message: 'No projects are available for this account.',
    };
    throw error;
  }
  const body = isMultiUserMode()
    ? {
        projectId,
        settings: collectSettings(),
      }
    : {
        cwd: state.cwd.trim() || null,
        settings: collectSettings(),
      };
  const requestGeneration = authRequestGeneration;
  const payload = await apiFetch('/api/sessions', {
    method: 'POST',
    body,
  });
  if (!isAuthRequestCurrent(requestGeneration)) {
    return null;
  }
  transitionSessionListStats(null, payload.session);
  state.currentSession = payload.session;
  state.sessionId = payload.session.id;
  migrateDraftPromptToSession(payload.session.id);
  state.draftSessionActive = false;
  state.newSessionSettingsOpen = false;
  state.cwd = payload.session.cwd || state.cwd;
  upsertSession(payload.session);
  applySessionSettings(payload.session);
  persistWorkspaceState({ view: 'chat', sessionId: payload.session.id });
  return state.sessionId;
}

function isAdminPrincipal() {
  return state.authSession?.principal?.isAdmin === true;
}

function isMultiUserMode() {
  return state.authSession?.principal?.mode === 'multi';
}

function isManagedMultiUserPrincipal() {
  return isMultiUserMode() && !isAdminPrincipal();
}

function canSetSiteTitle() {
  return state.globalSettings.canSetSiteTitle === true
    || state.authSession?.principal?.mode === 'single'
    || state.authSession?.principal?.isAdmin === true;
}

function isSessionArchiveBlocked(sessionId) {
  if (sessionId === state.sessionId && state.pendingTurn) return true;
  const session = state.currentSession?.id === sessionId ? state.currentSession : knownSessionSummary(sessionId);
  return ['running', 'waiting_approval', 'stale'].includes(sessionActivityState(session));
}

function requestArchiveSession(sessionId) {
  if (!sessionId || isSessionArchiveBlocked(sessionId)) {
    render();
    return;
  }
  rememberFocusReturn(document.activeElement);
  state.archiveConfirmSessionId = sessionId;
  state.error = '';
  render();
}

function cancelArchiveSession() {
  requestFocusRestore();
  state.archiveConfirmSessionId = null;
  render();
}

async function archiveSession(sessionId) {
  if (!sessionId || isSessionArchiveBlocked(sessionId)) {
    render();
    return;
  }
  const requestGeneration = authRequestGeneration;
  state.archiveConfirmSessionId = null;
  try {
    await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/archive`, { method: 'POST' });
    if (!isAuthRequestCurrent(requestGeneration)) {
      return;
    }
    const previous = knownSessionSummary(sessionId);
    if (previous) {
      transitionSessionListStats(previous, { ...previous, archived: true, readOnly: true });
    }
    setBoundedEntry(state.sessionArchiveOverrides, sessionId, true, 200);
    removeSession(sessionId, { updateStats: false });
    SESSION_PAGINATION.resetScope('archived');
    persistSessionsCache();
    state.timelineCache.delete(sessionId);
    persistTimelineCache();
    if (state.sessionId === sessionId) {
      stopStream();
      state.sessionId = null;
      state.currentSession = null;
      state.draftSessionActive = false;
      resetTurnState();
      state.view = 'sessions';
    }
    state.status = 'Session archived';
    state.statusTone = 'success';
    state.error = '';
    render();
  } catch (error) {
    if (!isAuthRequestCurrent(requestGeneration)) {
      return;
    }
    if (isMissingSessionError(error)) {
      removeSession(sessionId);
      state.error = 'Selected session was unavailable and was removed from the list.';
      render();
      return;
    }
    handleApiError(error);
  }
}

async function unarchiveSession(sessionId) {
  if (!sessionId || isSessionArchiveBlocked(sessionId)) {
    render();
    return;
  }
  const requestGeneration = authRequestGeneration;
  try {
    const payload = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/unarchive`, { method: 'POST' });
    if (!isAuthRequestCurrent(requestGeneration)) {
      return;
    }
    const previous = knownSessionSummary(sessionId);
    if (previous || payload?.session) {
      transitionSessionListStats(
        previous,
        payload?.session ? { ...mergeSessionSummary(previous, payload.session), archived: false } : null,
      );
    }
    setBoundedEntry(state.sessionArchiveOverrides, sessionId, false, 200);
    removeSession(sessionId, { updateStats: false });
    if (payload?.session) {
      upsertSession(payload.session);
    }
    state.status = 'Ready';
    state.statusTone = 'success';
    state.error = '';
    render();
  } catch (error) {
    if (!isAuthRequestCurrent(requestGeneration)) {
      return;
    }
    if (isMissingSessionError(error)) {
      removeSession(sessionId);
      render();
      return;
    }
    handleApiError(error);
  }
}

async function shareCurrentSession() {
  const sessionId = state.sessionId || state.currentSession?.id || '';
  if (!sessionId || !canShareCurrentSession()) {
    return null;
  }
  const requestGeneration = authRequestGeneration;
  rememberFocusReturn(document.activeElement);
  try {
    state.status = 'Creating share link';
    state.statusTone = 'warn';
    render();
    const payload = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/share`, {
      method: 'POST',
    });
    if (!isAuthRequestCurrent(requestGeneration)) {
      return null;
    }
    const shareUrl = absoluteShareUrl(payload?.shareUrl || '');
    if (!shareUrl) {
      throw new Error('Share link was not returned.');
    }
    const copied = await copyShareLink(shareUrl, { renderAfter: false });
    state.shareDialog = {
      url: shareUrl,
      copied,
    };
    state.status = copied ? 'Share link copied' : 'Share link ready';
    state.statusTone = 'success';
    state.error = '';
    render();
    return shareUrl;
  } catch (error) {
    if (!isAuthRequestCurrent(requestGeneration)) {
      return null;
    }
    handleApiError(error);
    return null;
  }
}

async function copyShareLink(url, { renderAfter = true } = {}) {
  const normalizedUrl = String(url || '').trim();
  if (!normalizedUrl) {
    return false;
  }
  if (await copyTextToClipboard(normalizedUrl, '#share-link-input')) {
    return finalizeShareCopySuccess(normalizedUrl, { renderAfter });
  }
  state.status = 'Share link ready';
  state.statusTone = 'success';
  if (renderAfter) {
    render();
  }
  return false;
}

async function copyTextToClipboard(value, inputSelector = '') {
  const normalized = String(value || '').trim();
  if (!normalized) {
    return false;
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(normalized);
      return true;
    }
  } catch (_error) {
  }
  return legacyCopyText(normalized, inputSelector);
}

function legacyCopyText(value, inputSelector) {
  const input = inputSelector ? document.querySelector(inputSelector) : null;
  if (!input || typeof document.execCommand !== 'function') {
    return false;
  }
  try {
    input.focus?.();
    input.select?.();
    if (typeof input.setSelectionRange === 'function') {
      input.setSelectionRange(0, String(input.value || value).length);
    }
    return document.execCommand('copy') === true;
  } catch (_error) {
    return false;
  }
}

function finalizeShareCopySuccess(url, { renderAfter = true } = {}) {
  if (state.shareDialog?.url === url) {
    state.shareDialog = { ...state.shareDialog, copied: true };
  }
  state.status = 'Share link copied';
  state.statusTone = 'success';
  state.error = '';
  if (renderAfter) {
    render();
  }
  return true;
}

function absoluteShareUrl(shareUrl) {
  const value = String(shareUrl || '').trim();
  if (!value) {
    return '';
  }
  if (/^[a-z][a-z0-9+.-]*:/iu.test(value)) {
    return value;
  }
  const origin = String(window.location?.origin || '').replace(/\/+$/u, '');
  if (origin && value.startsWith('/')) {
    return `${origin}${value}`;
  }
  if (origin) {
    return `${origin}/${value.replace(/^\/+/u, '')}`;
  }
  try {
    return new URL(value, window.location.origin || window.location.href).toString();
  } catch (_error) {
    return value;
  }
}

async function toggleSessionFavorite(sessionId) {
  const session = state.sessions.find((item) => item.id === sessionId);
  if (!session) {
    return;
  }
  const requestGeneration = authRequestGeneration;
  const favorite = !isFavoriteSession(session);
  try {
    const payload = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/favorite`, {
      method: 'PATCH',
      body: { favorite },
    });
    if (!isAuthRequestCurrent(requestGeneration)) {
      return;
    }
    if (payload?.session) {
      transitionSessionListStats(session, mergeSessionSummary(session, payload.session));
      upsertSession(payload.session);
    }
    state.status = favorite ? 'Session favorited' : 'Favorite removed';
    state.statusTone = 'success';
    state.error = '';
    render();
  } catch (error) {
    if (!isAuthRequestCurrent(requestGeneration)) {
      return;
    }
    if (handleMissingSession(error, '')) {
      return;
    }
    handleApiError(error);
  }
}

async function streamTurnEvents(turnId, options = {}) {
  cancelStreamReconnect();
  stopStream({ preserveRetryState: true });
  const controller = new AbortController();
  const observedSessionId = isAdminObservedSession() ? state.sessionId : '';
  state.streamAbortController = controller;
  state.streamIncludesWorkDetails = !shouldRestrictCurrentTurnEvents();
  activeStreamTurnId = turnId;
  const activeStreamController = controller;
  const connectionTicket = CONNECTION.ticket();
  state.lastTurnEventAt = Date.now();
  state.streamWasBackgrounded = false;
  let handshakeTimedOut = false;
  let handshakeTimer = null;
  let assistantEntry = state.timeline.find((item) => item.id === `assistant_${turnId}`) || null;
  let eventName = 'message';
  let eventId = '';
  let dataLines = [];
  let sawTerminalEvent = false;
  let shouldReconcileQueuedCompletion = false;
  const replayingTurnHistory = state.lastTurnEventSequence == null;
  let reconciledReplayedAssistant = false;
  let hydratedForStreamReset = false;

  try {
    const after = state.lastTurnEventSequence == null
      ? ''
      : `after=${encodeURIComponent(String(state.lastTurnEventSequence))}`;
    const epoch = state.lastTurnEventEpoch
      ? `epoch=${encodeURIComponent(state.lastTurnEventEpoch)}`
      : '';
    const timelineGeneration = state.currentSession?.timelineCheckpoint?.generation;
    const timelineQuery = timelineGeneration ? `timelineGeneration=${encodeURIComponent(timelineGeneration)}` : '';
    const query = [after, epoch, timelineQuery].filter(Boolean).join('&');
    const eventsPath = observedSessionId
      ? `/api/admin/sessions/${encodeURIComponent(observedSessionId)}/turns/${encodeURIComponent(turnId)}/events`
      : `/api/turns/${encodeURIComponent(turnId)}/events`;
    state.streamConnection = 'connecting';
    refreshRuntimeFeedback();
    const responsePromise = fetch(`${eventsPath}${query ? `?${query}` : ''}`, {
      headers: {
        Authorization: `Bearer ${state.token}`,
        Accept: 'text/event-stream',
        ...(state.lastTurnEventEpoch ? { 'X-Codex-Event-Epoch': state.lastTurnEventEpoch } : {}),
      },
      signal: controller.signal,
    });
    handshakeTimer = scheduleNetworkTimer(() => {
      handshakeTimedOut = true;
      controller.abort();
    }, STREAM_HANDSHAKE_TIMEOUT_MS);
    const response = await responsePromise;
    clearNetworkTimer(handshakeTimer);
    handshakeTimer = null;

    if (!response.ok || !response.body) {
      throw await buildApiError(response);
    }

    if (state.streamAbortController === controller) { CONNECTION.succeeded('stream', connectionTicket); state.streamConnection = 'connected'; refreshRuntimeFeedback(); }
    const responseEpoch = streamResponseHeader(response, 'X-Codex-Event-Epoch');
    const responseReset = parseStreamResetValue(streamResponseHeader(response, 'X-Codex-Event-Reset'));
    const epochChanged = Boolean(
      responseEpoch
      && state.lastTurnEventEpoch
      && responseEpoch !== state.lastTurnEventEpoch
    );
    if (responseEpoch) {
      state.lastTurnEventEpoch = responseEpoch;
    }
    if (responseReset || epochChanged) {
      reconciledReplayedAssistant = true;
      assistantEntry = null;
      hydratedForStreamReset = false;
    }

    await globalThis.CodexWebNetworkRecovery.consumeSse(response.body, processSseFrame, {
      signal: controller.signal,
      isCurrent: () => state.streamAbortController === activeStreamController,
    });
    shouldReconcileQueuedCompletion = !sawTerminalEvent
      && !controller.signal.aborted
      && pendingQueuedMessagesForCurrentSession().length > 0;
    if (!sawTerminalEvent
      && !controller.signal.aborted
      && state.pendingTurn
      && state.turnId === turnId
      && !isLocallyStartedTurnInSyncGrace(turnId)) {
      markStreamPaused();
      void revalidateWorkDetailsPolicyAfterStreamClose();
      scheduleStreamReconnect();
    }
  } catch (error) {
    if (controller.signal.aborted) {
      if (handshakeTimedOut && state.pendingTurn && state.turnId === turnId) {
        markStreamPaused();
        scheduleStreamReconnect();
      }
      return;
    }
    if (isMissingSessionError(error) && state.sessionId && state.turnId === turnId) {
      const sessionId = state.sessionId;
      markStreamPaused();
      await refreshCurrentSessionMetadata({ hydrateTimeline: true });
      if (state.sessionId === sessionId && state.pendingTurn && state.turnId === turnId) {
        scheduleStreamReconnect();
      }
      return;
    }
    // A malformed/oversized replay must not loop at the minimum retry delay.
    if (error?.name === 'SseFrameLimitError') streamReconnectAttempt = Math.max(streamReconnectAttempt, 8);
    if (isRecoverableBackgroundStreamError(turnId, error)) {
      CONNECTION.failed('stream', error, connectionTicket);
      markStreamPaused();
      void revalidateWorkDetailsPolicyAfterStreamClose();
      scheduleStreamReconnect();
      return;
    }
    state.pendingTurn = false;
    state.status = 'Stream failed';
    state.statusTone = 'danger';
    surfaceTimelineError(turnId, error?.payload?.message || error?.message || 'Stream failed');
    handleApiError(error, { suppressComposerError: true });
  } finally {
    controller.abort();
    resetFrame();
    clearNetworkTimer(handshakeTimer);
    if (state.streamAbortController === controller) {
      state.streamConnection = 'reconnecting';
      state.streamAbortController = null;
      state.streamIncludesWorkDetails = false;
      activeStreamTurnId = '';
    }
    refreshChatDynamicUi();
  }

  if (shouldReconcileQueuedCompletion) {
    await reconcileQueuedCompletion(turnId);
  }

  async function processSseFrame(frame) {
    if (controller.signal.aborted || state.streamAbortController !== activeStreamController) {
      resetFrame();
      return;
    }
    if (!frame.trim()) {
      return;
    }
    state.lastTurnEventAt = Date.now();
    streamReconnectAttempt = 0;
    cancelStreamReconnect();
    for (const line of frame.split(/\r?\n/u)) {
      if (!line || line.startsWith(':')) {
        continue;
      }
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('id:')) {
        eventId = line.slice(3).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (!dataLines.length) {
      resetFrame();
      return;
    }
    try {
      const rawPayload = JSON.parse(dataLines.join('\n'));
      if (eventName === 'control') {
        const resetApplied = await applyTurnStreamControl(rawPayload, turnId, activeStreamController, {
          alreadyHydrated: hydratedForStreamReset,
        });
        if (resetApplied) {
          assistantEntry = null;
          reconciledReplayedAssistant = true;
          hydratedForStreamReset = true;
        }
        resetFrame();
        return;
      }
      if (eventName !== 'message') {
        resetFrame();
        return;
      }
      const payload = presentTurnEventForCurrentAudience(rawPayload);
      if (!payload) {
        resetFrame();
        return;
      }
      if ((payload.type === 'turn.completed' || payload.type === 'turn.failed')
        && (!payload.turnId || payload.turnId === turnId)) {
        sawTerminalEvent = true;
      }
      if (eventId && !payload.sequence) {
        payload.sequence = eventId;
      }
      const sequence = Number(payload.sequence);
      if (Number.isFinite(sequence)) {
        if (state.lastTurnEventSequence != null && sequence <= Number(state.lastTurnEventSequence)) {
          resetFrame();
          return;
        }
      }
      if (replayingTurnHistory
        && !reconciledReplayedAssistant
        && (!payload.itemId || state.timelineProjectionComplete === false)
        && (payload.type === 'assistant.delta' || payload.type === 'assistant.final')) {
        removeAssistantTimelineEntriesForTurn(turnId);
        assistantEntry = null;
        reconciledReplayedAssistant = true;
      }
      assistantEntry = applyTurnEvent(payload, assistantEntry);
      if (payload.timelineRecoveryRequired) { controller.abort(); resetFrame(); return; }
      if (Number.isFinite(sequence) && !isCachedAuthPrincipalPending()) state.lastTurnEventSequence = sequence;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      surfaceTimelineError(turnId, message);
    }
    resetFrame();
  }

  function resetFrame() {
    eventName = 'message';
    eventId = '';
    dataLines = [];
  }
}

async function applyTurnStreamControl(payload, turnId, activeStreamController, { alreadyHydrated = false } = {}) {
  if (!payload || typeof payload !== 'object') {
    return false;
  }
  const checkpoint = payload.timelineCheckpoint || payload.snapshot?.timelineCheckpoint;
  const generationChanged = Boolean(checkpoint?.generation && state.currentSession?.timelineCheckpoint?.generation
    && checkpoint.generation !== state.currentSession.timelineCheckpoint.generation);
  if (checkpoint && state.currentSession) state.currentSession.timelineCheckpoint = { ...checkpoint };
  const epoch = String(payload.epoch || '').trim();
  const epochChanged = Boolean(epoch && state.lastTurnEventEpoch && epoch !== state.lastTurnEventEpoch);
  if (epoch) {
    state.lastTurnEventEpoch = epoch;
  }
  const reset = payload.type === 'stream.reset' || payload.reset === true || epochChanged;
  if (!reset) {
    return false;
  }
  const replayViewport = captureTimelineViewport();
  if (state.currentSession) state.currentSession.turnActivity = null;
  OBSERVATION_RECOVERY.invalidate();
  const snapshotEvents = Array.isArray(payload.events)
    ? payload.events
    : Array.isArray(payload.snapshot?.events)
      ? payload.snapshot.events
      : [];
  const visibleSnapshotEvents = snapshotEvents
    .map((event) => presentTurnEventForCurrentAudience(event))
    .filter(Boolean);
  const snapshotComplete = payload.snapshot?.complete === true;
  if (!snapshotComplete) state.timelineProjectionComplete = false;
  const replay = createTurnReplay(state, recoveryOwnerKey, turnId, activeStreamController,
    (event, entry) => applyTurnEvent(event, entry, { deferPresentation: true }));
  // Keep the prior message projection available to queued animation frames and
  // user-triggered renders while cooperative replay yields. Copy references
  // once, not message bodies; release on every exit and respect access changes.
  const presentation = { isCurrent: replay.isCurrent, restricted: shouldRestrictCurrentTurnEvents(), timeline: state.timeline.slice() };
  turnReplayPresentation = presentation;
  try {
    if (snapshotComplete) {
      // Navigation must not persist a cursor for a partially applied projection.
      state.timelineProjectionComplete = false;
      resetTurnProjectionForReplay(turnId, {
        retainedEntryIds: new Set(visibleSnapshotEvents.map(snapshotTimelineEntryId).filter(Boolean)),
      });
    }
    if (visibleSnapshotEvents.length) {
      if (!await forEachCooperatively(visibleSnapshotEvents, replay.visit, {
        signal: activeStreamController?.signal, isCurrent: replay.isCurrent,
      }) || !replay.isCurrent()) return false;
      reorderTurnSnapshotProjection(turnId, visibleSnapshotEvents);
    }
  } finally {
    if (turnReplayPresentation === presentation) turnReplayPresentation = null;
  }
  if (snapshotComplete) state.timelineProjectionComplete = !generationChanged;
  const rawThroughSequence = payload.snapshot?.throughSequence;
  const throughSequence = Number(rawThroughSequence);
  if (rawThroughSequence != null && Number.isFinite(throughSequence) && !isCachedAuthPrincipalPending()) {
    state.lastTurnEventSequence = throughSequence;
  }
  if (snapshotComplete) OBSERVATION_RECOVERY.confirmed();
  saveCurrentTimeline();
  persistSessionsCache();
  refreshVisibleSessionCards();
  refreshChatDynamicUi();
  restoreTimelineViewport(replayViewport);
  if ((!snapshotComplete || generationChanged) && !alreadyHydrated) {
    void recoverTurnProjectionAfterStreamReset(turnId, activeStreamController, { generationChanged });
  }
  return true;
}

function reorderTurnSnapshotProjection(turnId, snapshotEvents) {
  const canonical = snapshotEvents.filter(event => event.timeline).sort((a, b) => a.timeline.position - b.timeline.position);
  let canonicalIndex = 0;
  snapshotEvents = snapshotEvents.map(event => event.timeline ? canonical[canonicalIndex++] : event);
  const orderedIds = [];
  const seen = new Set();
  for (const event of snapshotEvents) {
    const id = snapshotTimelineEntryId(event);
    if (id && !seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }
  if (!orderedIds.length) {
    return;
  }
  const byId = new Map(state.timeline.map((item) => [item?.id, item]));
  const projected = orderedIds.map((id) => byId.get(id)).filter(Boolean);
  if (!projected.length) {
    return;
  }
  const projectedIds = new Set(projected.map((item) => item.id));
  let projectedIndex = 0;
  state.timeline = state.timeline.flatMap((item) => {
    if (!projectedIds.has(item?.id)) {
      return [item];
    }
    const replacement = projected[projectedIndex++];
    return replacement ? [replacement] : [];
  });
}

function snapshotTimelineEntryId(event) {
  if (event?.timeline?.id) return event.timeline.id;
  const turnId = String(event?.turnId || '').trim();
  if (!turnId) {
    return '';
  }
  if (event.type === 'assistant.delta' || event.type === 'assistant.final') {
    const final = event.type === 'assistant.final';
    const phase = normalizeAssistantProjectionPhase(event.phase, final);
    return assistantTimelineEntryId(turnId, String(event.itemId || '').trim(), phase, final);
  }
  if (event.type === 'batch.started' || event.type === 'batch.updated' || event.type === 'batch.completed') {
    return inlineWorkTimelineId(turnId, event.batchId);
  }
  if (event.type === 'approval.requested' || event.type === 'approval.resolved') {
    return event.approvalId ? `approval_${event.approvalId}` : '';
  }
  return '';
}

async function recoverTurnProjectionAfterStreamReset(turnId, activeStreamController, { generationChanged = false } = {}) {
  const owner = recoveryOwnerKey();
  const sessionId = state.sessionId;
  if (shouldRestrictCurrentTurnEvents()) {
    state.timeline = sanitizeRestrictedTimelineEntries(state.timeline, state.currentSession);
    state.sessionHistoryItems = sanitizeRestrictedTimelineEntries(state.sessionHistoryItems, state.currentSession);
    state.batches = sanitizeRestrictedWorkBatches(state.batches);
    state.approvals = sanitizeRestrictedApprovals(state.approvals);
    if (state.currentSession) {
      state.currentSession = sanitizeRestrictedSessionDetails(state.currentSession);
    }
    enforceCurrentWorkDetailsAccess();
  }
  const backup = {
    timeline: state.timeline.map((item) => ({ ...item })),
    batches: new Map(state.batches),
    approvals: new Map(state.approvals),
    terminal: state.terminalTurnIds.has(turnId),
  };
  const session = await reconcileCurrentSessionInBackground({ forceDetail: true });
  if (!session || owner !== recoveryOwnerKey() || state.sessionId !== sessionId || state.turnId !== turnId) {
    return;
  }
  OBSERVATION_RECOVERY.confirmed();
  if (!generationChanged) mergeIncompleteTurnAssistantProjection(turnId, backup.timeline);
  state.lastTurnEventAt = Date.now();
  if (state.turnId === turnId && state.pendingTurn) {
    state.streamWasBackgrounded = false;
  }
}

function mergeIncompleteTurnAssistantProjection(turnId, backupTimeline) {
  const normalizedTurnId = String(turnId || '').trim();
  if (!normalizedTurnId) {
    return;
  }
  const source = shouldRestrictCurrentTurnEvents()
    ? sanitizeRestrictedTimelineEntries(backupTimeline, state.currentSession)
    : (Array.isArray(backupTimeline) ? backupTimeline : []);
  const preserved = source.filter((item) => (
    item?.kind === 'message'
    && item.role === 'assistant'
    && timelineTurnId(item) === normalizedTurnId
    && (!item.timeline?.generation || !state.currentSession?.timelineCheckpoint?.generation
      || item.timeline.generation === state.currentSession.timelineCheckpoint.generation)
  ));
  if (!preserved.length) {
    return;
  }
  let inserted = false;
  const sourceIndexes = new Map(), indexes = new Map();
  source.forEach((item, index) => { if (!sourceIndexes.has(item)) sourceIndexes.set(item, index); });
  state.timeline.forEach((item, index) => {
    const key = timelineReplayMergeIdentity(item);
    if (!indexes.has(key)) indexes.set(key, index);
  });
  for (const item of preserved) {
    const identity = timelineReplayMergeIdentity(item);
    if (identity && indexes.has(identity)) {
      continue;
    }
    const sourceIndex = sourceIndexes.get(item);
    let insertionIndex = -1;
    for (let index = sourceIndex - 1; index >= 0; index -= 1) {
      const anchor = timelineReplayMergeIdentity(source[index]);
      const currentIndex = anchor
        ? (indexes.get(anchor) ?? -1)
        : -1;
      if (currentIndex >= 0) {
        insertionIndex = currentIndex + 1;
        break;
      }
    }
    if (insertionIndex < 0) {
      for (let index = sourceIndex + 1; index < source.length; index += 1) {
        const anchor = timelineReplayMergeIdentity(source[index]);
        const currentIndex = anchor
          ? (indexes.get(anchor) ?? -1)
          : -1;
        if (currentIndex >= 0) {
          insertionIndex = currentIndex;
          break;
        }
      }
    }
    if (insertionIndex < 0) {
      let lastTurnIndex = -1;
      for (let index = state.timeline.length - 1; index >= 0; index -= 1) {
        if (timelineTurnId(state.timeline[index]) === normalizedTurnId) {
          lastTurnIndex = index;
          break;
        }
      }
      insertionIndex = lastTurnIndex >= 0 ? lastTurnIndex + 1 : state.timeline.length;
    }
    state.timeline.splice(insertionIndex, 0, { ...item });
    for (const [key, index] of indexes) if (index >= insertionIndex) indexes.set(key, index + 1);
    if (identity) indexes.set(identity, insertionIndex);
    inserted = true;
  }
  if (inserted) invalidateTimelineIndexes();
  saveCurrentTimeline();
}

function timelineReplayMergeIdentity(item) {
  if (!item || typeof item !== 'object') {
    return '';
  }
  if (item.kind === 'message') {
    return timelineProjectionIdentity(item);
  }
  return typeof item.id === 'string' && item.id ? `id:${item.id}` : '';
}

function resetTurnProjectionForReplay(turnId, {
  preserveAuxiliary = false,
  retainedEntryIds = new Set(),
} = {}) {
  const normalizedTurnId = String(turnId || '').trim();
  if (!normalizedTurnId) {
    return;
  }
  state.lastTurnEventSequence = null;
  state.terminalTurnIds.delete(normalizedTurnId);
  state.timeline = state.timeline.filter((item) => !(
    timelineTurnId(item) === normalizedTurnId
    && !retainedEntryIds.has(item?.id)
    && (
      (item?.kind === 'message' && item.role === 'assistant')
      || (!preserveAuxiliary && item?.kind === 'work')
      || (!preserveAuxiliary && item?.kind === 'approval')
    )
  ));
  if (!preserveAuxiliary) {
    state.batches = new Map([...state.batches.entries()].filter(([, batch]) => batch?.turnId !== normalizedTurnId));
    state.approvals = new Map([...state.approvals.entries()].filter(([, approval]) => approval?.turnId !== normalizedTurnId));
  }
}

function shouldRestrictCurrentTurnEvents() {
  if (isShareContext()) {
    return true;
  }
  const principal = state.authSession?.principal;
  return isCachedAuthPrincipalPending()
    || principal?.mode === 'multi'
    && principal.isAdmin !== true
    && !canViewCurrentWorkDetails();
}

function presentTurnEventForCurrentAudience(event) {
  if (!shouldRestrictCurrentTurnEvents()) {
    return event;
  }
  if (!event || typeof event !== 'object') {
    return null;
  }
  const base = {
    id: typeof event.id === 'string' ? event.id : '',
    type: typeof event.type === 'string' ? event.type : '',
    turnId: typeof event.turnId === 'string' ? event.turnId : '',
    ...(event.timeline?.id ? { timeline: { ...event.timeline } } : {}),
    ...(event.timelineCheckpoint ? { timelineCheckpoint: { ...event.timelineCheckpoint } } : {}),
    ...(typeof event.clientMessageId === 'string' ? { clientMessageId: event.clientMessageId } : {}),
    ...(typeof event.itemId === 'string' && event.itemId ? { itemId: event.itemId } : {}),
    ...(typeof event.eventType === 'string' && event.eventType ? { eventType: event.eventType } : {}),
    ...(Number.isFinite(Number(event.sequence)) ? { sequence: Number(event.sequence) } : {}),
  };
  const authPrincipalPending = isCachedAuthPrincipalPending();
  switch (event.type) {
    case 'turn.started':
      return base;
    case 'user.message':
      return { ...base, text: String(event.text || ''), attachments: normalizeTimelineAttachments(event.attachments) };
    case 'assistant.delta':
      return event.phase === 'final_answer'
        ? {
          ...base,
          ...(Object.prototype.hasOwnProperty.call(event, 'text')
            ? { text: String(event.text || '') }
            : {}),
          delta: String(event.delta || ''),
          phase: 'final_answer',
        }
        : null;
    case 'assistant.final':
      return { ...base, text: String(event.text || ''), delta: String(event.delta || '') };
    case 'batch.started':
      if (authPrincipalPending) {
        return null;
      }
      return {
        ...base,
        batchId: typeof event.batchId === 'string' ? event.batchId : '',
        kind: ['command', 'file_change', 'permission'].includes(event.kind) ? event.kind : 'unknown',
        title: safeWorkTitleForKind(event.kind),
      };
    case 'batch.updated':
      return null;
    case 'batch.completed':
      if (authPrincipalPending) {
        return null;
      }
      return {
        ...base,
        batchId: typeof event.batchId === 'string' ? event.batchId : '',
        status: safeRestrictedWorkStatus(event.status),
      };
    case 'approval.requested':
      if (authPrincipalPending) {
        return null;
      }
      return {
        ...base,
        approvalId: typeof event.approvalId === 'string' ? event.approvalId : '',
        approvalKind: typeof event.approvalKind === 'string' ? event.approvalKind : '',
        summary: sanitizeRestrictedApprovalSummary(event.summary),
      };
    case 'approval.resolved':
      if (authPrincipalPending) {
        return null;
      }
      return {
        ...base,
        approvalId: typeof event.approvalId === 'string' ? event.approvalId : '',
        decision: typeof event.decision === 'string' ? event.decision : '',
      };
    case 'turn.observation_interrupted':
      return authPrincipalPending ? null : { ...base, snapshotRequired: event.snapshotRequired === true };
    case 'turn.completed':
      if (authPrincipalPending) {
        return null;
      }
      return { ...base, status: safeRestrictedWorkStatus(event.status) };
    case 'turn.failed':
      if (authPrincipalPending) {
        return null;
      }
      return { ...base, message: 'Turn failed.' };
    default:
      return null;
  }
}

function safeRestrictedWorkStatus(status) {
  const value = String(status || '').trim();
  return [
    'active',
    'cancelled',
    'complete',
    'completed',
    'denied',
    'failed',
    'in_progress',
    'inProgress',
    'interrupted',
    'pending',
    'running',
    'started',
  ].includes(value) ? value : 'completed';
}

async function reconcileQueuedCompletion(turnId) {
  const sessionId = state.sessionId;
  if (!sessionId || state.turnId !== turnId) {
    return;
  }
  await refreshCurrentSessionMetadata({ hydrateTimeline: true });
  if (state.sessionId !== sessionId) {
    return;
  }
  if (!state.pendingTurn && pendingQueuedMessagesForSession(sessionId).length > 0) {
    void sendNextQueuedMessage(sessionId);
  }
}

function isRecoverableBackgroundStreamError(turnId, error) {
  return ![401, 403].includes(error?.status)
    && (!error?.status || isRetryableStreamError(error))
    && state.pendingTurn
    && state.turnId === turnId
    && (state.streamWasBackgrounded || document.visibilityState === 'hidden' || isRetryableStreamError(error));
}

function markStreamPaused() {
  state.streamConnection = 'reconnecting';
  refreshRuntimeFeedback();
  state.streamWasBackgrounded = true;
  state.status = 'Stream paused';
  state.statusTone = 'warn';
}

async function revalidateWorkDetailsPolicyAfterStreamClose() {
  const sessionId = state.sessionId;
  if (!sessionId || !state.currentSession || !isManagedMultiUserPrincipal() || isShareContext()) {
    return;
  }
  state.workDetailsPolicyPendingSessionId = sessionId;
  enforceCurrentWorkDetailsAccess();
  render();
  await Promise.allSettled([
    refreshProjectsList({ renderAfter: false }),
    refreshCurrentSessionMetadata({ hydrateTimeline: true }),
  ]);
  if (state.sessionId === sessionId) {
    render();
  }
}

function stopTurnKey() {
  return JSON.stringify([authRequestGeneration, currentSubmissionOwnerKey(), state.sessionId, state.turnId]);
}

function stopTurnBusy() {
  return pendingTurnStops.size > 0
    && (pendingTurnStops.size >= MAX_PENDING_TURN_STOPS || pendingTurnStops.has(stopTurnKey()));
}

function stopTurnBusyAttributes() {
  return stopTurnBusy() ? ' disabled aria-busy="true"' : '';
}

function syncStopTurnButtons() {
  const busy = stopTurnBusy();
  for (const button of document.querySelectorAll('#visible-stop-button, #stop-button')) {
    if (button.disabled === busy) continue;
    button.disabled = busy;
    if (busy) button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');
  }
}

async function onStopTurn() {
  const { turnId, token } = state;
  if (!state.authSession || !state.pendingTurn || !turnId || isReadOnlySession(state.currentSession) || stopTurnBusy()) return;
  const owner = recoveryOwnerKey();
  const key = stopTurnKey();
  const isCurrent = () => owner === recoveryOwnerKey() && token === state.token && key === stopTurnKey()
    && state.pendingTurn && !isReadOnlySession(state.currentSession);
  pendingTurnStops.add(key);
  syncStopTurnButtons();
  try {
    await apiFetch(`/api/turns/${encodeURIComponent(turnId)}/interrupt`, {
      method: 'POST', timeoutMs: SUBMISSION_REQUEST_TIMEOUT_MS, trackConnection: false,
    });
    if (!isCurrent()) return;
    if (lastTurnStopError?.owner === owner && lastTurnStopError.key === key
      && lastTurnStopError.message === state.error && state.status === 'Request failed') state.error = '';
    lastTurnStopError = null;
    state.status = 'Interrupt requested';
    state.statusTone = 'warn';
  } catch (error) {
    if (isCurrent()) {
      handleApiError(error);
      if (isCurrent() && state.error) lastTurnStopError = { owner, key, message: state.error };
    }
    return;
  } finally {
    pendingTurnStops.delete(key);
    syncStopTurnButtons();
  }
  render();
}

function replaceApprovalProjection(approvalId, patch, appendIfMissing = false) {
  const current = state.approvals.get(approvalId);
  if (!current) return;
  const next = { ...current, ...patch };
  state.approvals.set(approvalId, next);
  workContentRevision++;
  const index = state.timeline.findIndex(item => item.id === next.id);
  if (index >= 0) replaceTimelineEntry(index, next);
  else if (appendIfMissing) appendMessage(next);
}

function applyTurnEvent(event, assistantEntry, { deferPresentation = false } = {}) {
  if (event.type === 'turn.activity' || event.type === 'user_input.updated') {
    if (!state.currentSession || (state.turnId && event.turnId !== state.turnId)) return assistantEntry;
    if (event.type === 'turn.activity') {
      if (!event.activity || event.activity.turnId !== event.turnId || (state.terminalTurnIds.has(event.turnId) && ['working', 'retrying'].includes(event.activity.health?.status))) return assistantEntry;
      const previous = state.currentSession.turnActivity;
      if (!previous || previous.turnId !== event.turnId || previous.revision < event.activity.revision) state.currentSession.turnActivity = event.activity;
      else return assistantEntry;
    } else {
      const pending = state.currentSession.userInputRequests || [];
      if (event.request.status === 'pending' && state.terminalTurnIds.has(event.turnId)) return assistantEntry;
      if (pending.some(q => q.requestId === event.request.requestId && q.status !== 'pending') && event.request.status === 'pending') return assistantEntry;
      OBSERVATION_RECOVERY.confirmed();
      state.currentSession.userInputRequests = [...pending.filter(q => q.requestId !== event.request.requestId), event.request].slice(-128);
    }
    timelineRevision += 1;
    if (deferPresentation) return assistantEntry;
    if (event.type === 'turn.activity' && (state.view === 'chat' || state.view === 'sessions' && isDesktopLayout())) scheduleChatDynamicUiRefresh('', false);
    else render();
    return assistantEntry;
  }

  timelineRevision += 1;
  if (event.type === 'turn.failed'
    && isTurnInterruptTimeoutMessage(event.details || event.message)) {
    state.error = '';
    void refreshCurrentSessionMetadata();
    return assistantEntry;
  }
  if ((event.type === 'turn.completed' || event.type === 'turn.failed' || event.type === 'turn.observation_interrupted')
    && state.turnId
    && event.turnId
    && event.turnId !== state.turnId) {
    return assistantEntry;
  }
  if (event.turnId
    && state.terminalTurnIds.has(event.turnId)
    && !['approval.resolved', 'batch.completed'].includes(event.type)) {
    return assistantEntry;
  }
  if (event.timelineCheckpoint && state.currentSession) {
    const previous = state.currentSession.timelineCheckpoint;
    if (!previous || previous.generation !== event.timelineCheckpoint.generation
      || previous.revision <= event.timelineCheckpoint.revision) state.currentSession.timelineCheckpoint = { ...event.timelineCheckpoint };
  }
  if (event.turnId) {
    state.latestTurnId = event.turnId;
  }
  if (state.currentSession && /^(turn\.|assistant\.|batch\.|approval\.)/.test(event.type)) {
    state.currentSession.lastBusinessActivityAt = Number(event.timestamp) || Date.now();
    if (event.type === 'turn.started') state.currentSession.turnStartedAt = Number(event.timestamp) || Date.now();
  }
  let sessionActivityChanged = false;
  if (state.status === 'Status awaiting sync' && /^(assistant\.|batch\.|approval\.)/.test(event.type)) {
    state.status = 'Turn running';
    sessionActivityChanged = setSessionSummaryActivity(state.sessionId, 'running', event.turnId);
  }
  switch (event.type) {
    case 'turn.observation_interrupted':
      if (event.snapshotRequired) { OBSERVATION_RECOVERY.invalidate(); void OBSERVATION_RECOVERY.check(true); }
      state.status = 'Status awaiting sync';
      state.statusTone = 'warn';
      sessionActivityChanged = setSessionSummaryActivity(state.sessionId, 'stale', event.turnId);
      break;
    case 'turn.started':
      state.terminalTurnIds.delete(event.turnId);
      clearLocallyStartedTurn();
      state.pendingTurn = true;
      state.turnId = event.turnId;
      state.streamWasBackgrounded = false;
      state.status = 'Turn running';
      state.statusTone = 'warn';
      sessionActivityChanged = setSessionSummaryActivity(state.sessionId, 'running', event.turnId);
      break;
    case 'user.message': {
      if (state.currentSession?.timelineHasNewer && !hasVerifiedSessionHistory()) break;
      const clientId = String(event.clientMessageId || '');
      if (clientId && !state.timeline.some(item => item.clientMessageId === clientId)
        && pendingSubmissionEntries().some(entry => entry.sessionId === state.sessionId && ['sending', 'outcome_unknown'].includes(entry.status))) {
        deferredCanonicalUsers.set(clientId, { owner: recoveryOwnerKey(), event });
        if (deferredCanonicalUsers.size > MAX_SUBMISSION_OUTBOX_ITEMS) deferredCanonicalUsers.delete(deferredCanonicalUsers.keys().next().value);
      } else upsertCanonicalUserMessage(event);
      break;
    }
    case 'assistant.delta':
      if (state.currentSession?.timelineHasNewer && !hasVerifiedSessionHistory()) break;
      assistantEntry = upsertAssistantProjection(event, { final: false });
      break;
    case 'assistant.final':
      if (state.currentSession?.timelineHasNewer && !hasVerifiedSessionHistory()) break;
      assistantEntry = upsertAssistantProjection(event, { final: true });
      break;
    case 'batch.started':
      upsertWorkBatch(event.turnId, event.batchId, {
        id: `batch_${event.batchId}`,
        batchId: event.batchId,
        batchKind: event.kind,
        title: event.title || 'Batch',
        status: 'started',
        summary: {},
      });
      break;
    case 'batch.updated':
      upsertWorkBatch(event.turnId, event.batchId, {
        summary: sanitizeWorkSummary(event.summary),
      });
      break;
    case 'batch.completed':
      upsertWorkBatch(event.turnId, event.batchId, {
        status: event.status || 'completed',
        summary: {},
      });
      break;
    case 'approval.requested': {
      const approval = {
        id: `approval_${event.approvalId}`,
        kind: 'approval',
        approvalId: event.approvalId,
        approvalKind: event.approvalKind,
        turnId: event.turnId,
        summary: globalThis.CodexWebApprovalUi.sanitizeSummary(event.summary, sanitizeWorkSummary),
        resolved: false,
      };
      state.approvals.set(event.approvalId, approval);
      workContentRevision += 1;
      appendOrReplace(approval, (item) => item.id === approval.id);
      sessionActivityChanged = setSessionSummaryActivity(state.sessionId, 'waiting_approval', event.turnId);
      break;
    }
    case 'approval.resolved': {
      applyApprovalResolution(event.approvalId, event.turnId, event.decision);
      state.status = 'Approval resolved';
      state.statusTone = 'warn';
      {
        const hasPendingApproval = [...state.approvals.values()].some((item) => item?.resolved === false);
        sessionActivityChanged = setSessionSummaryActivity(
          state.sessionId,
          state.pendingTurn ? (hasPendingApproval ? 'waiting_approval' : 'running') : null,
          event.turnId || state.turnId,
        );
      }
      break;
    }
    case 'turn.completed':
      state.terminalTurnIds.add(event.turnId);
      retireApprovalDecisions(state.sessionId, event.turnId);
      setWorkStatus(event.turnId, event.status || 'completed');
      state.pendingTurn = false;
      sessionActivityChanged = setSessionSummaryActivity(state.sessionId, isFailureTurnStatus(event.status) ? 'failed' : null);
      recordSessionTerminalTurn(event.turnId, event.status || 'completed');
      state.streamWasBackgrounded = false;
      {
        const completedSessionId = state.sessionId;
        restoreStaleQueuedMessagesForSession(completedSessionId);
        const hasQueuedMessage = pendingQueuedMessagesForSession(completedSessionId).length > 0;
        if (hasQueuedMessage) {
          state.status = 'Starting turn';
          state.statusTone = 'warn';
          state.turnId = null;
          stopStream();
          void refreshCurrentSessionMetadata();
          void sendNextQueuedMessage(completedSessionId);
          break;
        }
      }
      {
        const runtimeStatus = runtimeStatusForTurnStatus(event.status);
        state.status = runtimeStatus.status;
        state.statusTone = runtimeStatus.tone;
      }
      state.turnId = null;
      stopStream();
      // Completion confirms execution, not delivery of every assistant event.
      // Reconcile with stored history even when the live stream missed the answer.
      void refreshCurrentSessionMetadata({ hydrateTimeline: true });
      break;
    case 'turn.failed':
      state.terminalTurnIds.add(event.turnId);
      retireApprovalDecisions(state.sessionId, event.turnId);
      setWorkStatus(event.turnId, 'failed');
      state.pendingTurn = false;
      sessionActivityChanged = setSessionSummaryActivity(state.sessionId, 'failed');
      recordSessionTerminalTurn(event.turnId, 'failed');
      state.streamWasBackgrounded = false;
      state.status = 'Turn failed';
      state.statusTone = 'danger';
      state.turnId = null;
      stopStream();
      surfaceTimelineError(event.turnId, event.details || event.message || 'Turn failed');
      break;
  }
  if (!state.pendingTurn && state.sessionId) {
    restoreStaleQueuedMessagesForSession(state.sessionId);
  }
  // Snapshot replay applies every event in order but publishes one projection.
  // Rendering and serializing complete histories once per replayed message
  // causes visible catch-up and quadratic temporary allocation.
  if (deferPresentation) return assistantEntry;
  if (sessionActivityChanged) {
    persistSessionsCache();
    refreshVisibleSessionCards();
  }
  const shouldCoalesceDynamicUpdate = event.type.startsWith('assistant.') || event.type.startsWith('batch.');
  if (shouldCoalesceDynamicUpdate) {
    scheduleCurrentTimelineSave();
  } else {
    saveCurrentTimeline();
  }
  if (!state.pendingTurn && state.sessionId && pendingQueuedMessagesForCurrentSession().length && event.type !== 'turn.completed') {
    void sendNextQueuedMessage(state.sessionId);
  }
  if (shouldCoalesceDynamicUpdate) {
    const assistantChanged = event.type.startsWith('assistant.');
    scheduleChatDynamicUiRefresh(assistantChanged ? assistantEntry?.id || '' : '', assistantChanged);
  } else {
    refreshChatDynamicUi();
    scrollTimelineToBottomIfFollowingLatest();
  }
  return assistantEntry;
}

function upsertCanonicalUserMessage(event) {
  const entry = normalizeSessionTimelineItem({ ...event, id: event.timeline?.id || event.itemId || `user_${event.turnId}`, kind: 'message', role: 'user', meta: 'history', source: 'stream' });
  if (!entry) return;
  state.timeline = TIMELINE_SYNC.upsertUserMessage(state.timeline, entry, mergeTimelineAttachments);
  if (entry.timeline) orderCanonicalTimeline(state.currentSession?.timelineCheckpoint || null);
}

function orderCanonicalTimeline(checkpoint) {
  state.timeline = TIMELINE_SYNC.reconcileMessages([], state.timeline, checkpoint);
  orderedTimelineGenerations.set(state.timeline, checkpoint?.generation);
}

function upsertAssistantProjection(event, { final = false } = {}) {
  const turnId = String(event?.turnId || state.turnId || '').trim();
  if (!turnId) {
    return null;
  }
  const phase = normalizeAssistantProjectionPhase(event?.phase, final);
  const itemId = String(event?.itemId || '').trim();
  const projectionKey = itemId ? `${turnId}\u0000${itemId}` : '';
  const id = event.timeline?.id || assistantTimelineEntryId(turnId, itemId, phase, final);
  let index = state.timeline.findLastIndex((item) => (
    item?.kind === 'message'
    && item.role === 'assistant'
    && (
      (projectionKey && item.projectionKey === projectionKey)
      || item.id === id
      || event.timeline?.aliases?.includes(item.id)
    )
  ));
  const current = index >= 0 ? state.timeline[index] : null;
  if (current?.timeline?.id === event.timeline?.id && current?.timeline
    && current.timeline.generation === event.timeline.generation && current.timeline.version >= event.timeline.version) return current;
  if (!final && event.timeline && typeof event.text !== 'string'
    && (!current?.timeline || current.timeline.generation !== event.timeline.generation
      || event.timeline.version > current.timeline.version + 1)) {
    event.timelineRecoveryRequired = true;
    state.timelineProjectionComplete = false;
    state.lastTurnEventSequence = null;
    const owner = recoveryOwnerKey();
    void reconcileCurrentSessionInBackground({ forceDetail: true }).then(() => {
      if (owner === recoveryOwnerKey()) connectActiveTurnStream({ forceReconnect: true });
    });
    return current;
  }
  const hasDeltaContract = Object.prototype.hasOwnProperty.call(event || {}, 'delta')
    || typeof event?.eventType === 'string';
  const eventText = typeof event?.text === 'string' ? event.text : '';
  const delta = typeof event?.delta === 'string'
    ? event.delta
    : hasDeltaContract
      ? ''
      : eventText;
  const text = final
    ? eventText || current?.text || ''
    : hasDeltaContract && typeof event?.text === 'string'
      ? eventText
      : `${current?.text || ''}${delta}`;
  const entry = {
    ...(current || {}),
    id,
    kind: 'message',
    role: 'assistant',
    label: 'Assistant',
    meta: assistantProjectionMeta(phase, final),
    text,
    turnId,
    ...(itemId ? { itemId, projectionKey } : {}),
    ...(event.timeline?.id ? { timeline: { ...event.timeline } } : {}),
    source: 'stream',
    lifecycle: final ? 'completed' : String(event?.eventType || 'delta'),
    streaming: !final && event?.eventType !== 'completed',
    ...(Number.isFinite(Number(event?.sequence)) ? { sequence: Number(event.sequence) } : {}),
  };
  const appendDelta = !final && !(hasDeltaContract && typeof event?.text === 'string');
  if (current && appendDelta) {
    const excerpt = largeMessagePreviews.get(current);
    if (excerpt != null) largeMessagePreviews.set(entry, excerpt);
  }
  if (activeMessageReaderId === entry.id) MESSAGE_PREVIEW.receiveLive(current, entry, appendDelta ? delta : null);
  if (index < 0 && text && !event.timeline?.id) {
    index = state.timeline.findIndex((item) => (
      item?.kind === 'message'
      && item.role === 'assistant'
      && timelineTurnId(item) === turnId
      && item.text === text
      && !(item.itemId && itemId && item.itemId !== itemId)
      && assistantTimelineMetaCompatible(item.meta, entry.meta)
    ));
  }
  if (index >= 0) {
    replaceTimelineEntry(index, entry);
  } else {
    appendMessage(entry);
  }
  const checkpoint = state.currentSession?.timelineCheckpoint || null;
  // Updating an already ordered canonical slot cannot move any surrounding row.
  if (entry.timeline && (!orderedTimelineGenerations.has(state.timeline)
    || orderedTimelineGenerations.get(state.timeline) !== checkpoint?.generation
    || current?.timeline?.generation !== entry.timeline.generation
    || current?.timeline?.position !== entry.timeline.position)) orderCanonicalTimeline(checkpoint);
  return entry;
}

function normalizeAssistantProjectionPhase(phase, final = false) {
  if (final) {
    return 'final_answer';
  }
  return String(phase || 'commentary').trim().toLowerCase().replace(/[\s-]+/gu, '_');
}

function assistantProjectionMeta(phase, final = false) {
  if (final || phase === 'final_answer' || phase === 'final') {
    return 'final';
  }
  if (phase.includes('reasoning') && phase.includes('summary')) {
    return 'reasoning-summary';
  }
  if (phase === 'commentary' || phase === 'analysis') {
    return 'commentary';
  }
  return phase || 'commentary';
}

function assistantTimelineEntryId(turnId, itemId, phase = '', final = false) {
  if (itemId) {
    return `assistant_${turnId}_${itemId}`;
  }
  return final || phase === 'final_answer' || phase === 'final'
    ? `assistant_${turnId}_final`
    : `assistant_${turnId}`;
}

function assistantTimelineMetaCompatible(left, right) {
  const leftMeta = String(left || '').trim().toLowerCase();
  const rightMeta = String(right || '').trim().toLowerCase();
  if (leftMeta === 'history') {
    return true;
  }
  const normalize = (value) => value === 'final_answer' ? 'final' : value;
  return normalize(leftMeta) === normalize(rightMeta);
}

function inlineWorkTimelineId(turnId, batchId) {
  return turnId && batchId ? `work_${turnId}_${batchId}` : '';
}

function sanitizeWorkSummary(summary) {
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) {
    return {};
  }
  const displaySummary = { ...summary };
  delete displaySummary.raw;
  const sanitized = sanitizeCacheValue(displaySummary);
  return sanitized && typeof sanitized === 'object' && !Array.isArray(sanitized) ? sanitized : {};
}

function upsertWorkBatch(turnId, batchId, patch) {
  const existing = state.batches.get(batchId);
  const current = existing || {
    id: `batch_${batchId}`,
    kind: 'batch',
    turnId,
    batchId,
    batchKind: 'unknown',
    title: 'Batch',
    status: '',
    summary: {},
  };
  const next = {
    ...current,
    ...patch,
    turnId: current.turnId || turnId,
    summary: mergeWorkSummaryPatch(current.summary, patch.summary),
  };
  const keys = Object.keys(patch);
  if (existing && next.summary === current.summary && keys.every(key => key === 'summary' || Object.is(next[key], current[key]))) return;
  state.batches.set(batchId, next);
  workContentRevision += 1;
  if (workView && existing && keys.length === 1 && keys[0] === 'summary'
    && Object.keys(patch.summary || {}).every(key => /^(output|stdout|stderr)(Delta)?$/u.test(key))) {
    workView.noteBatchOutput(workContentRevision);
  }
}

function mergeWorkSummaryPatch(currentSummary, patchSummary) {
  const current = currentSummary && typeof currentSummary === 'object' ? currentSummary : {};
  const patch = patchSummary && typeof patchSummary === 'object' ? patchSummary : {};
  if (!Object.keys(patch).length) return current;
  const merged = { ...current, ...patch };
  for (const key of ['output', 'stdout', 'stderr']) {
    const delta = typeof patch[`${key}Delta`] === 'string' ? patch[`${key}Delta`] : '';
    if (!delta || typeof patch[key] === 'string') {
      continue;
    }
    const previous = typeof current[key] === 'string' ? current[key] : '';
    merged[key] = truncateLiveWorkText(`${previous}${delta}`);
  }
  return merged;
}

function truncateLiveWorkText(value) {
  const maxCharacters = 256 * 1024;
  if (value.length <= maxCharacters) {
    return value;
  }
  const marker = '\n...[truncated]...\n';
  const contentLength = maxCharacters - marker.length;
  const headLength = Math.floor(contentLength * 0.6);
  return `${value.slice(0, headLength)}${marker}${value.slice(-(contentLength - headLength))}`;
}

function setWorkStatus(turnId, status) {
  let changed = false;
  for (const batch of state.batches.values()) {
    if (batch?.turnId === turnId) {
      const next = batch.status === status ? batch : { ...batch, status };
      if (next !== batch) {
        state.batches.set(batch.batchId, next);
        changed = true;
      }
      const inlineId = inlineWorkTimelineId(turnId, batch.batchId);
      const inlineIndex = state.timeline.findIndex((item) => item?.id === inlineId);
      const inline = state.timeline[inlineIndex];
      if (inline && (inline.status !== status || inline.batches?.[0] !== next)) {
        replaceTimelineEntry(inlineIndex, { ...inline, status, batches: [next] });
      }
    }
  }
  if (changed) workContentRevision++;
}

function resetTurnState() {
  deferredCanonicalUsers.clear();
  state.timelineProjectionComplete = true;
  clearLocallyStartedTurn();
  state.turnId = null;
  state.latestTurnId = '';
  state.pendingTurn = false;
  state.lastTurnEventSequence = null;
  state.lastTurnEventEpoch = '';
  state.lastTurnEventAt = 0;
  state.terminalTurnIds = new Set();
  state.streamWasBackgrounded = false;
  state.timeline = [];
  resetSessionHistoryWindow();
  state.batches = new Map();
  state.approvals = new Map();
  dismissWorkDetails();
  state.workDetailsPolicyPendingSessionId = '';
}

function handleMissingSession(error, promptToRestore, failedSessionId = state.sessionId, { accessDenied = false } = {}) {
  if (!accessDenied && !isMissingSessionError(error)) {
    return false;
  }
  const missingSessionId = failedSessionId;
  retireApprovalDecisions(missingSessionId);
  if (missingSessionId !== state.sessionId) return true;
  if (accessDenied || hasVerifiedSessionHistory()) {
    savePromptDraftForCurrentSession();
    if (state.timelineCache.delete(missingSessionId) && !persistTimelineCache()) removeOptionalStoredValue(TIMELINE_CACHE_KEY);
    removeSession(missingSessionId);
    if (state.admin.observedSession?.id === missingSessionId) state.admin.observedSession = null;
    state.view = 'sessions';
  } else if (missingSessionId) {
    state.sessions = state.sessions.filter((session) => session.id !== missingSessionId);
  }
  stopStream();
  state.sessionId = null;
  state.currentSession = null;
  state.activeSubmissionId = '';
  state.draftSessionActive = false;
  state.turnId = null;
  state.pendingTurn = false;
  state.timeline = [];
  resetSessionHistoryWindow();
  state.batches = new Map();
  state.approvals = new Map();
  if (promptToRestore) {
    state.prompt = promptToRestore;
    savePromptDraftForCurrentSession();
  }
  state.status = 'Ready';
  state.statusTone = 'warn';
  state.error = 'Selected session was unavailable. Choose another session or create a new one.';
  persistWorkspaceState({ view: 'sessions', sessionId: '' });
  render();
  return true;
}

function isMissingSessionError(error) {
  const code = error?.payload?.error;
  const message = error?.payload?.message || error?.message || '';
  return error?.status === 404 && code === 'session_not_found'
    || /thread not found|session not found|unknown session|unknown thread/i.test(message);
}

function canMergeCanonicalResponse(payload, requestedGeneration) {
  const incoming = payload?.session?.timelineCheckpoint?.generation;
  const current = state.currentSession?.timelineCheckpoint?.generation;
  return Boolean(incoming && Array.isArray(payload.session.timeline)
    && (!current || current === requestedGeneration || incoming === current));
}

function retainCurrentExecutionFields(session) {
  for (const key of ['activeTurnId', 'latestTurn', 'activityState', 'turnStartedAt', 'lastBusinessActivityAt', 'thread', 'turnActivity', 'userInputRequests']) {
    if (Object.hasOwn(state.currentSession || {}, key)) session[key] = state.currentSession[key];
    else delete session[key];
  }
}

function retainCurrentHistoryFields(session) {
  for (const key of ['timeline', 'timelineComplete', 'timelineHasNewer', 'timelineNextBefore', 'timelineNextAfter', 'timelineHistoryTrimmed', 'timelineCheckpoint']) {
    session[key] = state.currentSession?.[key];
  }
}

async function refreshCurrentSessionMetadata({
  hydrateTimeline = false, viewportSnapshot = null, signal = null, forceDetail = false, latest = false, resource = '',
} = {}) {
  if (!state.sessionId || isShareContext()) return null;
  if (resource !== 'status' && pendingLatestSessionOpen?.owner === recoveryOwnerKey() && SESSION_READING.isCurrent(pendingLatestSessionOpen.snapshot)) {
    latest = true; viewportSnapshot = pendingLatestSessionOpen.snapshot;
  }
  if (isAdminObservedSession()) return refreshAdminObservedSessionMetadata({ viewportSnapshot, signal, latest });
  if (!hydrateTimeline && !forceDetail) return refreshCurrentSessionStatus({ viewportSnapshot, signal });
  const sessionId = state.sessionId;
  const requestGeneration = authRequestGeneration;
  const navigation = sessionNavigationGeneration;
  const isCurrent = () => isAuthRequestCurrent(requestGeneration) && navigation === sessionNavigationGeneration && state.sessionId === sessionId;
  const requestHistoryOwner = sessionHistoryOwner();
  const requestTimelineRevision = timelineRevision;
  const requestTimelineGeneration = state.currentSession?.timelineCheckpoint?.generation;
  const currentViewport = captureTimelineViewport();
  const startedViewport = viewportSnapshot || currentViewport;
  const settle = (historyError = '', statusError = '') => {
    if (resource !== 'status') {
      state.sessionHistoryError = historyError;
      state.sessionHistoryPending = false;
    }
    if (resource !== 'history') {
      state.sessionStatusError = statusError;
      state.sessionStatusPending = false;
    }
  };
  try {
    const windowedHistory = hasVerifiedSessionHistory();
    const payload = forceDetail && !windowedHistory
      ? await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { signal })
      : await loadSessionOpenData(state.currentSession || { id: sessionId }, { signal, latest, resource,
        anchors: !latest && !startedViewport.shouldFollowLatest ? startedViewport.anchors : [] });
    if (!isAuthRequestCurrent(requestGeneration) || !payload?.session) return null;
    if (!payload.compact && Array.isArray(payload.session.timeline)) Object.assign(payload.session, { timelineComplete: true, timelineHasNewer: false, timelineNextBefore: null, timelineNextAfter: null });
    if (!isCurrent()) {
      if (!resource && state.sessionId !== sessionId) { upsertSession(payload.session); renderSessionListAfterBackgroundUpdate(); return payload.session; }
      return null;
    }
    if (requestHistoryOwner && requestHistoryOwner !== sessionHistoryOwner()) return state.currentSession;
    if (resource && payload.session.id !== sessionId) throw new Error('Session changed');
    if (requestTimelineRevision !== timelineRevision && (resource === 'status' || !canMergeCanonicalResponse(payload, requestTimelineGeneration))) {
      settle(state.sessionHistoryError, state.sessionStatusError);
      state.sessionRefreshOutcome = resource ? 'partial' : 'success';
      renderChatWithTimelineRestored(() => {});
      return state.currentSession;
    }
    if (resource === 'history' || requestTimelineRevision !== timelineRevision) retainCurrentExecutionFields(payload.session);
    if (resource === 'status') retainCurrentHistoryFields(payload.session);
    // A latest-page response replaces the loaded history window. User input
    // while it was in flight cancels that replacement, not only its final scroll.
    if (latest && !SESSION_READING.isCurrent(startedViewport)) return null;
    const snapshot = SESSION_READING.isCurrent(startedViewport) ? startedViewport : captureTimelineViewport();
    if (!windowedHistory && !canonicalHistoryPage(payload.timelinePage) && !latest && payload.hasTimelineData && !snapshot.shouldFollowLatest) {
      const incoming = normalizeSessionTimeline(payload.session.timeline);
      const overlap = timelinesHaveStableOverlap(state.sessionHistoryItems, incoming);
      if (overlap && state.currentSession?.timelineHasNewer !== true && payload.session.timelineHasNewer !== true) payload.session.timeline = mergeLatestTimelineHistory(state.sessionHistoryItems, incoming);
      else if ((payload.session.timelineComplete !== true || payload.session.timelineHasNewer === true)
        && !snapshot.anchors.some(anchor => incoming.some(item => item.id === anchor.id)) && snapshot.anchors.length) {
        Object.assign(payload.session, { timeline: state.sessionHistoryItems, timelineComplete: state.currentSession.timelineComplete, timelineNextBefore: state.currentSession.timelineNextBefore, timelineNextAfter: state.currentSession.timelineNextAfter, timelineHasNewer: state.currentSession.timelineHasNewer });
      }
    }
    if (windowedHistory && hasVerifiedSessionHistory()) exposeVerifiedHistoryPage(payload.session);
    if (payload.hasTimelineData || !payload.compact) pendingLatestSessionOpen = null;
    upsertSession(payload.session);
    if (resource !== 'history' && payload.compact && state.currentSession) delete state.currentSession.thread;
    const session = state.currentSession;
    state.cwd = session?.cwd || state.cwd;
    settle(payload.historyError, payload.statusError);
    if (hydrateTimeline && session) {
      if (!payload.compact || payload.hasTimelineData) {
        if (!installVerifiedHistoryPage(session, payload.timelinePage, { latest, snapshot })) hydrateCurrentTimelineFromSession(session, { forceAuthoritative: forceDetail });
        if (!latest) setTimelineOpenPositionForSession(session, snapshot);
      }
      if (resource !== 'history') {
        const runtimeStatus = syncRuntimeStatusFromSession(session);
        if (runtimeStatus.activeTurnId && state.turnId) {
          restoreTurnEventCursor(sessionId, state.turnId, { onlyIfUnset: true });
          await applySessionTurnSnapshot(payload.turnSnapshot, state.turnId);
        }
      }
    }
    if (!isCurrent()) return null;
    state.sessionRefreshOutcome = state.sessionHistoryError || state.sessionStatusError ? 'partial' : 'success';
    if (resource !== 'history' && !state.pendingTurn) restoreStaleQueuedMessagesForSession(sessionId);
    nextTimelineRestoreSnapshot = snapshot;
    renderChatWithTimelineRestored(() => {});
    if (resource !== 'history' && hydrateTimeline && !state.pendingTurn && pendingQueuedMessagesForSession(sessionId).length > 0) void sendNextQueuedMessage(sessionId);
    return session;
  } catch (error) {
    if (!isCurrent()) return null;
    if (handleMissingSession(error, '', sessionId, { accessDenied: error?.status === 403 })) return null;
    if (error?.status === 401) { handleApiError(error); return null; }
    if (error?.name === 'AbortError' && signal?.aborted) return null;
    state.sessionRefreshOutcome = 'failed';
    settle((resource && state.sessionHistoryError) || 'History could not be synchronized. Cached messages are shown.',
      'Execution status could not be refreshed.');
    if (resource !== 'history' && !state.pendingTurn) { state.status = 'Refresh failed'; state.statusTone = 'warn'; }
    renderChatWithTimelineRestored(() => {});
    return null;
  }
}

function isAdminObservedSession(session = state.currentSession) {
  return isAdminPrincipal()
    && session?.mode === 'observer'
    && state.admin.observedSession?.id === session.id
    && state.sessionId === session.id;
}

function refreshAdminObservedSessionMetadata(options = {}) {
  const generation = authRequestGeneration, navigation = sessionNavigationGeneration, id = state.sessionId;
  const owns = () => isAuthRequestCurrent(generation) && navigation === sessionNavigationGeneration && state.sessionId === id && isAdminObservedSession();
  return globalThis.CodexWebAdminUi.refreshObserver(adminObserverContext(), options, owns);
}

function adminObserverContext() {
  return {
    state, apiFetch, captureTimelineViewport, SESSION_READING, applySessionSettings,
    restoreTimelineForSession, syncRuntimeStatusFromSession, restoreTurnEventCursor,
    renderChatWithTimelineRestored, handleApiError, isMissingSessionError, handleMissingSession,
    setTimelineOpenPositionForSession, installVerifiedHistoryPage, normalizedHistoryPage, canonicalHistoryPage,
    saveCurrentTimeline, stopStream, start: startAdminObserverRequest, resetSessionHistoryWindow, isDesktopLayout, render,
    renderAtStart() {
      SESSION_READING.input();
      nextTimelineRestoreSnapshot = { ...captureTimelineViewport(), anchors: [], scrollTop: 0, shouldFollowLatest: false };
      try { render(); } finally { nextTimelineRestoreSnapshot = null; }
    },
  };
}

async function refreshCurrentSessionStatus({ viewportSnapshot = null, signal = null } = {}) {
  if (!state.sessionId || isShareContext()) {
    return null;
  }
  const sessionId = state.sessionId;
  const requestGeneration = authRequestGeneration;
  const navigation = sessionNavigationGeneration;
  const requestTimelineRevision = timelineRevision;
  let summary;
  try {
    summary = await loadSessionOpenData.readStatus(sessionId, { signal });
  } catch (error) {
    if (!isAuthRequestCurrent(requestGeneration) || navigation !== sessionNavigationGeneration) return null;
    if (error?.status === 404 && error?.payload?.error !== 'session_not_found') {
      return refreshCurrentSessionMetadata({ hydrateTimeline: true, viewportSnapshot, signal });
    }
    if (error?.name === 'AbortError') {
      return null;
    }
    if (error?.status === 401) {
      handleApiError(error);
      return null;
    }
    if (error?.status === 403 || isMissingSessionError(error)) {
      if (state.sessionId === sessionId) {
        handleMissingSession(error, '', sessionId, { accessDenied: error?.status === 403 });
      } else {
        removeSession(sessionId);
        renderSessionListAfterBackgroundUpdate();
      }
      return null;
    }
    console.warn('[codex-web] session status refresh failed', error);
    return null;
  }
  if (!isAuthRequestCurrent(requestGeneration) || !summary || (navigation !== sessionNavigationGeneration && state.sessionId === sessionId)) {
    return null;
  }
  if (state.sessionId === sessionId && requestTimelineRevision !== timelineRevision) return state.currentSession;
  upsertSession(summary);
  const session = state.currentSession?.id === sessionId
    ? state.currentSession
    : state.sessions.find((item) => item.id === sessionId) || null;
  if (!session) {
    return null;
  }
  if (state.sessionId !== sessionId) {
    renderSessionListAfterBackgroundUpdate();
    return session;
  }
  state.currentSession = session;
  state.cwd = session.cwd || state.cwd;
  const runtimeStatus = syncRuntimeStatusFromSession(session);
  if (runtimeStatus.activeTurnId && state.turnId) {
    restoreTurnEventCursor(sessionId, state.turnId, { onlyIfUnset: true });
  }
  nextTimelineRestoreSnapshot = SESSION_READING.isCurrent(viewportSnapshot) ? viewportSnapshot : captureTimelineViewport();
  renderChatWithTimelineRestored(() => {});
  nextTimelineRestoreSnapshot = null;
  if (!state.pendingTurn && pendingQueuedMessagesForSession(sessionId).length > 0) {
    void sendNextQueuedMessage(sessionId);
  }
  return session;
}

function refreshSessionsList(options) {
  return SESSION_PAGINATION.refreshSessionsList(options);
}

function loadMoreSessions() {
  return SESSION_PAGINATION.loadMoreSessions();
}

function createWebhookSettingsState() {
  return {
    enabled: false,
    hasKey: false,
    key: '',
    keyHint: '',
    endpointPath: '',
    loaded: false,
    loading: false,
    saving: false,
    endpointCopied: false,
    keyCopied: false,
    error: '',
  };
}

function applyGlobalSettingsPayload(payload, { renderAfter = true } = {}) {
  if (!payload) {
    return null;
  }
  const siteTitle = normalizeSiteTitle(payload.settings?.siteTitle);
  state.globalSettings = {
    siteTitle,
    canSetSiteTitle: payload.permissions?.canSetSiteTitle === true,
    publicSharesEnabled: payload.features?.publicSharesEnabled === true,
    loaded: true,
  };
  applySiteTitle(siteTitle, { persist: false });
  removeOptionalStoredValue(SITE_TITLE_KEY);
  if (renderAfter) {
    render();
  }
  return state.globalSettings;
}

async function saveSiteTitle(siteTitle) {
  if (!canSetSiteTitle()) {
    return null;
  }
  const requestGeneration = authRequestGeneration;
  try {
    const payload = await apiFetch('/api/settings', {
      method: 'PATCH',
      body: { siteTitle },
    });
    if (!isAuthRequestCurrent(requestGeneration)) {
      return null;
    }
    state.error = '';
    return applyGlobalSettingsPayload(payload);
  } catch (error) {
    if (!isAuthRequestCurrent(requestGeneration)) {
      return null;
    }
    handleApiError(error);
    return null;
  }
}

async function refreshProjectsList({ renderAfter = true, request = null } = {}) {
  const requestGeneration = authRequestGeneration;
  try {
    const payload = await (request || apiFetch('/api/projects'));
    if (!isAuthRequestCurrent(requestGeneration)) {
      return [];
    }
    state.projects = normalizeProjects(payload);
    state.projectsLoaded = true;
    if (state.desktopSidebarExpanded === null) {
      state.desktopSidebarExpanded = state.projects.length >= 2;
      UI.storeBoolean?.(DESKTOP_SIDEBAR_KEY, state.desktopSidebarExpanded);
    }
    initializeNewProjectSelection();
    resolvePendingWorkDetailsPolicy();
    enforceKnownWorkDetailsAccess();
    return state.projects;
  } finally {
    if (renderAfter && isAuthRequestCurrent(requestGeneration)) {
      render();
    }
  }
}

async function toggleProjectFavorite(projectId) {
  const normalizedId = String(projectId || '').trim();
  if (!normalizedId) {
    return null;
  }
  const existing = state.projects.find((project) => project.id === normalizedId);
  if (!existing) {
    return null;
  }
  const requestGeneration = authRequestGeneration;
  const previousFavorite = Boolean(existing.favorite);
  const nextFavorite = !previousFavorite;
  state.projects = state.projects.map((project) => (
    project.id === normalizedId ? { ...project, favorite: nextFavorite } : project
  ));
  render();
  try {
    const payload = await apiFetch(`/api/projects/${encodeURIComponent(normalizedId)}/favorite`, {
      method: 'PATCH',
      body: { favorite: nextFavorite },
    });
    if (!isAuthRequestCurrent(requestGeneration)) {
      return null;
    }
    const savedFavorite = typeof payload?.favorite === 'boolean' ? payload.favorite : nextFavorite;
    state.projects = state.projects.map((project) => (
      project.id === normalizedId ? { ...project, favorite: savedFavorite } : project
    ));
    return state.projects.find((project) => project.id === normalizedId) || null;
  } catch (error) {
    if (!isAuthRequestCurrent(requestGeneration)) {
      return null;
    }
    state.projects = state.projects.map((project) => (
      project.id === normalizedId ? { ...project, favorite: previousFavorite } : project
    ));
    handleApiError(error);
    return null;
  } finally {
    if (isAuthRequestCurrent(requestGeneration)) {
      render();
    }
  }
}

function startAdminObserverRequest() {
  cancelSessionOpen();
  const operation = adminObservedRequests.start();
  const navigation = sessionNavigationGeneration;
  const requestGeneration = authRequestGeneration;
  return { ...operation, owns: () => operation.isCurrent() && navigation === sessionNavigationGeneration && isAuthRequestCurrent(requestGeneration) };
}

function openAdminObservedSession(sessionId) {
  if (sessionId && isAdminPrincipal()) return globalThis.CodexWebAdminUi.openObserver(adminObserverContext(), sessionId);
}

async function openSessionFileByPath(filePath, { basePath = '', preserveSnapshot = Boolean(basePath), resolved = false } = {}) {
  cancelSessionOpen();
  const featureOwner = recoveryOwnerKey();
  try { await SESSION_FILE_UI.ensure(); } catch { if (featureOwner === recoveryOwnerKey()) { state.error = 'Could not open this file.'; render(); } return; }
  if (featureOwner !== recoveryOwnerKey()) return;
  const normalizedPath = decodeHtmlEntityText(filePath).trim();
  let resolvablePath = resolved ? filePath : decodeSessionFilePath(stripSessionFileLocationSuffix(normalizedPath.replace(/[?#].*$/u, '')));
  if (!resolvablePath) {
    return;
  }
  if (isShareContext()) {
    if (!isLegacyReportPath(resolvablePath)) {
      return;
    }
    await openSharedReportById(reportFromPath(resolvablePath).id, { path: resolvablePath, preserveSnapshot });
    return;
  }
  if (!resolved && basePath && !resolvablePath.startsWith('/')) {
    resolvablePath = basePath.slice(0, basePath.lastIndexOf('/') + 1) + resolvablePath;
  }
  if (!state.sessionId || state.draftSessionActive) {
    return;
  }

  const adminObserver = isAdminObservedSession();
  const desktop = isDesktopLayout();
  if (!preserveSnapshot) {
    rememberFocusReturn(document.activeElement);
  }
  if (!preserveSnapshot || !sessionFileTimelineSnapshot) {
    sessionFileTimelineSnapshot = captureTimelineViewport();
  }
  const loadController = beginSessionFileLoad();
  clearSessionFileState({ preservePath: true });
  state.currentSessionFilePath = resolvablePath;
  state.currentSessionFile = sessionFilePlaceholder(resolvablePath);
  state.currentSessionFileLoading = true;
  state.settingsOpen = false;
  state.desktopSettingsOpen = false;
  state.error = '';
  if (adminObserver) {
    state.view = 'file';
  } else if (desktop) {
    state.view = 'sessions';
    state.desktopOverlay = 'file';
  } else {
    state.view = 'file';
  }
  render();
  if (desktop) {
    restoreTimelineViewport(sessionFileTimelineSnapshot);
  }

  try {
    const sessionFilesPath = adminObserver
      ? `/api/admin/sessions/${encodeURIComponent(state.sessionId)}/files`
      : `/api/sessions/${encodeURIComponent(state.sessionId)}/files`;
    const payload = await apiFetch(`${sessionFilesPath}/resolve`, {
      method: 'POST',
      body: { path: resolvablePath },
      signal: loadController.signal,
      timeoutMs: 12000,
    });
    if (!isActiveSessionFileLoad(loadController)) {
      return;
    }
    const file = normalizeSessionFile(payload?.file, resolvablePath);
    if (!file?.contentUrl) {
      throw sessionFileProtocolError();
    }
    state.currentSessionFile = file;
    await loadResolvedSessionFile(file, loadController);
  } catch (error) {
    if (!isActiveSessionFileLoad(loadController)) {
      return;
    }
    state.currentSessionFileLoading = false;
    state.currentSessionFileError = sessionFileErrorCode(error);
    if (error?.status === 401) {
      handleApiError(error);
      return;
    }
    renderSessionFileWithScrollPreserved(() => {});
  } finally {
    releaseSessionFileLoad(loadController);
  }
}

async function openSharedReportById(reportId, { path = '', preserveSnapshot = false } = {}) {
  const featureOwner = recoveryOwnerKey();
  try { await SESSION_FILE_UI.ensure(); } catch { if (featureOwner === recoveryOwnerKey()) { state.error = 'Could not open this file.'; render(); } return; }
  if (featureOwner !== recoveryOwnerKey()) return;
  const token = shareTokenFromLocation();
  const report = state.reports.find((item) => item.id === reportId);
  if (!token || !report) {
    return;
  }
  if (!preserveSnapshot || !sessionFileTimelineSnapshot) {
    sessionFileTimelineSnapshot = captureTimelineViewport();
  }
  const loadController = beginSessionFileLoad();
  clearSessionFileState({ preservePath: true });
  state.view = 'file';
  state.currentSessionFilePath = path || report.id;
  state.currentSessionFile = normalizeSessionFile({
    id: report.id,
    name: report.title || fileNameFromPath(report.id),
    kind: report.kind === 'html' ? 'html' : 'markdown',
    mimeType: report.kind === 'html' ? 'text/html' : 'text/markdown',
    sizeBytes: report.sizeBytes,
  }, path || report.id);
  state.currentSessionFileLoading = true;
  state.error = '';
  render();
  try {
    const payload = await apiFetch(
      `/api/share/${encodeURIComponent(token)}/reports/${encodeURIComponent(reportId)}/content`,
      { skipAuth: true, signal: loadController.signal },
    );
    if (!isActiveSessionFileLoad(loadController)) {
      return;
    }
    const content = payload?.content || '';
    Object.assign(state.currentSessionFile, {
      previewTruncated: payload.previewTruncated === true, totalBytes: payload.totalBytes || report.sizeBytes,
      downloadUrl: `/api/share/${encodeURIComponent(token)}/reports/${encodeURIComponent(reportId)}/download`,
    });
    state.currentSessionFileContent = content;
    state.currentSessionFileBlob = createTextFileBlob(content, state.currentSessionFile?.mimeType);
    state.currentSessionFileObjectUrl = createSessionFileObjectUrl(state.currentSessionFileBlob);
    state.currentSessionFileLoading = false;
    state.currentSessionFileError = '';
    renderSessionFileWithScrollPreserved(() => {});
  } catch (error) {
    if (!isActiveSessionFileLoad(loadController)) {
      return;
    }
    state.currentSessionFileLoading = false;
    state.currentSessionFileError = sessionFileErrorCode(error);
    renderSessionFileWithScrollPreserved(() => {});
  } finally {
    releaseSessionFileLoad(loadController);
  }
}

function beginSessionFileLoad() {
  cancelSessionFileLoad();
  sessionFileLoadAbortController = new AbortController();
  return sessionFileLoadAbortController;
}

function isActiveSessionFileLoad(controller) {
  return sessionFileLoadAbortController === controller && !controller.signal.aborted;
}

function releaseSessionFileLoad(controller) {
  if (sessionFileLoadAbortController === controller) {
    sessionFileLoadAbortController = null;
  }
}

function cancelSessionFileLoad() {
  if (!sessionFileLoadAbortController) {
    return;
  }
  sessionFileLoadAbortController.abort();
  sessionFileLoadAbortController = null;
}

function clearSessionFileState({ preservePath = false } = {}) {
  discardFullDownload();
  revokeSessionFileObjectUrl();
  state.currentSessionFile = null;
  if (!preservePath) {
    state.currentSessionFilePath = '';
  }
  state.currentSessionFileContent = '';
  state.currentSessionFileBlob = null;
  state.currentSessionFileLoading = false;
  state.currentSessionFileError = '';
}

function closeSessionFileViewer() {
  requestFocusRestore();
  cancelSessionFileLoad();
  clearSessionFileState();
  const snapshot = sessionFileTimelineSnapshot;
  sessionFileTimelineSnapshot = null;
  if (isAdminObservedSession()) {
    state.view = isDesktopLayout() ? 'admin' : 'chat';
    state.error = '';
    render();
    restoreTimelineViewport(snapshot);
    return;
  }
  if (isDesktopLayout()) {
    state.view = 'sessions';
    state.desktopOverlay = null;
    render();
    restoreTimelineViewport(snapshot);
    return;
  }
  state.view = state.sessionId ? 'chat' : 'sessions';
  state.error = '';
  render();
  if (state.view === 'chat') {
    restoreTimelineViewport(snapshot);
  }
}

async function setSessionSortMode(mode) {
  const nextMode = normalizeSortMode(mode);
  const verify = isMultiUserMode() && nextMode !== state.sortMode;
  state.sortMode = nextMode;
  const scope = currentSessionScope();
  if (verify) SESSION_PAGINATION.resetScope(scope);
  SESSION_PAGINATION.syncSelection();
  const cached = state.sessionsByScope[scope] || [];
  const isLoaded = SESSION_PAGINATION.scopeMatchesQuery(scope);
  state.sessions = isLoaded ? cached.slice(0, SESSION_PAGINATION_API.MAX_WINDOW_SIZE) : [];
  state.sessionsScope = scope;
  if (!isLoaded) {
    await refreshSessionsList({ renderAfter: true, scope, allowCached: !verify });
    return;
  }
  render();
}


let visibleRefreshOwner = '';
const visibleRefreshPromises = new Map();
async function refreshCurrentView({ sessionOnly = false, resource = '' } = {}) {
  if (isShareContext() || !state.token) return;
  const sessionRefresh = Boolean(state.sessionId && (state.view === 'chat' || sessionOnly));
  const generation = authRequestGeneration;
  const navigation = sessionNavigationGeneration;
  const sessionId = state.sessionId;
  const key = `${generation}:${navigation}:${sessionRefresh ? sessionId : currentSessionScope()}`;
  if (visibleRefreshOwner !== key) { visibleRefreshOwner = key; visibleRefreshPromises.clear(); }
  const existing = visibleRefreshPromises.get(resource) || (resource && visibleRefreshPromises.get(''));
  if (existing) return existing;
  const isCurrent = () => isAuthRequestCurrent(generation) && navigation === sessionNavigationGeneration && state.sessionId === sessionId;
  const promise = (async () => {
    if (resource !== 'history' && !state.pendingTurn) { state.status = 'Refreshing'; state.statusTone = 'warn'; renderChatWithTimelineRestored(() => {}); }
    try {
      let result = true;
      if (sessionRefresh) {
        state.sessionRefreshOutcome = 'pending';
        result = await refreshCurrentSessionMetadata({ hydrateTimeline: true, resource });
        if (!isCurrent()) return;
        if (resource !== 'history' && state.pendingTurn && state.turnId && !isTurnStreamHealthy()) connectActiveTurnStream({ forceReconnect: true });
      } else {
        rememberSessionListScroll();
        await refreshSessionsList({ renderAfter: false, scope: currentSessionScope() });
        if (!isCurrent()) return;
      }
      if (resource !== 'history' && !state.pendingTurn) {
        const failed = sessionRefresh && (!result || state.sessionRefreshOutcome === 'failed' || state.sessionHistoryError || state.sessionStatusError);
        if (failed) { state.status = 'Refresh failed'; state.statusTone = 'warn'; }
        else if (!isRuntimeStatusLabel(state.status)) { state.status = 'Ready'; state.statusTone = 'success'; }
      }
      renderChatWithTimelineRestored(() => {});
    } catch (error) { if (isCurrent()) handleApiError(error); }
  })();
  visibleRefreshPromises.set(resource, promise);
  try { return await promise; }
  finally { if (visibleRefreshPromises.get(resource) === promise) visibleRefreshPromises.delete(resource); }
}

function handleComposerRefresh(resource = '') {
  passiveDesktopSessionId = '';
  return refreshCurrentView({ sessionOnly: true, resource });
}

function hydrateCurrentTimelineFromSession(session, { forceAuthoritative = false } = {}) {
  state.timeline = restoreLatestSubmissionRows(state.timeline);
  const fullHistory = TIMELINE_SYNC.reconcileMessages(
    state.timeline, fullHydratedTimelineFromSession(session), session.timelineCheckpoint || null,
  );
  if (!fullHistory.length) {
    if (!session.timelineCheckpoint || session.timelineComplete === false) return false;
    const pending = pendingTimelineMessagesMissingFromHistory([], state.timeline, { authoritative: true });
    state.timeline = pending.map(item => ({ ...item }));
    setSessionHistoryWindow(pending, 0);
    state.timelineProjectionComplete = true;
    saveCurrentTimeline();
    return true;
  }
  syncTerminalTurnIdsFromSession(session);
  const reading = captureTimelineViewport();
  const readingIndex = !reading.shouldFollowLatest ? fullHistory.findIndex(item => reading.anchors.some(anchor => anchor.id === item.id)) : -1;
  const previousStart = readingIndex >= 0 ? Math.max(0, Math.min(readingIndex, state.sessionHistoryStartIndex)) : state.sessionHistoryItems.length && !isPreviewOnlySessionHistory()
    ? Math.min(state.sessionHistoryStartIndex, fullHistory.length)
    : visibleHydratedStartIndex(fullHistory);
  setSessionHistoryWindow(fullHistory, previousStart);
  const visibleHydrated = fullHistory.slice(previousStart);
  const activeTurn = findActiveTurn(session);
  const hasLiveAssistantEntry = state.timeline.some((item) => (
    item?.kind === 'message'
    && item.role === 'assistant'
    && timelineTurnId(item) === state.turnId
    && (item.source === 'stream' || !item.source && String(item.id || '').startsWith(`assistant_${state.turnId || ''}`))
  ));
  const currentStreamOwnsTimeline = Boolean(
    state.pendingTurn
    && state.turnId
    && activeTurn?.id === state.turnId
    && hasLiveAssistantEntry
  );
  if (currentStreamOwnsTimeline && !forceAuthoritative && !session.timelineCheckpoint) {
    return false;
  }
  if (!visibleHydrated.some(item => item?.kind === 'message')
    || matchingTimelineSuffix(state.timeline, visibleHydrated, sameHydratedTimelineMessage) === 0) {
    return false;
  }
  state.timelineProjectionComplete = true;
  const unmatchedPendingMessages = pendingTimelineMessagesMissingFromHistory(fullHistory, state.timeline, { authoritative: true });
  const historyWithPending = [
    ...fullHistory,
    ...unmatchedPendingMessages.map((item) => ({ ...item })),
  ];
  if (unmatchedPendingMessages.length) {
    setSessionHistoryWindow(historyWithPending, Math.min(previousStart, fullHistory.length));
  }
  const authoritative = [
    ...visibleHydrated.map((item) => ({ ...item })),
    ...unmatchedPendingMessages.map((item) => ({ ...item })),
  ];
  state.timeline = dedupeTimelineProjectionEntries(
    mergeAuthoritativeTimelineAuxiliaryEntries(authoritative, state.timeline),
  );
  saveCurrentTimeline();
  return true;
}

function syncTerminalTurnIdsFromSession(session) {
  for (const turn of sessionTurns(session)) {
    const turnId = String(turn?.id || '').trim();
    if (!turnId) {
      continue;
    }
    if (isTerminalTurnStatus(turn.status)) {
      state.terminalTurnIds.add(turnId);
    } else if (isActiveTurnStatus(turn.status)) {
      state.terminalTurnIds.delete(turnId);
    }
  }
}

function mergeAuthoritativeTimelineAuxiliaryEntries(authoritative, current, shareRecords = false) {
  const copy = item => shareRecords ? item : { ...item };
  const messages = (Array.isArray(authoritative) ? authoritative : [])
    .filter((item) => item?.kind !== 'work')
    .map(copy);
  const currentItems = Array.isArray(current) ? current : [];
  const authoritativeIdentities = new Set(messages.flatMap(timelineMergeIdentities));
  const auxiliary = currentItems.filter((item) => (
    item?.kind === 'approval'
    || isPersistentTimelineFailure(item)
  ) && !timelineMergeIdentities(item).some((identity) => authoritativeIdentities.has(identity)));
  if (!auxiliary.length || !messages.length) {
    return [...messages, ...auxiliary.map(copy)];
  }
  const messageIndexes = new Map();
  messages.forEach((item, index) => {
    const identity = timelineProjectionIdentity(item);
    const indexes = messageIndexes.get(identity) || [];
    indexes.push(index);
    messageIndexes.set(identity, indexes);
  });
  const buckets = new Map();
  for (const item of auxiliary) {
    const currentIndex = currentItems.indexOf(item);
    let anchorIndex = -1;
    for (let index = currentIndex - 1; index >= 0; index -= 1) {
      if (currentItems[index]?.kind !== 'message') {
        continue;
      }
      const matches = messageIndexes.get(timelineProjectionIdentity(currentItems[index])) || [];
      if (matches.length) {
        anchorIndex = matches.at(-1);
        break;
      }
    }
    const bucket = buckets.get(anchorIndex) || [];
    bucket.push(copy(item));
    buckets.set(anchorIndex, bucket);
  }
  const merged = [...(buckets.get(-1) || [])];
  messages.forEach((item, index) => {
    merged.push(item, ...(buckets.get(index) || []));
  });
  return merged;
}

function timelineMergeIdentities(item) {
  if (!item || typeof item !== 'object') {
    return [];
  }
  const id = String(item.id || '').trim();
  const projection = timelineProjectionIdentity(item);
  return [
    ...(id ? [`id:${id}`] : []),
    ...(projection ? [`projection:${projection}`] : []),
  ];
}

function isPersistentTimelineFailure(item) {
  return item?.kind === 'message'
    && item.role === 'system'
    && item.severity === 'error'
    && item.meta === 'failed'
    && !isTurnInterruptTimeoutMessage(item.text);
}

function isPreviewOnlySessionHistory() {
  return state.sessionHistoryItems.length === 1
    && state.sessionHistoryItems[0]?.kind === 'message'
    && state.sessionHistoryItems[0]?.meta === 'preview';
}

function matchingTimelineSuffix(history, projection, equal) {
  let index = history.length - 1;
  let matched = false;
  for (let cursor = projection.length - 1; cursor >= 0; cursor--) {
    const item = projection[cursor];
    if (item?.kind !== 'message') continue;
    while (index >= 0 && history[index]?.kind !== 'message') index--;
    if (index < 0 || !equal(history[index], item)) return -1;
    matched = true;
    index--;
  }
  if (!matched) return -1;
  while (index >= 0 && history[index]?.kind !== 'message') index--;
  return index + 1;
}

function sameHydratedTimelineMessage(current, next) {
  if (current === next) return true;
  if (current.id !== next.id || current.timeline?.id !== next.timeline?.id
    || current.timeline?.generation !== next.timeline?.generation || current.timeline?.version !== next.timeline?.version
    || current.timeline?.position !== next.timeline?.position
    || current.role !== next.role || current.label !== next.label || (current.meta || '') !== (next.meta || '')
    || current.severity !== next.severity || Boolean(current.streaming) !== Boolean(next.streaming)
    || Boolean(current.contentPreview) !== Boolean(next.contentPreview)
    || current.lifecycle !== next.lifecycle || current.phase !== next.phase
    || current.turnId !== next.turnId || current.itemId !== next.itemId || current.projectionKey !== next.projectionKey
    || current.clientMessageId !== next.clientMessageId || current.historyAnchorId !== next.historyAnchorId
    || current.submissionId !== next.submissionId || current.deliveryLabel !== next.deliveryLabel
    || !sameTimelineItems(current.timeline?.aliases || [], next.timeline?.aliases || [])
    // Cached bodies may have been clipped even at the same canonical version.
    || (current.text || '') !== (next.text || '')) return false;
  if (current.attachments === next.attachments) return true;
  const before = normalizeTimelineAttachments(current.attachments);
  const after = normalizeTimelineAttachments(next.attachments);
  return before.length === after.length && before.every((item, index) => {
    const attachment = after[index];
    return item.kind === attachment.kind && item.localPath === attachment.localPath && item.fileName === attachment.fileName
      && item.mimeType === attachment.mimeType && item.sizeBytes === attachment.sizeBytes;
  });
}

function pendingTimelineMessagesMissingFromHistory(historyItems, timelineItems, { authoritative = false } = {}) {
  return TIMELINE_SYNC.pendingMessages(historyItems || [], timelineItems || [], {
    identity: timelineMessageIdentity, turnId: timelineTurnId, authoritative,
    pendingSubmissionIds: new Set(state.submissionOutbox.keys()),
    latestWindow: state.currentSession?.timelineHasNewer !== true,
    completeHistory: state.currentSession?.timelineComplete === true,
  });
}

function timelineMessageIdentity(item) {
  const attachments = normalizeTimelineAttachments(item?.attachments)
    .map((attachment) => [
      attachment.kind || '',
      attachment.fileName || '',
      attachment.mimeType || '',
    ].join(':'))
    .join('|');
  return [item?.role || '', item?.text || '', attachments].join('\u0000');
}

function syncRuntimeStatusFromSession(session, { source = 'detail' } = {}) {
  if (source === 'detail') reconcileApprovalDecisions(session);
  const turns = sessionTurns(session);
  const activeTurn = findActiveTurn(session);
  if (!activeTurn?.id) {
    if (shouldPreserveLocallyStartedTurn(session, { source, turns }) || shouldPreserveHealthyActiveStream(session, { source })) {
      return setRuntimeStatus('Turn running', 'warn', {
        activeTurnId: state.turnId,
        terminalTurnId: null,
      });
    }
    const timelineFailure = latestTimelineTerminalFailure(session);
    if (timelineFailure) {
      clearRuntimeTurnState();
      return setRuntimeStatus('Turn failed', 'danger', {
        activeTurnId: null,
        terminalTurnId: timelineFailure.turnId,
        errorMessage: timelineFailure.message,
      });
    }
    const latestTurn = session.latestTurn
      ? { ...turns.find(turn => turn.id === session.latestTurn.id), ...session.latestTurn }
      : latestRuntimeTurn(turns);
    if (!latestTurn) {
      if (source === 'detail') {
        clearRuntimeTurnState();
        return setRuntimeStatus('Ready', 'success', { activeTurnId: null, terminalTurnId: null });
      }
      return { changed: false, activeTurnId: null, terminalTurnId: null };
    }
    const normalizedStatus = normalizeTurnStatus(latestTurn.status);
    if (isSuccessTurnStatus(normalizedStatus)) {
      clearRuntimeTurnState();
      return setRuntimeStatus('Ready', 'success', { activeTurnId: null, terminalTurnId: latestTurn.id || null });
    }
    if (isFailureTurnStatus(normalizedStatus)) {
      clearRuntimeTurnState();
      if (runtimeTurnHasInterruptTimeout(latestTurn)) {
        return setRuntimeStatus('Ready', 'success', { activeTurnId: null, terminalTurnId: latestTurn.id || null });
      }
      const message = surfaceRuntimeTurnErrorFromSession(session, latestTurn);
      return setRuntimeStatus('Turn failed', 'danger', { activeTurnId: null, terminalTurnId: latestTurn.id || null, errorMessage: message });
    }
    if (isInterruptedTurnStatus(normalizedStatus)) {
      clearRuntimeTurnState();
      return setRuntimeStatus('Turn stopped', 'warn', { activeTurnId: null, terminalTurnId: latestTurn.id || null });
    }
    clearRuntimeTurnState();
    return setRuntimeStatus('Status awaiting sync', 'warn', { activeTurnId: null, terminalTurnId: null });
  }
  clearLocallyStartedTurn();
  state.pendingTurn = true;
  state.turnId = activeTurn.id;
  state.streamWasBackgrounded = true;
  state.lastTurnEventAt = 0;
  return setRuntimeStatus('Turn running', 'warn', { activeTurnId: activeTurn.id, terminalTurnId: null });
}

function clearRuntimeTurnState() {
  if (state.pendingTurn || state.turnId) {
    stopStream();
  }
  clearLocallyStartedTurn();
  state.pendingTurn = false;
  state.turnId = null;
  state.streamWasBackgrounded = false;
  state.lastTurnEventAt = 0;
}

function markLocallyStartedTurn(turnId) {
  const normalizedTurnId = String(turnId || '').trim();
  state.locallyStartedTurnId = normalizedTurnId || null;
  state.locallyStartedTurnAt = normalizedTurnId ? Date.now() : 0;
}

function clearLocallyStartedTurn() {
  state.locallyStartedTurnId = null;
  state.locallyStartedTurnAt = 0;
}

function isLocallyStartedTurnInSyncGrace(turnId) {
  const localTurnId = String(state.locallyStartedTurnId || '').trim();
  if (!localTurnId || localTurnId !== String(turnId || '').trim() || !state.locallyStartedTurnAt) {
    return false;
  }
  return Date.now() - state.locallyStartedTurnAt <= LOCAL_TURN_SYNC_GRACE_MS;
}

function shouldPreserveLocallyStartedTurn(session, { source = 'detail', turns = sessionTurns(session) } = {}) {
  if (source !== 'detail') {
    return false;
  }
  const localTurnId = String(state.locallyStartedTurnId || '').trim();
  if (!localTurnId || state.turnId !== localTurnId || !state.pendingTurn) {
    return false;
  }
  if (String(session?.activeTurnId || '').trim()) {
    return false;
  }
  if (!isLocallyStartedTurnInSyncGrace(localTurnId)) {
    return false;
  }
  const matchingTurn = (Array.isArray(turns) ? turns : []).find((turn) => turn?.id === localTurnId) || null;
  if (matchingTurn && isTerminalTurnStatus(matchingTurn.status)) {
    return false;
  }
  return true;
}

function shouldPreserveHealthyActiveStream(session, { source = 'detail' } = {}) {
  if (source !== 'detail') {
    return false;
  }
  if (!state.pendingTurn || !state.turnId || !isTurnStreamHealthy()) {
    return false;
  }
  if (String(session?.id || '') !== String(state.sessionId || '')) {
    return false;
  }
  if (String(session?.activeTurnId || '').trim()) {
    return false;
  }
  return true;
}

function setRuntimeStatus(status, tone, result) {
  const previousStatus = state.status;
  const previousTone = state.statusTone;
  const canReplace = isRuntimeStatusLabel(previousStatus) || NON_RUNTIME_STATUS_LABELS.has(previousStatus);
  if (canReplace) {
    state.status = status;
    state.statusTone = tone;
  }
  if (!result.activeTurnId && ['Ready', 'Turn failed', 'Turn stopped'].includes(status)) {
    setSessionSummaryActivity(state.sessionId, status === 'Turn failed' ? 'failed' : null);
  }
  return {
    changed: previousStatus !== state.status || previousTone !== state.statusTone || Boolean(result.activeTurnId || result.terminalTurnId),
    ...result,
  };
}

function isRuntimeStatusLabel(status) {
  const value = String(status || '');
  return value === 'Ready'
    || value === 'Turn running'
    || value === 'Stream paused'
    || value === 'Status awaiting sync'
    || value === 'Turn failed'
    || value === 'Turn interrupted'
    || value === 'Turn stopped'
    || /^Turn /u.test(value);
}

function runtimeStatusForTurnStatus(status) {
  if (isSuccessTurnStatus(status)) {
    return { status: 'Ready', tone: 'success' };
  }
  if (isFailureTurnStatus(status)) {
    return { status: 'Turn failed', tone: 'danger' };
  }
  if (isInterruptedTurnStatus(status)) {
    return { status: 'Turn stopped', tone: 'warn' };
  }
  return { status: `Turn ${status || 'completed'}`, tone: 'warn' };
}

function surfaceRuntimeTurnErrorFromSession(session, turn) {
  const message = runtimeTurnErrorMessage(turn);
  if (state.view === 'chat' && state.sessionId === session?.id) {
    surfaceTimelineError(turn?.id || `session_${session?.id || 'unknown'}_failed`, message);
    saveCurrentTimeline();
  }
  return message;
}

function runtimeTurnErrorMessage(turn) {
  const message = normalizeRuntimeErrorText(turn?.details)
    || normalizeRuntimeErrorText(turn?.error)
    || normalizeRuntimeErrorText(turn?.message)
    || runtimeTurnItemErrorMessage(turn)
    || 'Turn failed';
  return publicRuntimeTurnFailureMessage(message);
}

function latestTimelineTerminalFailure(session) {
  const local = state.sessionId && state.sessionId === session?.id
    ? normalizeSessionTimeline(state.timeline)
    : [];
  const items = local.length ? local : normalizeSessionTimeline(session?.timeline);
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.kind !== 'message') {
      continue;
    }
    if (item.role === 'user') {
      return null;
    }
    if (item.role === 'assistant' && isFinalAssistantTimelineItem(item)) {
      return null;
    }
    if (item.role !== 'system' || item.severity !== 'error' || item.meta !== 'failed') {
      continue;
    }
    if (isTurnInterruptTimeoutMessage(item.text)) {
      continue;
    }
    const id = String(item.id || '');
    return {
      turnId: id.startsWith('error_') ? id.slice('error_'.length) || null : null,
      message: publicRuntimeTurnFailureMessage(item.text),
    };
  }
  return null;
}

function isFinalAssistantTimelineItem(item) {
  const meta = String(item?.meta || '').trim().toLowerCase();
  const phase = String(item?.phase || '').trim().toLowerCase().replace(/[\s-]+/gu, '_');
  return meta === 'final' || meta === 'final_answer' || phase === 'final' || phase === 'final_answer';
}

function publicRuntimeTurnFailureMessage(value) {
  const message = normalizeRuntimeErrorText(value) || 'Turn failed';
  return /\brequest\s+(?:timed\s*out|timeout)\b|\btimed\s*out\s+waiting\s+for\s+codex\s+turn\b/iu.test(message)
    ? 'Turn failed'
    : message;
}

function runtimeTurnHasInterruptTimeout(turn) {
  return [turn?.details, turn?.error, turn?.message]
    .some(isTurnInterruptTimeoutMessage)
    || (Array.isArray(turn?.items) ? turn.items : []).some((item) => (
      [item?.details, item?.error, item?.message, item?.text, item?.result,
        item?.raw?.details, item?.raw?.error, item?.raw?.message]
        .some(isTurnInterruptTimeoutMessage)
    ));
}

function isTurnInterruptTimeoutMessage(value) {
  const message = normalizeRuntimeErrorText(value);
  return /timed out waiting for Codex JSON-RPC response to turn\/interrupt/iu.test(message);
}

function runtimeTurnItemErrorMessage(turn) {
  const items = Array.isArray(turn?.items) ? turn.items : [];
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    const marker = [
      item?.type,
      item?.phase,
      item?.status,
      item?.severity,
      item?.raw?.type,
      item?.raw?.status,
    ].map((value) => String(value || '').toLowerCase()).join(' ');
    const hasErrorMarker = /error|fail|denied|unauthorized|forbidden|rate[_\s-]*limit/u.test(marker);
    const candidate = normalizeRuntimeErrorText(item?.details)
      || normalizeRuntimeErrorText(item?.error)
      || normalizeRuntimeErrorText(item?.message)
      || normalizeRuntimeErrorText(item?.result)
      || normalizeRuntimeErrorText(item?.raw?.details)
      || normalizeRuntimeErrorText(item?.raw?.message)
      || normalizeRuntimeErrorText(item?.raw?.error);
    if (candidate && (hasErrorMarker || /unexpected status|unauthorized|forbidden|too many requests|rate limit|error|failed|failure|401|403|429/u.test(candidate.toLowerCase()))) {
      return candidate;
    }
    const text = normalizeRuntimeErrorText(item?.text);
    if (text && hasErrorMarker) {
      return text;
    }
  }
  return null;
}

function normalizeRuntimeErrorText(value) {
  if (typeof value === 'string') {
    const trimmed = value.replace(/\u001b\[[0-?]*[ -/]*[@-~]/gu, '').trim();
    return trimmed || null;
  }
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value;
  return normalizeRuntimeErrorText(record.details)
    || normalizeRuntimeErrorText(record.rawMessage)
    || normalizeRuntimeErrorText(record.errorMessage)
    || normalizeRuntimeErrorText(record.message)
    || normalizeRuntimeErrorText(record.error)
    || normalizeRuntimeErrorText(record.stderr)
    || normalizeRuntimeErrorText(record.stack)
    || null;
}

function isBackgroundMcpTransportFailure(value) {
  const message = normalizeRuntimeErrorText(value) || '';
  return /\brmcp::transport::worker\b/iu.test(message)
    && /\bUnexpectedServerResponse\s*\(\s*["']?HTTP\s+\d{3}\b/iu.test(message);
}

function isRecoverableToolRouterFailure(value) {
  return /\bcodex_core::tools::router\b/iu.test(normalizeRuntimeErrorText(value) || '');
}

function sessionTurns(session) {
  return Array.isArray(session?.thread?.turns) ? session.thread.turns : [];
}

function latestRuntimeTurn(turns) {
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn?.id || turn?.status) {
      return turn;
    }
  }
  return null;
}

function findActiveTurn(session) {
  const activeTurnId = String(session?.activeTurnId || '').trim();
  const turns = sessionTurns(session);
  if (!activeTurnId) {
    return null;
  }
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn?.id === activeTurnId) {
      return isActiveTurnStatus(turn.status) ? turn : null;
    }
  }
  return { id: activeTurnId, status: 'in_progress' };
}

function isActiveTurnStatus(status) {
  const value = normalizeTurnStatus(status);
  if (!value) {
    return false;
  }
  return !isTerminalTurnStatus(value);
}

function isTerminalTurnStatus(status) {
  return isSuccessTurnStatus(status) || isFailureTurnStatus(status) || isInterruptedTurnStatus(status);
}

function isSuccessTurnStatus(status) {
  return ['completed', 'complete', 'succeeded', 'success', 'finished'].includes(normalizeTurnStatus(status));
}

function isFailureTurnStatus(status) {
  return ['failed', 'error', 'timedout', 'timeout'].includes(normalizeTurnStatus(status));
}

function isInterruptedTurnStatus(status) {
  return ['cancelled', 'canceled', 'interrupted', 'aborted'].includes(normalizeTurnStatus(status));
}

function normalizeTurnStatus(status) {
  return String(status || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

function knownSessionSummary(sessionId) {
  return state.sessions.find((session) => session.id === sessionId)
    || Object.values(state.sessionsByScope)
      .flat()
      .find((session) => session.id === sessionId)
    || (state.currentSession?.id === sessionId ? state.currentSession : null);
}

function removeSession(sessionId, { updateStats = true } = {}) {
  if (!sessionId) {
    return;
  }
  const previous = updateStats ? knownSessionSummary(sessionId) : null;
  if (previous) {
    transitionSessionListStats(previous, null);
  }
  state.sessions = state.sessions.filter((session) => session.id !== sessionId);
  for (const scope of Object.keys(state.sessionsByScope)) {
    state.sessionsByScope[scope] = (state.sessionsByScope[scope] || []).filter((session) => session.id !== sessionId);
  }
  if (state.currentSession?.id === sessionId) {
    state.currentSession = null;
  }
  persistSessionsCache();
}

function transitionSessionListStats(previous, next) {
  SESSION_PAGINATION_API.transitionStatsByScope(state.sessionListStatsByScope, {
    previous,
    next,
    projectScope: sessionProjectScope,
    belongsToScope: (session, scope) => {
      const archived = session?.archived === true;
      if (scope === 'archived') {
        return archived;
      }
      return !archived && (scope !== 'favorites' || isFavoriteSession(session));
    },
  });
}

function optimisticallyUpdateSessionInput(text) {
  const input = String(text || '').trim();
  if (!state.sessionId || !input) {
    return;
  }
  const previous = state.sessions.find((session) => session.id === state.sessionId)
    || state.currentSession
    || { id: state.sessionId, cwd: state.cwd };
  const now = Date.now();
  upsertSession({
    ...previous,
    cwd: previous.cwd || state.cwd,
    projectName: previous.projectName || projectNameFromCwd(previous.cwd || state.cwd),
    preview: previous.preview || input,
    firstUserInput: previous.firstUserInput || input,
    lastUserInput: input,
    lastInputAt: now,
    updatedAt: Math.max(previous.updatedAt || 0, now),
  });
}

function normalizeSessions(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  return items
    .filter((session) => session && typeof session.id === 'string' && session.id)
    .map((session) => {
      const normalized = {
        ...session,
        cwd: typeof session.cwd === 'string' ? session.cwd : '',
        projectName: typeof session.projectName === 'string' ? cwdLeafName(session.projectName) : '',
        title: typeof session.title === 'string' ? session.title : '',
        preview: typeof session.preview === 'string' ? session.preview : '',
        firstUserInput: typeof session.firstUserInput === 'string' ? session.firstUserInput : '',
        lastUserInput: typeof session.lastUserInput === 'string' ? session.lastUserInput : '',
        lastInputAt: typeof session.lastInputAt === 'number' ? session.lastInputAt : null,
        listOrderAt: Number.isFinite(session.listOrderAt) ? session.listOrderAt : null,
        updatedAt: typeof session.updatedAt === 'number' ? session.updatedAt : null,
        activityState: ['running', 'waiting_approval', 'failed', 'stale'].includes(session.activityState)
          ? session.activityState
          : null,
        settings: session.settings && typeof session.settings === 'object' ? session.settings : null,
      };
      delete normalized.thread;
      delete normalized.timeline;
      if (typeof session.projectId === 'string') {
        normalized.projectId = session.projectId;
      }
      if (typeof session.projectDisplayName === 'string') {
        normalized.projectDisplayName = cwdLeafName(session.projectDisplayName);
      }
      if (typeof session.ownerUserId === 'string') {
        normalized.ownerUserId = session.ownerUserId;
      }
      if (typeof session.mode === 'string') {
        normalized.mode = session.mode;
      }
      if (session.readOnly === true) {
        normalized.readOnly = true;
      }
      if (session.archived === true) {
        normalized.archived = true;
      }
      if (typeof session.archivedAt === 'string') {
        normalized.archivedAt = session.archivedAt;
      }
      if (typeof session.archivedByUserId === 'string') {
        normalized.archivedByUserId = session.archivedByUserId;
      }
      if (typeof session.archiveSource === 'string') {
        normalized.archiveSource = session.archiveSource;
      }
      if (Object.prototype.hasOwnProperty.call(session, 'goal')) {
        normalized.goal = session.goal && typeof session.goal === 'object' ? session.goal : null;
      }
      return normalized;
    });
}

function normalizeSessionsForScope(payload, scope) {
  const knownOrders = new Map();
  for (const group of [state.sessions, ...Object.values(state.sessionsByScope), [state.currentSession]]) {
    for (const session of group) if (session && !knownOrders.has(session.id)) knownOrders.set(session.id, session.listOrderAt || 0);
  }
  const sessions = normalizeSessions(payload)
    .map(session => ({ ...session, listOrderAt: Math.max(session.listOrderAt || 0, knownOrders.get(session.id) || 0) || null }))
    .map((session) => scope === 'archived'
      ? { ...session, archived: true, readOnly: true }
      : session)
    .map(applySessionArchiveOverride);
  return sessions.filter((session) => sessionBelongsToScope(session, scope));
}

function restoreSessionsFromCacheForScope(scope, queryKey = SESSION_PAGINATION.queryKey(scope)) {
  const normalizedScope = SESSION_PAGINATION.normalizeScope(scope);
  if (
    state.sessionsByScope[normalizedScope]?.length
    && state.sessionsQueryByScope[normalizedScope] === queryKey
  ) {
    return;
  }
  const cachedState = loadSessionsCacheScopes();
  const cached = cachedState.scopes[normalizedScope] || [];
  if (!cached.length || cachedState.queryKeys[normalizedScope] !== queryKey) {
    return;
  }
  state.sessionsByScope[normalizedScope] = cached;
  state.sessionsQueryByScope[normalizedScope] = queryKey;
  SESSION_PAGINATION.applyStats(normalizedScope, cachedState.stats[normalizedScope]);
  if (normalizedScope === currentSessionScope()) {
    state.sessions = [...cached];
  }
}

function loadSessionsCacheScopes() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SESSIONS_CACHE_KEY) || '{"scopes":{}}');
    const scopes = parsed && typeof parsed === 'object' && parsed.scopes && typeof parsed.scopes === 'object'
      ? parsed.scopes
      : {};
    const read = (scope) => normalizeSessionsForScope({
      items: Array.isArray(scopes[scope]) ? scopes[scope].slice(0, SESSION_PAGINATION_API.MAX_WINDOW_SIZE) : [],
    }, scope);
    const queryKeys = parsed?.queryKeys && typeof parsed.queryKeys === 'object' ? parsed.queryKeys : {};
    return {
      scopes: {
        all: read('all'),
        favorites: read('favorites'),
        archived: read('archived'),
      },
      queryKeys: {
        all: typeof queryKeys.all === 'string' ? queryKeys.all : SESSION_PAGINATION.baseListPath('all'),
        favorites: typeof queryKeys.favorites === 'string' ? queryKeys.favorites : SESSION_PAGINATION.baseListPath('favorites'),
        archived: typeof queryKeys.archived === 'string' ? queryKeys.archived : SESSION_PAGINATION.baseListPath('archived'),
      },
      stats: parsed?.stats && typeof parsed.stats === 'object' ? parsed.stats : {},
    };
  } catch (_error) {
    removeOptionalStoredValue(SESSIONS_CACHE_KEY);
    return {
      scopes: { all: [], favorites: [], archived: [] },
      queryKeys: {
        all: SESSION_PAGINATION.baseListPath('all'),
        favorites: SESSION_PAGINATION.baseListPath('favorites'),
        archived: SESSION_PAGINATION.baseListPath('archived'),
      },
      stats: {},
    };
  }
}

function persistSessionsCache() {
  const scopes = Object.fromEntries(Object.entries(state.sessionsByScope).map(([scope, rows]) => [
    scope, rows.slice(0, SESSION_PAGINATION_API.MAX_WINDOW_SIZE)
      .filter((session) => sessionBelongsToScope(session, scope)).map(serializeSessionSummaryForCache).filter(Boolean),
  ]));
  const queryKeys = { ...state.sessionsQueryByScope };
  const stats = { ...state.sessionListStatsByScope };
  try {
    localStorage.setItem(SESSIONS_CACHE_KEY, JSON.stringify({ scopes, queryKeys, stats, savedAt: Date.now() }));
  } catch (error) {
    console.warn('[codex-web] sessions cache persist failed', error);
  }
}

function serializeSessionSummaryForCache(session) {
  const [normalized] = normalizeSessions({ items: [session] });
  if (!normalized) {
    return null;
  }
  const summary = {
    id: normalized.id,
    cwd: normalized.cwd,
    projectName: normalized.projectName,
    title: normalized.title,
    preview: normalized.preview,
    firstUserInput: normalized.firstUserInput,
    lastUserInput: normalized.lastUserInput,
    lastInputAt: normalized.lastInputAt,
    listOrderAt: normalized.listOrderAt,
    updatedAt: normalized.updatedAt,
    latestTurn: normalized.latestTurn || null,
    settings: normalized.settings,
  };
  for (const key of ['projectId', 'projectDisplayName', 'ownerUserId', 'mode', 'archivedAt', 'archivedByUserId', 'archiveSource', 'readTurnId']) {
    if (Object.prototype.hasOwnProperty.call(normalized, key)) {
      summary[key] = normalized[key];
    }
  }
  if (typeof normalized.canRename === 'boolean') summary.canRename = normalized.canRename;
  if (normalized.readOnly === true) {
    summary.readOnly = true;
  }
  if (normalized.archived === true) {
    summary.archived = true;
  }
  if (typeof normalized.activeTurnId === 'string' && normalized.activeTurnId.trim()) {
    summary.activeTurnId = normalized.activeTurnId.trim();
  }
  if (['running', 'waiting_approval', 'failed', 'stale'].includes(normalized.activityState)) {
    summary.activityState = normalized.activityState;
  }
  if (Object.prototype.hasOwnProperty.call(normalized, 'goal')) {
    summary.goal = normalized.goal;
  }
  return summary;
}

function normalizeProjects(payload) {
  return (Array.isArray(payload?.items) ? payload.items : [])
    .map((project) => {
      const id = typeof project?.id === 'string' ? project.id.trim() : '';
      const cwd = typeof project?.cwd === 'string' ? project.cwd.trim() : '';
      const displayName = typeof project?.displayName === 'string' && project.displayName.trim()
        ? cwdLeafName(project.displayName.trim())
        : cwdLeafName(cwd) || id;
      if (!id || !displayName) {
        return null;
      }
      return {
        ...project,
        id,
        displayName,
        favorite: project?.favorite === true,
      };
    })
    .filter(Boolean);
}

function syncCurrentSessionFromList() {
  if (!state.sessionId) {
    return;
  }
  const session = state.sessions.find((item) => item.id === state.sessionId);
  if (!session) {
    // Lists may be filtered, paginated, or requested before this session existed.
    // Only an explicit navigation or a session-not-found response closes the chat.
    return;
  }
  syncProjectWorkDetailsCapability(session);
  state.currentSession = state.currentSession?.id === session.id
    ? mergeSessionSummary(state.currentSession, session)
    : session;
  state.cwd = session.cwd || '';
  enforceCurrentWorkDetailsAccess();
}

function syncCurrentWorkDetailsAccessFromSessions(sessions) {
  if (!state.sessionId || !state.currentSession) {
    return;
  }
  const session = (Array.isArray(sessions) ? sessions : []).find((item) => item?.id === state.sessionId);
  if (!session || typeof session.canViewWorkDetails !== 'boolean') {
    return;
  }
  syncProjectWorkDetailsCapability(session);
  state.currentSession = {
    ...state.currentSession,
    projectId: session.projectId || state.currentSession.projectId,
    canViewWorkDetails: session.canViewWorkDetails,
    ...(typeof session.canRename === 'boolean' ? { canRename: session.canRename } : {}),
  };
  enforceCurrentWorkDetailsAccess();
}

function upsertSession(session) {
  if (!session?.id) {
    return;
  }
  const [normalizedSession] = normalizeSessions({ items: [session] });
  const normalized = applySessionArchiveOverride(normalizedSession);
  if (!normalized) {
    return;
  }
  syncProjectWorkDetailsCapability(normalized);
  const currentDetail = state.currentSession?.id === session.id ? state.currentSession : null;
  const index = state.sessions.findIndex((item) => item.id === normalized.id);
  const previous = index >= 0 ? state.sessions[index] : currentDetail;
  const next = applySessionArchiveOverride(sessionSummaryOnly(mergeSessionSummary(previous, normalized)));
  const currentScope = currentSessionScope();
  if (sessionBelongsToScope(next, currentScope) && sessionMatchesDirectoryProject(next, currentScope)) {
    SESSION_PAGINATION.upsertRows(currentScope, state.sessions, next, compareSessionsForSelection);
  } else if (index >= 0) {
    state.sessions.splice(index, 1);
  }
  for (const scope of ['all', 'favorites', 'archived']) {
    if (sessionBelongsToScope(next, scope) && sessionMatchesDirectoryProject(next, scope)) {
      upsertSessionInScope(scope, next);
    } else {
      removeSessionFromScope(scope, next.id);
    }
  }
  if (state.sessionId === next.id) {
    state.currentSession = applySessionArchiveOverride(mergeSessionSummary(currentDetail, session));
    if (hasVerifiedSessionHistory()) exposeVerifiedHistoryPage(state.currentSession);
    enforceCurrentWorkDetailsAccess();
  } else if (!canViewWorkDetailsForSession(normalized) && sanitizeCachedWorkDetailsForSession(normalized.id, normalized)) {
    persistTimelineCache();
  }
  persistSessionsCache();
}

function applySessionArchiveOverride(session) {
  if (!session?.id || !state.sessionArchiveOverrides.has(session.id)) {
    return session;
  }
  if (state.sessionArchiveOverrides.get(session.id) === true) {
    return { ...session, archived: true, readOnly: true };
  }
  return { ...session, archived: false };
}

function isSessionArchived(session) {
  if (session?.id && state.sessionArchiveOverrides.has(session.id)) {
    return state.sessionArchiveOverrides.get(session.id) === true;
  }
  return session?.archived === true;
}

function sessionBelongsToScope(session, scope) {
  const query = state.sessionsQueryByScope[scope] || '';
  const queryParams = new URL(query || '/api/sessions', window.location.origin).searchParams;
  const search = queryParams.get('q')?.toLocaleLowerCase();
  const activity = queryParams.get('activity');
  if (search && ![session.title, session.preview, session.firstUserInput, session.lastUserInput, session.cwd, session.projectName].some((value) => String(value || '').toLocaleLowerCase().includes(search))) return false;
  if (activity && session.activityState !== activity) return false;
  const archived = isSessionArchived(session);
  if (scope === 'archived') {
    return archived;
  }
  if (archived) {
    return false;
  }
  return scope !== 'favorites' || isFavoriteSession(session);
}

function currentSessionScope() {
  if (state.sortMode === 'favorites') {
    return 'favorites';
  }
  if (state.sortMode === 'archived') {
    return 'archived';
  }
  return 'all';
}

function sessionMatchesDirectoryProject(session, scope) {
  const path = state.sessionsQueryByScope[scope] || SESSION_PAGINATION.baseListPath(scope);
  const params = new URL(path, window.location.origin).searchParams;
  const projectId = params.get('projectId');
  const cwd = params.get('cwd');
  return (!projectId || projectId === session.projectId) && (!cwd || cwd === session.cwd);
}

function isCurrentSessionScopeLoading() {
  const scope = currentSessionScope();
  return (state.sessionsLoading === true && state.sessionsLoadingScope === scope)
    || (state.sessionsLoadingMore === true && state.sessionsLoadingMoreScope === scope);
}

function upsertSessionInScope(scope, session) {
  const list = state.sessionsByScope[scope] || [];
  const next = sessionSummaryOnly(mergeSessionSummary(list.find((item) => item.id === session.id), session));
  SESSION_PAGINATION.upsertRows(scope, list, next, compareSessionsForSelection);
  state.sessionsByScope[scope] = list;
}

function removeSessionFromScope(scope, sessionId) {
  state.sessionsByScope[scope] = (state.sessionsByScope[scope] || []).filter((session) => session.id !== sessionId);
}

function mergeSessionSummary(previous, next) {
  if (!previous) {
    return next;
  }
  const previousUpdatedAt = previous.updatedAt || 0;
  const nextUpdatedAt = next.updatedAt || 0;
  const previousInputAt = previous.lastInputAt || previousUpdatedAt;
  const nextInputAt = next.lastInputAt || nextUpdatedAt;
  const latestInput = nextInputAt >= previousInputAt ? next : previous;
  const olderInput = latestInput === next ? previous : next;
  return {
    ...previous,
    ...next,
    ...(Object.prototype.hasOwnProperty.call(next, 'activeTurnId') ? { activityState: next.activityState || null } : {}),
    cwd: next.cwd || previous.cwd,
    projectName: next.projectName || previous.projectName,
    title: next.title || previous.title,
    preview: next.preview || previous.preview,
    firstUserInput: next.firstUserInput || previous.firstUserInput,
    lastUserInput: latestInput.lastUserInput || olderInput.lastUserInput,
    lastInputAt: Math.max(previousInputAt, nextInputAt) || null,
    listOrderAt: Math.max(previous.listOrderAt || 0, next.listOrderAt || 0) || null,
    updatedAt: Math.max(previousUpdatedAt, nextUpdatedAt) || null,
  };
}

function sessionSummaryOnly(session) {
  const summary = { ...(session || {}) };
  delete summary.thread;
  delete summary.timeline;
  return summary;
}

function saveCurrentTimeline({ requireDurable = false, reading = true, validatedSession = null } = {}) {
  if (reading) { SESSION_READING.remember(); SESSION_READING.flush(); }
  pruneRetainedWork();
  clearScheduledTimelineSave();
  if (!state.sessionId) {
    return;
  }
  if (state.workDetailsPolicyPendingSessionId === state.sessionId) {
    return;
  }
  const deepHistory = isDeepVerifiedHistory();
  const snapshot = deepHistory ? takeTimelineCacheSnapshot(state.sessionHistoryItems, 0)
    : takeTimelineCacheSnapshot(state.timeline, timelineContentRevision);
  const { timeline } = snapshot;
  const previous = state.timelineCache.get(state.sessionId);
  const timelineCheckpoint = state.currentSession?.timelineCheckpoint || null;
  const contentComplete = state.currentSession?.timelineHasNewer !== true && state.timelineProjectionComplete !== false && snapshot.complete;
  const previousCursor = previous?.timelineCheckpoint?.generation === timelineCheckpoint?.generation ? previous?.streamCursor : null;
  const streamCursor = contentComplete ? streamCursorForCache(previousCursor) : null;
  if (!timeline.length && !state.batches.size && !state.approvals.size && !streamCursor) {
    state.timelineCache.delete(state.sessionId);
    return persistTimelineCacheCheckpoint({ requireDurable });
  }
  const historySnapshot = takeHistoryCacheSnapshot({ history: state.sessionHistoryItems, previous,
    session: state.currentSession, authoritative: hasAuthoritativeSessionHistory(state.currentSession),
    timeline: state.timeline, revision: timelineContentRevision,
    pendingMessages: !deepHistory && snapshot.hasPending ? pendingTimelineMessagesMissingFromHistory : null });
  state.timelineCache.set(state.sessionId, {
    savedAt: Date.now(),
    validatedAt: validatedSession ? Date.now() : previous?.validatedAt || 0,
    sessionUpdatedAt: validatedSession ? sessionRevision(validatedSession) : previous?.sessionUpdatedAt || 0,
    timeline,
    checkpointComplete: contentComplete,
    timelineCheckpoint: timelineCheckpoint && { ...timelineCheckpoint },
    ...historySnapshot,
    batches: takeWorkCacheSnapshot(state.batches, workContentRevision),
    approvals: takeWorkCacheSnapshot(state.approvals, workContentRevision),
    ...(streamCursor ? { streamCursor } : {}),
  });
  const persisted = persistTimelineCacheCheckpoint({ requireDurable });
  if (persisted) for (const entry of globalThis.CodexWebSubmissionDelivery.persistedReceipts(
    detachedSessionSubmissions(), timeline, historySnapshot.history, submissionTimelineItem,
  )) {
    try { removeSubmissionOutboxEntry(entry.id); } catch { /* Keep the durable receipt. */ }
  }
  return persisted;
}

function streamCursorForCache(previousCursor = null) {
  const turnId = String(state.turnId || '').trim();
  const sequence = Number(state.lastTurnEventSequence);
  if (turnId && state.lastTurnEventSequence != null && Number.isFinite(sequence)) {
    return {
      turnId,
      sequence,
      epoch: String(state.lastTurnEventEpoch || '').trim(),
    };
  }
  return normalizeStreamCursor(previousCursor);
}

function normalizeStreamCursor(cursor) {
  const turnId = typeof cursor?.turnId === 'string' ? cursor.turnId.trim() : '';
  const sequence = Number(cursor?.sequence);
  if (!turnId || cursor?.sequence == null || !Number.isFinite(sequence)) {
    return null;
  }
  return {
    turnId,
    sequence,
    epoch: typeof cursor?.epoch === 'string' ? cursor.epoch.trim() : '',
  };
}

function restoreTurnEventCursor(sessionId, turnId, { onlyIfUnset = false } = {}) {
  const normalizedTurnId = String(turnId || '').trim();
  if (!sessionId || !normalizedTurnId) {
    return false;
  }
  if (onlyIfUnset && (state.lastTurnEventSequence != null || state.lastTurnEventEpoch)) {
    return false;
  }
  const checkpoint = state.timelineCache.get(sessionId);
  const cursor = checkpoint?.checkpointComplete === true ? normalizeStreamCursor(checkpoint.streamCursor) : null;
  if (!cursor || cursor.turnId !== normalizedTurnId) {
    return false;
  }
  state.lastTurnEventSequence = cursor.sequence;
  state.lastTurnEventEpoch = cursor.epoch;
  return true;
}

function scheduleCurrentTimelineSave() {
  if (timelinePersistTimer || !state.sessionId) {
    return;
  }
  timelinePersistTimer = setTimeout(() => {
    timelinePersistTimer = null;
    saveCurrentTimeline({ reading: false });
  }, TIMELINE_PERSIST_DEBOUNCE_MS);
}

function clearScheduledTimelineSave() {
  if (!timelinePersistTimer) {
    return;
  }
  clearTimeout(timelinePersistTimer);
  timelinePersistTimer = null;
}

function flushScheduledTimelineSave() {
  if (!timelinePersistTimer) {
    return;
  }
  clearScheduledTimelineSave();
  saveCurrentTimeline();
}

function restoreTimelineForSession(session, options = {}) {
  resetSessionHistoryWindow();
  // Keep a deep cached window visible offline until a latest request succeeds.
  syncTerminalTurnIdsFromSession(session);
  const fullHistory = fullHydratedTimelineFromSession(session);
  if (options.fullHistory) {
    state.timeline = fullHistory.map((item) => ({ ...item }));
    setSessionHistoryWindow(fullHistory, 0);
    state.batches = new Map();
    state.approvals = new Map();
    enforceCurrentWorkDetailsAccess();
    return;
  }
  const cached = state.timelineCache.get(session.id);
  if (cached) {
    if (!Array.isArray(session.timeline)) Object.assign(session, restoredHistoryFields(cached));
    state.batches = new Map(cached.batches);
    state.approvals = new Map(cached.approvals);
    // Restored output is a cache snapshot, not a live stream in this page.
    state.timelineProjectionComplete = cached.checkpointComplete !== false;
    if (cached.timelineCheckpoint) session.timelineCheckpoint = { ...cached.timelineCheckpoint };
    state.timeline = cached.timeline.map((item) => ({ ...item, ...(item.role === 'assistant' ? { source: 'cache', streaming: false } : {}) }));
    const cachedHistory = Array.isArray(cached.history) ? cached.history : [];
    const historyItems = cachedHistory.length
      ? cachedHistory
      : hasAuthoritativeSessionHistory(session)
        ? fullHistory
        : [];
    if (historyItems.length) {
      const currentStart = visibleStartIndexForTimeline(historyItems, cached.timeline);
      setSessionHistoryWindow(historyItems, currentStart);
    }
    enforceCurrentWorkDetailsAccess();
    state.timeline = restoreLatestSubmissionRows(state.timeline);
    return;
  }
  state.timeline = selectVisibleHydratedTimelineItems(fullHistory);
  setSessionHistoryWindow(fullHistory, visibleHydratedStartIndex(fullHistory));
  state.batches = new Map();
  state.approvals = new Map();
  enforceCurrentWorkDetailsAccess();
  state.timeline = restoreLatestSubmissionRows(state.timeline);
}

function hasAuthoritativeSessionHistory(session) {
  return Object.prototype.hasOwnProperty.call(session || {}, 'timeline') && session?.timelineComplete !== false
    || Array.isArray(session?.thread?.turns);
}

function canUseFreshSessionDetailCache(session, cached = state.timelineCache.get(session?.id)) {
  if (!session?.id
    || state.workDetailsPolicyPendingSessionId === session.id
    || !cached?.timeline?.length
    || !cached?.history?.length
    || cached?.historyComplete !== true
    || cached?.hasNewer === true
    || isReadOnlySession(session)) {
    return false;
  }
  if (sessionActivityStateFromSummary(session) || findActiveTurn(session)) {
    return false;
  }
  if (cached.timeline.some((item) => item?.kind === 'message' && (
    item?.meta === 'pending'
    || (item?.role === 'assistant' && ['analysis', 'commentary', 'streaming'].includes(item?.meta))
  ))) {
    return false;
  }
  const approvals = cached.approvals instanceof Map ? cached.approvals : new Map();
  if ([...approvals.values()].some((approval) => approval?.resolved === false)) {
    return false;
  }
  const validatedAt = Number(cached.validatedAt) || 0;
  if (!validatedAt || Date.now() - validatedAt > SESSION_DETAIL_CACHE_FRESH_MS) {
    return false;
  }
  return sessionRevision(session) <= (Number(cached.sessionUpdatedAt) || 0);
}

function sessionRevision(session) {
  return Math.max(Number(session?.updatedAt) || 0, Number(session?.lastInputAt) || 0);
}

function markTimelineCacheValidated(session) {
  if (!session?.id || state.workDetailsPolicyPendingSessionId === session.id) {
    return;
  }
  const cached = state.timelineCache.get(session.id);
  if (!cached?.timeline?.length) {
    return;
  }
  state.timelineCache.set(session.id, {
    ...cached,
    validatedAt: Date.now(),
    sessionUpdatedAt: sessionRevision(session),
  });
  persistTimelineCache();
}

function loadTimelineCache() {
  const cache = new Map();
  try {
    const parsed = JSON.parse(localStorage.getItem(TIMELINE_CACHE_KEY) || '{"entries":[]}');
    const entries = Array.isArray(parsed?.entries)
      ? parsed.entries
      : Array.isArray(parsed)
        ? parsed
        : [];
    entries.sort((left, right) => timelineCacheSavedAt(right) - timelineCacheSavedAt(left));
    for (const entry of entries) {
      if (cache.has(entry?.sessionId)) continue;
      const result = deserializeTimelineCacheEntry(entry);
      if (result) cache.set(result.sessionId, result.value);
      if (cache.size >= MAX_TIMELINE_CACHE_SESSIONS) break;
    }
    if (parsed?.version !== TIMELINE_CACHE_VERSION && cache.size) {
      localStorage.setItem(TIMELINE_CACHE_KEY, serializeTimelineCache(cache, TIMELINE_CACHE_VERSION));
    }
  } catch (_error) {
    removeOptionalStoredValue(TIMELINE_CACHE_KEY);
  }
  return cache;
}

function timelineCacheSavedAt(value) {
  return typeof value?.savedAt === 'number' ? value.savedAt : 0;
}

function persistTimelineCache() {
  return persistTimelineCacheCheckpoint();
}

function persistTimelineCacheCheckpoint({ requireDurable = false } = {}) {
  const cache = state.timelineCache;
  const entries = [...cache]
    .filter(([id, value]) => id && value)
    .sort(([, left], [, right]) => timelineCacheSavedAt(right) - timelineCacheSavedAt(left))
    .slice(0, MAX_TIMELINE_CACHE_SESSIONS);
  cache.clear();
  for (const [id, value] of entries) cache.set(id, value);
  try {
    localStorage.setItem(TIMELINE_CACHE_KEY, serializeTimelineCache(cache, TIMELINE_CACHE_VERSION));
  } catch (error) {
    console.warn('[codex-web] timeline cache persist failed', error);
    if (requireDurable) throw error;
    return false;
  }
  return true;
}

function loadQueuedMessages() {
  const queue = new Map();
  try {
    const parsed = JSON.parse(localStorage.getItem(QUEUED_MESSAGES_KEY) || '{"sessions":[]}');
    const sessions = Array.isArray(parsed?.sessions)
      ? parsed.sessions
      : [];
    for (const session of sessions) {
      const sessionId = typeof session?.sessionId === 'string' ? session.sessionId : '';
      const messages = Array.isArray(session?.messages)
        ? session.messages
          .map((message) => normalizeQueuedMessage(message))
          .filter(Boolean)
          .slice(0, 20)
        : [];
      if (sessionId && messages.length) {
        queue.set(sessionId, messages);
      }
    }
  } catch (_error) {
    removeOptionalStoredValue(QUEUED_MESSAGES_KEY);
  }
  return queue;
}

function persistQueuedMessages() {
  const sessions = [...state.queuedMessages.entries()]
    .map(([sessionId, messages]) => ({
      sessionId,
      messages: (Array.isArray(messages) ? messages : []).map((message) => normalizeQueuedMessage(message)).filter(Boolean).slice(0, 20),
    }))
    .filter((entry) => entry.sessionId && entry.messages.length)
    .slice(-50);
  try {
    localStorage.setItem(QUEUED_MESSAGES_KEY, JSON.stringify({ sessions }));
    return true;
  } catch (error) {
    console.warn('[codex-web] queued messages persist failed', error);
    return false;
  }
}

function normalizeQueuedMessage(message) {
  const text = typeof message?.text === 'string' ? message.text.trim() : '';
  if (!text) {
    return null;
  }
  const id = typeof message?.id === 'string' && message.id
    ? message.id
    : `queued_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const createdAt = typeof message?.createdAt === 'string' && message.createdAt
    ? message.createdAt
    : new Date().toISOString();
  return {
    id,
    text,
    createdAt,
  };
}

function loadSubmissionOutbox() {
  const outbox = new Map();
  const legacyEntries = [];
  try {
    const parsed = JSON.parse(localStorage.getItem(SUBMISSION_OUTBOX_KEY) || '{"entries":[]}');
    const entries = Array.isArray(parsed?.entries) ? parsed.entries : [];
    for (const candidate of entries) {
      const entry = normalizeSubmissionOutboxEntry(candidate, { restore: true });
      if (entry) {
        legacyEntries.push(entry);
      }
    }
  } catch (error) {
    console.warn('[codex-web] legacy submission outbox read failed', error);
  }
  for (const key of submissionOutboxStorageKeys()) {
    const entry = readStoredSubmissionOutboxEntry(readOptionalStoredValue(key), { restore: true });
    if (!entry) {
      continue;
    }
    const current = outbox.get(entry.id);
    if (!current || entry.updatedAt >= current.updatedAt) {
      outbox.set(entry.id, entry);
    }
    try {
      persistSubmissionOutboxEntry(entry);
    } catch (error) {
      console.warn('[codex-web] submission outbox recovery persist failed', error);
    }
  }
  let migrated = true;
  for (const entry of legacyEntries) {
    const current = outbox.get(entry.id);
    if (!current || entry.updatedAt >= current.updatedAt) {
      outbox.set(entry.id, entry);
    }
    try {
      persistSubmissionOutboxEntry(outbox.get(entry.id));
    } catch (error) {
      migrated = false;
      console.warn('[codex-web] submission outbox migration failed', error);
    }
  }
  if (legacyEntries.length && migrated) {
    try {
      localStorage.removeItem(SUBMISSION_OUTBOX_KEY);
    } catch (error) {
      console.warn('[codex-web] legacy submission outbox cleanup failed', error);
    }
  }
  return outbox;
}

function submissionOutboxStorageKeys() {
  const keys = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (typeof key === 'string' && key.startsWith(SUBMISSION_OUTBOX_ENTRY_PREFIX)) keys.push(key);
    }
  } catch (error) {
    console.warn('[codex-web] submission outbox index read failed', error);
  }
  return keys;
}

function submissionOutboxEntryStorageKey(submissionId) {
  return `${SUBMISSION_OUTBOX_ENTRY_PREFIX}${encodeURIComponent(submissionId)}`;
}

function persistSubmissionOutboxEntry(entry) {
  localStorage.setItem(submissionOutboxEntryStorageKey(entry.id), JSON.stringify({
    version: SUBMISSION_OUTBOX_VERSION,
    entry,
  }));
}

function readStoredSubmissionOutboxEntry(value, { restore = false } = {}) {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value);
    return normalizeSubmissionOutboxEntry(parsed?.entry || parsed, { restore });
  } catch (_error) {
    return null;
  }
}

function onSubmissionStorageChange(event) {
  const key = String(event?.key || '');
  if (!key.startsWith(SUBMISSION_OUTBOX_ENTRY_PREFIX)) {
    return;
  }
  const encodedId = key.slice(SUBMISSION_OUTBOX_ENTRY_PREFIX.length);
  let submissionId = '';
  try {
    submissionId = decodeURIComponent(encodedId);
  } catch (_error) {
    return;
  }
  let changedEntry = null;
  if (!event.newValue) {
    state.submissionOutbox.delete(submissionId);
  } else {
    const entry = readStoredSubmissionOutboxEntry(event.newValue);
    if (!entry || entry.id !== submissionId) {
      return;
    }
    state.submissionOutbox.set(entry.id, entry);
    changedEntry = entry;
  }
  submissionDeliveryRevision++;
  scheduleSubmissionRetry();
  if (state.authSession) {
    render();
  }
  if (
    changedEntry
    && submissionBelongsToCurrentOwner(changedEntry)
    && changedEntry.status !== 'sending'
    && changedEntry.retryable !== false
    && changedEntry.nextAttemptAt <= Date.now()
    && navigator.onLine !== false
  ) {
    void drainSubmissionOutbox();
  }
}

function normalizeSubmissionOutboxEntry(entry, { restore = false } = {}) {
  if (!entry || typeof entry !== 'object') {
    return null;
  }
  const id = String(entry.id || '').trim();
  const text = String(entry.text || '').trim();
  const ownerKey = String(entry.ownerKey || '').trim();
  if (!id || !text || !ownerKey) {
    return null;
  }
  const rawStatus = String(entry.status || '').trim();
  const acceptedReceipt = entry.acceptedReceipt?.status === 'submitted' && entry.acceptedReceipt?.sessionId
    ? sanitizeCacheValue(entry.acceptedReceipt) : null;
  const status = restore && (rawStatus === 'sending' || rawStatus === 'failed' && entry.outcomeKnown !== true)
    ? 'outcome_unknown'
    : acceptedReceipt && rawStatus === 'submitted' || ['pending', 'sending', 'failed', 'outcome_unknown'].includes(rawStatus)
      ? rawStatus
      : 'pending';
  const createdAt = Number(entry.createdAt) || Date.now();
  const updatedAt = Number(entry.updatedAt) || createdAt;
  const settings = entry.settings && typeof entry.settings === 'object' && !Array.isArray(entry.settings)
    ? sanitizeCacheValue(entry.settings)
    : {};
  const attachments = (Array.isArray(entry.attachments) ? entry.attachments : [])
    .map(normalizeSubmissionAttachment)
    .filter(Boolean)
    .slice(0, 20);
  return {
    id,
    ownerKey,
    text,
    status,
    sessionId: String(entry.sessionId || '').trim(),
    resolvedSessionId: String(entry.resolvedSessionId || '').trim(),
    outcomeKnown: entry.outcomeKnown === true,
    ...(acceptedReceipt ? { acceptedReceipt } : {}),
    ...(entry.detachedHistory === true ? { detachedHistory: true } : {}),
    manualRetryRequired: entry.manualRetryRequired === true,
    projectId: String(entry.projectId || '').trim(),
    cwd: String(entry.cwd || '').trim(),
    settings,
    attachments,
    createdAt,
    listOrderAt: Number.isFinite(entry.listOrderAt) ? entry.listOrderAt : createdAt,
    updatedAt,
    attempts: Math.max(0, Number(entry.attempts) || 0),
    confirmationAttempts: Math.max(0, Number(entry.confirmationAttempts) || 0),
    nextAttemptAt: Math.max(0, Number(entry.nextAttemptAt) || 0),
    error: String(entry.error || '').slice(0, 1000),
    retryable: status !== 'submitted' && (status === 'outcome_unknown' || entry.retryable !== false),
    queuedMessageId: String(entry.queuedMessageId || '').trim(),
  };
}

function normalizeSubmissionAttachment(attachment) {
  if (!attachment || typeof attachment !== 'object') {
    return null;
  }
  const id = String(attachment.id || '').trim();
  if (!id) {
    return null;
  }
  return {
    id,
    kind: attachment.kind === 'image' ? 'image' : 'file',
    fileName: String(attachment.fileName || 'upload').slice(0, 500),
    mimeType: typeof attachment.mimeType === 'string' ? attachment.mimeType.slice(0, 200) : null,
    ...(Number.isFinite(attachment.sizeBytes) ? { sizeBytes: Number(attachment.sizeBytes) } : {}),
    storage: attachment.storage === 'state' ? 'state' : 'project',
    localPath: String(attachment.localPath || '').slice(0, 4000),
    ...(typeof attachment.displayPath === 'string' ? { displayPath: attachment.displayPath.slice(0, 4000) } : {}),
  };
}

function createSubmissionId() {
  const generated = globalThis.crypto?.randomUUID?.();
  return generated || `submission_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

function currentSubmissionOwnerKey() {
  const principal = state.authSession?.principal;
  if (principal?.mode === 'multi') {
    const userId = String(principal.userId || '').trim();
    return userId ? `multi:${userId}` : '';
  }
  return state.authSession ? 'single' : '';
}

function submissionBelongsToCurrentOwner(entry) {
  const ownerKey = currentSubmissionOwnerKey();
  return Boolean(ownerKey && entry?.ownerKey === ownerKey);
}

function ownedSubmissionEntries() {
  return [...state.submissionOutbox.values()].filter(submissionBelongsToCurrentOwner);
}

function detachedSessionSubmissions() {
  if (!state.submissionOutbox.size || isCachedAuthPrincipalPending() || isShareContext() || isReadOnlySession(state.currentSession)) return [];
  return globalThis.CodexWebSubmissionDelivery.detachedEntries(state.submissionOutbox.values(), state.sessionId, submissionBelongsToCurrentOwner);
}

function restoreLatestSubmissionRows(rows, authority) {
  return state.currentSession?.timelineHasNewer ? rows : globalThis.CodexWebSubmissionDelivery.restoreDetachedRows(rows, authority,
    detachedSessionSubmissions(), submissionTimelineItem);
}

function pendingSubmissionEntries() {
  return ownedSubmissionEntries().filter(entry => entry.status !== 'submitted')
    .sort((left, right) => left.createdAt - right.createdAt);
}

function discardSupersededFailedSubmissions(sessions) {
  const sessionsById = new Map((Array.isArray(sessions) ? sessions : [])
    .filter((session) => session?.id)
    .map((session) => [session.id, session]));
  for (const entry of pendingSubmissionEntries()) {
    const session = sessionsById.get(entry.sessionId);
    const acceptedInputAt = Number(session?.lastInputAt || 0);
    if (
      entry.status !== 'failed'
      || !acceptedInputAt
      || acceptedInputAt <= Number(entry.updatedAt || 0)
    ) {
      continue;
    }
    try {
      removeSubmissionOutboxEntry(entry.id);
    } catch (_error) {
      continue;
    }
    if (state.sessionId === entry.sessionId) {
      state.timeline = state.timeline.filter((item) => item?.submissionId !== entry.id);
      state.sessionHistoryItems = state.sessionHistoryItems.filter((item) => item?.submissionId !== entry.id);
    }
    removeSubmissionFromTimelineCache(entry.sessionId, entry.id);
  }
}

function upsertSubmissionOutboxEntry(entry) {
  const normalized = normalizeSubmissionOutboxEntry(entry);
  if (!normalized) {
    throw new Error('Could not save this message for delivery.');
  }
  try {
    persistSubmissionOutboxEntry(normalized);
  } catch (error) {
    console.warn('[codex-web] submission outbox persist failed', error);
    throw error;
  }
  state.submissionOutbox.set(normalized.id, normalized);
  submissionDeliveryRevision++;
  return normalized;
}

function removeSubmissionOutboxEntry(submissionId) {
  if (!submissionId || !state.submissionOutbox.has(submissionId)) {
    return false;
  }
  try {
    localStorage.removeItem(submissionOutboxEntryStorageKey(submissionId));
  } catch (error) {
    console.warn('[codex-web] submission outbox removal failed', error);
    throw error;
  }
  state.submissionOutbox.delete(submissionId);
  submissionDeliveryRevision++;
  return true;
}

function drainSubmissionOutbox({ force = false } = {}) {
  if (submissionDrainPromise) {
    return submissionDrainPromise.then(() => drainSubmissionOutbox({ force }));
  }
  submissionDrainPromise = drainSubmissionOutboxOnce({ force }).finally(() => {
    submissionDrainPromise = null;
  });
  return submissionDrainPromise;
}

async function drainSubmissionOutboxOnce({ force = false } = {}) {
  if (!state.authSession || isCachedAuthPrincipalPending() || AUTH_RECOVERY.needsRecovery() || isShareContext() || navigator.onLine === false) {
    return false;
  }
  let attempted = false;
  for (const entry of pendingSubmissionEntries()) {
    if (entry.status === 'sending' || entry.retryable === false) {
      continue;
    }
    if (submissionFailureIsVisible(entry)) {
      continue;
    }
    if (!force && entry.nextAttemptAt > Date.now()) {
      continue;
    }
    attempted = true;
    await deliverSubmission(entry.id, {
      interactive: state.activeSubmissionId === entry.id || state.sessionId === entry.sessionId,
      force,
    });
  }
  scheduleSubmissionRetry();
  return attempted;
}

function scheduleSubmissionRetry() {
  if (submissionRetryTimer) {
    clearTimeout(submissionRetryTimer);
    submissionRetryTimer = null;
  }
  if (!state.authSession || isCachedAuthPrincipalPending() || AUTH_RECOVERY.needsRecovery() || navigator.onLine === false) {
    return;
  }
  const nextAttemptAt = pendingSubmissionEntries()
    .filter((entry) => entry.status !== 'sending' && entry.retryable !== false && entry.nextAttemptAt > 0)
    .reduce((earliest, entry) => earliest === 0 ? entry.nextAttemptAt : Math.min(earliest, entry.nextAttemptAt), 0);
  if (!nextAttemptAt) {
    return;
  }
  submissionRetryTimer = setTimeout(() => {
    submissionRetryTimer = null;
    void drainSubmissionOutbox();
  }, Math.max(0, nextAttemptAt - Date.now()));
  submissionRetryTimer?.unref?.();
}

async function retrySubmission(submissionId) {
  const current = state.submissionOutbox.get(submissionId);
  if (!current || !submissionBelongsToCurrentOwner(current) || ['sending', 'submitted'].includes(current.status)) {
    return null;
  }
  if (current.status === 'outcome_unknown') return deliverSubmission(submissionId, { interactive: true, force: true });
  upsertSubmissionOutboxEntry({
    ...current,
    status: 'pending',
    manualRetryRequired: false,
    error: '',
    retryable: true,
    nextAttemptAt: 0,
    updatedAt: Date.now(),
  });
  return deliverSubmission(submissionId, { interactive: true, force: true });
}

function cancelSubmission(submissionId) {
  const current = state.submissionOutbox.get(submissionId);
  if (!current || !submissionBelongsToCurrentOwner(current) || ['sending', 'outcome_unknown', 'submitted'].includes(current.status)) {
    return false;
  }
  removeSubmissionOutboxEntry(submissionId);
  if (current.queuedMessageId && current.sessionId) {
    removeQueuedMessage(current.sessionId, current.queuedMessageId);
  }
  if (state.sessionId === current.sessionId || (!current.sessionId && state.activeSubmissionId === submissionId)) {
    state.timeline = state.timeline.filter((item) => item?.submissionId !== submissionId);
    state.sessionHistoryItems = state.sessionHistoryItems.filter((item) => item?.submissionId !== submissionId);
  } else if (current.sessionId) {
    removeSubmissionFromTimelineCache(current.sessionId, submissionId);
  }
  if (state.activeSubmissionId === submissionId) {
    state.activeSubmissionId = '';
    state.draftSessionActive = true;
    state.status = 'Ready';
    state.statusTone = 'success';
    state.error = '';
  }
  if (state.sessionId && state.sessionId === current.sessionId) {
    saveCurrentTimeline();
  }
  render();
  return true;
}

function removeSubmissionFromTimelineCache(sessionId, submissionId) {
  const cached = state.timelineCache.get(sessionId);
  if (!cached) {
    return false;
  }
  const withoutSubmission = (items) => (Array.isArray(items) ? items : [])
    .filter((item) => item?.submissionId !== submissionId);
  const timeline = withoutSubmission(cached.timeline);
  const history = withoutSubmission(cached.history);
  if (timeline.length === cached.timeline?.length && history.length === cached.history?.length) {
    return false;
  }
  state.timelineCache.set(sessionId, {
    ...cached,
    timeline,
    history,
  });
  persistTimelineCache();
  return true;
}

function hydrateTimelineFromSession(session) {
  return selectVisibleHydratedTimelineItems(fullHydratedTimelineFromSession(session));
}

function selectVisibleHydratedTimelineItems(items) {
  return items.slice(visibleHydratedStartIndex(items));
}

function visibleHydratedStartIndex(items) {
  const completeExchangeStarts = findCompleteExchangeStarts(items);
  const startIndex = completeExchangeStarts.length < MIN_HYDRATED_COMPLETE_EXCHANGES
    ? 0
    : completeExchangeStarts[completeExchangeStarts.length - MIN_HYDRATED_COMPLETE_EXCHANGES];
  return includeAdjacentSystemTimelineItems(items, startIndex);
}

function includeAdjacentSystemTimelineItems(items, startIndex) {
  let index = Math.max(0, Number.isFinite(startIndex) ? Math.floor(startIndex) : 0);
  while (index > 0 && isStandaloneSystemTimelineItem(items[index - 1])) {
    index -= 1;
  }
  return index;
}

function isStandaloneSystemTimelineItem(item) {
  return item?.kind === 'message' && item?.role === 'system';
}

function setSessionHistoryWindow(items, startIndex) {
  state.sessionHistoryItems = (Array.isArray(items) ? items : []).map((item) => ({ ...item }));
  state.sessionHistoryStartIndex = Math.max(0, Math.min(
    Number.isFinite(startIndex) ? Math.floor(startIndex) : 0,
    state.sessionHistoryItems.length,
  ));
}

function sessionHistoryOwner() {
  if (!state.sessionId || !state.authSession || shouldDeferWorkDetailsPolicy(state.currentSession) || isShareContext()) return '';
  return `${authRequestGeneration}:${state.sessionId}:${isAdminObservedSession()}:${shouldRestrictCurrentTurnEvents()}`;
}

function hasVerifiedSessionHistory() {
  return sessionHistoryPoolOwner && sessionHistoryPoolOwner === sessionHistoryOwner();
}

function isDeepVerifiedHistory() {
  return hasVerifiedSessionHistory() && SESSION_HISTORY_POOL.snapshot().nextAfter != null;
}

function clearSessionHistoryPool() {
  sessionHistoryPoolOwner = '';
  SESSION_HISTORY_POOL.reset();
}

function canonicalHistoryPage(page) {
  return page?.generation && Array.isArray(page.items) && [page.nextBefore, page.nextAfter].every(cursor => cursor == null || String(cursor).startsWith('tl1.'))
    && page.items.every(item => item?.timeline?.id && item.timeline.generation === page.generation);
}

function normalizedHistoryPage(payload) {
  return { items: payload.items, nextBefore: payload.nextBefore ?? null,
    nextAfter: payload.hasNewer === true ? payload.nextAfter ?? null : null,
    generation: payload.timelineCheckpoint?.generation ?? payload.session?.timelineCheckpoint?.generation ?? null,
    anchorFound: payload.anchorFound, resetRequired: payload.resetRequired };
}

function normalizeVerifiedHistoryItems(items, session) {
  const normalized = normalizeSessionTimeline(items);
  return shouldRestrictCurrentTurnEvents() ? sanitizeRestrictedTimelineEntries(normalized, session, true) : normalized;
}

function matchesHistoryAnchor(item, anchor) {
  return item.id === anchor.id || item.clientMessageId === anchor.id || item.timeline?.id === anchor.id || item.timeline?.aliases?.includes(anchor.id);
}

function exposeVerifiedHistoryPage(session) {
  const { items, nextBefore, nextAfter } = SESSION_HISTORY_POOL.snapshot();
  Object.assign(session, { timeline: items, timelineComplete: nextBefore == null,
    timelineHasNewer: nextAfter != null, timelineNextBefore: nextBefore, timelineNextAfter: nextAfter, timelineHistoryTrimmed: false });
  state.sessionHistoryItems = items;
}

function publishVerifiedHistory(session, start = 0, readCheckpoint = session.timelineCheckpoint || null) {
  const previous = state.timeline;
  const live = previous.filter(item => {
    if (!item) return false;
    const incomplete = item.streaming === true || ['started', 'delta'].includes(item.lifecycle);
    return incomplete || !authoritativeHistoryRows.has(item) && (item.source === 'stream' || item.meta === 'pending'
      || item.kind === 'approval' || isPersistentTimelineFailure(item));
  });
  exposeVerifiedHistoryPage(session);
  const { items, nextAfter } = SESSION_HISTORY_POOL.snapshot();
  for (const item of items) authoritativeHistoryRows.add(item);
  state.sessionHistoryStartIndex = Math.min(start, items.length);
  if (nextAfter != null) {
    state.timeline = live;
    state.timelineProjectionComplete = false;
    return;
  }
  const authority = TIMELINE_SYNC.reconcileMessages(live, items.slice(start), readCheckpoint);
  const pending = pendingTimelineMessagesMissingFromHistory(items, restoreLatestSubmissionRows(live, authority), { authoritative: true });
  const prior = previous.filter(item => !authoritativeHistoryRows.has(item) || !isPersistentTimelineFailure(item));
  const next = dedupeTimelineProjectionEntries(mergeAuthoritativeTimelineAuxiliaryEntries([...authority, ...pending], prior, true), { shareRecords: true });
  if (!sameTimelineItems(previous, next)) state.timeline = next;
  state.timelineProjectionComplete = true;
}

function installVerifiedHistoryPage(session, page, { initial = false, fullHistory = false, latest = false, snapshot = null, readCheckpoint = session.timelineCheckpoint } = {}) {
  const owner = sessionHistoryOwner();
  const retained = hasVerifiedSessionHistory();
  if (!owner || (!retained && !canonicalHistoryPage(page))) return false;
  const anchors = !latest && !snapshot?.shouldFollowLatest ? snapshot?.anchors || [] : [];
  const missesAnchor = anchors.length && !anchors.some(anchor => page?.items.some(item => matchesHistoryAnchor(item, anchor)));
  if (!canonicalHistoryPage(page) || page.anchorFound === false || page.resetRequired || missesAnchor
    || !initial && !latest && isDeepVerifiedHistory() && !snapshot?.shouldFollowLatest && !anchors.length) {
    if (!retained) return false;
    exposeVerifiedHistoryPage(session);
    if (page?.anchorFound === false || page?.resetRequired) state.sessionHistoryError = HISTORY_ANCHOR_UNAVAILABLE;
    else if (latest) state.sessionHistoryError ||= 'History could not be loaded. Retry to recover your messages.';
    return true;
  }
  let items = normalizeVerifiedHistoryItems(page.items, session);
  if (retained && SESSION_HISTORY_POOL.snapshot().generation === page.generation) {
    const current = new Map(SESSION_HISTORY_POOL.snapshot().items.map(item => [item.id, item]));
    items = items.map(item => {
      const previous = current.get(item.id);
      return previous && sameHydratedTimelineMessage(previous, item) ? previous : item;
    });
  }
  if (!SESSION_HISTORY_POOL.replace({ ...page, items })) return false;
  sessionHistoryPoolOwner = owner;
  const start = !fullHistory && (initial || latest || snapshot?.shouldFollowLatest) ? visibleHydratedStartIndex(items) : 0;
  publishVerifiedHistory(session, start, readCheckpoint);
  return true;
}

function visibleStartIndexForTimeline(historyItems, timelineItems) {
  const index = matchingTimelineSuffix(historyItems, timelineItems,
    (left, right) => left.role === right.role && (left.text || '') === (right.text || ''));
  return index >= 0 ? index : visibleHydratedStartIndex(historyItems);
}

function hasMoreSessionHistory(total = displayTimelineIndex().length) {
  return Math.min(total, state.timelineWindowEnd ?? total) > TIMELINE_DOM_WINDOW
    || state.sessionHistoryStartIndex > 0
    || hasEarlierHistoryPage();
}

function hasEarlierHistoryPage() {
  return state.currentSession?.timelineComplete === false
    && (state.currentSession.timelineNextBefore != null || state.currentSession.timelineHistoryTrimmed === true);
}

function syncTimelineHistoryBoundary() {
  const timeline = document.querySelector('#timeline');
  const marker = timeline?.querySelector?.('.timeline-history-end');
  if (!marker || !timeline.clientHeight) return;
  // The boundary itself must not turn a short conversation into a scrollable one.
  const markerSpace = marker.hidden ? 0
    : marker.getBoundingClientRect().height + (parseFloat(getComputedStyle(timeline).rowGap) || 0);
  const hidden = timeline.scrollHeight - markerSpace <= timeline.clientHeight + 1;
  if (marker.hidden === hidden) return;
  const snapshot = captureTimelineViewport();
  marker.hidden = hidden;
  restoreTimelineViewport(snapshot);
}

function syncReadingControls() {
  syncTimelineHistoryBoundary();
  if (markVisibleSessionResultRead()) refreshVisibleSessionCards();
  const button = document.querySelector('#timeline-jump-latest');
  if (button) button.hidden = state.timelineShouldFollowLatest && state.timelineWindowEnd == null && state.currentSession?.timelineHasNewer !== true;
}

function showMoreSessionHistory() {
  if ((!isDesktopWorkspaceView() && state.view !== 'chat' && !isAdminObservedSession()) || !state.sessionId) {
    return false;
  }
  const count = displayTimelineIndex().length;
  const visibleEnd = Math.min(count, state.timelineWindowEnd ?? count);
  if (visibleEnd > TIMELINE_DOM_WINDOW) { moveTimelineWindow(-1); return true; }
  let historyItems = state.sessionHistoryItems;
  if (!historyItems.length && state.currentSession) {
    historyItems = fullHydratedTimelineFromSession(state.currentSession);
    setSessionHistoryWindow(historyItems, visibleStartIndexForTimeline(historyItems, state.timeline));
  }
  if (!state.sessionHistoryItems.length || state.sessionHistoryStartIndex <= 0) {
    if (hasEarlierHistoryPage()) {
      return loadOlderSessionTimelinePage();
    }
    return false;
  }
  const previousStarts = findCompleteExchangeStarts(state.sessionHistoryItems)
    .filter((index) => index < state.sessionHistoryStartIndex);
  const nextStart = previousStarts.length
    ? previousStarts[previousStarts.length - 1]
    : 0;
  if (nextStart === state.sessionHistoryStartIndex) {
    return false;
  }
  const historyAnchor = captureTimelineViewport();
  state.timelineShouldFollowLatest = false;
  state.sessionHistoryStartIndex = nextStart;
  if (hasVerifiedSessionHistory()) publishVerifiedHistory(state.currentSession, nextStart);
  else {
    state.timeline = state.sessionHistoryItems.slice(nextStart).map((item) => ({ ...item }));
    state.batches = new Map();
    state.approvals = new Map();
  }
  revealPrependedHistory(historyAnchor);
  saveCurrentTimeline();
  render();
  restoreTimelineViewport(historyAnchor);
  return true;
}

function revealPrependedHistory(anchor) {
  if (!anchor) return;
  const items = displayTimelineIndex();
  const anchors = anchor.id ? [anchor] : anchor.anchors || [];
  const index = items.findIndex(item => anchors.some(candidate => matchesHistoryAnchor(item, candidate)));
  if (items.length > TIMELINE_DOM_WINDOW && index >= 0) state.timelineWindowEnd = Math.min(items.length, Math.max(TIMELINE_DOM_WINDOW, index + 20));
}

function finishTimelinePage(viewport) {
  state.sessionHistoryRetryDirection = null;
  state.sessionHistoryError = '';
  saveCurrentTimeline();
  render();
  restoreTimelineViewport(viewport);
  return true;
}

function loadOlderSessionTimelinePage(direction = 'before') {
  const key = direction === 'after' ? 'timelineNextAfter' : 'timelineNextBefore';
  const sessionId = state.sessionId;
  const cursor = state.currentSession?.[key];
  // v3 snapshots retain message rows, but an original page cursor may precede
  // the first cached row. Restore a contiguous server page before paging.
  const anchorCache = !hasVerifiedSessionHistory() && (state.currentSession?.timelineHistoryTrimmed === true || String(cursor).startsWith('tl1.'));
  if (!sessionId || cursor == null && (!anchorCache || direction === 'after' && !state.currentSession?.timelineHasNewer)) {
    return Promise.resolve(false);
  }
  const before = String(cursor ?? '');
  if (sessionTimelinePageRequest) {
    if (sessionTimelinePageRequest.sessionId === sessionId && sessionTimelinePageRequest.before === before && sessionTimelinePageRequest.direction === direction) {
      return sessionTimelinePageRequest.promise;
    }
    cancelSessionTimelinePageLoad();
  }
  const generation = sessionNavigationGeneration, authGeneration = authRequestGeneration;
  const requestHistoryOwner = sessionHistoryOwner();
  const requestTimelineRevision = timelineRevision;
  const requestTimelineGeneration = state.currentSession?.timelineCheckpoint?.generation;
  const cachedViewport = anchorCache ? captureTimelineViewport() : null;
  const cachedEdge = anchorCache ? state.sessionHistoryItems.at(direction === 'after' ? -1 : 0) : null;
  const cachedAnchors = cachedViewport?.anchors.length ? cachedViewport.anchors : cachedEdge?.id ? [{ id: cachedEdge.id, offset: 0 }] : [];
  if (anchorCache && (!requestHistoryOwner || !cachedAnchors.length)) {
    state.sessionHistoryError = HISTORY_ANCHOR_UNAVAILABLE;
    state.sessionHistoryRetryDirection = direction;
    render();
    return Promise.resolve(false);
  }
  const observed = isAdminObservedSession();
  const controller = new AbortController();
  const cancelledResult = {};
  let settleCancellation = null;
  const cancellation = new Promise((resolve) => {
    settleCancellation = resolve;
  });
  const request = {
    sessionId,
    before, direction,
    controller,
    timeoutTimer: null,
    promise: null,
    cancel: () => settleCancellation?.(cancelledResult),
  };
  request.timeoutTimer = scheduleNetworkTimer(() => {
    request.timeoutTimer = null;
    if (sessionTimelinePageRequest === request) {
      sessionTimelinePageRequest = null;
      if (state.sessionId === sessionId) {
        state.sessionHistoryRetryDirection = direction;
        state.sessionHistoryError = 'History could not be loaded. Retry to recover your messages.';
        render();
      }
    }
    request.cancel();
    controller.abort();
  }, SESSION_TIMELINE_PAGE_TIMEOUT_MS);
  const promise = Promise.race([
    anchorCache ? loadSessionOpenData.readAnchoredTimeline(sessionId, cachedAnchors.map(anchor => anchor.id), { signal: controller.signal, observed })
      : apiFetch(`/api/${observed ? 'admin/' : ''}sessions/${encodeURIComponent(sessionId)}/timeline?limit=50&${direction}=${encodeURIComponent(before)}`, {
      signal: controller.signal,
    }),
    cancellation,
  ])
    .then((payload) => {
      if (payload === cancelledResult
        || !isAuthRequestCurrent(authGeneration)
        || generation !== sessionNavigationGeneration
        || requestHistoryOwner !== sessionHistoryOwner()
        || requestTimelineRevision !== timelineRevision && (!payload?.timelineCheckpoint
          || state.currentSession?.timelineCheckpoint?.generation !== requestTimelineGeneration
            && payload.timelineCheckpoint.generation !== state.currentSession?.timelineCheckpoint?.generation)
        || sessionTimelinePageRequest !== request
        || state.sessionId !== sessionId
        || state.currentSession?.id !== sessionId
        || !Array.isArray(payload?.items)) {
        return false;
      }
      const historyAnchor = captureTimelineViewport();
      if (anchorCache) {
        if (hasVerifiedSessionHistory()) return false;
        const page = normalizedHistoryPage(payload);
        const anchors = SESSION_READING.isCurrent(cachedViewport) ? cachedAnchors : historyAnchor.anchors;
        const viewport = { ...historyAnchor, anchors, shouldFollowLatest: false };
        const checkpoint = payload.timelineCheckpoint || payload.session?.timelineCheckpoint;
        const current = state.currentSession.timelineCheckpoint;
        if (current?.generation && current.generation !== requestTimelineGeneration && current.generation !== page.generation) return false;
        if (!anchors.length || page.anchorFound !== true || !canonicalHistoryPage(page)
          || !installVerifiedHistoryPage(state.currentSession, page, { snapshot: viewport, readCheckpoint: checkpoint })) {
          state.sessionHistoryError = HISTORY_ANCHOR_UNAVAILABLE;
          state.sessionHistoryRetryDirection = direction;
          return false;
        }
        timelineRevision++;
        if (!current || current.generation !== checkpoint.generation || current.revision < checkpoint.revision) state.currentSession.timelineCheckpoint = checkpoint;
        state.timelineWindowEnd = null;
        return finishTimelinePage(viewport);
      }
      if (hasVerifiedSessionHistory()) {
        const page = normalizedHistoryPage(payload);
        if (page.resetRequired || page.generation !== SESSION_HISTORY_POOL.snapshot().generation) {
          state.sessionHistoryRetryDirection = null;
          state.sessionHistoryError = HISTORY_ANCHOR_UNAVAILABLE;
          if (historyAnchor.anchors.length) void refreshCurrentSessionMetadata({ hydrateTimeline: true, viewportSnapshot: historyAnchor });
          return false;
        }
        if (!canonicalHistoryPage(page) || !SESSION_HISTORY_POOL.extend({ ...page, items: normalizeVerifiedHistoryItems(page.items, state.currentSession) }, {
          direction, cursor: before, anchors: historyAnchor.anchors.map(anchor => anchor.id),
        })) return false;
        timelineRevision++;
        const current = state.currentSession.timelineCheckpoint;
        const checkpoint = payload.timelineCheckpoint || current;
        if (checkpoint && (!current || current.generation !== checkpoint.generation || current.revision < checkpoint.revision)) state.currentSession.timelineCheckpoint = checkpoint;
        publishVerifiedHistory(state.currentSession, 0, checkpoint);
        revealPrependedHistory(historyAnchor);
        return finishTimelinePage(historyAnchor);
      }
      if (payload.resetRequired === true) {
        state.currentSession.timelineNextBefore = null;
        state.currentSession.timelineNextAfter = null;
        void refreshCurrentSessionMetadata({ hydrateTimeline: true });
        return false;
      }
      const olderItems = normalizeSessionTimeline(payload.items);
      let combinedHistory = dedupeTimelineProjectionEntries(direction === 'after' ? [...state.sessionHistoryItems, ...olderItems] : [...olderItems, ...state.sessionHistoryItems]);
      if (payload.timelineCheckpoint) combinedHistory = TIMELINE_SYNC.reconcileMessages([],
        dedupeTimelineProjectionEntries([...combinedHistory, ...state.timeline]), payload.timelineCheckpoint);
      timelineRevision += 1;
      state.currentSession = {
        ...state.currentSession,
        timeline: combinedHistory,
        ...(direction === 'after' ? { timelineHasNewer: payload.hasNewer === true, timelineNextAfter: payload.nextAfter ?? null } : { timelineComplete: payload.hasMore !== true, timelineNextBefore: payload.nextBefore ?? null }),
      };
      state.sessionHistoryItems = combinedHistory.map((item) => ({ ...item }));
      state.sessionHistoryStartIndex = 0;
      state.timeline = combinedHistory.map(item => ({ ...item }));
      revealPrependedHistory(historyAnchor);
      return finishTimelinePage(historyAnchor);
    })
    .catch((error) => {
      if (!isAuthRequestCurrent(authGeneration) || generation !== sessionNavigationGeneration
        || requestHistoryOwner !== sessionHistoryOwner() || state.sessionId !== sessionId || sessionTimelinePageRequest !== request) return false;
      if (error?.name === 'AbortError') {
        return false;
      }
      if (error?.status === 401) {
        handleApiError(error);
      } else if (handleMissingSession(error, '', sessionId, { accessDenied: error?.status === 403 || anchorCache && isMissingSessionError(error) })) {
        return false;
      } else {
        state.sessionHistoryRetryDirection = direction;
        state.sessionHistoryError = 'History could not be loaded. Retry to recover your messages.';
        render();
      }
      return false;
    })
    .finally(() => {
      if (request.timeoutTimer != null) {
        clearNetworkTimer(request.timeoutTimer);
        request.timeoutTimer = null;
      }
      if (sessionTimelinePageRequest === request) {
        sessionTimelinePageRequest = null;
        if (generation === sessionNavigationGeneration && state.sessionId === sessionId) renderChatWithTimelineRestored(() => {});
      }
    });
  request.promise = promise;
  sessionTimelinePageRequest = request;
  renderChatWithTimelineRestored(() => {});
  return promise;
}

async function jumpToLatestTimeline() {
  passiveDesktopSessionId = '';
  SESSION_READING.input();
  const snapshot = captureTimelineViewport();
  if (state.currentSession?.timelineHasNewer || state.sessionHistoryError === HISTORY_ANCHOR_UNAVAILABLE) {
    const session = await refreshCurrentSessionMetadata({ hydrateTimeline: true, latest: true, viewportSnapshot: snapshot });
    if (!session || state.sessionHistoryError || !SESSION_READING.isCurrent(snapshot)) return;
  }
  state.timelineWindowEnd = null;
  renderChatAtLatest(() => {});
}

function cancelSessionTimelinePageLoad() {
  const request = sessionTimelinePageRequest;
  if (!request) {
    return false;
  }
  sessionTimelinePageRequest = null;
  if (request.timeoutTimer != null) {
    clearNetworkTimer(request.timeoutTimer);
    request.timeoutTimer = null;
  }
  request.cancel();
  request.controller.abort();
  return true;
}

function findCompleteExchangeStarts(items) {
  const starts = [];
  let userIndex = -1;
  let hasAssistantAnswer = false;
  for (let index = 0; index < items.length; index += 1) {
    const role = items[index]?.role;
    if (role === 'user') {
      if (userIndex >= 0 && hasAssistantAnswer) {
        starts.push(userIndex);
      }
      userIndex = index;
      hasAssistantAnswer = false;
      continue;
    }
    if (role === 'assistant' && userIndex >= 0) {
      hasAssistantAnswer = true;
    }
  }
  if (userIndex >= 0 && hasAssistantAnswer) {
    starts.push(userIndex);
  }
  return starts;
}

function normalizeMessageRole(role) {
  const value = typeof role === 'string' ? role.toLowerCase() : '';
  if (value === 'user' || value === 'assistant') {
    return value;
  }
  return null;
}

function timelineRoleForThreadItem(item) {
  const role = normalizeMessageRole(item.role);
  if (role) {
    return role;
  }
  const type = String(item.type || '').replace(/[^a-z]/giu, '').toLowerCase();
  if (type.includes('reasoning')) {
    return 'assistant';
  }
  if (type.includes('assistant') || type.includes('agent')) {
    return 'assistant';
  }
  if (type.includes('user')) {
    return 'user';
  }
  return null;
}

function sortedSessions() {
  const sessions = filteredSessions();
  if (state.sortMode === 'favorites') {
    return sortedFavoriteSessions();
  }
  return sessions.sort(compareSessionsForSelection);
}

function localSubmissionSessionId(submissionId) {
  return `local-submission:${submissionId}`;
}

function pendingSubmissionSessionSummaries() {
  const knownSessionIds = new Set(state.sessions.map((session) => session.id));
  return pendingSubmissionEntries()
    .filter((entry) => !knownSessionIds.has(entry.resolvedSessionId || entry.sessionId))
    .flatMap((entry) => {
      const ownership = submissionOwnership(entry);
      if (!ownership) {
        return [];
      }
      return [{
        id: localSubmissionSessionId(entry.id),
        submissionId: entry.id,
        localSubmission: true,
        deliveryState: entry.status,
        deliveryFailureVisible: submissionFailureIsVisible(entry),
        retryable: entry.retryable,
        projectId: ownership.projectId || undefined,
        projectDisplayName: ownership.projectDisplayName,
        cwd: ownership.cwd,
        firstUserInput: entry.text,
        lastUserInput: entry.text,
        preview: entry.text,
        lastInputAt: entry.createdAt,
        listOrderAt: entry.listOrderAt || entry.createdAt,
        updatedAt: entry.updatedAt,
        settings: entry.settings,
      }];
    });
}

function submissionOwnership(entry) {
  return SESSION_PAGINATION_API.resolveSubmissionOwnership({
    entry,
    session: entry.sessionId ? knownSessionSummary(entry.sessionId) : null,
    currentSessionId: state.sessionId,
    currentCwd: state.cwd,
    resolveProject: matchingManagedProjectForSession,
    visibleProjectName: projectVisibleName,
    leafName: cwdLeafName,
  });
}

function sessionListCandidates() {
  return [...pendingSubmissionSessionSummaries(), ...state.sessions];
}

function filteredSessions() {
  const sessions = projectScopedSessions();
  if (state.sortMode === 'favorites') {
    return sessions.filter((session) => sessionBelongsToScope(session, 'favorites'));
  }
  if (state.sortMode === 'archived') {
    return sessions.filter((session) => sessionBelongsToScope(session, 'archived'));
  }
  return sessions.filter((session) => sessionBelongsToScope(session, 'all'));
}

function sortedFavoriteSessions() {
  return projectScopedSessions()
    .filter((session) => sessionBelongsToScope(session, 'favorites'))
    .sort(compareSessionsForSelection);
}

function projectScopedSessions() {
  const selectedKey = String(state.selectedProjectKey || '').trim();
  if (!selectedKey) {
    return sessionListCandidates();
  }
  return sessionListCandidates().filter((session) => sessionProjectScope(session).key === selectedKey);
}

function currentProjectScopeTitle() {
  return String(state.selectedProjectLabel || '').trim() || 'All Sessions';
}

function workspaceProjects() {
  return workspaceProjectSummary().projects;
}

function workspaceProjectSummary() {
  const pendingSessions = currentSessionScope() === 'all' ? pendingSubmissionSessionSummaries() : [];
  return SESSION_PAGINATION_API.summarizeWorkspaceProjects({
    projects: state.projects,
    sessions: state.sessions,
    pendingSessions,
    stats: state.sessionListStatsByScope[currentSessionScope()],
    projectScope: sessionProjectScope,
    projectVisibleName,
  });
}

function currentSelectedProject() {
  const selectedKey = String(state.selectedProjectKey || '').trim();
  if (!selectedKey) {
    return {
      key: '',
      id: '',
      label: 'All Sessions',
      defaultCwd: '',
      sessionCount: workspaceProjectSummary().totalCount,
      latestAt: 0,
      canCreate: true,
      favorite: false,
      source: 'all',
    };
  }
  const match = workspaceProjects().find((project) => project.key === selectedKey);
  if (match) {
    if (state.selectedProjectId !== match.id || state.selectedProjectLabel !== match.label) {
      state.selectedProjectId = match.id || '';
      state.selectedProjectLabel = match.label || '';
    }
    return match;
  }
  state.selectedProjectKey = '';
  state.selectedProjectId = '';
  state.selectedProjectLabel = '';
  return currentSelectedProject();
}

function sessionProjectScope(session) {
  const persistedProjectId = String(session?.projectId || '').trim();
  const managedProject = matchingManagedProjectForSession(session);
  const projectId = String(managedProject?.id || persistedProjectId).trim();
  const displayName = cwdLeafName(session?.projectDisplayName || '');
  const cwdName = cwdLeafName(session?.cwd || '');
  const projectName = cwdLeafName(session?.projectName || '');
  const managedLabel = managedProject ? projectVisibleName(managedProject, projectId) : '';
  const legacyLabel = managedLabel || displayName || cwdName || projectName || String(session?.title || '').trim() || 'Untitled Project';
  if (projectId) {
    return {
      key: projectId,
      id: projectId,
      label: displayName || legacyLabel || projectId,
      defaultCwd: typeof session?.cwd === 'string' && session.cwd ? session.cwd : managedProject?.cwd || '',
      latestAt: lastInputAtForSession(session),
    };
  }
  const cwd = String(session?.cwd || '').trim();
  const key = cwd ? `cwd:${cwd}` : `legacy:${legacyLabel.toLowerCase()}`;
  return {
    key,
    id: '',
    label: legacyLabel,
    defaultCwd: cwd,
    latestAt: lastInputAtForSession(session),
  };
}

function matchingManagedProjectForSession(session) {
  const projects = Array.isArray(state.projects) ? state.projects : [];
  const projectId = String(session?.projectId || '').trim();
  const exact = projectId ? projects.find((project) => String(project?.id || '').trim() === projectId) : null;
  if (exact) {
    return exact;
  }
  const sessionCwd = String(session?.cwd || '').trim();
  const names = new Set([
    session?.projectDisplayName,
    session?.projectName,
    cwdLeafName(sessionCwd),
  ].map((value) => String(value || '').trim().toLocaleLowerCase()).filter(Boolean));
  const matches = projects.filter((project) => {
    const projectCwd = String(project?.cwd || '').trim();
    if (sessionCwd && projectCwd && sessionCwd === projectCwd) {
      return true;
    }
    const projectName = projectVisibleName(project, project?.id || '').trim().toLocaleLowerCase();
    return Boolean(projectName && names.has(projectName));
  });
  return matches.length === 1 ? matches[0] : null;
}

function renderWorkspaceProjectList() {
  const currentKey = String(currentSelectedProject().key || '');
  const allSessions = {
    key: '',
    id: '',
    label: t('All Sessions'),
    sessionCount: workspaceProjectSummary().totalCount,
    source: 'all',
  };
  const projects = workspaceProjects();
  const renderProject = (project) => {
    const isActive = project.key === currentKey;
    const count = String(project.sessionCount || 0);
    const canFavorite = project.source !== 'all' && Boolean(project.id);
    const favorite = Boolean(project.favorite);
    const favoriteLabel = t(favorite ? 'Unfavorite {label}' : 'Favorite {label}', { label: project.label });
    return `
    <div class="project-rail-item${canFavorite ? ' has-favorite-control' : ''}${isActive ? ' is-active' : ''}${favorite ? ' is-favorite' : ''}">
      <button class="project-rail-select-button" type="button" data-project-scope-key="${escapeAttribute(project.key)}" data-tooltip="${escapeAttribute(project.label)}" aria-label="${escapeAttribute(project.label)}" aria-pressed="${String(isActive)}">
        <span class="project-rail-marker" aria-hidden="true">${escapeHtml(projectMonogram(project.label))}</span>
        <span class="project-rail-item-main"${project.source === 'all' ? '' : ' data-i18n-skip'}>${escapeHtml(project.label)}</span>
        <span class="project-rail-item-meta">${escapeHtml(count)}</span>
      </button>
      ${canFavorite ? `<button class="project-rail-favorite-button${favorite ? ' is-favorite' : ''}" type="button" data-project-favorite-id="${escapeAttribute(project.id)}" aria-pressed="${String(favorite)}" aria-label="${escapeAttribute(favoriteLabel)}" title="${escapeAttribute(favoriteLabel)}">${UI.icon('star', { className: 'project-rail-favorite-icon' })}</button>` : ''}
    </div>
  `;
  };
  return `
    <div class="project-rail-group-label">${escapeHtml(t('Views'))}</div>
    ${renderProject(allSessions)}
    ${projects.length ? `<div class="project-rail-group-label">${escapeHtml(t('Projects'))}</div>${projects.map(renderProject).join('')}` : ''}
  `;
}

function renderWorkspaceRailActions({ mobile = false } = {}) {
  const showAdmin = isAdminPrincipal();
  const settingsActive = state.view === 'settings' || state.desktopSettingsOpen;
  if (mobile) {
    return `
    <button class="project-rail-action${settingsActive ? ' is-active' : ''}" type="button" id="open-app-settings-button" data-tooltip="${escapeAttribute(t('Setting'))}">${UI.icon('settings', { className: 'project-rail-action-icon' })}<span>${escapeHtml(t('Setting'))}</span></button>
    ${showAdmin ? `<button class="project-rail-action project-rail-admin-action" type="button" id="open-admin-console-button" data-tooltip="${escapeAttribute(t('Admin Console'))}">${UI.icon('admin', { className: 'project-rail-action-icon' })}<span>${escapeHtml(t('Admin Console'))}</span></button>` : ''}
  `;
  }
  return `
    <button class="project-rail-action${settingsActive ? ' is-active' : ''}" type="button" id="open-app-settings-button" data-tooltip="${escapeAttribute(t('Setting'))}">${UI.icon('settings', { className: 'project-rail-action-icon' })}<span>${escapeHtml(t('Setting'))}</span></button>
    ${showAdmin ? `<button class="project-rail-action project-rail-admin-action" type="button" id="open-admin-console-button" data-tooltip="${escapeAttribute(t('Admin Console'))}">${UI.icon('admin', { className: 'project-rail-action-icon' })}<span>${escapeHtml(t('Admin Console'))}</span></button>` : ''}
  `;
}

function projectMonogram(label) {
  return Array.from(String(label || '').trim())[0]?.toLocaleUpperCase() || '?';
}

function renderMobileProjectDrawer() {
  if (isDesktopLayout()) {
    return '';
  }
  return `
    <div class="mobile-drawer-backdrop${state.mobileSidebarOpen ? ' is-open' : ''}" id="mobile-drawer-backdrop" aria-hidden="${String(!state.mobileSidebarOpen)}">
      <aside class="mobile-project-drawer${state.mobileSidebarOpen ? ' is-open' : ''}" role="dialog" aria-modal="true" aria-labelledby="mobile-project-drawer-title" data-focus-scope="mobile-projects"${state.mobileSidebarOpen ? '' : ' inert'}>
        <header class="project-rail-header mobile-project-drawer-header">
          <div class="project-rail-brand" id="mobile-project-drawer-title">${escapeHtml(state.siteTitle)}</div>
          ${UI.closeButton('mobile-drawer-close-button', { label: 'Close projects' })}
        </header>
        <nav class="project-rail-list" data-i18n-skip>
          ${renderWorkspaceProjectList()}
        </nav>
        <div class="project-rail-footer">
          ${renderWorkspaceRailActions({ mobile: true })}
        </div>
      </aside>
    </div>
  `;
}

function setMobileSidebarOpen(open) {
  state.mobileSidebarOpen = Boolean(open);
  const backdrop = document.querySelector('#mobile-drawer-backdrop');
  const drawer = document.querySelector('.mobile-project-drawer');
  backdrop?.classList.toggle('is-open', state.mobileSidebarOpen);
  backdrop?.setAttribute?.('aria-hidden', String(!state.mobileSidebarOpen));
  drawer?.classList.toggle('is-open', state.mobileSidebarOpen);
  if (drawer) {
    drawer.inert = !state.mobileSidebarOpen;
  }
  syncFocusScope();
}

function closeMobileSidebar() {
  requestFocusRestore();
  setMobileSidebarOpen(false);
}

function seedNewSessionTargetFromSelection() {
  if (!state.selectedProjectKey && state.selectedProjectId) {
    applySelectedProjectById(state.selectedProjectId);
  }
  const selectedProject = currentSelectedProject();
  if (isMultiUserMode()) {
    initializeNewProjectSelection();
    if (selectedProject.id && availableProjects().some((project) => project.id === selectedProject.id)) {
      state.newProjectId = selectedProject.id;
    }
    state.newCwd = '';
    return;
  }
  if (selectedProject.defaultCwd) {
    state.newCwd = selectedProject.defaultCwd;
    return;
  }
  state.newCwd = hasProjectChoices() ? '' : state.cwd || '';
}

function applySelectedProjectById(projectId) {
  const normalizedId = String(projectId || '').trim();
  if (!normalizedId) {
    state.selectedProjectKey = '';
    state.selectedProjectId = '';
    state.selectedProjectLabel = '';
    return;
  }
  const match = workspaceProjects().find((project) => project.id === normalizedId || project.key === normalizedId);
  if (match) {
    state.selectedProjectKey = match.key;
    state.selectedProjectId = match.id || normalizedId;
    state.selectedProjectLabel = match.label || normalizedId;
    return;
  }
  const fallback = (Array.isArray(state.projects) ? state.projects : []).find((project) => String(project?.id || '').trim() === normalizedId) || null;
  state.selectedProjectKey = normalizedId;
  state.selectedProjectId = normalizedId;
  state.selectedProjectLabel = projectVisibleName(fallback, normalizedId);
}

function resetWorkspaceSessionContext() {
  cancelSessionFileLoad();
  clearSessionFileState();
  sessionFileTimelineSnapshot = null;
  state.sessionId = null;
  state.currentSession = null;
  state.activeSubmissionId = '';
  state.draftSessionActive = false;
  state.newSessionSettingsOpen = false;
  state.cwd = '';
  state.prompt = '';
  state.composerAttachments = [];
  state.timeline = [];
  state.sessionHistoryItems = [];
  state.sessionHistoryStartIndex = 0;
  state.turnId = null;
  state.pendingTurn = false;
  state.settingsOpen = false;
  state.composerExpanded = false;
  resetTurnState();
}

async function selectProjectScope(projectKey) {
  cancelSessionOpen();
  const navigation = sessionNavigationGeneration, generation = authRequestGeneration;
  const normalizedKey = String(projectKey || '').trim();
  const verify = isMultiUserMode() && normalizedKey !== state.selectedProjectKey;
  const refresh = () => refreshSessionsList({ renderAfter: true, scope: currentSessionScope(), allowCached: !verify }).catch(() => null);
  if (!normalizedKey) {
    state.selectedProjectKey = '';
    state.selectedProjectId = '';
    state.selectedProjectLabel = '';
    SESSION_PAGINATION.syncSelection();
    if (verify) state.sessions = [];
    state.mobileSidebarOpen = false;
    cancelSessionFileLoad();
    clearSessionFileState();
    sessionFileTimelineSnapshot = null;
    if (!isDesktopLayout()) {
      showSessionList();
      await refresh();
      return null;
    }
    state.view = 'sessions';
    render();
    await refresh();
    return null;
  }
  const selectedProject = workspaceProjects().find((project) => project.key === normalizedKey) || null;
  state.selectedProjectKey = normalizedKey;
  state.selectedProjectId = selectedProject?.id || '';
  state.selectedProjectLabel = selectedProject?.label || '';
  SESSION_PAGINATION.syncSelection();
  if (verify) state.sessions = [];
  state.mobileSidebarOpen = false;
  state.archiveConfirmSessionId = null;
  state.desktopSettingsOpen = false;
  state.desktopOverlay = null;
  cancelSessionFileLoad();
  clearSessionFileState();
  sessionFileTimelineSnapshot = null;
  if (!isDesktopLayout()) {
    showSessionList();
    await refresh();
    return null;
  }
  state.view = 'sessions';
  render();
  await refresh();
  // The project request may finish after the user has opened a draft or another
  // conversation. Refreshing its list must not take over that newer navigation.
  if (!isAuthRequestCurrent(generation) || navigation !== sessionNavigationGeneration
    || state.selectedProjectKey !== normalizedKey) return null;
  const [latestSession] = projectScopedSessions()
    .sort(compareSessionsForSelection);
  if (latestSession) {
    await selectSession(latestSession.id);
    return latestSession;
  }
  resetWorkspaceSessionContext();
  openNewSessionPage();
  return null;
}

function uniqueSessionPaths() {
  const paths = [];
  const seen = new Set();
  const sessions = [...state.sessions].sort(compareSessionsForSelection);
  for (const session of sessions) {
    const cwd = session.cwd || '';
    if (!cwd || seen.has(cwd)) {
      continue;
    }
    seen.add(cwd);
    paths.push(cwd);
  }
  return paths;
}

function availableProjects() {
  return Array.isArray(state.projects)
    ? state.projects.filter((project) => project?.id && project.canCreate !== false)
    : [];
}

function hasProjectChoices() {
  return availableProjects().length > 0;
}

function initializeNewProjectSelection() {
  if (!isMultiUserMode()) {
    state.newProjectId = '';
    return;
  }
  const projects = availableProjects();
  if (!projects.length) {
    state.newProjectId = '';
    return;
  }
  if (!projects.some((project) => project.id === state.newProjectId)) {
    state.newProjectId = projects[0]?.id || '';
  }
}

function currentNewProjectId() {
  initializeNewProjectSelection();
  return state.newProjectId || '';
}

function isReadOnlySession(session) {
  return session?.readOnly === true || session?.mode === 'observer' || session?.mode === 'share';
}

function readOnlyTimelineRestoreOptions(session) {
  return isReadOnlySession(session) ? { fullHistory: true } : {};
}

function setTimelineOpenPositionForSession(session, saved = null) {
  state.timelineShouldFollowLatest = saved ? saved.shouldFollowLatest : true;
  if (!saved) {
    state.timelineWindowEnd = null;
    nextTimelineRestoreSnapshot = latestTimelineViewportSnapshot();
    return;
  }
  if (!saved.shouldFollowLatest) {
    const index = state.sessionHistoryItems.findIndex(item => saved.anchors.some(anchor => matchesHistoryAnchor(item, anchor)));
    if (index >= 0 && index < state.sessionHistoryStartIndex) {
      state.sessionHistoryStartIndex = Math.max(0, index - 2);
      if (hasVerifiedSessionHistory()) publishVerifiedHistory(session, state.sessionHistoryStartIndex);
      else state.timeline = state.sessionHistoryItems.slice(state.sessionHistoryStartIndex).map(item => ({ ...item }));
    }
    const items = displayTimelineIndex();
    const visibleIndex = items.findIndex(item => saved.anchors.some(anchor => matchesHistoryAnchor(item, anchor)));
    if (visibleIndex >= 0 && items.length - visibleIndex > TIMELINE_DOM_WINDOW) state.timelineWindowEnd = Math.min(items.length, Math.max(TIMELINE_DOM_WINDOW, visibleIndex + 20));
  }
  nextTimelineRestoreSnapshot = saved;
}

function scrollTimelineToOpenPositionForSession(_session, saved = null) {
  nextTimelineRestoreSnapshot = null;
  if (saved) restoreTimelineViewport(saved);
  else scrollTimelineToBottom();
}

function normalizeSortMode(mode) {
  if (mode === 'favorites' || mode === 'archived') {
    return mode;
  }
  return 'time';
}


function projectVisibleName(project, fallback = '') {
  const displayName = cwdLeafName(String(project?.displayName || '').trim());
  if (displayName) {
    return displayName;
  }
  const cwd = String(project?.cwd || '').trim();
  const cwdName = cwdLeafName(cwd);
  if (cwdName) {
    return cwdName;
  }
  const normalizedFallback = String(fallback || '').trim();
  if (normalizedFallback) {
    return normalizedFallback;
  }
  const id = String(project?.id || '').trim();
  if (id) {
    return id;
  }
  return 'Unknown project';
}

function projectNameForSession(session, fallbackCwd = '') {
  return cwdLeafName(session?.projectDisplayName || '')
    || cwdLeafName(session?.cwd || fallbackCwd)
    || cwdLeafName(session?.projectName || '')
    || String(session?.title || '').trim()
    || 'New Session';
}

function isFavoriteSession(session) {
  return session?.favorite === true || session?.settings?.favorite === true || session?.settings?.metadata?.favorite === true;
}

function normalizeReports(payload) {
  const reports = Array.isArray(payload?.items) ? payload.items : [];
  return reports
    .map(normalizeReport)
    .filter(Boolean);
}

function normalizeReport(report) {
  if (!report || typeof report.id !== 'string' || !report.id) {
    return null;
  }
  return {
    id: report.id,
    project: typeof report.project === 'string' && report.project ? report.project : reportProjectFromId(report.id),
    title: typeof report.title === 'string' && report.title ? report.title : reportTitleFromId(report.id),
    kind: report.kind === 'html' ? 'html' : 'markdown',
    updatedAt: report.updatedAt || '',
    createdAt: report.createdAt || '',
    sizeBytes: Number.isFinite(report.sizeBytes) ? Number(report.sizeBytes) : 0,
  };
}

function reportTitleFromId(reportId) {
  const file = String(reportId || '').split('/').filter(Boolean).pop() || 'report';
  return file.replace(/\.[^.]+$/u, '');
}

function reportProjectFromId(reportId) {
  return String(reportId || '').split('/').filter(Boolean)[0] || 'reports';
}

function reportKindFromId(reportId) {
  return /\.html?$/iu.test(String(reportId || '')) ? 'html' : 'markdown';
}

function reportFromPath(reportPath) {
  const value = String(reportPath || '');
  const reportRootMarker = '/.codex-web/reports/';
  const markerIndex = value.indexOf(reportRootMarker);
  const reportId = markerIndex >= 0
    ? value.slice(markerIndex + reportRootMarker.length)
    : value.split('/').filter(Boolean).slice(-3).join('/');
  return {
    id: reportId || value,
    title: reportTitleFromId(reportId || value),
    kind: reportKindFromId(reportId || value),
    project: reportProjectFromId(reportId || value),
  };
}

function projectNameFromCwd(cwd) {
  return cwdLeafName(cwd);
}

function cwdLeafName(cwd) {
  const parts = String(cwd || '').split(/[\\/]+/u).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

function firstInputForSession(session) {
  return session?.firstUserInput || session?.preview || session?.title || '';
}

function previewInputForSession(session) {
  return session?.lastUserInput || firstInputForSession(session);
}

function lastInputAtForSession(session) {
  return Math.max(session?.lastInputAt || 0, session?.updatedAt || 0);
}

function sessionListOrderAt(session) {
  let order = session.listOrderAt || 0;
  for (const entry of pendingSubmissionEntries()) {
    if (entry.sessionId === session.id || entry.resolvedSessionId === session.id) {
      order = Math.max(order, entry.listOrderAt || entry.createdAt);
    }
  }
  return order;
}

function compareSessionsForSelection(left, right) {
  return sessionListOrderAt(right) - sessionListOrderAt(left) || left.id.localeCompare(right.id);
}

function applyPermissionPreset(preset) {
  state.permissionPreset = preset;
  if (preset === 'read-only') {
    state.approvalPolicy = 'never';
    state.sandboxMode = 'read-only';
    return;
  }
  if (preset === 'full-access') {
    state.approvalPolicy = 'never';
    state.sandboxMode = 'danger-full-access';
    return;
  }
  state.approvalPolicy = 'on-request';
  state.sandboxMode = 'workspace-write';
}

function applyDefaultThreadPermissionPreset(settings, preset) {
  settings.accessPreset = preset;
  if (preset === 'read-only') {
    settings.approvalPolicy = 'never';
    settings.sandboxMode = 'read-only';
    return;
  }
  if (preset === 'full-access') {
    settings.approvalPolicy = 'never';
    settings.sandboxMode = 'danger-full-access';
    return;
  }
  settings.approvalPolicy = 'on-request';
  settings.sandboxMode = 'workspace-write';
}

function applyDefaultSettings() {
  const defaults = state.defaultThreadSettings || createDefaultThreadSettings();
  state.model = defaults.model || state.codexConfigDefaults.model || DEFAULT_MODEL;
  const inheritedReasoningEffort = state.model === state.codexConfigDefaults.model
    ? state.codexConfigDefaults.reasoningEffort
    : DEFAULT_REASONING_EFFORT;
  state.reasoningEffort = reasoningEffortForModel(
    state.model,
    defaults.reasoningEffort || inheritedReasoningEffort,
  );
  state.collaborationMode = defaults.collaborationMode || DEFAULT_COLLABORATION_MODE;
  applyPermissionPreset(defaults.accessPreset || DEFAULT_PERMISSION_PRESET);
}

function defaultThreadAccessPreset() {
  return state.defaultThreadSettings?.accessPreset || DEFAULT_PERMISSION_PRESET;
}

function applySessionSettings(session) {
  const settings = session?.settings;
  if (!settings || typeof settings !== 'object' || settings.metadata?.codexWebDefaultsOnly === true || !hasSavedThreadSettings(settings)) {
    applyDefaultSettings();
    return;
  }
  const savedModel = typeof settings.model === 'string' ? settings.model : '';
  const savedReasoningEffort = typeof settings.reasoningEffort === 'string' ? settings.reasoningEffort : '';
  const isLegacyDefault = savedModel === LEGACY_DEFAULT_MODEL
    && savedReasoningEffort === LEGACY_DEFAULT_REASONING_EFFORT
    && (Number(settings.modelDefaultsVersion) || 0) < Number(DEFAULT_THREAD_SETTINGS_VERSION)
    && state.codexConfigDefaults.model
    && state.codexConfigDefaults.model !== LEGACY_DEFAULT_MODEL;
  state.model = isLegacyDefault
    ? state.codexConfigDefaults.model
    : savedModel || state.codexConfigDefaults.model || DEFAULT_MODEL;
  const inheritedReasoningEffort = state.model === state.codexConfigDefaults.model
    ? state.codexConfigDefaults.reasoningEffort
    : DEFAULT_REASONING_EFFORT;
  state.reasoningEffort = reasoningEffortForModel(
    state.model,
    isLegacyDefault ? state.codexConfigDefaults.reasoningEffort : savedReasoningEffort || inheritedReasoningEffort,
  );
  state.collaborationMode = typeof settings.collaborationMode === 'string' && settings.collaborationMode
    ? settings.collaborationMode
    : DEFAULT_COLLABORATION_MODE;
  const preset = typeof settings.accessPreset === 'string' && settings.accessPreset
    ? settings.accessPreset
    : permissionPresetFromSettings(settings);
  state.permissionPreset = preset;
  state.approvalPolicy = typeof settings.approvalPolicy === 'string' && settings.approvalPolicy
    ? settings.approvalPolicy
    : approvalPolicyForPreset(preset);
  state.sandboxMode = typeof settings.sandboxMode === 'string' && settings.sandboxMode
    ? settings.sandboxMode
    : sandboxModeForPreset(preset);
}

function createDefaultThreadSettings() {
  return {
    model: DEFAULT_MODEL,
    reasoningEffort: DEFAULT_REASONING_EFFORT,
    collaborationMode: DEFAULT_COLLABORATION_MODE,
    accessPreset: DEFAULT_PERMISSION_PRESET,
    approvalPolicy: DEFAULT_APPROVAL_POLICY,
    sandboxMode: DEFAULT_SANDBOX_MODE,
    personality: 'pragmatic',
  };
}

function hasSavedThreadSettings(settings) {
  return ['model', 'reasoningEffort', 'collaborationMode', 'accessPreset', 'approvalPolicy', 'sandboxMode']
    .some((key) => typeof settings[key] === 'string' && settings[key]);
}

function loadDefaultThreadSettings() {
  try {
    return normalizeThreadSettings(JSON.parse(localStorage.getItem(DEFAULT_THREAD_SETTINGS_KEY) || 'null'));
  } catch (_error) {
    return createDefaultThreadSettings();
  }
}

function initializeDefaultThreadSettingsFromCodex(defaults = null) {
  const defaultModel = codexDefaultModelInfo();
  const configModel = normalizeNonEmptyString(defaults?.model);
  const configReasoningEffort = normalizeNonEmptyString(defaults?.reasoningEffort);
  const codexDefaults = {
    model: configModel || modelId(defaultModel),
    reasoningEffort: configReasoningEffort || normalizeNonEmptyString(defaultModel?.defaultReasoningEffort),
  };
  state.codexConfigDefaults = codexDefaults;
  if (!hasSavedDefaultThreadSettings()) {
    state.defaultThreadSettings = normalizeThreadSettings({
      ...createDefaultThreadSettings(),
      ...codexDefaults,
    });
    return;
  }
  if (readOptionalStoredValue(DEFAULT_THREAD_SETTINGS_VERSION_KEY) === DEFAULT_THREAD_SETTINGS_VERSION) {
    return;
  }
  if (!configModel) {
    return;
  }
  const saved = state.defaultThreadSettings;
  if (
    saved.model === LEGACY_DEFAULT_MODEL
    && saved.reasoningEffort === LEGACY_DEFAULT_REASONING_EFFORT
    && codexDefaults.model
    && codexDefaults.model !== LEGACY_DEFAULT_MODEL
  ) {
    state.defaultThreadSettings = normalizeThreadSettings({
      ...saved,
      ...codexDefaults,
    });
    localStorage.setItem(DEFAULT_THREAD_SETTINGS_KEY, JSON.stringify(state.defaultThreadSettings));
  }
  localStorage.setItem(DEFAULT_THREAD_SETTINGS_VERSION_KEY, DEFAULT_THREAD_SETTINGS_VERSION);
}

function hasSavedDefaultThreadSettings() {
  const raw = readOptionalStoredValue(DEFAULT_THREAD_SETTINGS_KEY);
  if (!raw) {
    return false;
  }
  try {
    const parsed = JSON.parse(raw);
    return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed));
  } catch (_error) {
    return false;
  }
}

function applyDefaultThreadSettings(patch = {}) {
  const next = normalizeThreadSettings({
    ...state.defaultThreadSettings,
    ...patch,
  });
  next.reasoningEffort = reasoningEffortForModel(next.model, next.reasoningEffort);
  if (typeof patch.accessPreset === 'string') {
    applyDefaultThreadPermissionPreset(next, patch.accessPreset);
  }
  state.defaultThreadSettings = next;
  localStorage.setItem(DEFAULT_THREAD_SETTINGS_KEY, JSON.stringify(next));
  localStorage.setItem(DEFAULT_THREAD_SETTINGS_VERSION_KEY, DEFAULT_THREAD_SETTINGS_VERSION);
  if (!state.sessionId) {
    applyDefaultSettings();
  }
}

function normalizeThreadSettings(value) {
  const next = createDefaultThreadSettings();
  if (!value || typeof value !== 'object') {
    return next;
  }
  if (typeof value.model === 'string' && value.model) {
    next.model = value.model;
  }
  if (typeof value.reasoningEffort === 'string' && value.reasoningEffort.trim()) {
    next.reasoningEffort = value.reasoningEffort.trim();
  }
  if (value.collaborationMode === 'plan' || value.collaborationMode === 'default') {
    next.collaborationMode = value.collaborationMode;
  }
  const preset = ['read-only', 'default', 'full-access'].includes(value.accessPreset)
    ? value.accessPreset
    : DEFAULT_PERMISSION_PRESET;
  applyDefaultThreadPermissionPreset(next, preset);
  return next;
}

function applyTheme(theme, options = {}) {
  const nextTheme = normalizeTheme(theme);
  state.theme = nextTheme;
  document.documentElement.dataset.theme = nextTheme;
  const themeColor = THEMES.find((item) => item.id === nextTheme)?.chromeColor;
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColor && themeColorMeta) {
    themeColorMeta.setAttribute('content', themeColor);
  }
  if (options.persist !== false) {
    localStorage.setItem(THEME_KEY, nextTheme);
  }
}

function setSessionLayout(layout) {
  const nextLayout = UI.normalizeSessionLayout(layout);
  if (nextLayout === state.sessionLayout) {
    return;
  }
  withTimelineBottomOffsetPreserved(() => {
    UI.applySessionLayout(state, nextLayout);
    withTimelineScrollPreserved(() => render());
  });
}

function applySiteTitle(title, options = {}) {
  const nextTitle = normalizeSiteTitle(title);
  state.siteTitle = nextTitle;
  document.title = nextTitle;
  if (options.persist !== false) {
    localStorage.setItem(SITE_TITLE_KEY, nextTitle);
  }
}

function normalizeSiteTitle(title) {
  const value = String(title || '').trim();
  return value || DEFAULT_SITE_TITLE;
}

function readBootstrapSiteTitle() {
  const element = document.querySelector('#codex-web-bootstrap');
  if (!element) {
    return '';
  }
  try {
    const payload = JSON.parse(element.textContent || '{}');
    return typeof payload?.siteTitle === 'string' ? payload.siteTitle : '';
  } catch (_error) {
    return '';
  }
}

function normalizeTheme(theme) {
  return THEME_IDS.includes(theme) ? theme : DEFAULT_THEME;
}

function normalizeLanguage(language) {
  return SUPPORTED_LANGUAGES.includes(language) ? language : DEFAULT_LANGUAGE;
}

function applyLanguage(language, options = {}) {
  const nextLanguage = normalizeLanguage(language);
  state.language = nextLanguage;
  document.documentElement.lang = nextLanguage;
  document.documentElement.dataset.language = nextLanguage;
  if (options.persist !== false) {
    localStorage.setItem(LANGUAGE_KEY, nextLanguage);
  }
}

function normalizeMessageFontSize(size) {
  return ['small', 'medium', 'large'].includes(size) ? size : DEFAULT_MESSAGE_FONT_SIZE;
}

function messageFontSizeTokens(size) {
  switch (normalizeMessageFontSize(size)) {
    case 'small':
      return {
        fontSize: '15px',
        headingFontSize: '17px',
      };
    case 'large':
      return {
        fontSize: '18px',
        headingFontSize: '20px',
      };
    default:
      return {
        fontSize: '16px',
        headingFontSize: '18px',
      };
  }
}

function applyMessageFontSize(size, options = {}) {
  const nextSize = normalizeMessageFontSize(size);
  const tokens = messageFontSizeTokens(nextSize);
  state.messageFontSize = nextSize;
  document.documentElement.dataset.messageFontSize = nextSize;
  document.documentElement.style.setProperty('--message-font-size', tokens.fontSize);
  document.documentElement.style.setProperty('--message-heading-font-size', tokens.headingFontSize);
  if (options.persist !== false) {
    localStorage.setItem(MESSAGE_FONT_SIZE_KEY, nextSize);
  }
}

function setMessageFontSize(size) {
  const nextSize = normalizeMessageFontSize(size);
  if (nextSize === state.messageFontSize) {
    return;
  }
  withTimelineBottomOffsetPreserved(() => {
    applyMessageFontSize(nextSize);
    withTimelineScrollPreserved(() => render());
  });
}

function permissionPresetFromSettings(settings) {
  if (settings?.sandboxMode === 'read-only') {
    return 'read-only';
  }
  if (settings?.sandboxMode === 'danger-full-access' || settings?.approvalPolicy === 'never') {
    return 'full-access';
  }
  return 'default';
}

function approvalPolicyForPreset(preset) {
  return preset === 'default' ? 'on-request' : 'never';
}

function sandboxModeForPreset(preset) {
  if (preset === 'read-only') {
    return 'read-only';
  }
  if (preset === 'full-access') {
    return 'danger-full-access';
  }
  return 'workspace-write';
}

function updateSessionSettings(patch = {}) {
  const settings = { ...collectSettings(), ...patch };
  settings.reasoningEffort = reasoningEffortForModel(settings.model, settings.reasoningEffort) || null;
  return SESSION_SETTINGS.save(settings);
}

function appendMessage(entry) {
  const index = state.timeline.length;
  state.timeline.push(entry);
  timelineContentRevision++;
  displayTimelineIndexes.get(state.timeline)?.update(index, entry);
}

function replaceTimelineEntry(index, entry) {
  // A new item identity is its display revision, including during snapshot replay.
  const previous = state.timeline[index];
  state.timeline[index] = entry;
  timelineContentRevision++;
  displayTimelineIndexes.get(state.timeline)?.update(index, entry, previous);
}

function invalidateTimelineIndexes() {
  timelineContentRevision++;
  displayTimelineIndexes.delete(state.timeline);
  orderedTimelineGenerations.delete(state.timeline);
}

function removeAssistantTimelineEntriesForTurn(turnId) {
  if (!turnId) {
    return;
  }
  const liveId = `assistant_${turnId}`;
  const finalId = `${liveId}_final`;
  const historyPrefix = `history_${turnId}_`;
  state.timeline = state.timeline.filter((item) => !(
    item?.kind === 'message'
    && item.role === 'assistant'
    && (item.id === liveId || item.id === finalId || String(item.id || '').startsWith(historyPrefix))
  ));
}


function surfaceTimelineError(turnId, message) {
  if (isTurnInterruptTimeoutMessage(message)) {
    state.error = '';
    return;
  }
  appendTimelineError(turnId, message);
  state.error = '';
  if (!state.sessionId) {
    return;
  }
  void persistTimelineError(turnId, message);
}

function appendTimelineError(turnId, message) {
  if (isTurnInterruptTimeoutMessage(message)) {
    return;
  }
  const text = publicRuntimeTurnFailureMessage(message);
  const id = `error_${turnId || Date.now()}`;
  appendOrReplace({
    id,
    kind: 'message',
    role: 'system',
    severity: 'error',
    label: 'Error',
    meta: 'failed',
    text,
  }, (item) => item.id === id, { moveToEnd: true });
}

async function persistTimelineError(turnId, message) {
  if (isTurnInterruptTimeoutMessage(message)) {
    return;
  }
  try {
    await apiFetch(`/api/sessions/${encodeURIComponent(state.sessionId)}/timeline`, {
      method: 'POST',
      body: {
        id: `error_${turnId || Date.now()}`,
        role: 'system',
        label: 'Error',
        meta: 'failed',
        text: publicRuntimeTurnFailureMessage(message),
        severity: 'error',
        afterHistoryIndex: currentHydratedHistoryLength(),
      },
    });
  } catch (error) {
    if (handleMissingSession(error, '')) {
      return;
    }
  }
}

function appendOrReplace(entry, matcher, options = {}) {
  const index = state.timeline.findIndex(matcher);
  if (index >= 0) {
    if (options.moveToEnd) {
      state.timeline.splice(index, 1);
      state.timeline.push(entry);
      invalidateTimelineIndexes();
    } else {
      replaceTimelineEntry(index, entry);
    }
  } else {
    appendMessage(entry);
  }
}

function currentHydratedHistoryLength() {
  if (!state.currentSession) {
    return 0;
  }
  return fullHydratedTimelineFromSession(state.currentSession)
    .filter((item) => item?.kind === 'message' && item?.meta === 'history')
    .length;
}

function collectSettings() {
  const model = state.model || state.codexConfigDefaults.model || null;
  const configuredReasoningEffort = model && model === state.codexConfigDefaults.model
    ? state.codexConfigDefaults.reasoningEffort
    : '';
  return {
    model,
    reasoningEffort: reasoningEffortForModel(
      model,
      state.reasoningEffort || configuredReasoningEffort || DEFAULT_REASONING_EFFORT,
    ) || null,
    collaborationMode: state.collaborationMode || DEFAULT_COLLABORATION_MODE,
    accessPreset: state.permissionPreset || DEFAULT_PERMISSION_PRESET,
    approvalPolicy: state.approvalPolicy || DEFAULT_APPROVAL_POLICY,
    sandboxMode: state.sandboxMode || DEFAULT_SANDBOX_MODE,
    personality: 'pragmatic',
  };
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    return;
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js').catch((error) => {
      console.warn('[codex-web] service worker registration failed', error);
    });
  });
}

function isStandalonePwa() {
  return window.navigator?.standalone === true
    || navigator.standalone === true
    || (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches);
}

function setupPwaPullToRefresh() {
  if (!isStandalonePwa()) {
    return;
  }
  if (!window.CodexPullToRefresh || typeof window.CodexPullToRefresh.init !== 'function') {
    return;
  }
  pullToRefreshCleanup = window.CodexPullToRefresh.init({
    root: document.querySelector('#app'),
    getScrollContainer: getActiveScrollContainer,
    getLabels: ({ target }) => isTimelinePullTarget(target)
      ? { pull: t('Pull for earlier messages'), ready: t('Release to load earlier messages'), loading: t('Loading history…') }
      : { pull: t('Pull to refresh'), ready: t('Release to refresh'), loading: t('Refreshing') },
    threshold: 120,
    onRefresh: (pull) => {
      return handlePwaPullRefresh(pull);
    },
  });
}

function handlePwaPullRefresh(pull = {}) {
  if (state.view === 'chat') {
    if (isTimelinePullTarget(pull.target)) {
      return Promise.resolve(showMoreSessionHistory());
    }
    if (isChatTitlePullTarget(pull.target)) {
      return refreshCurrentView();
    }
    return Promise.resolve();
  }
  return refreshCurrentView();
}

function isTimelinePullTarget(target) {
  return Boolean(target?.closest?.('.timeline'));
}

function isChatTitlePullTarget(target) {
  return Boolean(target?.closest?.('.chat-topbar, .project-title'));
}

function getActiveScrollContainer(pull = {}) {
  if (state.view === 'chat' && isTimelinePullTarget(pull.target) && !hasMoreSessionHistory()) return false;
  if (state.view === 'admin') {
    return false;
  }
  if (state.view === 'chat' && isChatTitlePullTarget(pull.target)) {
    return null;
  }
  return document.querySelector('.timeline')
    || document.querySelector('.session-file-viewer')
    || document.querySelector('.session-list')
    || document.querySelector('.new-session-page')
    || document.scrollingElement;
}

function setupEdgeSwipeBackNavigation() {
  document.addEventListener('touchstart', onEdgeSwipeStart, { passive: true });
  document.addEventListener('touchmove', onEdgeSwipeMove, { passive: true });
  document.addEventListener('touchend', onEdgeSwipeEnd, { passive: true });
  document.addEventListener('touchcancel', resetEdgeSwipeNavigation, { passive: true });
}

function onEdgeSwipeStart(event) {
  if (state.view !== 'chat') {
    return;
  }
  if (!event.touches || event.touches.length !== 1) {
    return;
  }
  const touch = event.touches[0];
  if (touch.clientX > EDGE_SWIPE_START_PX) {
    return;
  }
  edgeSwipeStart = {
    x: touch.clientX,
    y: touch.clientY,
    shouldReturn: false,
  };
}

function onEdgeSwipeMove(event) {
  if (!edgeSwipeStart || !event.touches || event.touches.length !== 1) {
    return;
  }
  const touch = event.touches[0];
  const deltaX = touch.clientX - edgeSwipeStart.x;
  const deltaY = Math.abs(touch.clientY - edgeSwipeStart.y);
  if (deltaX < 0 || deltaY > EDGE_SWIPE_MAX_VERTICAL_PX) {
    resetEdgeSwipeNavigation();
    return;
  }
  edgeSwipeStart.shouldReturn = deltaX >= EDGE_SWIPE_TRIGGER_PX;
}

function onEdgeSwipeEnd() {
  const shouldReturn = edgeSwipeStart?.shouldReturn;
  resetEdgeSwipeNavigation();
  if (shouldReturn && state.view === 'chat') {
    showSessionList();
  }
}

function resetEdgeSwipeNavigation() {
  edgeSwipeStart = null;
}

function onVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    SESSION_READING.remember(); SESSION_READING.flush();
    flushScheduledTimelineSave();
    if (state.view === 'chat' && state.sessionId) {
      chatTimelineForegroundSnapshot = captureTimelineViewport();
    }
    if (state.pendingTurn) {
      state.streamWasBackgrounded = true;
    }
    return;
  }
  if (document.visibilityState === 'visible') {
    SESSION_PAGINATION.syncSelection();
    void CONNECTION.check({ automatic: true });
    void OBSERVATION_RECOVERY.check();
    if (AUTH_RECOVERY.needsRecovery()) { void restoreAuth({ automatic: true }); return; }
    void checkForAppUpdate();
    void drainSubmissionOutbox();
    void recoverActiveTurnAfterForeground();
  }
}

function onPageResume() {
  SESSION_PAGINATION.syncSelection();
  void CONNECTION.check({ automatic: true });
  if (AUTH_RECOVERY.needsRecovery()) { void restoreAuth({ automatic: true }); return; }
  if (document.visibilityState === 'hidden') {
    return;
  }
  void checkForAppUpdate();
  void drainSubmissionOutbox();
  void recoverActiveTurnAfterForeground();
}

function onNetworkOnline() {
  SESSION_PAGINATION.syncSelection();
  void CONNECTION.check({ automatic: true });
  if (AUTH_RECOVERY.needsRecovery()) { void restoreAuth({ automatic: true }); return; }
  void drainSubmissionOutbox({ force: true });
  cancelStreamReconnect();
  void recoverActiveTurnIfStreamUnhealthy({ forceReconnect: true, reconcile: true });
}

function setupAppVersionRefresh() {
  if (!isStandalonePwa()) {
    return;
  }
  window.addEventListener('load', () => {
    void checkForAppUpdate();
  });
}

function checkForAppUpdate() {
  if (!isStandalonePwa()) {
    return Promise.resolve();
  }
  if (appVersionCheckPromise) {
    return appVersionCheckPromise;
  }
  const now = Date.now();
  if (now - lastAppVersionCheckAt < APP_VERSION_CHECK_COOLDOWN_MS) {
    return Promise.resolve();
  }
  lastAppVersionCheckAt = now;
  appVersionCheckPromise = checkForAppUpdateOnce().finally(() => {
    appVersionCheckPromise = null;
  });
  return appVersionCheckPromise;
}

async function checkForAppUpdateOnce() {
  try {
    const response = await fetch('/version.json', { cache: 'no-store' });
    if (!response.ok) {
      return;
    }
    const payload = await response.json();
    const buildId = typeof payload?.buildId === 'string' ? payload.buildId.trim() : '';
    if (buildId && buildId !== APP_BUILD_ID) {
      const registration = await navigator.serviceWorker.getRegistration?.();
      await registration?.update?.();
    }
  } catch (_error) {
  }
}

function isTurnStreamHealthy() {
  if (!state.pendingTurn || !state.turnId) {
    return true;
  }
  if (!state.streamAbortController || state.streamWasBackgrounded) {
    return false;
  }
  return Date.now() - (state.lastTurnEventAt || 0) < STREAM_STALE_MS;
}

function connectActiveTurnStream({ forceReconnect = false } = {}) {
  const turnId = String(state.turnId || '').trim();
  if (!state.token || !state.authSession || !state.sessionId || !state.pendingTurn || !turnId || isShareContext()) {
    return false;
  }
  if (document.visibilityState === 'hidden' || navigator.onLine === false) {
    markStreamPaused();
    return false;
  }
  restoreTurnEventCursor(state.sessionId, turnId, { onlyIfUnset: true });
  const sameStream = state.streamAbortController && activeStreamTurnId === turnId;
  if (sameStream && !forceReconnect) {
    return true;
  }
  cancelStreamReconnect();
  void streamTurnEvents(turnId, { forceReconnect });
  return true;
}

function recoverActiveTurnAfterForeground() {
  if (!state.authSession || !state.sessionId || isPassivelySelectedDesktopSession() || isShareContext()) {
    return Promise.resolve(null);
  }
  const remembered = rememberedTimelineViewport();
  const viewportSnapshot = SESSION_READING.isCurrent(remembered) ? remembered : captureTimelineViewport();
  return recoverActiveTurnIfStreamUnhealthy({
    viewportSnapshot,
    forceReconnect: state.streamWasBackgrounded || !isTurnStreamHealthy(),
    reconcile: true,
  });
}

function setupStreamRecoveryWatchdog() {
  if (streamRecoveryTimer || typeof setInterval !== 'function') {
    return;
  }
  streamRecoveryTimer = setInterval(() => {
    void CONNECTION.check({ automatic: true });
    void OBSERVATION_RECOVERY.check();
    if (AUTH_RECOVERY.needsRecovery()) { if (document.visibilityState !== 'hidden' && navigator.onLine !== false) void restoreAuth({ automatic: true }); return; }
    void recoverActiveTurnIfStreamUnhealthy({ reconcile: false });
    void refreshBackgroundSessionAttention();
  }, STREAM_RECOVERY_CHECK_MS);
}

async function refreshBackgroundSessionAttention() {
  if (backgroundSessionAttentionRequest) return backgroundSessionAttentionRequest.promise;
  if (!state.token || !state.authSession || document.visibilityState === 'hidden' || isShareContext()
    || !(state.view === 'sessions' || isDesktopWorkspaceView())) return;
  const sessions = state.sessions.filter(session => session.id !== state.sessionId
    && ['running', 'waiting_approval', 'stale'].includes(sessionActivityStateFromSummary(session)));
  if (!sessions.length) return;
  const offset = backgroundSessionAttentionOffset % sessions.length;
  const targets = Array.from({ length: Math.min(4, sessions.length) }, (_, index) => sessions[(offset + index) % sessions.length]);
  backgroundSessionAttentionOffset = offset + targets.length;
  const owner = recoveryOwnerKey();
  const request = { controller: new AbortController(), promise: null };
  const owns = () => backgroundSessionAttentionRequest === request && owner === recoveryOwnerKey();
  backgroundSessionAttentionRequest = request;
  request.promise = Promise.allSettled(targets.map(async ({ id }) => {
    const summary = await loadSessionOpenData.readStatus(id, { signal: request.controller.signal, trackConnection: false });
    if (!owns() || !summary || state.sessionId === id) return false;
    const sig = s => JSON.stringify([s?.title, s?.name, s?.lastInputAt, s?.preview, s?.latestUserMessage, s?.updatedAt, s?.activityState, s?.activeTurnId, s?.latestTurn, s?.readTurnId, s?.archived, s?.projectId, s?.firstUserInput, s?.lastUserInput, s?.projectDisplayName, s?.projectName, s?.cwd, isFavoriteSession(s)]);
    const before = sig(state.sessions.find(s => s.id === id));
    upsertSession(summary);
    return before !== sig(state.sessions.find(s => s.id === id));
  })).then(results => {
    if (owns() && results.some(result => result.status === 'fulfilled' && result.value)) refreshVisibleSessionCards();
  }).finally(() => {
    if (backgroundSessionAttentionRequest === request) backgroundSessionAttentionRequest = null;
  });
  return request.promise;
}

async function recoverActiveTurnIfStreamUnhealthy({
  viewportSnapshot = null,
  forceReconnect = false,
  reconcile = true,
} = {}) {
  const owner = recoveryOwnerKey();
  if (streamRecoveryPromise && streamRecoveryKey === owner) return streamRecoveryPromise;
  streamRecoveryKey = owner;
  const promise = recoverActiveTurnIfStreamUnhealthyOnce({
    viewportSnapshot,
    forceReconnect,
    reconcile,
  })
    .finally(() => {
      if (streamRecoveryPromise === promise) streamRecoveryPromise = null;
    });
  streamRecoveryPromise = promise;
  return promise;
}

async function recoverActiveTurnIfStreamUnhealthyOnce({
  viewportSnapshot = null,
  forceReconnect = false,
  reconcile = true,
} = {}) {
  if (!state.authSession || !state.sessionId || isPassivelySelectedDesktopSession() || isShareContext()) {
    return null;
  }
  if (document.visibilityState === 'hidden') {
    return null;
  }
  if (!forceReconnect && streamReconnectTimer) return null;
  const shouldReconnect = state.pendingTurn
    && state.turnId
    && (forceReconnect || !isTurnStreamHealthy());
  if (shouldReconnect) {
    connectActiveTurnStream({ forceReconnect: true });
  } else if (!reconcile) {
    return null;
  }
  const owner = recoveryOwnerKey();
  const snapshot = viewportSnapshot || captureTimelineViewport();
  const session = reconcile
    ? await reconcileCurrentSessionInBackground({ viewportSnapshot: snapshot })
    : null;
  if (owner !== recoveryOwnerKey()) return null;
  chatTimelineForegroundSnapshot = null;
  if (state.pendingTurn && state.turnId && !isTurnStreamHealthy()) {
    connectActiveTurnStream({ forceReconnect: true });
  }
  return session;
}

function isPassivelySelectedDesktopSession() {
  return Boolean(
    isDesktopWorkspaceView()
    && passiveDesktopSessionId
    && passiveDesktopSessionId === state.sessionId,
  );
}

function reconcileCurrentSessionInBackground({ viewportSnapshot = null, forceDetail = false } = {}) {
  if (!state.authSession || !state.sessionId || isShareContext()) {
    return Promise.resolve(null);
  }
  const owner = recoveryOwnerKey();
  if (sessionReconcilePromise && sessionReconcileKey === owner) {
    if (forceDetail && !sessionReconcileForceDetail) {
      return sessionReconcilePromise.then(() => owner === recoveryOwnerKey() ? reconcileCurrentSessionInBackground({
        viewportSnapshot,
        forceDetail: true,
      }) : null);
    }
    return sessionReconcilePromise;
  }
  if (sessionReconcileRetry.owner !== owner) sessionReconcileRetry = { owner, failures: 0, after: 0 };
  if (Date.now() < sessionReconcileRetry.after) return Promise.resolve(null);
  const controller = new AbortController();
  const timer = scheduleNetworkTimer(() => controller.abort(), SESSION_RECONCILE_TIMEOUT_MS);
  sessionReconcileKey = owner;
  sessionReconcileForceDetail = forceDetail;
  const operation = forceDetail
    ? refreshCurrentSessionMetadata({
      hydrateTimeline: true,
      viewportSnapshot,
      signal: controller.signal,
      forceDetail: true,
    })
    : refreshCurrentSessionMetadata({
      hydrateTimeline: true,
      viewportSnapshot,
      signal: controller.signal,
    });
  const promise = operation.catch(() => null).then(session => {
    if (owner === recoveryOwnerKey()) {
      if (!session || state.sessionHistoryError || state.sessionStatusError) {
        sessionReconcileRetry.failures = Math.min(6, sessionReconcileRetry.failures + 1);
        sessionReconcileRetry.after = Date.now() + Math.min(30000, 1000 * 2 ** (sessionReconcileRetry.failures - 1));
      } else sessionReconcileRetry = { owner, failures: 0, after: 0 };
    }
    return session;
  }).finally(() => {
    clearNetworkTimer(timer);
    if (sessionReconcilePromise === promise) {
      sessionReconcilePromise = null;
      sessionReconcileForceDetail = false;
    }
  });
  sessionReconcilePromise = promise;
  return promise;
}

function scheduleStreamReconnect({ immediate = false } = {}) {
  if (streamReconnectTimer || !state.pendingTurn || !state.turnId || !state.sessionId) {
    return;
  }
  if (document.visibilityState === 'hidden' || navigator.onLine === false) {
    return;
  }
  const attempt = streamReconnectAttempt;
  const baseDelay = Math.min(STREAM_RETRY_MAX_MS, STREAM_RETRY_BASE_MS * (2 ** Math.min(attempt, 8)));
  const jitter = 1 + ((Math.random() * 2 - 1) * STREAM_RETRY_JITTER);
  const delay = immediate ? 0 : Math.max(0, Math.round(baseDelay * jitter));
  const sessionId = state.sessionId;
  const turnId = state.turnId;
  streamReconnectAttempt += 1;
  streamReconnectTimer = scheduleNetworkTimer(() => {
    streamReconnectTimer = null;
    if (state.sessionId !== sessionId || state.turnId !== turnId || !state.pendingTurn) {
      return;
    }
    void recoverActiveTurnIfStreamUnhealthy({ forceReconnect: true, reconcile: false });
  }, delay);
}

function cancelStreamReconnect() {
  if (!streamReconnectTimer) {
    return;
  }
  clearNetworkTimer(streamReconnectTimer);
  streamReconnectTimer = null;
}

function scheduleNetworkTimer(callback, delay) {
  const schedule = typeof window?.setTimeout === 'function' ? window.setTimeout.bind(window) : setTimeout;
  const timer = schedule(callback, delay);
  timer?.unref?.();
  return timer;
}

function clearNetworkTimer(timer) {
  if (timer == null) {
    return;
  }
  const clear = typeof window?.clearTimeout === 'function' ? window.clearTimeout.bind(window) : clearTimeout;
  clear(timer);
}

function stopStream({ preserveRetryState = false } = {}) {
  if (!preserveRetryState) {
    cancelStreamReconnect();
    streamReconnectAttempt = 0;
  }
  if (state.streamAbortController) {
    state.streamAbortController.abort();
    state.streamAbortController = null;
  }
  activeStreamTurnId = '';
  state.streamIncludesWorkDetails = false;
}


function isRetryableStreamError(error) {
  return globalThis.CodexWebNetworkRecovery.retryable(error);
}

function apiFetch(path, options = {}) {
  return API_CLIENT.request(path, options);
}

function handleApiError(error, options = {}) {
  const payload = error?.payload || null;
  const code = payload?.error;
  const message = payload?.message || error?.message || 'Request failed';
  if (isTurnInterruptTimeoutMessage(message)) {
    state.error = '';
    if (state.pendingTurn) {
      state.status = 'Turn running';
      state.statusTone = 'warn';
    } else if (state.statusTone === 'danger') {
      state.status = 'Ready';
      state.statusTone = 'success';
    }
    render();
    return;
  }
  if (code === 'setup_required') {
    state.setupRequired = true;
    state.setupMessage = message;
    removeOptionalStoredValue(TOKEN_KEY);
    state.token = '';
    stopStream();
    render();
    return;
  }
  if (error?.status === 401 || (options.auth && error?.status === 403)) {
    let draftRetained = true;
    if ((promptDraftPersistTimer !== null || state.draftStorageFailed) && state.token && state.authSession?.principal) {
      draftRetained = persistPromptDrafts({ preserveOnAuthExpiry: true }) !== false;
    }
    removeOptionalStoredValue(TOKEN_KEY);
    state.token = '';
    state.setupRequired = false;
    const loginMessage = options.login ? message : 'Session expired';
    setLoggedOut(draftRetained ? loginMessage : `${t(loginMessage)}. ${t('Draft could not be saved on this device.')}`);
    return;
  }
  state.error = options.suppressComposerError ? '' : message;
  if (options.login) {
    state.loginError = message;
    state.status = 'Login required';
    state.statusTone = 'danger';
  } else {
    state.status = 'Request failed';
    state.statusTone = 'danger';
  }
  render();
}


function scrollTimelineToBottom() {
  restoreTimelineViewport(latestTimelineViewportSnapshot());
}

function rememberCurrentTimelineViewport() {
  if (!state.sessionId || (!isDesktopWorkspaceView() && state.view !== 'chat')) {
    return;
  }
  const snapshot = captureTimelineViewport();
  SESSION_READING.remember(snapshot);
  chatTimelineViewportSnapshot = {
    ...snapshot,
    sessionId: state.sessionId,
  };
}

function rememberedTimelineViewport() {
  if (!state.sessionId || chatTimelineViewportSnapshot?.sessionId !== state.sessionId) {
    return null;
  }
  return { ...chatTimelineViewportSnapshot };
}

function startCase(value) {
  return String(value)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (char) => char.toUpperCase());
}

function formatSummaryValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => typeof item === 'string' ? item : JSON.stringify(item)).join(', ');
  }
  if (typeof value === 'object' && value !== null) {
    return JSON.stringify(value);
  }
  return String(value);
}


function shorten(value, maxLength) {
  const text = String(value || '');
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 1)}…`;
}

function renderMarkdown(value, documentMode = false) {
  const text = String(value || '');
  const shared = isShareContext();
  const cached = markdownResultCache.get(text);
  if (cached && cached.documentMode === documentMode && cached.shared === shared) {
    markdownResultCache.delete(text); markdownResultCache.set(text, cached);
    return cached.html;
  }
  if (cached) {
    markdownResultCacheBytes -= cached.bytes;
    markdownResultCache.delete(text);
  }
  const result = MARKDOWN_RENDERER.renderMarkdown(text, { documentMode });
  // UTF-16 estimate for retained input and generated HTML, not a heap limit.
  const bytes = (text.length + result.length) * 2;
  if (text.length <= 50000 && bytes <= MAX_MARKDOWN_CACHE_BYTES && !exceedsMessageRenderBudget(text, true, result)) {
    markdownResultCache.set(text, { documentMode, shared, html: result, bytes });
    markdownResultCacheBytes += bytes;
    while (markdownResultCache.size > 100 || markdownResultCacheBytes > MAX_MARKDOWN_CACHE_BYTES) {
      const key = markdownResultCache.keys().next().value;
      markdownResultCacheBytes -= markdownResultCache.get(key).bytes;
      markdownResultCache.delete(key);
    }
  }
  return result;
}

function clearMarkdownCache() {
  markdownResultCache.clear();
  markdownResultCacheBytes = 0;
}

function canRenderSessionFileLink(value) {
  return !isShareContext() || isLegacyReportPath(value);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttribute(value) {
  return escapeHtml(value);
}

function setBoundedEntry(map, key, value, capacity) {
  map.delete(key); map.set(key, value);
  while (map.size > capacity) map.delete(map.keys().next().value);
}

function pruneRetainedWork() {
  const protectedTurns = new Set([state.turnId, state.latestTurnId, latestWorkDetailsTurnId(),
    state.workDetailsOpen ? state.workDetailsTurnId : '']);
  const removed = pruneWorkMaps(state.batches, state.approvals, protectedTurns, state.terminalTurnIds);
  if (!removed) return;
  workContentRevision++;
  // Legacy inline work rows must not keep evicted summaries alive. Messages
  // and canonical history remain authoritative and are never truncated here.
  if (removed.size) {
    state.timeline = state.timeline.flatMap(item => {
      if (item.kind !== 'work' || !item.batches?.some(batch => removed.has(batch.batchId))) return [item];
      const batches = item.batches.filter(batch => !removed.has(batch.batchId));
      return batches.length ? [{ ...item, batches }] : [];
    });
    invalidateTimelineIndexes();
  }
}
