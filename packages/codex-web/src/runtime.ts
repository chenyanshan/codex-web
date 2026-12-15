import type { FileUserInputStore } from './user_input_store.js';
import type { RuntimeMaintenance } from './runtime_maintenance.js';
import { CanonicalTimelineStore, type TimelineCheckpoint, type TimelineProjectionState } from './canonical_timeline.js';
import { busyHistory, ColdHistoryAdmission } from './cold_history_admission.js';
import { readRolloutTurnSnapshot, normalizeTurnSnapshotOutputTextContent, needsRolloutFinal } from './compat/rollout_turn_snapshot.js';
import { normalizeSessionName } from './session_name.js';
import crypto from 'node:crypto';
import { SessionDirectory } from './session_directory.js';
import { cacheSessionListSnapshot } from './session_list_page.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CodexAppClient,
  createStderrLogger,
  type CodexTurnInput,
  type TurnActivitySnapshot,
  type UserInputRequest,
  type UserInputResponse,
  type ProviderApprovalRequest,
  type ProviderConfigDefaults,
  type ProviderModelInfo,
  type ProviderSkillsListResult,
  type ProviderThreadGoal,
  type ProviderThreadListResult,
  type ProviderThreadStartResult,
  type ProviderThreadSummary,
  type ProviderThreadTurn,
  type ProviderThreadTurnItem,
  type ProviderTurnAttachment,
  type ProviderTurnProgress,
  type ProviderTurnResult,
  type ProviderTurnSessionSettings,
  type ProviderTurnWorkEvent,
  type ProviderUsageReport,
  resolveCodexHome,
} from '@codex-mobile-web-app/codex-native-api';
import { CodexWebEventBus } from './event_bus.js';
import {
  historyWorkSummary,
  mergeBoundedWorkSummary,
} from './event_memory.js';
import {
  createBatchCompletedEvent,
  isTerminalProviderTurnResult,
  normalizeApprovalBatchEvent,
  normalizeApprovalBatchUpdatedEvent,
  normalizeApprovalEvent,
  normalizeApprovalResolvedEvent,
  normalizeProgressEvent,
  normalizeTurnCompletedEvent,
  normalizeTurnFailedEvent,
  createEventId,
  normalizeTurnStartedEvent,
  normalizeWorkBatchEvents,
  type CodexWebEvent,
} from './event_model.js';
import { THREAD_WRITER_CONFLICT, THREAD_WRITER_CONFLICT_MESSAGE, isThreadWriterConflictMessage } from './thread_writer_conflict.js';
import type {
  CodexWebSessionSettingsStore,
  CodexWebStoredSessionSettings,
} from './session_settings_store.js';
import type {
  CodexWebSessionTimelineStore,
  CodexWebTimelineMessage,
} from './session_timeline_store.js';

const CODEX_WEB_MODEL_DEFAULTS_VERSION = 2;
const LEGACY_DEFAULT_MODEL = 'gpt-5.4';
const LEGACY_DEFAULT_REASONING_EFFORT = 'xhigh';
const SESSION_STATUS_SUMMARY_CACHE_MS = 5_000;
const THREAD_LIST_SNAPSHOT_CACHE_MS = 5_000;
const THREAD_LIST_PAGE_SIZE = 100;
const MAX_THREAD_LIST_PAGES = 10_000;
const THREAD_SUBSCRIPTION_GRACE_MS = 60_000;
const THREAD_UNSUBSCRIBE_RETRY_DELAYS_MS = [1_000, 5_000] as const;
const THREAD_CLOSING_RETRY_DELAYS_MS = [250, 750, 1_500] as const;
const MAX_HISTORY_PROJECTIONS = 32;
const MAX_HISTORY_PROJECTION_BYTES = 64 * 1024 * 1024;
const MAX_HISTORY_READ_SUBSCRIBERS = 32;
const MAX_PENDING_SETTINGS_WRITES = 32;
const MAX_SETTINGS_WRITES_PER_SESSION = 4;

interface CodexWebRuntimeLogger {
  debug?: (message: string) => void;
  info?: (message: string) => void;
  warn?: (message: string) => void;
  error?: (message: string) => void;
}

export interface CodexWebSession {
  id: string;
  cwd: string | null;
  projectName: string | null;
  title: string | null;
  updatedAt: number | null;
  preview: string | null;
  firstUserInput: string | null;
  lastUserInput: string | null;
  lastInputAt: number | null;
  listOrderAt?: number | null;
  favorite: boolean;
  favoriteOrder: number | null;
  goal?: ProviderThreadGoal | null;
  turnActivity?: TurnActivitySnapshot | null;
  userInputRequests?: UserInputRequest[];
  activeTurnId: string | null;
  activityState: CodexWebSessionActivityState;
  latestTurn?: { id: string; status: string } | null;
  lastBusinessActivityAt?: number | null;
  turnStartedAt?: number | null;
  settings: CodexWebStoredSessionSettings;
  thread: ProviderThreadSummary;
  timeline: CodexWebTimelineMessage[];
  timelineCheckpoint?: TimelineCheckpoint;
  historyUnavailable?: boolean;
}

export interface CodexWebTurnSnapshot {
  id: string;
  status: string | null;
  error: string | null;
  items: CodexWebTurnSnapshotItem[];
}

export interface CodexWebTurnSnapshotItem extends ProviderThreadTurnItem {
  content?: Array<{
    type: string;
    text: string;
  }>;
}

export type CodexWebSessionActivityState = 'running' | 'waiting_approval' | 'failed' | 'stale' | null;

export interface CodexWebRuntimeClient {
  on?(event: string, listener: (...args: any[]) => void): unknown;
  off?(event: string, listener: (...args: any[]) => void): unknown;
  getTurnActivity?(threadId: string, turnId?: string): TurnActivitySnapshot | null;
  getTurnDiff?(threadId: string, turnId: string): {text: string; bytes: number; truncated: boolean} | null;
  listUserInputRequests?(threadId?: string): UserInputRequest[];
  answerUserInput?(requestId: string, response: UserInputResponse, options: {beforeSend: () => Promise<void>}): Promise<UserInputRequest>;

  start?(): Promise<void>;
  getObservedTurnActivities?(): TurnActivitySnapshot[];
  request?(method: any, params: any): Promise<any>;
  stop?(): Promise<void> | void;
  listModels(): Promise<ProviderModelInfo[]>;
  readConfigDefaults?(args?: { cwd?: string | null }): Promise<ProviderConfigDefaults>;
  readUsage(): Promise<ProviderUsageReport | null>;
  diagnostics?(): Record<string, unknown>;
  listThreads(args?: {
    limit?: number;
    cursor?: string | null;
    searchTerm?: string | null;
    archived?: boolean | null;
  }): Promise<ProviderThreadListResult>;
  startThread(args?: {
    cwd?: string | null;
    title?: string | null;
    model?: string | null;
    serviceTier?: string | null;
    sandboxMode?: string;
    approvalPolicy?: string;
    ephemeral?: boolean | null;
    runtimeEnv?: Record<string, string | null>;
  }): Promise<ProviderThreadStartResult>;
  readThread(threadId: string, includeTurns?: boolean): Promise<ProviderThreadSummary | null>;
  resumeThread?(args: {
    threadId: string;
    approvalPolicy?: string | null;
    sandboxMode?: string | null;
    runtimeEnv?: Record<string, string | null>;
    developerInstructions?: string | null;
  }): Promise<unknown>;
  unsubscribeThread?(threadId: string): Promise<'notLoaded' | 'notSubscribed' | 'unsubscribed'>;
  listSkills?(args?: {
    cwd?: string | null;
    forceReload?: boolean;
  }): Promise<ProviderSkillsListResult>;
  getPendingApprovals?(args?: {
    threadId?: string | null;
    turnId?: string | null;
  }): ProviderApprovalRequest[];
  subscribeToApprovalRequests?(
    listener: (request: ProviderApprovalRequest) => Promise<void> | void,
    options?: { replayPending?: boolean },
  ): () => void;
  getThreadGoal?(threadId: string): Promise<ProviderThreadGoal | null>;
  setThreadGoal?(args: {
    threadId: string;
    origin?: 'user' | 'automatic';
    objective?: string | null;
    status?: string | null;
    suppressAutoTurn?: boolean;
  }): Promise<ProviderThreadGoal | null>;
  startThreadGoal?(args: {
    threadId: string;
    origin?: 'user' | 'automatic';
    objective?: string | null;
    status?: string | null;
    turnSettings?: Parameters<CodexAppClient['startThreadGoal']>[0]['turnSettings'];
    onGoalUpdated?: ((goal: ProviderThreadGoal | null) => Promise<void> | void) | null;
    onProgress?: ((progress: any) => Promise<void> | void) | null;
    onWorkEvent?: ((event: ProviderTurnWorkEvent) => Promise<void> | void) | null;
    onTurnStarted?: ((meta: Record<string, unknown>) => Promise<void> | void) | null;
    onApprovalRequest?: ((request: ProviderApprovalRequest) => Promise<void> | void) | null;
    timeoutMs?: number;
  }): Promise<{ goal: ProviderThreadGoal | null; turn: ProviderTurnResult }>;
  clearThreadGoal?(threadId: string, origin?: 'user' | 'automatic'): Promise<boolean>;
  setThreadName?(threadId: string, name: string): Promise<void>;
  archiveThread?(threadId: string): Promise<void>;
  unarchiveThread?(threadId: string): Promise<void>;
  writeConfigValue(args: {
    keyPath: string;
    value: unknown;
    mergeStrategy?: 'replace' | 'upsert';
    filePath?: string | null;
    expectedVersion?: string | null;
  }): Promise<void>;
  reloadMcpServers?(): Promise<void>;
  startTurn(args: {
    threadId: string;
    inputText: string;
    input?: CodexTurnInput[] | null;
    cwd?: string | null;
    model?: string | null;
    effort?: string | null;
    serviceTier?: string | null;
    personality?: string | null;
    sandboxMode?: string;
    approvalPolicy?: string;
    collaborationMode?: string;
    developerInstructions?: string;
    onProgress?: ((progress: any) => Promise<void> | void) | null;
    onWorkEvent?: ((event: ProviderTurnWorkEvent) => Promise<void> | void) | null;
    onTurnStarted?: ((meta: Record<string, unknown>) => Promise<void> | void) | null;
    onApprovalRequest?: ((request: ProviderApprovalRequest) => Promise<void> | void) | null;
    timeoutMs?: number;
  }): Promise<ProviderTurnResult>;
  steerTurn?(args: {
    threadId: string;
    expectedTurnId: string;
    input: CodexTurnInput[];
    clientUserMessageId?: string | null;
  }): Promise<{ turnId: string }>;
  waitForTurnResult?(args: {
    threadId: string;
    turnId: string;
    onProgress?: ((progress: any) => Promise<void> | void) | null;
    onWorkEvent?: ((event: ProviderTurnWorkEvent) => Promise<void> | void) | null;
    onApprovalRequest?: ((request: ProviderApprovalRequest) => Promise<void> | void) | null;
    timeoutMs: number;
  }): Promise<ProviderTurnResult>;
  interruptTurn(args: { threadId: string; turnId: string }): Promise<void>;
  respondToApproval(args: { requestId: string; option: 1 | 2 | 3 }): Promise<void>;
}

export interface CodexWebRuntimeOptions {
  codexBin: string;
  defaultCwd: string;
  client?: CodexWebRuntimeClient;
  eventBus?: CodexWebEventBus;
  settingsStore?: CodexWebSessionSettingsStore;
  timelineStore?: CodexWebSessionTimelineStore;
  canonicalTimelinePath?: string;
  canonicalTimelineMaxBytes?: number;
  canonicalTimelineMaxEntriesPerSession?: number;
  logger?: CodexWebRuntimeLogger;
  threadSubscriptionGraceMs?: number;
  threadUnsubscribeRetryDelaysMs?: readonly number[];
  threadClosingRetryDelaysMs?: readonly number[];
}

export interface ReadSessionStatusOptions {
  archived?: boolean;
}

export interface CreateSessionInput {
  cwd?: string | null;
  title?: string | null;
  settings?: Partial<ProviderTurnSessionSettings>;
  runtimeEnv?: Record<string, string | null>;
}

export interface UpdateSessionSettingsInput {
  model?: string | null;
  reasoningEffort?: string | null;
  serviceTier?: string | null;
  collaborationMode?: 'plan' | 'default' | null;
  personality?: 'friendly' | 'pragmatic' | 'none' | null;
  accessPreset?: 'read-only' | 'default' | 'full-access' | null;
  approvalPolicy?: string | null;
  sandboxMode?: string | null;
  locale?: string | null;
  metadata?: Record<string, unknown>;
}

export interface StartTurnInput {
  clientMessageId?: string;
  text: string;
  attachments?: ProviderTurnAttachment[];
  attachmentIds?: string[];
  settings?: Partial<ProviderTurnSessionSettings>;
  developerInstructions?: string;
  runtimeEnv?: Record<string, string | null>;
}

export interface AppendSessionTimelineEntryInput {
  clientMessageId?: string;
  id?: string | null;
  role: 'user' | 'assistant' | 'system';
  label?: string | null;
  meta?: string | null;
  text: string;
  severity?: 'error' | null;
  afterHistoryIndex?: number | null;
  afterHistoryId?: string | null;
}

export interface CodexWebCommandResult {
  type: 'command';
  command: {
    name: 'goal' | 'help';
    action: 'show' | 'set' | 'pause' | 'resume' | 'clear';
    message: string;
    goal: ProviderThreadGoal | null;
  };
  turnId?: string;
  session?: CodexWebSession | null;
}

export type CodexWebStartTurnResult = { turnId: string } | CodexWebCommandResult;

interface CodexWebTurnConflictError extends Error {
  code: 'turn_conflict';
  activeTurnId: string;
}

interface CodexWebActiveTurnNotSteerableError extends Error {
  code: 'active_turn_not_steerable';
}

export interface ListSessionsOptions {
  favorite?: boolean;
  archived?: boolean;
}

interface ThreadListSnapshot {
  threads: ProviderThreadSummary[];
  cachedAt: number;
}

interface ThreadSubscriptionLease {
  generation: number;
  timer: ReturnType<typeof setTimeout> | null;
}

interface TimelineProjection {
  version: string;
  state: TimelineProjectionState;
  history: Pick<CodexWebSession, 'thread' | 'timeline' | 'firstUserInput' | 'lastUserInput' | 'latestTurn'>;
  threadBytes: number;
  bytes: number;
}

interface TimelineRead {
  promise: Promise<void>;
  reconciliations: number;
  subscribers: Set<TimelineReadSubscriber>;
}

interface TimelineReadSubscriber {
  resolve(session: CodexWebSession | null): void;
  reject(error: unknown): void;
}

function invalidatedHistoryRead(): Error {
  return Object.assign(new Error('Codex Web runtime changed while reading session history'), {
    statusCode: 503, code: 'session_history_runtime_changed', retryable: true,
  });
}

export class CodexWebRuntime {
  private readonly lifecycleController = new AbortController();

  get lifecycleSignal(): AbortSignal { return this.lifecycleController.signal; }

  readonly client: CodexWebRuntimeClient;

  readonly eventBus: CodexWebEventBus;

  private activityRevision = 0;
  private nameRevision = 0;
  private readonly renameWrites = new Map<string, Promise<CodexWebSession | null>>();
  private readonly nameChanges = new Map<string, { revision: number; name: string }>();

  private readonly directorySessions = new WeakMap<ProviderThreadSummary[], {
    revision: string; items: CodexWebSession[];
  }>();

  private readonly threadScans = new Map<string, Promise<ProviderThreadSummary[]>>();

  private readonly directory = new SessionDirectory((args) => this.listProviderThreads(args));

  private readonly cacheMetrics = { historyBuilds: 0, historyHits: 0, historyOverlays: 0, historySubscriberRejections: 0 };

  diagnostics(): Record<string, unknown> {
    return { appServer: this.client.diagnostics?.() ?? null, directory: this.directory.diagnostics(), history: {
      ...this.cacheMetrics, retainedSessions: this.timelineProjections.size, coldReads: this.coldHistory.diagnostics(),
    } };
  }

  private readonly timelineProjections = new Map<string, TimelineProjection>();

  private readonly timelineWrites = new Map<string, Promise<CodexWebTimelineMessage | null>>();

  private readonly unavailableHistory = new Set<string>();

  private readonly fallbackLookups = new Map<string, Promise<ProviderThreadSummary | null>>();

  private readonly historyRevisions = new Map<string, number>();

  private readonly timelineReads = new Map<string, TimelineRead>();
  private readonly coldHistory = new ColdHistoryAdmission();
  private readonly unsubscribeTimelineEpochReset: () => void;
  private timelineReadGeneration = 0;

  private readonly businessActivity = new Map<string, { at: number; failed: boolean; interrupted?: boolean; startedAt?: number; latestTurn?: { id: string; status: string } }>();

  private readonly defaultCwd: string;

  private readonly orderWrites = new Map<string, Promise<void>>();
  private readonly settingsStore: CodexWebSessionSettingsStore | null;
  private readonly settingsWrites = new Map<string, { pending: number; tail: Promise<CodexWebSession | null> }>();
  private pendingSettingsWrites = 0;
  private replacingProvider = false;

  private readonly canonicalTimeline: CanonicalTimelineStore;
  getTimelineGeneration(sessionId: string): string | undefined { return this.canonicalTimeline.generation(sessionId); }
  getTimelineCheckpoint(sessionId: string): TimelineCheckpoint { return this.canonicalTimeline.checkpoint(sessionId); }

  private readonly timelineStore: CodexWebSessionTimelineStore | null;

  private settingsRevision: string | null = null;

  private settingsRefresh: Promise<void> | null = null;

  private readonly sessionSettings = new Map<string, CodexWebStoredSessionSettings>();

  private readonly threadSummaries = new Map<string, ProviderThreadSummary>();

  private readonly threadSummaryCachedAt = new Map<string, number>();

  private readonly threadListSnapshots = new Map<'active' | 'archived', ThreadListSnapshot>();

  private readonly threadListRefreshes = new Map<'active' | 'archived', Promise<ProviderThreadSummary[]>>();

  private readonly turnToThread = new Map<string, string>();

  private readonly activeTurnByThread = new Map<string, string>();

  private readonly approvalToTurn = new Map<string, string>();

  private readonly approvalDecisions = new Map<string, { decision: string; promise: Promise<void> }>();

  private readonly approvalToBatch = new Map<string, string>();

  private readonly activeTurns = new Map<string, Promise<ProviderTurnResult>>();

  private readonly workSummaries = new Map<string, Map<string, Record<string, unknown>>>();

  private readonly finalAnswerItemIds = new Map<string, string>();

  private readonly terminalTurns = new Set<string>();

  private readonly threadSubscriptionLeases = new Map<string, ThreadSubscriptionLease>();

  private readonly activeGoalThreads = new Set<string>();

  private readonly threadSubscriptionGraceMs: number;

  private readonly threadUnsubscribeRetryDelaysMs: readonly number[];

  private readonly threadClosingRetryDelaysMs: readonly number[];

  private unsubscribeApprovalRequests: (() => void) | null = null;

  private stopping = false;

  private readonly logger: CodexWebRuntimeLogger;

  constructor({
    codexBin,
    defaultCwd,
    logger = createStderrLogger({ envVar: 'CODEX_WEB_DEBUG' }),
    client = new CodexAppClient({ codexCliBin: codexBin, logger }),
    eventBus = new CodexWebEventBus(),
    settingsStore,
    timelineStore,
    canonicalTimelinePath,
    canonicalTimelineMaxBytes,
    canonicalTimelineMaxEntriesPerSession,
    threadSubscriptionGraceMs = THREAD_SUBSCRIPTION_GRACE_MS,
    threadUnsubscribeRetryDelaysMs = THREAD_UNSUBSCRIBE_RETRY_DELAYS_MS,
    threadClosingRetryDelaysMs = THREAD_CLOSING_RETRY_DELAYS_MS,
  }: CodexWebRuntimeOptions) {
    this.client = client;
    this.client.on?.('turn_activity', this.onTurnActivity);
    this.client.on?.('user_input_request', this.onUserInput);
    this.client.on?.('user_input_updated', this.onUserInput);
    this.eventBus = eventBus;
    this.unsubscribeTimelineEpochReset = eventBus.subscribeToReset(() => {
      this.coldHistory.cancelAllWaiting(invalidatedHistoryRead());
      for (const turnId of this.activityEmissions.keys()) this.clearActivityEmission(turnId);
    });
    this.defaultCwd = defaultCwd;
    this.settingsStore = settingsStore ?? null;
    this.timelineStore = timelineStore ?? null;
    this.canonicalTimeline = new CanonicalTimelineStore({ path: canonicalTimelinePath, maxBytes: canonicalTimelineMaxBytes, maxEntriesPerSession: canonicalTimelineMaxEntriesPerSession });
    this.logger = logger;
    this.threadSubscriptionGraceMs = normalizeDelay(threadSubscriptionGraceMs);
    this.threadUnsubscribeRetryDelaysMs = threadUnsubscribeRetryDelaysMs.map(normalizeDelay);
    this.threadClosingRetryDelaysMs = threadClosingRetryDelaysMs.map(normalizeDelay);
    if (typeof this.client.subscribeToApprovalRequests === 'function') {
      this.unsubscribeApprovalRequests = this.client.subscribeToApprovalRequests(
        (request) => this.captureApprovalRequest(request),
        { replayPending: true },
      );
    } else {
      this.replayPendingApprovals();
    }
  }

  private maintenance: RuntimeMaintenance | null = null;
  setRuntimeMaintenance(maintenance: RuntimeMaintenance): void { this.maintenance = maintenance; }
  runtimeVersionStatus(): { runningVersion: string | null; protocolVersion: string } {
    const diagnostics = this.client.diagnostics?.() as any;
    return { runningVersion: diagnostics?.connected === false ? null : diagnostics?.server?.version ?? null, protocolVersion: '0.163.0' };
  }
  async inspectRuntimeActivity(): Promise<{idle: boolean; reasons: string[]}> {
    const reasons: string[] = [];
    if (this.activeTurns.size || this.activeTurnByThread.size) reasons.push('Active turns');
    if (this.pendingSettingsWrites) reasons.push('Pending session settings writes');
    if (this.activeGoalThreads.size) reasons.push('Active goals');
    if ((this.client.getPendingApprovals?.() ?? []).length) reasons.push('Pending approvals');
    if ((this.client.listUserInputRequests?.() ?? []).some(q => q.status === 'pending' || q.status === 'delivery_unknown')) reasons.push('Unresolved questions');
    if (!this.client.request) return {idle:false, reasons:[...reasons, 'Global activity unavailable']};
    const ids = new Set<string>();
    const cursors = new Set<string>();
    let cursor: string | null = null;
    do {
      const loaded = await this.client.request('thread/loaded/list', { cursor, limit: 50 });
      if (!Array.isArray(loaded?.data)) return { idle: false, reasons: [...reasons, 'Loaded thread state unknown'] };
      for (const id of loaded.data) {
        if (typeof id !== 'string') return { idle: false, reasons: ['Unexpected loaded thread state'] };
        ids.add(id);
      }
      if (ids.size > 256) return { idle: false, reasons: ['Loaded thread inspection limit reached; global idle is unknown'] };
      cursor = loaded.nextCursor ?? null;
      if (cursor && (cursors.has(cursor) || cursors.size >= 8)) return { idle: false, reasons: ['Loaded thread pagination is incomplete'] };
      if (cursor) cursors.add(cursor);
    } while (cursor);
    const loadedIds = [...ids];
    for (let offset = 0; offset < loadedIds.length; offset += 8) {
      const threads = await Promise.all(loadedIds.slice(offset, offset + 8).map(id => this.client.readThread(id, false)));
      if (threads.some(thread => thread?.runtimeStatus?.type !== 'idle')) reasons.push('Loaded thread active or idle state unconfirmed');
      if (this.client.getThreadGoal) {
        const goals = await Promise.all(loadedIds.slice(offset, offset + 8).map(async id => {
          const goal = await this.client.getThreadGoal!(id);
          this.rememberThreadGoal(id, goal);
          return goal;
        }));
        if (goals.some(goal => goal?.status.trim().toLowerCase() === 'active')) reasons.push('Active goals');
      }
    }
    return { idle: reasons.length === 0, reasons: [...new Set(reasons)] };
  }
  async applyInstalledRuntime(): Promise<{runningVersion: string | null}> {
    this.lifecycleSignal.throwIfAborted();
    const activity = await this.inspectRuntimeActivity();
    this.lifecycleSignal.throwIfAborted();
    if (!activity.idle || this.pendingSettingsWrites || this.replacingProvider) throw new Error('Runtime is not idle');
    if (!this.client.stop || !this.client.start) throw new Error('Owned app-server restart is unavailable');
    this.replacingProvider = true;
    this.timelineReadGeneration += 1;
    this.coldHistory.cancelAllWaiting(invalidatedHistoryRead());
    try {
      await this.client.stop();
      // Old readers may finish after stop; drain their rejected requests before invalidating caches.
      await this.drainInFlightOperations();
      this.lifecycleSignal.throwIfAborted();
      for (const lease of this.threadSubscriptionLeases.values()) if (lease.timer) clearTimeout(lease.timer);
      this.threadSubscriptionLeases.clear();
      this.threadListSnapshots.clear();
      this.threadSummaryCachedAt.clear();
      this.threadSummaries.clear();
      this.timelineProjections.clear();
      this.unavailableHistory.clear();
      this.approvalDecisions.clear();
      this.approvalToTurn.clear();
      this.approvalToBatch.clear();
      this.workSummaries.clear();
      this.finalAnswerItemIds.clear();
      this.activeGoalThreads.clear();
      this.businessActivity.clear();
      this.historyRevisions.clear();
      this.nameChanges.clear();
      for (const emission of this.activityEmissions.values()) if (emission.timer) clearTimeout(emission.timer);
      this.activityEmissions.clear();
      this.directory.invalidate();
      // Even failed initialization invalidates prior RPC identities and stream subscriptions.
      this.eventBus.resetEpoch();
      await this.client.start();
      await Promise.all([this.listModels(), this.readConfigDefaults()]);
      return { runningVersion: this.runtimeVersionStatus().runningVersion };
    } finally {
      this.replacingProvider = false;
    }
  }

  private readonly activityEmissions = new Map<string, { key: string; at: number; revision: number; timer?: ReturnType<typeof setTimeout>; pending?: TurnActivitySnapshot }>();
  private clearActivityEmission(turnId: string): void {
    const prior = this.activityEmissions.get(turnId);
    if (prior?.timer) clearTimeout(prior.timer);
    this.activityEmissions.delete(turnId);
  }
  private readonly onTurnActivity = (activity: TurnActivitySnapshot): void => {
    if (this.stopping || this.terminalTurns.has(activity.turnId)) return;
    const key = JSON.stringify([activity.health, activity.observation, activity.compaction, activity.plan,
      (activity.tools ?? []).map(({ itemId, kind, status }) => [itemId, kind, status]),
      (activity.agents ?? []).map(({ threadId, status }) => [threadId, status])]);
    const prior = this.activityEmissions.get(activity.turnId);
    if (prior && activity.revision <= Math.max(prior.revision, prior.pending?.revision ?? 0)) return;
    if (prior?.key === key && Date.now() - prior.at < 250) {
      prior.pending = activity;
      if (!prior.timer) prior.timer = setTimeout(() => {
        prior.timer = undefined;
        const latest = prior.pending; prior.pending = undefined;
        if (latest) this.onTurnActivity(latest);
      }, 250 - (Date.now() - prior.at));
      prior.timer.unref();
      return;
    }
    this.clearActivityEmission(activity.turnId);
    this.activityEmissions.set(activity.turnId, { key, at: Date.now(), revision: activity.revision });
    while (this.activityEmissions.size > 200) this.clearActivityEmission(this.activityEmissions.keys().next().value!);
    this.eventBus.append(activity.turnId, { id: crypto.randomUUID(), type: 'turn.activity',
      threadId: activity.threadId, turnId: activity.turnId, activity });
  };
  private userInputReceiptStore: Pick<FileUserInputStore, 'resolveRequest'> | null = null;
  setUserInputReceiptStore(store: Pick<FileUserInputStore, 'resolveRequest'>): void { this.userInputReceiptStore = store; }
  private readonly onUserInput = (request: UserInputRequest): void => {
    if (request.status === 'resolved' || request.status === 'expired') {
      void this.userInputReceiptStore?.resolveRequest(request.requestId, request.status).catch(error => {
        this.logger.warn?.(`Could not persist question resolution: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
    if (this.stopping) return;
    this.eventBus.append(request.turnId, { id: crypto.randomUUID(), type: 'user_input.updated',
      threadId: request.threadId, turnId: request.turnId, request });
  };
  getTurnActivity(threadId: string, turnId?: string): TurnActivitySnapshot | null {
    return this.client.getTurnActivity?.(threadId, turnId) ?? null;
  }
  getTurnDiff(threadId: string, turnId: string) {
    return this.client.getTurnDiff?.(threadId, turnId) ?? null;
  }
  listUserInputRequests(threadId: string): UserInputRequest[] {
    return this.client.listUserInputRequests?.(threadId) ?? [];
  }
  async answerUserInput(threadId: string, requestId: string, response: UserInputResponse, beforeSend: () => Promise<void>) {
    const request = this.listUserInputRequests(threadId).find(item => item.requestId === requestId);
    if (!request || !this.client.answerUserInput) throw new Error('Question is unavailable or expired');
    return this.client.answerUserInput(requestId, response, { beforeSend });
  }

  async listModels(): Promise<ProviderModelInfo[]> {
    return this.client.listModels();
  }

  async readConfigDefaults(): Promise<ProviderConfigDefaults | null> {
    if (typeof this.client.readConfigDefaults !== 'function') {
      return null;
    }
    try {
      return await this.client.readConfigDefaults({ cwd: this.defaultCwd });
    } catch (error) {
      this.logger.warn?.(`Could not read Codex config defaults: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  async readUsage(): Promise<ProviderUsageReport | null> {
    if (typeof this.client.readUsage !== 'function') {
      return null;
    }
    return this.client.readUsage();
  }

  async hasAvailableSkill(name: string, cwd: string | null = null): Promise<boolean> {
    if (typeof this.client.listSkills !== 'function') {
      return false;
    }
    try {
      const result = await this.client.listSkills({ cwd, forceReload: false });
      return result.skills.some((skill) => skill.enabled && skill.name === name);
    } catch (error) {
      this.logger.warn?.(`Could not read Codex skill catalog: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    this.maintenance?.dispose();
    this.client.off?.('turn_activity', this.onTurnActivity);
    this.client.off?.('user_input_request', this.onUserInput);
    this.client.off?.('user_input_updated', this.onUserInput);
    this.lifecycleController.abort(new Error('Codex Web runtime stopped'));
    this.unsubscribeTimelineEpochReset();
    this.coldHistory.cancelAllWaiting(invalidatedHistoryRead());
    this.directory.stop();
    // Stop the provider first so active turns and paginated reads reject, then
    // drain every in-flight operation before dropping the maps that own them.
    // This prevents late finally callbacks from retaining runtime state after
    // shutdown while avoiding a deadlock on active turn promises.
    const clientStop = Promise.resolve()
      .then(() => (typeof this.client.stop === 'function' ? this.client.stop() : undefined))
      .catch(() => {});
    await Promise.allSettled([clientStop, this.drainInFlightOperations()]);
    this.timelineProjections.clear();
    this.businessActivity.clear();
    this.historyRevisions.clear();
    this.unavailableHistory.clear();
    await Promise.all([this.timelineStore?.dispose?.(), this.settingsStore?.dispose?.()]);
    this.stopping = true;
    for (const lease of this.threadSubscriptionLeases.values()) {
      if (lease.timer) {
        clearTimeout(lease.timer);
      }
    }
    this.threadSubscriptionLeases.clear();
    this.activeGoalThreads.clear();
    this.unsubscribeApprovalRequests?.();
    this.unsubscribeApprovalRequests = null;
    this.sessionSettings.clear();
    this.threadSummaries.clear();
    this.threadSummaryCachedAt.clear();
    this.threadListSnapshots.clear();
    this.turnToThread.clear();
    this.activeTurnByThread.clear();
    this.approvalToTurn.clear();
    this.approvalToBatch.clear();
    this.activeTurns.clear();
    this.workSummaries.clear();
    this.finalAnswerItemIds.clear();
    this.terminalTurns.clear();
    for (const turnId of this.activityEmissions.keys()) this.clearActivityEmission(turnId);
    this.canonicalTimeline.close();
  }

  private async drainInFlightOperations(): Promise<void> {
    await Promise.allSettled([
      ...[...this.timelineReads.values()].map((entry) => entry.promise),
      ...this.timelineWrites.values(),
      ...this.threadScans.values(),
      ...this.threadListRefreshes.values(),
      ...this.fallbackLookups.values(),
      ...this.renameWrites.values(),
      ...this.orderWrites.values(),
      ...[...this.settingsWrites.values()].map((entry) => entry.tail),
      ...[...this.approvalDecisions.values()].map((entry) => entry.promise),
      ...this.activeTurns.values(),
    ]);
    this.timelineReads.clear();
    this.timelineWrites.clear();
    this.threadScans.clear();
    this.threadListRefreshes.clear();
    this.fallbackLookups.clear();
    this.renameWrites.clear();
    this.orderWrites.clear();
    this.settingsWrites.clear();
    this.nameChanges.clear();
    this.approvalDecisions.clear();
    this.activeTurns.clear();
  }

  async listSessions(options: ListSessionsOptions = {}): Promise<CodexWebSession[]> {
    await this.primeSessionSettingsCache();
    if (options.favorite === true) {
      return this.listFavoriteSessions();
    }
    const threads = await this.readCompleteThreadList(options.archived === true);
    return Promise.all(threads
      .filter((thread) => typeof thread.threadId === 'string' && thread.threadId)
      .map((thread) => this.toSessionSummary(thread)));
  }

  async listSessionDirectory(options: ListSessionsOptions & { complete?: boolean } = {}): Promise<{ items: CodexWebSession[]; complete: boolean }> {
    await this.primeSessionSettingsCache();
    if (options.favorite) return { items: await this.listFavoriteSessions(), complete: true };
    const result = await this.directory.read(options.archived === true, options.complete === true);
    const revision = `${this.settingsRevision}:${this.activityRevision}:${Math.floor(Date.now() / 10_000)}`;
    const cached = this.directorySessions.get(result.threads);
    if (cached?.revision === revision) return { items: cached.items, complete: result.complete };
    const threads = new Map(result.threads.map((thread) => [thread.threadId, thread]));
    // Locally observed attention is independent of the paginated provider directory.
    if (!options.archived) for (const [id, thread] of this.threadSummaries) {
      if (this.activeTurnByThread.has(id) || this.businessActivity.get(id)?.failed) threads.set(id, thread);
    }
    const items = await Promise.all([...threads.values()].map((thread) => this.toSessionSummary(thread)));
    cacheSessionListSnapshot(items);
    this.directorySessions.set(result.threads, { revision, items });
    return { items, complete: result.complete };
  }

  async readSessionMetadata(sessionId: string): Promise<CodexWebSession | null> {
    return this.readSessionStatus(sessionId, { archived: true });
  }

  /** Timeline entries and provider turns are shared read-only snapshots. Metadata belongs to each read. */
  async readSessionTimeline(sessionId: string, { signal }: { signal?: AbortSignal } = {}): Promise<CodexWebSession | null> {
    signal?.throwIfAborted();
    const generation = this.timelineReadVersion();
    this.assertTimelineReadCurrent(generation);
    const key = `${generation}:${sessionId}`;
    let read = this.timelineReads.get(key);
    if (!read) {
      const finish = (deliver: (subscriber: TimelineReadSubscriber) => void) => {
        if (this.timelineReads.get(key) === entry) this.timelineReads.delete(key);
        for (const subscriber of entry.subscribers) deliver(subscriber);
      };
      const entry: TimelineRead = {
        reconciliations: 0, subscribers: new Set(),
        promise: Promise.resolve().then(() => this.readTimelineProjection(sessionId, generation, key, entry))
          .then(session => finish(subscriber => subscriber.resolve(session)),
            error => finish(subscriber => subscriber.reject(error))),
      };
      this.timelineReads.set(key, entry);
      read = entry;
    }
    const session = await this.subscribeToTimelineRead(key, read, signal);
    signal?.throwIfAborted();
    this.assertTimelineReadCurrent(generation);
    if (!session) return null;
    const { timeline, thread: { turns, ...threadMetadata }, ...metadata } = session;
    return { ...structuredClone(metadata), thread: { ...structuredClone(threadMetadata), turns }, timeline };
  }

  private subscribeToTimelineRead(key: string, read: TimelineRead, signal?: AbortSignal): Promise<CodexWebSession | null> {
    if (read.subscribers.size >= MAX_HISTORY_READ_SUBSCRIBERS) {
      this.cacheMetrics.historySubscriberRejections += 1;
      throw busyHistory();
    }
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        read.subscribers.delete(subscriber);
        signal?.removeEventListener('abort', abort);
      };
      const subscriber: TimelineReadSubscriber = {
        resolve: session => { cleanup(); resolve(session); },
        reject: error => { cleanup(); reject(error); },
      };
      const abort = () => {
        const error = signal?.reason;
        subscriber.reject(error);
        if (!read.subscribers.size && this.coldHistory.cancelWaiting(key, error) && this.timelineReads.get(key) === read) {
          this.timelineReads.delete(key);
        }
      };
      read.subscribers.add(subscriber);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }

  private async readTimelineProjection(sessionId: string, generation: string, key: string, read: TimelineRead): Promise<CodexWebSession | null> {
    const assertCurrent = () => {
      this.assertTimelineReadCurrent(generation);
      if (read.subscribers.size) return;
      if (this.timelineReads.get(key) === read) this.timelineReads.delete(key);
      throw new DOMException('Session history read was cancelled.', 'AbortError');
    };
    assertCurrent();
    const metadata = await this.readSessionMetadata(sessionId);
    assertCurrent();
    let localRevision = metadata ? await this.timelineStore?.revision?.(sessionId) ?? '' : '';
    assertCurrent();
    if (!metadata) {
      this.timelineProjections.delete(sessionId);
      return null;
    }
    const historyRevision = this.historyRevisions.get(sessionId) ?? 0;
    const version = (updatedAt: number | null, revision: number) => `${generation}:${updatedAt}:${revision}:${localRevision}`;
    const cached = this.timelineProjections.get(sessionId);
    const state = cached && this.canonicalTimeline.projectionState(sessionId);
    if (cached && state && cached.version === version(metadata.updatedAt, historyRevision) && !this.unavailableHistory.has(sessionId)
      && cached.state.generation === state.generation && cached.state.historyDigest === state.historyDigest) {
      if (cached.state.revision === state.revision) {
        this.cacheMetrics.historyHits += 1;
        return sessionFromTimelineProjection(metadata, cached.history, state);
      }
      if (cached.state.revision < state.revision) {
        // Live writes advance the revision. Reuse out-of-retention history and replace the retained rows.
        const timeline = mergeCanonicalTimeline(cached.history.timeline, this.canonicalTimeline.list(sessionId));
        if (sameTimelineCheckpoint(state, this.canonicalTimeline.projectionState(sessionId))) {
          this.cacheMetrics.historyOverlays += 1;
          const history = { ...cached.history, timeline: freezeHistory(timeline) };
          this.rememberTimelineProjection(sessionId, { version: cached.version, state, history, threadBytes: cached.threadBytes });
          return sessionFromTimelineProjection(metadata, history, state);
        }
      }
    }

    return this.coldHistory.run(key, async (wasQueued) => {
      assertCurrent();
      if (wasQueued) {
        localRevision = await this.timelineStore?.revision?.(sessionId) ?? '';
        assertCurrent();
      }
      const buildRevision = this.historyRevisions.get(sessionId) ?? 0;
      this.timelineProjections.delete(sessionId);
      this.cacheMetrics.historyBuilds += 1;
      let session: CodexWebSession | null;
      try {
        session = await this.readSessionDetail(sessionId, assertCurrent);
      } finally {
        assertCurrent();
      }
      if (session?.historyUnavailable) throw Object.assign(new Error('This Codex provider cannot read this session history yet.'), { code: 'history_unavailable' });
      if (!session) return null;
      const { turns, ...threadMetadata } = session.thread;
      const history = {
        thread: { ...structuredClone(threadMetadata), turns: freezeHistory(structuredClone(turns)) },
        timeline: freezeHistory(session.timeline),
        firstUserInput: session.firstUserInput,
        lastUserInput: session.lastUserInput,
        latestTurn: session.latestTurn && { ...session.latestTurn },
      };
      const current = this.canonicalTimeline.projectionState(sessionId);
      if (current && sameTimelineCheckpoint(current, session.timelineCheckpoint)
        && buildRevision === (this.historyRevisions.get(sessionId) ?? 0)
        && read.reconciliations === 1) {
        const threadBytes = serializedThreadBytes(history.thread);
        this.rememberTimelineProjection(sessionId, { version: version(session.updatedAt, buildRevision), state: current, history, threadBytes });
      }
      return { ...session, ...history };
    });
  }

  private timelineReadVersion(): string {
    return `${this.eventBus.epoch}:${this.timelineReadGeneration}`;
  }

  private assertTimelineReadCurrent(generation: string): void {
    if (this.stopping || this.replacingProvider || generation !== this.timelineReadVersion()) throw invalidatedHistoryRead();
  }

  private rememberTimelineProjection(sessionId: string, projection: Omit<TimelineProjection, 'bytes'>): void {
    this.timelineProjections.delete(sessionId);
    const remaining = MAX_HISTORY_PROJECTION_BYTES - projection.threadBytes;
    if (remaining < 2) return;
    const bytes = projection.threadBytes + serializedHistoryBytes(projection.history.timeline, remaining);
    if (bytes > MAX_HISTORY_PROJECTION_BYTES) return;
    let total = bytes;
    for (const item of this.timelineProjections.values()) total += item.bytes;
    this.timelineProjections.set(sessionId, { ...projection, bytes });
    for (const [id, item] of this.timelineProjections) {
      if (this.timelineProjections.size <= MAX_HISTORY_PROJECTIONS && total <= MAX_HISTORY_PROJECTION_BYTES) break;
      this.timelineProjections.delete(id);
      total -= item.bytes;
    }
  }

  private async readCompleteThreadList(archived: boolean): Promise<ProviderThreadSummary[]> {
    const key = archived ? 'archived' : 'active';
    const cached = this.threadListSnapshots.get(key);
    if (cached && Date.now() - cached.cachedAt <= THREAD_LIST_SNAPSHOT_CACHE_MS) {
      return cached.threads;
    }
    const existingRefresh = this.threadListRefreshes.get(key);
    if (existingRefresh) {
      return existingRefresh;
    }
    const revision = this.nameRevision;
    const refresh = this.scanCompleteThreadList(archived)
      .then((items) => {
        const threads = items.map((thread) => this.applyThreadName(thread, revision));
        this.threadListSnapshots.set(key, { threads, cachedAt: Date.now() });
        return threads;
      })
      .catch((error) => {
        if (!cached) {
          throw error;
        }
        this.logger.warn?.(`Could not refresh ${key} thread catalog; using the previous complete snapshot: ${error instanceof Error ? error.message : String(error)}`);
        return cached.threads;
      })
      .finally(() => {
        if (this.threadListRefreshes.get(key) === refresh) {
          this.threadListRefreshes.delete(key);
        }
      });
    this.threadListRefreshes.set(key, refresh);
    return refresh;
  }

  private scanCompleteThreadList(archived: boolean): Promise<ProviderThreadSummary[]> {
    const generation = this.timelineReadVersion();
    const key = `${generation}:${archived}`;
    const pending = this.threadScans.get(key);
    if (pending) return pending;
    const scan = this.scanThreadPages(archived, generation).finally(() => this.threadScans.delete(key));
    this.threadScans.set(key, scan);
    return scan;
  }

  private async scanThreadPages(archived: boolean, generation: string): Promise<ProviderThreadSummary[]> {
    const threads: ProviderThreadSummary[] = [];
    const threadIds = new Set<string>();
    const seenCursors = new Set<string>();
    let cursor: string | null = null;
    let pageCount = 0;
    do {
      if (cursor) this.assertTimelineReadCurrent(generation);
      const result = await this.listProviderThreads({
        limit: THREAD_LIST_PAGE_SIZE,
        cursor,
        archived,
      });
      for (const thread of result.items) {
        if (!thread.threadId || threadIds.has(thread.threadId)) {
          continue;
        }
        threadIds.add(thread.threadId);
        threads.push(thread);
      }
      const nextCursor = result.nextCursor;
      if (!nextCursor) {
        return threads;
      }
      if (seenCursors.has(nextCursor)) {
        throw new Error(`Codex thread/list repeated cursor ${nextCursor}`);
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
      pageCount += 1;
      if (pageCount >= MAX_THREAD_LIST_PAGES) {
        throw new Error(`Codex thread/list exceeded ${MAX_THREAD_LIST_PAGES} pages`);
      }
    } while (cursor);
    return threads;
  }

  private invalidateThreadListSnapshots(): void {
    this.directory.invalidate();
    for (const snapshot of this.threadListSnapshots.values()) {
      snapshot.cachedAt = 0;
    }
  }

  private async listFavoriteSessions(): Promise<CodexWebSession[]> {
    const favoriteIds = this.favoriteSessionIds();
    if (!favoriteIds.length) {
      return [];
    }
    const threads = await Promise.all(favoriteIds.map((threadId) => this.readFavoriteThreadSummary(threadId)));
    const sessions = await Promise.all(threads
      .filter((thread): thread is ProviderThreadSummary => Boolean(thread?.threadId))
      .map((thread) => this.toSessionSummary(thread)));
    return sessions.sort((left, right) => (left.favoriteOrder ?? Number.MAX_SAFE_INTEGER) - (right.favoriteOrder ?? Number.MAX_SAFE_INTEGER)
      || (right.listOrderAt ?? 0) - (left.listOrderAt ?? 0));
  }

  private async readFavoriteThreadSummary(threadId: string): Promise<ProviderThreadSummary | null> {
    return this.readTurnFreeThreadSummary(threadId);
  }

  private async readTurnFreeThreadSummary(threadId: string): Promise<ProviderThreadSummary | null> {
    try {
      const thread = await this.readProviderThread(threadId, false);
      if (thread) {
        return thread;
      }
    } catch (error) {
      if (!isUnavailableThreadError(error)) {
        throw error;
      }
    }
    if (typeof this.client.resumeThread !== 'function') {
      return null;
    }
    try {
      await this.resumeThreadWithSessionSettings(threadId);
    } catch (error) {
      if (isUnavailableThreadError(error)) {
        return null;
      }
      throw error;
    }
    try {
      return await this.readProviderThread(threadId, false);
    } catch (error) {
      if (isUnavailableThreadError(error)) {
        return null;
      }
      throw error;
    }
  }

  async createSession(input: CreateSessionInput = {}): Promise<CodexWebSession> {
    return this.maintenance
      ? this.maintenance.withExecution(() => this.createSessionAdmitted(input))
      : this.createSessionAdmitted(input);
  }
  private async createSessionAdmitted(input: CreateSessionInput): Promise<CodexWebSession> {
    const initialSettings = await this.mergeSettings(null, input.settings);
    const started = await this.client.startThread({
      cwd: input.cwd ?? this.defaultCwd,
      title: input.title ?? null,
      model: initialSettings.model,
      serviceTier: initialSettings.serviceTier,
      sandboxMode: initialSettings.sandboxMode ?? 'danger-full-access',
      approvalPolicy: initialSettings.approvalPolicy ?? 'never',
      ephemeral: false,
      ...(input.runtimeEnv ? { runtimeEnv: input.runtimeEnv } : {}),
    });
    this.retainThreadSubscription(started.threadId);
    try {
      this.invalidateThreadListSnapshots();
      const thread = await this.requireThread(started.threadId);
      const effectiveSettings = mergeEffectiveModelSettings(initialSettings, started);
      await this.persistSessionSettings(started.threadId, {
        ...effectiveSettings,
        bridgeSessionId: started.threadId,
        listOrderAt: Date.now(),
        updatedAt: Date.now(),
      });
      return await this.toSession(thread);
    } finally {
      this.scheduleThreadSubscriptionRelease(started.threadId);
    }
  }

  async readSession(sessionId: string, options: { submissionBaseline?: boolean } = {}): Promise<CodexWebSession | null> {
    return this.readSessionDetail(sessionId, undefined, options.submissionBaseline);
  }

  private async readSessionDetail(sessionId: string, assertCurrent?: () => void, submissionBaseline = false): Promise<CodexWebSession | null> {
    const readCheckpoint = this.canonicalTimeline.checkpoint(sessionId);
    const thread = await this.readThreadSummary(sessionId, assertCurrent);
    assertCurrent?.();
    if (!thread) {
      const archivedThread = await this.readArchivedThreadSummary(sessionId, assertCurrent);
      assertCurrent?.();
      return archivedThread ? await this.toSession(archivedThread, readCheckpoint, assertCurrent) : null;
    }
    this.replayPendingApprovals(sessionId);
    // Delivery recovery needs fresh native turn IDs. A new turn performs its
    // own fresh conflict check and reconciliation after the receipt is durable.
    // Active threads still need the full observer/steer path immediately.
    if (submissionBaseline && !this.activeTurnIdForThread(sessionId, thread)) {
      const summary = await this.toSessionSummary(thread);
      if (!summary.activeTurnId) return { ...summary, thread };
    }
    const session = await this.toSession(thread, readCheckpoint, assertCurrent);
    assertCurrent?.();
    this.observeRecoveredTurn(session);
    return this.withThreadGoal(session, assertCurrent);
  }

  async readTurnSnapshot(sessionId: string, turnId: string): Promise<CodexWebTurnSnapshot | null> {
    const thread = await this.readProviderThread(sessionId, true);
    const turn = thread?.turns?.find((item) => item.id === turnId);
    const legacyRecovery = this.client.diagnostics?.().legacyRolloutRecovery !== false;
    if (!turn) {
      return legacyRecovery ? readRolloutTurnSnapshot(thread?.path, turnId) : null;
    }
    const items = (Array.isArray(turn.items) ? turn.items : []).map(normalizeTurnSnapshotItem);
    // Empty or legacy response-item projections may need a final-answer repair.
    // Official item snapshots, including tool-only turns, are authoritative.
    if (legacyRecovery && needsRolloutFinal(items)) {
      const rolloutFinal = (await readRolloutTurnSnapshot(thread?.path, turnId))?.items.at(-1);
      if (rolloutFinal) {
        items.push(rolloutFinal);
      }
    }
    return {
      id: turn.id,
      status: turn.status,
      error: turn.error,
      items,
    };
  }

  async isSessionArchived(sessionId: string): Promise<boolean> {
    return (await this.readArchivedThreadSummary(sessionId)) !== null;
  }

  async readSessionStatus(
    sessionId: string,
    options: ReadSessionStatusOptions = {},
  ): Promise<CodexWebSession | null> {
    await this.primeSessionSettingsCache();
    const cachedThread = this.threadSummaries.get(sessionId) ?? null;
    const cachedAt = this.threadSummaryCachedAt.get(sessionId) ?? 0;
    const useCachedThread = cachedThread !== null && Date.now() - cachedAt <= SESSION_STATUS_SUMMARY_CACHE_MS;
    let thread = useCachedThread ? cachedThread : await this.readTurnFreeThreadSummary(sessionId);
    if (!thread && options.archived === true) {
      thread = await this.readArchivedThreadSummary(sessionId);
    }
    if (!thread) {
      this.threadSummaries.delete(sessionId);
      this.threadSummaryCachedAt.delete(sessionId);
      return null;
    }
    this.replayPendingApprovals(sessionId);
    // Reading a cached summary must not extend the provider freshness window.
    const summary = await this.toSessionSummary(thread, !useCachedThread);
    return { ...summary, turnActivity: this.getTurnActivity(sessionId, summary.activeTurnId ?? undefined),
      userInputRequests: this.listUserInputRequests(sessionId) };
  }

  renameSession(sessionId: string, name: string): Promise<CodexWebSession | null> {
    const previous = this.renameWrites.get(sessionId);
    const write = (previous ? previous.catch(() => null) : Promise.resolve()).then(() => this.renameSessionNow(sessionId, name))
      .finally(() => { if (this.renameWrites.get(sessionId) === write) this.renameWrites.delete(sessionId); });
    this.renameWrites.set(sessionId, write);
    return write;
  }

  private async renameSessionNow(sessionId: string, name: string): Promise<CodexWebSession | null> {
    const normalizedName = normalizeSessionName(name);
    if (!normalizedName) throw new Error('Invalid session name');
    name = normalizedName;
    const thread = await this.readProviderThread(sessionId, false);
    if (!thread) return null;
    if (!this.client.setThreadName) throw new Error('Thread naming is not supported by this Codex runtime');
    // Resolve settings before the write: success never depends on a second provider read.
    const session = await this.toSessionSummary(thread);
    try { await this.client.setThreadName(sessionId, name); } catch (error) {
      if (isUnavailableThreadError(error)) return null;
      throw error;
    }
    this.nameChanges.set(sessionId, { revision: ++this.nameRevision, name });
    while (this.nameChanges.size > MAX_TURN_THREAD_MAPPINGS) this.nameChanges.delete(this.nameChanges.keys().next().value!);
    this.activityRevision += 1;
    this.directory.updateName(sessionId, name);
    for (const snapshot of this.threadListSnapshots.values()) {
      snapshot.threads = snapshot.threads.map((item) => item.threadId === sessionId ? { ...item, title: name } : item);
    }
    this.rememberThreadSummary({ ...thread, title: name });
    return { ...session, title: name, thread: { ...session.thread, title: name } };
  }

  private applyThreadName(thread: ProviderThreadSummary, revision: number): ProviderThreadSummary {
    const change = this.nameChanges.get(thread.threadId);
    return change && change.revision > revision ? { ...thread, title: change.name } : thread;
  }

  private async readProviderThread(threadId: string, includeTurns: boolean): Promise<ProviderThreadSummary | null> {
    const revision = this.nameRevision;
    try {
      const thread = await this.client.readThread(threadId, includeTurns);
      return thread ? this.applyThreadName(thread, revision) : null;
    } catch (error) {
      if (isUnavailableThreadError(error)) return null;
      throw error;
    }
  }

  private async listProviderThreads(args: Parameters<CodexWebRuntimeClient['listThreads']>[0]): Promise<ProviderThreadListResult> {
    const revision = this.nameRevision;
    const page = await this.client.listThreads(args);
    return { ...page, items: page.items.map((thread) => this.applyThreadName(thread, revision)) };
  }

  async updateSessionSettings(
    sessionId: string,
    patch: UpdateSessionSettingsInput,
  ): Promise<CodexWebSession | null> {
    this.lifecycleSignal.throwIfAborted();
    const entry = this.settingsWrites.get(sessionId) ?? { pending: 0, tail: Promise.resolve(null) };
    if (this.replacingProvider || this.pendingSettingsWrites >= MAX_PENDING_SETTINGS_WRITES
      || entry.pending >= MAX_SETTINGS_WRITES_PER_SESSION) {
      throw Object.assign(new Error('Session settings are busy. Try again.'), { statusCode: 503, code: 'session_settings_busy' });
    }
    entry.pending += 1;
    this.pendingSettingsWrites += 1;
    // A browser timeout can leave an earlier write waiting for the provider.
    // Set the order before that read so a retry cannot commit ahead of it.
    entry.tail = entry.tail.catch(() => null).then(async () => {
      this.lifecycleSignal.throwIfAborted();
      const thread = await this.readThreadSummary(sessionId);
      this.lifecycleSignal.throwIfAborted();
      if (!thread) return null;
      const nextSettings = await this.mergeSettings(sessionId, patch);
      this.lifecycleSignal.throwIfAborted();
      await this.persistSessionSettings(sessionId, nextSettings);
      this.lifecycleSignal.throwIfAborted();
      return this.toSession(thread);
    }).finally(() => {
      this.pendingSettingsWrites -= 1;
      if (--entry.pending === 0) this.settingsWrites.delete(sessionId);
    });
    this.settingsWrites.set(sessionId, entry);
    return entry.tail;
  }

  async archiveSession(sessionId: string): Promise<boolean> {
    if (typeof this.client.archiveThread !== 'function') {
      throw new Error('Thread archive is not supported by this Codex runtime');
    }
    const current = await this.getStoredSessionSettings(sessionId);
    let thread: ProviderThreadSummary | null = null;
    try {
      thread = await this.readThreadSummary(sessionId);
    } catch (error) {
      if (!isUnavailableThreadError(error)) {
        throw error;
      }
    }
    if (thread) {
      await this.ensureSessionListOrder(thread);
      await this.client.archiveThread(sessionId);
      this.invalidateThreadListSnapshots();
      this.activeGoalThreads.delete(sessionId);
      this.scheduleThreadSubscriptionRelease(sessionId);
    } else if (!current?.favorite) {
      return false;
    } else {
      await this.deleteLocalSessionState(sessionId, { deleteTimeline: true });
    }
    return true;
  }

  async unarchiveSession(sessionId: string): Promise<CodexWebSession | null> {
    if (typeof this.client.unarchiveThread !== 'function') {
      throw new Error('Thread unarchive is not supported by this Codex runtime');
    }
    if ((await this.getSessionSettings(sessionId)).listOrderAt == null) {
      // Read metadata before restoration can change provider updatedAt; never load history for ordering.
      let thread = this.threadSummaries.get(sessionId) ?? null;
      if (!thread) {
        try { thread = await this.readProviderThread(sessionId, false); }
        catch (error) {
          this.logger.warn?.(`Could not read pre-restore ordering metadata for ${sessionId}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      await this.ensureSessionListOrder(thread ?? {
        threadId: sessionId, cwd: null, title: null, updatedAt: null, preview: '', turns: [],
      });
    }
    await this.client.unarchiveThread(sessionId);
    this.invalidateThreadListSnapshots();
    return this.readSession(sessionId);
  }

  async appendSessionTimelineEntry(
    sessionId: string,
    input: AppendSessionTimelineEntryInput,
  ): Promise<CodexWebTimelineMessage | null> {
    const entry = normalizeSessionTimelineEntry(sessionId, input);
    if (!entry) {
      return null;
    }
    if (!this.timelineStore) {
      return this.canonicalTimeline.upsert(sessionId, publicSessionTimelineEntry(entry));
    }
    const previous = this.timelineWrites.get(sessionId);
    const write = (async () => {
      await previous;
      if (this.timelineStore!.upsert) await this.timelineStore!.upsert(sessionId, entry);
      else {
        const existing = await this.timelineStore!.list(sessionId);
        const next = upsertSessionTimelineEntry(existing, entry);
        await this.timelineStore!.replace(sessionId, next);
      }
      this.timelineProjections.delete(sessionId);
      return this.canonicalTimeline.upsert(sessionId, publicSessionTimelineEntry(entry));
    })().finally(() => { if (this.timelineWrites.get(sessionId) === write) this.timelineWrites.delete(sessionId); });
    this.timelineWrites.set(sessionId, write);
    return write;
  }

  async updateSessionFavorite(
    sessionId: string,
    favorite: boolean,
    favoriteOrder?: number | null,
  ): Promise<CodexWebSession | null> {
    const current = await this.getStoredSessionSettings(sessionId);
    if (favorite && current?.favorite === true && favoriteOrder !== undefined) {
      const settings = {
        ...current,
        favorite: true,
        favoriteOrder: favoriteOrder ?? current.favoriteOrder ?? this.nextFavoriteOrder(),
        updatedAt: Date.now(),
      };
      await this.persistSessionSettings(sessionId, settings);
      return this.toStoredFavoriteSession(sessionId, settings);
    }
    if (!favorite && current?.favorite === true) {
      const settings = {
        ...current,
        favorite: false,
        favoriteOrder: null,
        updatedAt: Date.now(),
      };
      await this.persistSessionSettings(sessionId, settings);
      let thread: ProviderThreadSummary | null = null;
      try {
        thread = await this.readThreadSummary(sessionId);
      } catch (error) {
        if (!isUnavailableThreadError(error)) {
          throw error;
        }
      }
      return thread ? await this.toSession(thread) : null;
    }
    const thread = await this.readThreadSummary(sessionId);
    if (!thread) {
      return null;
    }
    const existing = await this.getSessionSettings(sessionId);
    const settings = {
      ...existing,
      favorite,
      favoriteOrder: favorite ? favoriteOrder ?? existing.favoriteOrder ?? this.nextFavoriteOrder() : null,
      updatedAt: Date.now(),
    };
    await this.persistSessionSettings(sessionId, settings);
    return await this.toSession(thread);
  }

  async reloadRuntime(): Promise<{ mcpServersReloaded: boolean }> {
    if (typeof this.client.reloadMcpServers !== 'function') {
      return { mcpServersReloaded: false };
    }
    await this.client.reloadMcpServers();
    return { mcpServersReloaded: true };
  }

  async startTurn(sessionId: string, input: StartTurnInput): Promise<CodexWebStartTurnResult> {
    const goalCommand = parseGoalSlashCommand(input.text);
    const allowDuringDrain = goalCommand != null && ['show', 'pause', 'clear'].includes(goalCommand.action);
    return this.maintenance
      ? this.maintenance.withExecution(() => this.startTurnAdmitted(sessionId, input), { allowDuringDrain })
      : this.startTurnAdmitted(sessionId, input);
  }
  private async startTurnAdmitted(sessionId: string, input: StartTurnInput): Promise<CodexWebStartTurnResult> {
    input = { ...input, developerInstructions: [input.developerInstructions,
      'For downloadable output files, prefer artifacts/ within the current project and return explicit Markdown file links. The project uploads/ directory is reserved for managed user attachments; do not put generated output there or guess a user subdirectory. If an existing output there cannot be opened, copy only the requested file to artifacts/ without deleting the original or overwriting different content, then link the copy.',
    ].filter(Boolean).join('\n\n') };
    const session = await this.readSession(sessionId);
    if (!session) {
      throw new Error(`Unknown session: ${sessionId}`);
    }
    this.invalidateThreadListSnapshots();
    const helpCommand = parseHelpSlashCommand(input.text);
    if (helpCommand) {
      await this.ensureThreadReadyForTurn(sessionId, input.runtimeEnv);
      const result = createHelpCommandResult();
      await this.appendCommandTimeline(sessionId, input.text, result.command, timelineMessagesFromThread(session.thread), input.clientMessageId);
      await this.recordAcceptedInstruction(sessionId);
      return {
        ...result,
        session: await this.readSession(sessionId),
      };
    }
    const goalCommand = parseGoalSlashCommand(input.text);
    if (goalCommand) {
      if (goalCommand.action === 'set' || goalCommand.action === 'resume') {
        const conflictingTurnId = this.conflictingActiveTurnId(session);
        if (conflictingTurnId) {
          throw createTurnConflictError(sessionId, conflictingTurnId);
        }
        await this.persistSessionSettings(sessionId, await this.mergeSettings(sessionId, input.settings));
      }
      await this.ensureThreadReadyForTurn(sessionId, input.runtimeEnv, input.developerInstructions);
      if (goalCommand.action === 'set' || goalCommand.action === 'resume') {
        return this.startGoalCommandTurn(session, input, goalCommand, await this.getSessionSettings(sessionId));
      }
      const result = await this.handleGoalCommand(sessionId, goalCommand);
      await this.appendCommandTimeline(sessionId, input.text, result.command, timelineMessagesFromThread(session.thread), input.clientMessageId);
      await this.recordAcceptedInstruction(sessionId);
      return {
        ...result,
        session: await this.readSession(sessionId),
      };
    }
    const conflictingTurnId = this.conflictingActiveTurnId(session);
    if (conflictingTurnId) {
      throw createTurnConflictError(sessionId, conflictingTurnId);
    }
    let settings = await this.mergeSettings(sessionId, input.settings);
    await this.persistSessionSettings(sessionId, settings);
    await this.ensureThreadReadyForTurn(sessionId, input.runtimeEnv, input.developerInstructions);
    settings = await this.getSessionSettings(sessionId);
    this.logDebug('turn_start_requested', {
      sessionId,
      textLength: input.text.length,
      attachmentCount: Array.isArray(input.attachments) ? input.attachments.length : 0,
      cwd: session.cwd ?? this.defaultCwd,
      model: settings.model,
      reasoningEffort: settings.reasoningEffort,
      serviceTier: settings.serviceTier,
      sandboxMode: settings.sandboxMode ?? 'danger-full-access',
      approvalPolicy: settings.approvalPolicy ?? 'never',
      collaborationMode: settings.collaborationMode ?? 'default',
    });
    const codexInput = buildCodexTurnInput(input.text, input.attachments);
    return this.startTrackedTurn({
      session,
      // Persist the same attachment-bearing prompt that Codex receives so a
      // timeline reload can reconstruct the upload links before history syncs.
      userInput: { ...input, text: codexInput?.find(item => item.type === 'text')?.text ?? input.text },
      start: (callbacks) => this.client.startTurn({
        threadId: sessionId,
        inputText: input.text,
        input: codexInput,
        cwd: session.cwd ?? this.defaultCwd,
        model: settings.model,
        effort: settings.reasoningEffort,
        serviceTier: settings.serviceTier,
        personality: settings.personality ?? null,
        sandboxMode: settings.sandboxMode ?? 'danger-full-access',
        approvalPolicy: settings.approvalPolicy ?? 'never',
        collaborationMode: settings.collaborationMode ?? 'default',
        developerInstructions: input.developerInstructions ?? '',
        ...callbacks,
      }),
    });
  }

  private startTrackedTurn({
    session,
    start,
    buildStartedResult = (turnId) => ({ turnId }),
    failureHistoryOffset = 1,
    userInput,
  }: {
    session: CodexWebSession;
    start: (callbacks: {
      onTurnStarted: (meta: Record<string, unknown>) => Promise<void>;
      onProgress: (progress: any) => Promise<void>;
      onWorkEvent: (event: ProviderTurnWorkEvent) => Promise<void>;
      onApprovalRequest: (request: ProviderApprovalRequest) => Promise<void>;
    }) => Promise<ProviderTurnResult>;
    buildStartedResult?: (turnId: string) => CodexWebStartTurnResult;
    failureHistoryOffset?: number;
    userInput?: StartTurnInput;
  }): Promise<CodexWebStartTurnResult> {
    const sessionId = session.id;
    this.retainThreadSubscription(sessionId);
    let startedTurnId = '';
    let resolveStarted: ((value: CodexWebStartTurnResult) => void) | null = null;
    let rejectStarted: ((reason?: unknown) => void) | null = null;
    const startedPromise = new Promise<CodexWebStartTurnResult>((resolve, reject) => {
      resolveStarted = resolve;
      rejectStarted = reject;
    });
    const markTurnStarted = (turnId: string, raw: unknown): boolean => {
      if (!turnId || startedTurnId) {
        return false;
      }
      startedTurnId = turnId;
      this.rememberTurnThread(turnId, sessionId);
      this.rememberActiveTurn(sessionId, turnId);
      this.markThreadSummaryActive(sessionId);
      if (userInput) this.append(turnId, { id: createEventId(), type: 'user.message', turnId, threadId: sessionId,
        text: userInput.text, canonicalKey: 'initial-user', clientMessageId: userInput.clientMessageId });
      this.append(turnId, normalizeTurnStartedEvent({
        turnId,
        threadId: sessionId,
        raw,
      }));
      this.logDebug('turn_started', {
        sessionId,
        turnId,
        raw: summarizeRuntimeValue(raw),
      });
      try {
        const startedResult = buildStartedResult(turnId);
        void this.recordAcceptedInstruction(sessionId).then(() => resolveStarted?.(startedResult));
      } catch (error) {
        rejectStarted?.(error);
        throw error;
      }
      return true;
    };
    const runPromise = start({
      onTurnStarted: async (meta) => {
        markTurnStarted(String(meta.turnId ?? ''), meta);
      },
      onProgress: async (progress) => {
        if (startedTurnId) {
          this.captureTurnProgress(startedTurnId, sessionId, progress);
        }
      },
      onWorkEvent: async (event) => {
        if (startedTurnId) {
          this.captureTurnWorkEvent(startedTurnId, event);
        }
      },
      onApprovalRequest: async (request) => {
        this.captureApprovalRequest(request, startedTurnId || null, sessionId);
      },
    }).then((result) => {
      const resultTurnId = String(result.turnId ?? '');
      markTurnStarted(resultTurnId, result);
      if (!startedTurnId) {
        throw new Error('Turn started without turn id');
      }
      this.logDebug('turn_result', {
        sessionId,
        turnId: startedTurnId,
        result: summarizeRuntimeTurnResult(result),
      });
      const normalizedEvents = normalizeTurnCompletedEvent({
        turnId: startedTurnId,
        threadId: sessionId,
        result,
        itemId: finalAnswerItemIdFromResult(result) ?? this.finalAnswerItemIds.get(startedTurnId),
      });
      this.logDebug('turn_normalized_events', {
        sessionId,
        turnId: startedTurnId,
        events: normalizedEvents.map((event) => summarizeRuntimeEvent(event)),
      });
      for (const event of normalizedEvents) {
        this.append(startedTurnId, event);
      }
      if (isTerminalProviderTurnResult(result)) {
        this.cleanupFinishedTurn(startedTurnId);
      }
      return result;
    }).catch(async (error: unknown) => {
      if (isObservationInterruptedError(error)) {
        if (error && typeof error === 'object' && 'timelinePersistenceFailed' in error) rejectStarted?.(error);
        if (startedTurnId) this.appendObservationInterrupted(sessionId, startedTurnId);
        else { rejectStarted?.(error); this.scheduleThreadSubscriptionRelease(sessionId); }
        throw error;
      }
      if (!startedTurnId) {
        rejectStarted?.(error);
        this.scheduleThreadSubscriptionRelease(sessionId);
      }
      const turnId = startedTurnId || `turn_failed_${sessionId}`;
      const failureMessage = publicRuntimeTurnFailureMessage(error);
      this.logDebug('turn_error', {
        sessionId,
        turnId,
        error: summarizeRuntimeError(error),
      });
      const event = normalizeTurnFailedEvent({
        turnId,
        threadId: sessionId,
        error: failureMessage === 'Turn failed' ? new Error(failureMessage) : error,
      });
      this.logDebug('turn_normalized_events', {
        sessionId,
        turnId,
        events: [summarizeRuntimeEvent(event)],
      });
      this.append(turnId, event);
      await this.appendFailedTurnTimeline(
        sessionId,
        turnId,
        failureMessage,
        timelineMessagesFromThread(session.thread).length + failureHistoryOffset,
      );
      if (startedTurnId) {
        this.cleanupFinishedTurn(startedTurnId);
      }
      throw error;
    });
    runPromise.catch(() => {});
    startedPromise.then((started) => {
      const turnId = String(started.turnId || '');
      if (!turnId) {
        return;
      }
      this.activeTurns.set(turnId, runPromise);
      runPromise.finally(() => {
        if (this.activeTurns.get(turnId) === runPromise) {
          this.activeTurns.delete(turnId);
        }
      }).catch(() => {});
    }).catch(() => {});
    return startedPromise;
  }

  private startGoalCommandTurn(
    session: CodexWebSession,
    input: StartTurnInput,
    command: ParsedGoalSlashCommand,
    settings: CodexWebStoredSessionSettings,
  ): Promise<CodexWebStartTurnResult> {
    let commandResult: CodexWebCommandResult | null = null;
    const action = command.action === 'resume' ? 'resume' : 'set';
    return this.startTrackedTurn({
      session,
      failureHistoryOffset: 2,
      buildStartedResult: (turnId) => {
        if (!commandResult) {
          throw new Error('Goal turn started before the goal update completed');
        }
        return { ...commandResult, turnId };
      },
      start: (callbacks) => this.requireGoalStarter()({
        threadId: session.id,
        origin: 'user',
        objective: action === 'set' ? command.objective : null,
        status: 'active',
        turnSettings: {
          cwd: session.cwd ?? this.defaultCwd,
          model: settings.model,
          effort: settings.reasoningEffort,
          serviceTier: settings.serviceTier,
          personality: settings.personality ?? null,
          sandboxMode: settings.sandboxMode ?? 'danger-full-access',
          approvalPolicy: settings.approvalPolicy ?? 'never',
          collaborationMode: settings.collaborationMode ?? 'default',
          developerInstructions: input.developerInstructions ?? '',
        },
        onGoalUpdated: async (goal) => {
          this.rememberThreadGoal(session.id, goal);
          commandResult = createGoalCommandResult({
            action,
            goal,
            message: goal
              ? `${action === 'resume' ? 'Goal resumed' : 'Goal set'}: ${goal.objective}`
              : action === 'resume' ? 'Goal resumed.' : 'Goal set.',
          });
          await this.appendCommandTimeline(
            session.id,
            input.text,
            commandResult.command,
            timelineMessagesFromThread(session.thread),
            input.clientMessageId,
          );
        },
        ...callbacks,
      }).then(({ turn }) => turn),
    });
  }

  private async handleGoalCommand(
    sessionId: string,
    command: ParsedGoalSlashCommand,
  ): Promise<CodexWebCommandResult> {
    if (command.action === 'show') {
      const goal = await this.requireGoalReader()(sessionId);
      this.rememberThreadGoal(sessionId, goal);
      return createGoalCommandResult({
        action: 'show',
        goal,
        message: formatGoalMessage(goal),
      });
    }
    if (command.action === 'clear') {
      await this.requireGoalClearer()(sessionId, 'user');
      this.rememberThreadGoal(sessionId, null);
      return createGoalCommandResult({
        action: 'clear',
        goal: null,
        message: 'Goal cleared.',
      });
    }
    if (command.action === 'pause') {
      const goal = await this.requireGoalSetter()({
        threadId: sessionId,
        origin: 'user',
        objective: null,
        status: 'paused',
        suppressAutoTurn: true,
      });
      this.rememberThreadGoal(sessionId, goal);
      return createGoalCommandResult({
        action: 'pause',
        goal,
        message: goal ? `Goal paused: ${goal.objective}` : 'Goal paused.',
      });
    }
    throw new Error('Active goal commands must start a managed turn');
  }

  private requireGoalReader(): (threadId: string) => Promise<ProviderThreadGoal | null> {
    if (typeof this.client.getThreadGoal !== 'function') {
      throw new Error('Goal commands are not supported by this Codex runtime');
    }
    return this.client.getThreadGoal.bind(this.client);
  }

  private requireGoalSetter(): (args: {
    threadId: string;
    origin?: 'user' | 'automatic';
    objective?: string | null;
    status?: string | null;
    suppressAutoTurn?: boolean;
  }) => Promise<ProviderThreadGoal | null> {
    if (typeof this.client.setThreadGoal !== 'function') {
      throw new Error('Goal commands are not supported by this Codex runtime');
    }
    return this.client.setThreadGoal.bind(this.client);
  }

  private requireGoalStarter(): NonNullable<CodexWebRuntimeClient['startThreadGoal']> {
    if (typeof this.client.startThreadGoal !== 'function') {
      throw new Error('Goal auto-start is not supported by this Codex runtime');
    }
    return this.client.startThreadGoal.bind(this.client);
  }

  private requireGoalClearer(): (threadId: string, origin?: 'user' | 'automatic') => Promise<boolean> {
    if (typeof this.client.clearThreadGoal !== 'function') {
      throw new Error('Goal commands are not supported by this Codex runtime');
    }
    return this.client.clearThreadGoal.bind(this.client);
  }

  async interruptTurn(turnId: string): Promise<void> {
    const sessionId = this.turnToThread.get(turnId);
    if (!sessionId) {
      throw new Error(`Unknown turn: ${turnId}`);
    }
    await this.client.interruptTurn({ threadId: sessionId, turnId });
  }

  async steerTurn(
    turnId: string,
    input: StartTurnInput,
    clientUserMessageId: string | null = null,
  ): Promise<{ turnId: string }> {
    const sessionId = this.turnToThread.get(turnId);
    if (!sessionId) {
      throw new Error(`Unknown turn: ${turnId}`);
    }
    return this.steerTurnForThread(sessionId, turnId, input, clientUserMessageId);
  }

  threadIdForTurn(turnId: string): string | null {
    return this.turnToThread.get(turnId) ?? null;
  }

  threadIdForApproval(approvalId: string): string | null {
    const turnId = this.approvalToTurn.get(approvalId);
    return turnId ? this.threadIdForTurn(turnId) : null;
  }

  async interruptTurnForThread(threadId: string, turnId: string): Promise<void> {
    const ownerThreadId = this.threadIdForTurn(turnId);
    if (ownerThreadId !== threadId) {
      throw new Error(`Turn ${turnId} does not belong to thread ${threadId}.`);
    }
    await this.client.interruptTurn({ threadId, turnId });
  }

  async steerTurnForThread(
    threadId: string,
    expectedTurnId: string,
    input: StartTurnInput,
    clientUserMessageId: string | null = null,
  ): Promise<{ turnId: string }> {
    return this.maintenance
      ? this.maintenance.withExecution(() => this.steerTurnAdmitted(threadId, expectedTurnId, input, clientUserMessageId))
      : this.steerTurnAdmitted(threadId, expectedTurnId, input, clientUserMessageId);
  }
  private async steerTurnAdmitted(threadId: string, expectedTurnId: string, input: StartTurnInput,
    clientUserMessageId: string | null): Promise<{turnId:string}> {
    const steerTurn = this.client.steerTurn;
    if (typeof steerTurn !== 'function') {
      throw createActiveTurnNotSteerableError('This Codex runtime does not support turn steering.');
    }
    const ownerThreadId = this.threadIdForTurn(expectedTurnId);
    if (ownerThreadId !== threadId) {
      throw new Error(`Turn ${expectedTurnId} does not belong to thread ${threadId}.`);
    }
    try {
      const codexInput = buildCodexTurnInput(input.text, input.attachments) ?? [{
        type: 'text' as const,
        text: input.text,
        text_elements: [],
      }];
      const result = await steerTurn.call(this.client, {
        threadId,
        expectedTurnId,
        input: codexInput,
        clientUserMessageId,
      });
      if (result.turnId !== expectedTurnId) {
        throw new Error(`Codex turn/steer returned unexpected turn id ${result.turnId}.`);
      }
      this.rememberTurnThread(expectedTurnId, threadId);
      this.rememberActiveTurn(threadId, expectedTurnId);
      this.markThreadSummaryActive(threadId);
      this.historyRevisions.set(threadId, (this.historyRevisions.get(threadId) ?? 0) + 1);
      this.timelineProjections.delete(threadId);
      this.logDebug('turn_steered', {
        sessionId: threadId,
        turnId: expectedTurnId,
        textLength: input.text.length,
        attachmentCount: Array.isArray(input.attachments) ? input.attachments.length : 0,
        clientUserMessageId,
      });
      this.append(expectedTurnId, { id: createEventId(), type: 'user.message', turnId: expectedTurnId, threadId,
        ...(Array.isArray(input.attachments) && input.attachments.length ? { attachments: input.attachments } : {}),
        text: codexInput.find(item => item.type === 'text')?.text ?? input.text, clientMessageId: input.clientMessageId ?? (clientUserMessageId ? crypto.createHash('sha256').update(clientUserMessageId).digest('hex').slice(0, 24) : undefined) });
      await this.recordAcceptedInstruction(threadId);
      return { turnId: expectedTurnId };
    } catch (error) {
      if (isActiveTurnNotSteerableError(error)) {
        throw preserveActiveTurnNotSteerableError(error);
      }
      throw error;
    }
  }

  resolveApproval(
    approvalId: string,
    decision: 'accept' | 'accept_for_session' | 'deny',
  ): Promise<void> {
    const pending = this.approvalDecisions.get(approvalId);
    if (pending) {
      return pending.decision === decision ? pending.promise : Promise.reject(new Error('Approval decision is already being sent.'));
    }
    const promise = this.sendApprovalDecision(approvalId, decision);
    this.approvalDecisions.set(approvalId, { decision, promise });
    void promise.finally(() => this.approvalDecisions.delete(approvalId)).catch(() => {});
    return promise;
  }

  private async sendApprovalDecision(
    approvalId: string,
    decision: 'accept' | 'accept_for_session' | 'deny',
  ): Promise<void> {
    const turnId = this.approvalToTurn.get(approvalId);
    if (!turnId) {
      throw Object.assign(new Error(`Unknown approval: ${approvalId}`), { code: 'approval_not_found' });
    }
    const option = mapApprovalDecision(decision);
    try {
      await this.client.respondToApproval({ requestId: approvalId, option });
    } catch (error) {
      if ((error as { code?: string } | null)?.code === 'approval_not_found') {
        this.approvalToTurn.delete(approvalId);
        this.approvalToBatch.delete(approvalId);
        const threadId = this.turnToThread.get(turnId);
        if (threadId) this.scheduleThreadSubscriptionRelease(threadId);
      }
      throw error;
    }
    this.append(turnId, normalizeApprovalResolvedEvent({
      turnId,
      approvalId,
      decision: mapResolvedDecision(decision),
    }));
    this.append(turnId, createBatchCompletedEvent({
      turnId,
      batchId: this.approvalToBatch.get(approvalId) ?? approvalId,
      status: mapResolvedDecision(decision),
    }));
    this.approvalToTurn.delete(approvalId);
    this.approvalToBatch.delete(approvalId);
    const threadId = this.turnToThread.get(turnId);
    if (threadId) {
      this.scheduleThreadSubscriptionRelease(threadId);
    }
  }

  async resolveApprovalForThread(
    threadId: string,
    approvalId: string,
    decision: 'accept' | 'accept_for_session' | 'deny',
  ): Promise<void> {
    const ownerThreadId = this.threadIdForApproval(approvalId);
    if (ownerThreadId !== threadId) {
      throw new Error(`Approval ${approvalId} does not belong to thread ${threadId}.`);
    }
    await this.resolveApproval(approvalId, decision);
  }

  getTurnEvents(turnId: string, afterId?: string | number | null) {
    return this.eventBus.list(turnId, afterId);
  }

  getTurnEventReplay(
    turnId: string,
    afterId?: string | number | null,
    requestedEpoch?: string | null,
  ) {
    const replay = this.eventBus.replay(turnId, afterId, requestedEpoch);
    const snapshot = this.getTurnEventSnapshot(turnId);
    if (replay.snapshotComplete && snapshot.length !== this.eventBus.snapshot(turnId).length) replay.snapshotComplete = false;
    return { ...replay, snapshot };
  }

  getTurnEventSnapshot(turnId: string) {
    this.canonicalTimeline.flush();
    const sessionId = this.turnToThread.get(turnId);
    return this.eventBus.snapshot(turnId).flatMap(entry => {
      if (!sessionId || !entry.event.timeline) return [entry];
      const message = this.canonicalTimeline.find(sessionId, entry.event.timeline.id);
      if (!message) return [];
      const event = { ...entry.event, timeline: message.timeline, timelineCheckpoint: this.canonicalTimeline.checkpoint(sessionId) };
      if (event.type === 'user.message') return [{ ...entry, event: { ...event, text: message.text } }];
      if (event.type === 'assistant.delta' || event.type === 'assistant.final') {
        return [{ ...entry, event: { ...event, text: message.text, delta: undefined, eventType: message.lifecycle === 'completed' ? 'completed' as const : 'started' as const } as CodexWebEvent }];
      }
      return [{ ...entry, event }];
    });
  }

  hasActiveTurn(turnId: string): boolean {
    return this.activeTurns.has(turnId);
  }

  subscribeToTurn(turnId: string, listener: (entry: { event: CodexWebEvent; sequence: number }) => void) {
    return this.eventBus.subscribe(turnId, listener);
  }

  private captureApprovalRequest(
    request: ProviderApprovalRequest,
    fallbackTurnId: string | null = null,
    fallbackThreadId: string | null = null,
  ): void {
    const requestId = String(request.requestId ?? '').trim();
    const threadId = String(request.threadId ?? fallbackThreadId ?? '').trim();
    const turnId = String(request.turnId ?? fallbackTurnId ?? this.activeTurnIdForThread(threadId) ?? '').trim();
    if (!requestId || !threadId || !turnId) {
      this.logDebug('approval_unroutable', {
        requestId,
        threadId,
        turnId: request.turnId ?? null,
      });
      return;
    }
    if (this.approvalToTurn.get(requestId) === turnId) {
      return;
    }
    this.rememberTurnThread(turnId, threadId);
    this.rememberActiveTurn(threadId, turnId);
    this.approvalToTurn.delete(requestId);
    this.approvalToTurn.set(requestId, turnId);
    this.approvalToBatch.delete(requestId);
    this.approvalToBatch.set(requestId, request.itemId || requestId);
    while (this.approvalToTurn.size > 1024) {
      const oldest = this.approvalToTurn.keys().next().value;
      if (oldest === undefined) break;
      this.approvalToTurn.delete(oldest);
      this.approvalToBatch.delete(oldest);
    }
    this.append(turnId, normalizeApprovalBatchEvent({ turnId, request }));
    this.append(turnId, normalizeApprovalBatchUpdatedEvent({ turnId, request }));
    this.append(turnId, normalizeApprovalEvent({ turnId, request }));
    this.logDebug('approval_captured', {
      requestId,
      threadId,
      turnId,
      kind: request.kind,
    });
  }

  private replayPendingApprovals(threadId: string | null = null): void {
    if (typeof this.client.getPendingApprovals !== 'function') {
      return;
    }
    for (const request of this.client.getPendingApprovals({ threadId })) {
      this.captureApprovalRequest(request);
    }
  }

  private captureTurnWorkEvent(turnId: string, event: ProviderTurnWorkEvent): void {
    if (this.stopping || this.terminalTurns.has(turnId)) {
      return;
    }
    const turnWorkSummaries = this.workSummaries.get(turnId) ?? new Map<string, Record<string, unknown>>();
    this.workSummaries.delete(turnId);
    this.workSummaries.set(turnId, turnWorkSummaries);
    while (this.workSummaries.size > 64) {
      const oldestTurn = this.workSummaries.keys().next().value;
      if (oldestTurn === undefined) break;
      this.workSummaries.delete(oldestTurn);
    }
    const existing = turnWorkSummaries.get(event.itemId) ?? {};
    const update = event.summary ?? {};
    mergeBoundedWorkSummary(existing, update);
    turnWorkSummaries.delete(event.itemId);
    turnWorkSummaries.set(event.itemId, existing);
    while (turnWorkSummaries.size > 200) {
      const oldestItem = turnWorkSummaries.keys().next().value;
      if (oldestItem === undefined) break;
      turnWorkSummaries.delete(oldestItem);
    }
    for (const normalized of normalizeWorkBatchEvents({
      turnId,
      event: {
        ...event,
        summary: historyWorkSummary(update, existing, event.type),
      },
    })) {
      this.append(turnId, normalized);
    }
  }

  private captureTurnProgress(
    turnId: string,
    threadId: string,
    progress: ProviderTurnProgress,
  ): void {
    if (this.stopping || this.terminalTurns.has(turnId)) {
      return;
    }
    const event = normalizeProgressEvent({ turnId, threadId, progress });
    if (event.type === 'assistant.delta' && event.phase === 'final_answer' && event.itemId) {
      this.finalAnswerItemIds.delete(turnId);
      this.finalAnswerItemIds.set(turnId, event.itemId);
      while (this.finalAnswerItemIds.size > 256) {
        const oldestTurn = this.finalAnswerItemIds.keys().next().value;
        if (oldestTurn === undefined) break;
        this.finalAnswerItemIds.delete(oldestTurn);
      }
    }
    this.append(turnId, event);
  }

  private observeRecoveredTurn(session: CodexWebSession): void {
    const turnId = session.activeTurnId;
    const activity = this.businessActivity.get(session.id);
    if (
      !turnId
      || threadRuntimeStatusType(session.thread) !== 'active'
      || this.activeTurns.has(turnId)
      || (activity?.interrupted && Date.now() - activity.at < 5_000)
      || typeof this.client.waitForTurnResult !== 'function'
    ) {
      return;
    }
    this.rememberTurnThread(turnId, session.id);
    this.retainThreadSubscription(session.id);
    if (!this.eventBus.list(turnId).some((entry) => entry.event.type === 'turn.started')) {
      this.append(turnId, normalizeTurnStartedEvent({
        turnId,
        threadId: session.id,
        raw: { recovered: true },
      }));
    }
    const runPromise = this.client.waitForTurnResult({
      threadId: session.id,
      turnId,
      timeoutMs: 15 * 60 * 1000,
      onProgress: async (progress) => {
        this.captureTurnProgress(turnId, session.id, progress);
      },
      onWorkEvent: async (event) => {
        this.captureTurnWorkEvent(turnId, event);
      },
      onApprovalRequest: async (request) => {
        this.captureApprovalRequest(request, turnId, session.id);
      },
    });
    this.activeTurns.set(turnId, runPromise);
    void runPromise.then((result) => {
      for (const event of normalizeTurnCompletedEvent({
        turnId,
        threadId: session.id,
        result,
        itemId: finalAnswerItemIdFromResult(result) ?? this.finalAnswerItemIds.get(turnId),
      })) {
        this.append(turnId, event);
      }
      if (isTerminalProviderTurnResult(result)) {
        this.cleanupFinishedTurn(turnId);
      }
    }).catch((error: unknown) => {
      if (isObservationInterruptedError(error)) {
        this.appendObservationInterrupted(session.id, turnId);
        return;
      }
      const failureMessage = publicRuntimeTurnFailureMessage(error);
      this.append(turnId, normalizeTurnFailedEvent({
        turnId,
        threadId: session.id,
        error: failureMessage === 'Turn failed' ? new Error(failureMessage) : error,
      }));
      this.cleanupFinishedTurn(turnId);
    }).finally(() => {
      if (this.activeTurns.get(turnId) === runPromise) {
        this.activeTurns.delete(turnId);
      }
    });
  }

  private appendObservationInterrupted(threadId: string, turnId: string): void {
    this.append(turnId, { id: crypto.randomUUID(), type: 'turn.observation_interrupted', threadId, turnId });
  }

  private append(turnId: string, event: CodexWebEvent): void {
    if (this.stopping) return;
    if (
      this.terminalTurns.has(turnId)
      && event.type !== 'approval.resolved'
      && event.type !== 'batch.completed'
    ) {
      return;
    }
    if (event.type === 'turn.completed' || event.type === 'turn.failed') {
      this.logDebug('event_append', {
        turnId,
        event: summarizeRuntimeEvent(event),
      });
    }
    const businessThreadId = this.turnToThread.get(turnId);
    if (businessThreadId) {
      const previousActivity = this.businessActivity.get(businessThreadId);
      if (event.type.startsWith('turn.') || event.type.startsWith('approval.') || (previousActivity && Date.now() - previousActivity.at > 120_000)) this.activityRevision += 1;
      this.businessActivity.set(businessThreadId, {
        at: Date.now(),
        interrupted: event.type === 'turn.observation_interrupted',
        failed: event.type === 'turn.failed' || (!['turn.started', 'turn.completed'].includes(event.type) && previousActivity?.failed === true),
        startedAt: event.type === 'turn.started' ? Date.now() : previousActivity?.startedAt,
        latestTurn: event.type === 'turn.completed' ? { id: turnId, status: event.status || 'completed' }
          : event.type === 'turn.failed' ? { id: turnId, status: 'failed' }
            : event.type === 'turn.started' ? { id: turnId, status: 'inProgress' } : previousActivity?.latestTurn,
      });
      if (event.type === 'turn.started' || event.type === 'turn.completed' || event.type === 'turn.failed') {
        this.historyRevisions.set(businessThreadId, (this.historyRevisions.get(businessThreadId) ?? 0) + 1);
        this.timelineProjections.delete(businessThreadId);
      }
      while (this.businessActivity.size > 10_000) {
        const oldest = this.businessActivity.keys().next().value!;
        this.businessActivity.delete(oldest);
        this.historyRevisions.delete(oldest);
      }
    }
    try {
      if (businessThreadId) {
        if (event.type === 'user.message') {
          const message = this.canonicalTimeline.upsert(businessThreadId, { id: event.clientMessageId ?? event.id, kind: 'message', role: 'user', label: 'You', meta: 'sent', text: event.text, turnId, itemId: event.itemId, clientMessageId: event.clientMessageId, canonicalKey: event.canonicalKey, lifecycle: 'completed' });
          event.timeline = message.timeline;
        }
        if (event.type === 'assistant.delta' || event.type === 'assistant.final') {
          const phase = event.phase ?? (event.type === 'assistant.final' ? 'final_answer' : 'commentary');
          const message: CodexWebTimelineMessage = {
            id: event.itemId ?? `assistant_${turnId}_${phase}`, kind: 'message', role: 'assistant', label: 'Assistant',
            meta: phase === 'final_answer' ? 'final' : phase, text: event.text, turnId,
            itemId: event.itemId, phase, lifecycle: event.type === 'assistant.final' ? 'completed' : event.eventType ?? 'delta',
          };
          if (event.type === 'assistant.delta' && event.eventType !== 'completed') {
            const update = this.canonicalTimeline.upsertDelta(businessThreadId, message);
            event.timeline = update.timeline;
            if (event.eventType === 'delta') event.deltaBaseVersion = update.deltaBaseVersion;
          } else {
            event.timeline = this.canonicalTimeline.upsert(businessThreadId, message).timeline;
          }
        }
        event.timelineCheckpoint = event.type === 'assistant.delta' && event.timeline
          ? { generation: event.timeline.generation, revision: event.timeline.revision }
          : this.canonicalTimeline.checkpoint(businessThreadId);
      }
    } catch (cause) {
      if (event.type !== 'turn.observation_interrupted') {
        throw Object.assign(new Error('Timeline persistence failed after the provider accepted the operation.', { cause }), { code: 'app_server_response_uncertain', timelinePersistenceFailed: true });
      }
      // The observation warning must remain deliverable when durable storage itself is unavailable.
    }
    this.eventBus.append(turnId, event);
    if (event.type === 'turn.completed' || event.type === 'turn.failed') {
      this.clearActivityEmission(turnId);
      this.terminalTurns.add(turnId);
      const threadId = this.turnToThread.get(turnId);
      if (threadId) {
        this.markThreadSummaryIdle(threadId);
        this.scheduleThreadSubscriptionRelease(threadId);
        this.refreshActiveGoalForSubscriptionRelease(threadId);
      }
      while (this.terminalTurns.size > MAX_TURN_THREAD_MAPPINGS) {
        const oldestTurnId = this.terminalTurns.values().next().value as string | undefined;
        if (!oldestTurnId) {
          break;
        }
        this.terminalTurns.delete(oldestTurnId);
      }
    }
  }

  private logDebug(event: string, payload: unknown = null): void {
    try {
      this.logger.debug?.(`[codex-web-runtime] ${event} ${JSON.stringify(payload)}`);
    } catch {
      this.logger.debug?.(`[codex-web-runtime] ${event}`);
    }
  }

  private async requireThread(threadId: string): Promise<ProviderThreadSummary> {
    const thread = await this.readThreadSummary(threadId);
    if (!thread) {
      throw new Error(`Unknown thread: ${threadId}`);
    }
    return thread;
  }

  private async readThreadSummary(threadId: string, assertCurrent?: () => void): Promise<ProviderThreadSummary | null> {
    try {
      const thread = await this.readProviderThread(threadId, true);
      assertCurrent?.();
      if (thread) {
        this.unavailableHistory.delete(threadId);
        return thread;
      }
      return this.resumeAndReadThread(threadId, assertCurrent);
    } catch (error) {
      assertCurrent?.();
      if (isMissingThreadError(error)) {
        return this.resumeAndReadThread(threadId, assertCurrent);
      }
      if (!isIncludeTurnsRetryableError(error)) {
        throw error;
      }
      this.unavailableHistory.add(threadId);
      while (this.unavailableHistory.size > 1_000) this.unavailableHistory.delete(this.unavailableHistory.values().next().value!);
      try {
        const thread = await this.readProviderThread(threadId, false);
        assertCurrent?.();
        if (thread) {
          return thread;
        }
      } catch (fallbackError) {
        assertCurrent?.();
        if (!isListTurnsUnsupportedError(fallbackError)) {
          throw fallbackError;
        }
      }
      return this.findThreadSummaryInList(threadId);
    }
  }

  private findThreadSummaryInList(threadId: string): Promise<ProviderThreadSummary | null> {
    const generation = this.timelineReadVersion();
    const key = `${generation}:${threadId}`;
    const existing = this.fallbackLookups.get(key);
    if (existing) return existing;
    const lookup = this.lookupThreadSummaryInList(threadId, generation).finally(() => this.fallbackLookups.delete(key));
    this.fallbackLookups.set(key, lookup);
    return lookup;
  }

  private async lookupThreadSummaryInList(threadId: string, generation: string): Promise<ProviderThreadSummary | null> {
    this.assertTimelineReadCurrent(generation);
    for (const archived of [false, true]) {
      const key = archived ? 'archived' : 'active';
      const cached = this.threadListSnapshots.get(key);
      const found = cached?.threads.find((thread) => thread.threadId === threadId);
      if (found && Date.now() - cached!.cachedAt <= THREAD_LIST_SNAPSHOT_CACHE_MS) return found;
      // Do not use stale-on-error list semantics here: a failed lookup is not deletion.
      const threads = await this.scanCompleteThreadList(archived);
      this.assertTimelineReadCurrent(generation);
      this.threadListSnapshots.set(key, { threads, cachedAt: Date.now() });
      const thread = threads.find((item) => item.threadId === threadId);
      if (thread) return thread;
    }
    return null;
  }

  private async resumeAndReadThread(threadId: string, assertCurrent?: () => void): Promise<ProviderThreadSummary | null> {
    if (typeof this.client.resumeThread !== 'function') {
      return null;
    }
    try {
      await this.resumeThreadWithSessionSettings(threadId, undefined, undefined, assertCurrent);
      assertCurrent?.();
    } catch (error) {
      assertCurrent?.();
      if (isMissingThreadError(error)) {
        return null;
      }
      if (isListTurnsUnsupportedError(error)) {
        this.unavailableHistory.add(threadId);
      while (this.unavailableHistory.size > 1_000) this.unavailableHistory.delete(this.unavailableHistory.values().next().value!);
        try {
          const thread = await this.readProviderThread(threadId, false);
          assertCurrent?.();
          return thread;
        } catch (fallbackError) {
          assertCurrent?.();
          if (!isListTurnsUnsupportedError(fallbackError)) {
            throw fallbackError;
          }
          return this.findThreadSummaryInList(threadId);
        }
      }
      throw error;
    }
    try {
      const thread = await this.readProviderThread(threadId, true);
      assertCurrent?.();
      if (thread) {
        this.unavailableHistory.delete(threadId);
        return thread;
      }
    } catch (error) {
      assertCurrent?.();
      if (isMissingThreadError(error)) {
        return null;
      }
      if (!isIncludeTurnsRetryableError(error)) {
        throw error;
      }
    }
    try {
      const thread = await this.readProviderThread(threadId, false);
      assertCurrent?.();
      return thread;
    } catch (error) {
      assertCurrent?.();
      if (!isListTurnsUnsupportedError(error)) {
        throw error;
      }
      return this.findThreadSummaryInList(threadId);
    }
  }

  private async readArchivedThreadSummary(threadId: string, assertCurrent?: () => void): Promise<ProviderThreadSummary | null> {
    const archivedDir = path.join(resolveCodexHome(), 'archived_sessions');
    let fileNames: string[] = [];
    try {
      fileNames = (await fs.readdir(archivedDir))
        .filter((name) => name.endsWith('.jsonl'));
    } catch {
      return null;
    }
    // Prefer the usual rollout filename. Only probe headers concurrently,
    // never materialize multiple complete histories for a single lookup.
    const candidates = fileNames.filter(name => name.includes(threadId));
    const others = fileNames.filter(name => !name.includes(threadId));
    for (const files of [candidates, others]) {
      const width = files === candidates ? 1 : 8;
      for (let index = 0; index < files.length; index += width) {
        assertCurrent?.();
        const paths = files.slice(index, index + width).map(name => path.join(archivedDir, name));
        const matches = await Promise.all(paths.map(file => archiveMayMatch(file, threadId)));
        for (const [offset, file] of paths.entries()) {
          if (!matches[offset]) continue;
          assertCurrent?.();
          const thread = await readArchivedThreadFromFile(file, threadId);
          if (thread) return thread;
        }
      }
    }
    return null;
  }

  private async ensureThreadReadyForTurn(
    threadId: string,
    runtimeEnv: Record<string, string | null> | undefined = undefined,
    developerInstructions: string | undefined = undefined,
  ): Promise<void> {
    if (typeof this.client.resumeThread !== 'function') {
      return;
    }
    try {
      await this.resumeThreadWithSessionSettings(threadId, runtimeEnv, developerInstructions);
    } catch (error) {
      // Resume precedes turn/start: an explicit writer-lock rejection means
      // this submission did not run. A lost response remains uncertain.
      if (error instanceof Error && 'rpcCode' in error
        && isThreadWriterConflictMessage(error.message, threadId)) {
        throw Object.assign(new Error(THREAD_WRITER_CONFLICT_MESSAGE), { code: THREAD_WRITER_CONFLICT });
      }
      if (isMissingRolloutError(error)) {
        return;
      }
      throw error;
    }
  }

  private async resumeThreadWithSessionSettings(
    threadId: string,
    runtimeEnv: Record<string, string | null> | undefined = undefined,
    developerInstructions: string | undefined = undefined,
    assertCurrent?: () => void,
  ): Promise<void> {
    if (typeof this.client.resumeThread !== 'function') {
      return;
    }
    const settings = await this.getSessionSettings(threadId);
    assertCurrent?.();
    const permissions = resolveResumePermissions(settings);
    let resumed: unknown;
    for (let attempt = 0; ; attempt += 1) {
      try {
        resumed = await this.client.resumeThread({
          threadId,
          approvalPolicy: permissions.approvalPolicy,
          sandboxMode: permissions.sandboxMode,
          runtimeEnv: runtimeEnv ?? {},
          developerInstructions: developerInstructions ?? null,
        });
        break;
      } catch (error) {
        assertCurrent?.();
        const retryDelay = this.threadClosingRetryDelaysMs[attempt];
        if (isListTurnsUnsupportedError(error)) {
          return;
        }
        if (retryDelay === undefined || !isThreadClosingError(error)) {
          throw error;
        }
        this.logDebug('thread_resume_closing_retry', {
          threadId,
          attempt: attempt + 1,
          retryDelayMs: retryDelay,
        });
        await waitForDelay(retryDelay);
        assertCurrent?.();
        if (this.stopping) {
          throw new Error('Codex Web runtime stopped while waiting to resume a thread');
        }
      }
    }
    assertCurrent?.();
    this.retainThreadSubscription(threadId);
    this.scheduleThreadSubscriptionRelease(threadId);
    const effectiveSettings = mergeEffectiveModelSettings(settings, resumed);
    if (effectiveSettings !== settings) {
      await this.persistSessionSettings(threadId, effectiveSettings);
    }
  }

  private async toSession(thread: ProviderThreadSummary, readCheckpoint?: TimelineCheckpoint, assertCurrent?: () => void): Promise<CodexWebSession> {
    const nameRevision = this.nameRevision;
    await this.timelineWrites.get(thread.threadId);
    assertCurrent?.();
    this.rememberThreadSummary(thread);
    this.rememberThreadTurns(thread);
    const current = await this.ensureSessionListOrder(thread);
    assertCurrent?.();
    thread = this.applyThreadName(thread, nameRevision);
    this.rememberThreadSummary(thread);
    const updatedAt = thread.updatedAt ?? null;
    const inputSummary = summarizeSessionInputs(thread);
    const activeTurnId = this.activeTurnIdForThread(thread.threadId, thread);
    const localTimeline = await this.timelineStore?.list(thread.threadId) ?? [];
    assertCurrent?.();
    const canonical = this.canonicalTimeline.reconcile(thread.threadId, composeSessionTimeline(thread, localTimeline), readCheckpoint, new Set((thread.turns ?? []).filter(turn => isSuccessTurnStatus(turn.status) || isFailureTurnStatus(turn.status)).map(turn => turn.id)), new Set((thread.turns ?? []).filter(turn => isActiveTurnStatus(turn.status)).map(turn => turn.id)));
    // The provider can change turn metadata used for visibility without changing the canonical messages.
    this.timelineProjections.delete(thread.threadId);
    const timelineRead = this.timelineReads.get(`${this.timelineReadVersion()}:${thread.threadId}`);
    if (timelineRead) timelineRead.reconciliations += 1;
    return {
      id: thread.threadId,
      cwd: thread.cwd,
      projectName: summarizeProjectName(thread.cwd),
      title: thread.title,
      updatedAt,
      preview: thread.preview ?? null,
      firstUserInput: inputSummary.firstUserInput,
      lastUserInput: inputSummary.lastUserInput,
      lastInputAt: updatedAt,
      listOrderAt: current.listOrderAt ?? 0,
      favorite: current.favorite === true,
      favoriteOrder: current.favoriteOrder ?? null,
      goal: null,
      turnActivity: this.getTurnActivity(thread.threadId, activeTurnId ?? undefined),
      userInputRequests: this.listUserInputRequests(thread.threadId),
      activeTurnId,
      latestTurn: this.latestSessionTurn(thread, activeTurnId),
      lastBusinessActivityAt: this.businessActivity.get(thread.threadId)?.at ?? null,
      turnStartedAt: this.businessActivity.get(thread.threadId)?.startedAt ?? null,
      activityState: sessionActivityState(
        thread,
        activeTurnId,
        Boolean(this.pendingApprovalTurnIdForThread(thread.threadId)),
        this.businessActivity.get(thread.threadId),
      ),
      settings: current,
      thread,
      historyUnavailable: this.unavailableHistory.has(thread.threadId),
      timeline: canonical.items,
      timelineCheckpoint: canonical.checkpoint,
    };
  }

  private async toSessionSummary(thread: ProviderThreadSummary, cacheThread = true): Promise<CodexWebSession> {
    const nameRevision = this.nameRevision;
    if (cacheThread) this.rememberThreadSummary(thread);
    this.rememberThreadTurns(thread);
    const current = await this.ensureSessionListOrder(thread);
    thread = this.applyThreadName(thread, nameRevision);
    if (cacheThread) this.rememberThreadSummary(thread);
    const updatedAt = thread.updatedAt ?? null;
    const inputSummary = summarizeSessionInputs(thread);
    const activeTurnId = this.activeTurnIdForThread(thread.threadId, thread);
    return {
      id: thread.threadId,
      cwd: thread.cwd,
      projectName: summarizeProjectName(thread.cwd),
      title: thread.title,
      updatedAt,
      preview: thread.preview ?? null,
      firstUserInput: inputSummary.firstUserInput,
      lastUserInput: inputSummary.lastUserInput,
      lastInputAt: updatedAt,
      listOrderAt: current.listOrderAt ?? 0,
      favorite: current.favorite === true,
      favoriteOrder: current.favoriteOrder ?? null,
      activeTurnId,
      latestTurn: this.latestSessionTurn(thread, activeTurnId),
      lastBusinessActivityAt: this.businessActivity.get(thread.threadId)?.at ?? null,
      turnStartedAt: this.businessActivity.get(thread.threadId)?.startedAt ?? null,
      activityState: sessionActivityState(
        thread,
        activeTurnId,
        Boolean(this.pendingApprovalTurnIdForThread(thread.threadId)),
        this.businessActivity.get(thread.threadId),
      ),
      settings: current,
      thread: { ...thread, turns: [] },
      timeline: [],
    };
  }

  private rememberThreadSummary(thread: ProviderThreadSummary): void {
    if (!thread.threadId) {
      return;
    }
    this.threadSummaries.set(thread.threadId, { ...thread, turns: [] });
    this.threadSummaryCachedAt.set(thread.threadId, Date.now());
    while (this.threadSummaries.size > MAX_TURN_THREAD_MAPPINGS) {
      const oldestThreadId = this.threadSummaries.keys().next().value as string | undefined;
      if (!oldestThreadId) {
        break;
      }
      this.threadSummaries.delete(oldestThreadId);
      this.threadSummaryCachedAt.delete(oldestThreadId);
    }
  }

  private markThreadSummaryActive(threadId: string): void {
    const thread = this.threadSummaries.get(threadId);
    if (!thread) {
      return;
    }
    this.threadSummaries.set(threadId, {
      ...thread,
      runtimeStatus: {
        type: 'active',
        activeFlags: thread.runtimeStatus?.activeFlags ?? [],
      },
    });
    this.threadSummaryCachedAt.set(threadId, Date.now());
  }

  private markThreadSummaryIdle(threadId: string): void {
    this.activeTurnByThread.delete(threadId);
    const thread = this.threadSummaries.get(threadId);
    if (!thread) {
      return;
    }
    this.threadSummaries.set(threadId, {
      ...thread,
      runtimeStatus: {
        type: 'idle',
        activeFlags: [],
      },
    });
    this.threadSummaryCachedAt.set(threadId, Date.now());
  }

  private async toStoredFavoriteSession(
    sessionId: string,
    settings: CodexWebStoredSessionSettings,
  ): Promise<CodexWebSession> {
    const updatedAt = settings.updatedAt ?? null;
    const thread: ProviderThreadSummary = {
      threadId: sessionId,
      cwd: null,
      title: null,
      updatedAt,
      preview: '',
      turns: [],
    };
    return {
      id: sessionId,
      cwd: null,
      projectName: null,
      title: null,
      updatedAt,
      preview: null,
      firstUserInput: null,
      lastUserInput: null,
      lastInputAt: updatedAt,
      listOrderAt: settings.listOrderAt ?? 0,
      favorite: settings.favorite === true,
      favoriteOrder: settings.favoriteOrder ?? null,
      activeTurnId: null,
      activityState: null,
      settings,
      thread,
      timeline: (await this.timelineStore?.list(sessionId)) ?? [],
    };
  }

  private rememberTurnThread(turnId: string, threadId: string): void {
    if (this.turnToThread.has(turnId)) {
      this.turnToThread.delete(turnId);
    }
    this.turnToThread.set(turnId, threadId);
    if (this.turnToThread.size <= MAX_TURN_THREAD_MAPPINGS) return;
    // History hydration can visit more turns than the LRU holds. An in-flight
    // turn still needs its owner for authorization and canonical stream writes.
    for (const [candidate, owner] of this.turnToThread) {
      if (this.activeTurns.has(candidate) || this.activeTurnByThread.get(owner) === candidate) continue;
      this.turnToThread.delete(candidate);
      return;
    }
    this.turnToThread.delete(this.turnToThread.keys().next().value!);
  }

  private rememberActiveTurn(threadId: string, turnId: string): void {
    this.retainThreadSubscription(threadId);
    if (this.activeTurnByThread.has(threadId)) {
      this.activeTurnByThread.delete(threadId);
    }
    this.activeTurnByThread.set(threadId, turnId);
    while (this.activeTurnByThread.size > MAX_TURN_THREAD_MAPPINGS) {
      const oldestThreadId = this.activeTurnByThread.keys().next().value as string | undefined;
      if (!oldestThreadId) {
        break;
      }
      this.activeTurnByThread.delete(oldestThreadId);
    }
  }

  private latestSessionTurn(thread: ProviderThreadSummary, activeTurnId: string | null): CodexWebSession['latestTurn'] {
    if (activeTurnId) return { id: activeTurnId, status: 'inProgress' };
    const activity = this.businessActivity.get(thread.threadId);
    const observed = activity?.latestTurn;
    const latest = thread.turns?.at(-1);
    const updatedAt = Number(thread.updatedAt) || 0;
    const updatedMs = updatedAt < 1e12 ? updatedAt * 1000 : updatedAt;
    // Do not replace a locally completed turn with an older provider result.
    const terminalObserved = observed && !isActiveTurnStatus(observed.status);
    if (observed && (!latest || (terminalObserved && (latest.id === observed.id || updatedMs <= activity.at)))) return observed;
    return latest?.id ? { id: latest.id, status: latest.status || '' } : observed ?? null;
  }

  private rememberThreadTurns(thread: ProviderThreadSummary): void {
    const turns = Array.isArray(thread.turns) ? thread.turns : [];
    for (const turn of turns) {
      if (turn?.id) {
        this.rememberTurnThread(turn.id, thread.threadId);
      }
    }
  }

  private cleanupFinishedTurn(turnId: string): void {
    this.workSummaries.delete(turnId);
    this.finalAnswerItemIds.delete(turnId);
    if (typeof this.client.getPendingApprovals === 'function') {
      const liveIds = new Set(this.client.getPendingApprovals().map((item) => item.requestId));
      for (const [approvalId, mappedTurnId] of this.approvalToTurn) {
        if (mappedTurnId === turnId && !liveIds.has(approvalId)) {
          this.approvalToTurn.delete(approvalId);
          this.approvalToBatch.delete(approvalId);
        }
      }
    }
  }

  private retainThreadSubscription(threadId: string): void {
    if (typeof this.client.unsubscribeThread !== 'function' || this.stopping) {
      return;
    }
    const lease = this.threadSubscriptionLeases.get(threadId) ?? {
      generation: 0,
      timer: null,
    };
    if (lease.timer) {
      clearTimeout(lease.timer);
    }
    lease.generation += 1;
    lease.timer = null;
    this.threadSubscriptionLeases.set(threadId, lease);
  }

  private scheduleThreadSubscriptionRelease(threadId: string): void {
    if (typeof this.client.unsubscribeThread !== 'function' || this.stopping) {
      return;
    }
    const lease = this.threadSubscriptionLeases.get(threadId);
    if (!lease) {
      return;
    }
    if (lease.timer) {
      clearTimeout(lease.timer);
    }
    lease.generation += 1;
    const generation = lease.generation;
    lease.timer = setTimeout(() => {
      const current = this.threadSubscriptionLeases.get(threadId);
      if (!current || current.generation !== generation || this.stopping) {
        return;
      }
      current.timer = null;
      void this.releaseThreadSubscription(threadId, generation, 0);
    }, this.threadSubscriptionGraceMs);
    lease.timer.unref?.();
  }

  private async releaseThreadSubscription(
    threadId: string,
    generation: number,
    attempt: number,
  ): Promise<void> {
    const lease = this.threadSubscriptionLeases.get(threadId);
    const unsubscribeThread = this.client.unsubscribeThread;
    if (
      !lease
      || lease.generation !== generation
      || this.stopping
      || typeof unsubscribeThread !== 'function'
      || !this.canReleaseThreadSubscription(threadId)
    ) {
      return;
    }
    try {
      const status = await unsubscribeThread.call(this.client, threadId);
      const current = this.threadSubscriptionLeases.get(threadId);
      if (current?.generation === generation) {
        this.threadSubscriptionLeases.delete(threadId);
      }
      this.logDebug('thread_unsubscribed', { threadId, status, attempt: attempt + 1 });
    } catch (error) {
      const current = this.threadSubscriptionLeases.get(threadId);
      if (!current || current.generation !== generation || this.stopping) {
        return;
      }
      const retryDelay = this.threadUnsubscribeRetryDelaysMs[attempt];
      this.logger.warn?.(`[codex-web-runtime] thread_unsubscribe_failed ${JSON.stringify({
        threadId,
        attempt: attempt + 1,
        retryDelayMs: retryDelay ?? null,
        error: error instanceof Error ? error.message : String(error),
      })}`);
      if (retryDelay === undefined) {
        this.threadSubscriptionLeases.delete(threadId);
        return;
      }
      current.timer = setTimeout(() => {
        const latest = this.threadSubscriptionLeases.get(threadId);
        if (!latest || latest.generation !== generation || this.stopping) {
          return;
        }
        latest.timer = null;
        void this.releaseThreadSubscription(threadId, generation, attempt + 1);
      }, retryDelay);
      current.timer.unref?.();
    }
  }

  private canReleaseThreadSubscription(threadId: string): boolean {
    if (this.activeTurnByThread.has(threadId) || this.pendingApprovalTurnIdForThread(threadId)) {
      return false;
    }
    for (const turnId of this.activeTurns.keys()) {
      if (this.turnToThread.get(turnId) === threadId) {
        return false;
      }
    }
    return !this.activeGoalThreads.has(threadId);
  }

  private rememberThreadGoal(threadId: string, goal: ProviderThreadGoal | null): void {
    if (goal?.status.trim().toLowerCase() === 'active') {
      this.activeGoalThreads.add(threadId);
      this.retainThreadSubscription(threadId);
      return;
    }
    this.activeGoalThreads.delete(threadId);
    this.scheduleThreadSubscriptionRelease(threadId);
  }

  private refreshActiveGoalForSubscriptionRelease(threadId: string): void {
    if (!this.activeGoalThreads.has(threadId) || typeof this.client.getThreadGoal !== 'function') {
      return;
    }
    void this.client.getThreadGoal(threadId).then((goal) => {
      this.rememberThreadGoal(threadId, goal);
    }).catch((error) => {
      if (isUnavailableThreadError(error)) {
        this.activeGoalThreads.delete(threadId);
        this.scheduleThreadSubscriptionRelease(threadId);
      } else {
        this.logger.warn?.(`[codex-web-runtime] thread_goal_refresh_failed ${JSON.stringify({
          threadId,
          error: error instanceof Error ? error.message : String(error),
        })}`);
      }
    });
  }

  private activeTurnIdForThread(threadId: string, thread: ProviderThreadSummary | null = null): string | null {
    const approvalTurnId = this.pendingApprovalTurnIdForThread(threadId);
    if (approvalTurnId) {
      return approvalTurnId;
    }
    const candidateTurnId = latestActiveThreadTurnId(thread);
    const providerTurnId = candidateTurnId && !this.terminalTurns.has(candidateTurnId) ? candidateTurnId : null;
    const runtimeStatus = threadRuntimeStatusType(thread);
    if (thread && runtimeStatus && runtimeStatus !== 'active') {
      this.forgetTrackedTurnsForThread(threadId);
      return null;
    }
    if (providerTurnId) {
      this.forgetTrackedTurnsForThread(threadId, providerTurnId);
      this.rememberActiveTurn(threadId, providerTurnId);
      return providerTurnId;
    }
    const rememberedTurnId = this.activeTurnByThread.get(threadId);
    if (rememberedTurnId) {
      return rememberedTurnId;
    }
    for (const [turnId] of this.activeTurns) {
      if (this.turnToThread.get(turnId) === threadId) {
        if (thread && isTerminalThreadTurn(thread, turnId)) {
          this.activeTurns.delete(turnId);
          continue;
        }
        return turnId;
      }
    }
    return providerTurnId;
  }

  private pendingApprovalTurnIdForThread(threadId: string): string | null {
    const entries = [...this.approvalToTurn.entries()];
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const turnId = entries[index]?.[1] ?? null;
      if (turnId && this.turnToThread.get(turnId) === threadId) {
        return turnId;
      }
    }
    return null;
  }

  private forgetTrackedTurnsForThread(threadId: string, keepTurnId: string | null = null): void {
    for (const turnId of this.activeTurns.keys()) {
      if (this.turnToThread.get(turnId) === threadId && turnId !== keepTurnId) {
        this.activeTurns.delete(turnId);
      }
    }
    if (keepTurnId) {
      this.rememberActiveTurn(threadId, keepTurnId);
    } else {
      this.activeTurnByThread.delete(threadId);
    }
  }

  private conflictingActiveTurnId(session: CodexWebSession): string | null {
    return this.activeTurnIdForThread(session.id, session.thread);
  }

  private async withThreadGoal(session: CodexWebSession, assertCurrent?: () => void): Promise<CodexWebSession> {
    if (typeof this.client.getThreadGoal !== 'function') {
      return session;
    }
    let goal: ProviderThreadGoal | null = null;
    try {
      goal = await this.client.getThreadGoal(session.id);
    } catch (error) {
      if (!isUnavailableThreadError(error)) {
        throw error;
      }
    }
    assertCurrent?.();
    this.rememberThreadGoal(session.id, goal);
    return {
      ...session,
      goal,
    };
  }

  private async mergeSettings(
    sessionId: string | null,
    patch: Partial<ProviderTurnSessionSettings> | UpdateSessionSettingsInput | undefined,
  ): Promise<CodexWebStoredSessionSettings> {
    const current = sessionId
      ? await this.getSessionSettings(sessionId)
      : createDefaultSettings('pending');
    const metadataSource = patch?.metadata && typeof patch.metadata === 'object'
      ? patch.metadata
      : current.metadata;
    const metadata = { ...metadataSource };
    if (patch) {
      delete metadata.codexWebDefaultsOnly;
      metadata.codexWebModelDefaultsVersion = CODEX_WEB_MODEL_DEFAULTS_VERSION;
    }
    return {
      ...current,
      ...patch,
      bridgeSessionId: sessionId ?? current.bridgeSessionId,
      metadata,
      updatedAt: Date.now(),
    };
  }

  private async ensureSessionListOrder(thread: ProviderThreadSummary): Promise<CodexWebStoredSessionSettings> {
    // A pending accepted instruction may already have set the in-memory marker even if disk failed.
    await this.orderWrites.get(thread.threadId)?.catch(() => {});
    const current = await this.getSessionSettings(thread.threadId);
    if (current.listOrderAt != null) return current;
    try {
      await this.writeSessionListOrder(thread.threadId, Number.isFinite(thread.updatedAt) ? thread.updatedAt! : 0, true);
    } catch (error) {
      this.logger.warn?.(`Session ordering bootstrap could not be persisted for ${thread.threadId}: ${error instanceof Error ? error.message : String(error)}`);
    }
    return this.getSessionSettings(thread.threadId);
  }

  private writeSessionListOrder(sessionId: string, at: number, initializeOnly: boolean): Promise<void> {
    const previous = this.orderWrites.get(sessionId) ?? Promise.resolve();
    const write = previous.catch(() => {}).then(async () => {
      const current = await this.getSessionSettings(sessionId);
      if (initializeOnly && current.listOrderAt != null) return;
      const settings = { ...current, listOrderAt: Math.max(current.listOrderAt ?? 0, at) };
      // Keep accepted input visible even if disk persistence fails; never turn acceptance into a retryable rejection.
      this.sessionSettings.set(sessionId, settings);
      this.settingsRevision = null;
      this.activityRevision += 1;
      if (this.settingsStore?.updateListOrder) {
        const stored = await this.settingsStore.updateListOrder(sessionId, settings, at, initializeOnly);
        this.sessionSettings.set(sessionId, { ...this.sessionSettings.get(sessionId)!, listOrderAt: stored.listOrderAt });
      } else {
        await this.settingsStore?.set(sessionId, settings);
      }
    }).finally(() => { if (this.orderWrites.get(sessionId) === write) this.orderWrites.delete(sessionId); });
    this.orderWrites.set(sessionId, write);
    return write;
  }

  private async recordAcceptedInstruction(sessionId: string): Promise<void> {
    try {
      await this.writeSessionListOrder(sessionId, Date.now(), false);
    } catch (error) {
      this.logger.warn?.(`Accepted instruction ordering could not be persisted for ${sessionId}: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.invalidateThreadListSnapshots();
  }

  private async getSessionSettings(sessionId: string): Promise<CodexWebStoredSessionSettings> {
    const cached = this.sessionSettings.get(sessionId);
    if (cached) {
      return cached;
    }
    const stored = await this.settingsStore?.get(sessionId);
    const migratedStored = migrateLegacyModelDefaults(stored);
    if (!migratedStored) {
      return {
        ...createDefaultSettings(sessionId),
        metadata: { codexWebDefaultsOnly: true },
      };
    }
    const settings: CodexWebStoredSessionSettings = {
      ...createDefaultSettings(sessionId),
      ...migratedStored,
      bridgeSessionId: sessionId,
      metadata: migratedStored.metadata ?? {},
    };
    this.sessionSettings.set(sessionId, settings);
    return settings;
  }

  private async primeSessionSettingsCache(): Promise<void> {
    if (this.settingsRefresh) return this.settingsRefresh;
    if (typeof this.settingsStore?.list !== 'function') return;
    const refresh = (async () => {
      const revision = await this.settingsStore?.revision?.();
      if (revision && revision === this.settingsRevision) return;
      const storedEntries = await this.settingsStore!.list!();
      // Only revision-aware stores promise a complete authoritative snapshot.
      const previousSettings = new Map(this.sessionSettings);
      if (revision) {
        this.sessionSettings.clear();
        // A failed bootstrap/accepted write can have no disk entry. Keep only its order,
        // never resurrect other settings (such as favorites) removed by an external writer.
        for (const [sessionId, previous] of previousSettings) {
          if (previous.listOrderAt == null) continue;
          this.sessionSettings.set(sessionId, {
            ...createDefaultSettings(sessionId),
            metadata: { codexWebDefaultsOnly: true },
            listOrderAt: previous.listOrderAt,
          });
        }
      }
      for (const [sessionId, stored] of storedEntries) {
        const migratedStored = migrateLegacyModelDefaults(stored);
        if (!migratedStored) continue;
        this.sessionSettings.set(sessionId, {
          ...createDefaultSettings(sessionId), ...migratedStored,
          listOrderAt: previousSettings.get(sessionId)?.listOrderAt != null
            ? Math.max(previousSettings.get(sessionId)!.listOrderAt!, migratedStored.listOrderAt ?? 0)
            : migratedStored.listOrderAt,
          bridgeSessionId: sessionId, metadata: migratedStored.metadata ?? {},
        });
      }
      this.settingsRevision = revision ?? null;
    })().finally(() => { if (this.settingsRefresh === refresh) this.settingsRefresh = null; });
    this.settingsRefresh = refresh;
    return refresh;
  }

  private async getStoredSessionSettings(sessionId: string): Promise<CodexWebStoredSessionSettings | null> {
    return this.sessionSettings.get(sessionId) ?? await this.settingsStore?.get(sessionId) ?? null;
  }

  private async persistSessionSettings(sessionId: string, settings: CodexWebStoredSessionSettings): Promise<void> {
    const normalized = {
      ...settings,
      bridgeSessionId: sessionId,
      listOrderAt: this.sessionSettings.get(sessionId)?.listOrderAt ?? settings.listOrderAt ?? null,
      metadata: settings.metadata ?? {},
    };
    this.sessionSettings.set(sessionId, normalized);
    await this.settingsStore?.set(sessionId, normalized);
    this.settingsRevision = null;
    this.activityRevision += 1;
  }

  private async deleteLocalSessionState(
    sessionId: string,
    options: { deleteTimeline: boolean } = { deleteTimeline: false },
  ): Promise<void> {
    this.sessionSettings.delete(sessionId);
    await this.settingsStore?.delete(sessionId);
    if (options.deleteTimeline) {
      await this.timelineStore?.delete(sessionId);
      this.canonicalTimeline.delete(sessionId);
    }
  }

  private favoriteSessionIds(): string[] {
    return [...this.sessionSettings.entries()]
      .filter(([, settings]) => settings.favorite === true)
      .sort(([, left], [, right]) => (left.favoriteOrder ?? Number.MAX_SAFE_INTEGER) - (right.favoriteOrder ?? Number.MAX_SAFE_INTEGER)
        || (right.listOrderAt ?? 0) - (left.listOrderAt ?? 0))
      .map(([sessionId]) => sessionId);
  }

  private nextFavoriteOrder(): number {
    let maxOrder = 0;
    for (const settings of this.sessionSettings.values()) {
      if (settings.favorite === true && Number.isFinite(settings.favoriteOrder)) {
        maxOrder = Math.max(maxOrder, Number(settings.favoriteOrder));
      }
    }
    return maxOrder + 1;
  }

  private findOpenApprovals(turnId: string): string[] {
    const approvalIds: string[] = [];
    for (const [approvalId, mappedTurnId] of this.approvalToTurn.entries()) {
      if (mappedTurnId === turnId) {
        approvalIds.push(approvalId);
      }
    }
    return approvalIds;
  }

  private async appendCommandTimeline(
    sessionId: string,
    inputText: string,
    command: CodexWebCommandResult['command'],
    history: CodexWebTimelineMessage[],
    clientMessageId?: string,
  ): Promise<void> {
    const baseId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const afterHistoryIndex = history.length;
    const afterHistoryId = history.at(-1)?.id;
    await this.appendSessionTimelineEntry(sessionId, {
      id: `local_user_${baseId}`,
      clientMessageId,
      role: 'user',
      label: 'You',
      meta: 'command',
      text: inputText.trim(),
      afterHistoryIndex,
      afterHistoryId,
    });
    await this.appendSessionTimelineEntry(sessionId, {
      id: `command_${command.name}_${baseId}`,
      role: 'system',
      label: `/${command.name}`,
      meta: command.action || 'completed',
      text: String(command.message || 'Command completed.'),
      afterHistoryIndex,
      afterHistoryId,
    });
  }

  private async appendFailedTurnTimeline(sessionId: string, turnId: string, message: string, afterHistoryIndex: number): Promise<void> {
    if (!message.trim()) {
      return;
    }
    await this.appendSessionTimelineEntry(sessionId, {
      id: `error_${turnId}`,
      role: 'system',
      label: 'Error',
      meta: 'failed',
      text: message,
      severity: 'error',
      afterHistoryIndex,
    });
  }
}

const SESSION_INPUT_PREVIEW_MAX_LENGTH = 240;
const MAX_TURN_THREAD_MAPPINGS = 1_000;

function sameTimelineCheckpoint(left: TimelineCheckpoint, right: TimelineCheckpoint | undefined): boolean {
  return right?.generation === left.generation && right.revision === left.revision;
}

function sessionFromTimelineProjection(
  metadata: CodexWebSession,
  history: TimelineProjection['history'],
  { generation, revision }: TimelineCheckpoint,
): CodexWebSession {
  return {
    ...metadata,
    ...history,
    latestTurn: metadata.latestTurn ?? history.latestTurn,
    thread: { ...history.thread, ...metadata.thread, turns: history.thread.turns },
    timelineCheckpoint: { generation, revision },
  };
}

function mergeCanonicalTimeline(timeline: CodexWebTimelineMessage[], canonical: CodexWebTimelineMessage[]): CodexWebTimelineMessage[] {
  const current = new Map(canonical.map(item => [item.id, item]));
  const merged = timeline.map(item => {
    const replacement = current.get(item.id);
    current.delete(item.id);
    return replacement ?? item;
  });
  for (const item of current.values()) merged.push(item);
  return merged.sort((left, right) => (left.timeline?.position ?? 0) - (right.timeline?.position ?? 0));
}

function freezeHistory<T>(history: T): T {
  const pending: unknown[] = [history];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) continue;
    Object.freeze(value);
    for (const field of Object.values(value)) {
      if (field && typeof field === 'object') pending.push(field);
    }
  }
  return history;
}

function serializedHistoryBytes(items: readonly unknown[], budget: number): number {
  let bytes = 2;
  for (const item of items) {
    bytes += Buffer.byteLength(JSON.stringify(item) ?? 'null') + 1;
    if (bytes > budget) break;
  }
  return bytes;
}

function serializedThreadBytes(thread: ProviderThreadSummary): number {
  const { turns, ...metadata } = thread;
  let bytes = Buffer.byteLength(JSON.stringify({ ...metadata, turns: [] }));
  for (const { items, ...turn } of turns ?? []) {
    bytes += Buffer.byteLength(JSON.stringify({ ...turn, items: [] })) + 1;
    bytes += serializedHistoryBytes(items ?? [], MAX_HISTORY_PROJECTION_BYTES - bytes) - 2;
    if (bytes > MAX_HISTORY_PROJECTION_BYTES) break;
  }
  return bytes;
}

function summarizeProjectName(cwd: string | null | undefined): string | null {
  const segments = cwd?.split(/[\\/]+/u).filter(Boolean) ?? [];
  if (!segments.length) {
    return null;
  }
  return segments.slice(-2).join('/');
}

function summarizeSessionInputs(thread: ProviderThreadSummary): {
  firstUserInput: string | null;
  lastUserInput: string | null;
} {
  const userInputs: string[] = [];
  for (const turn of thread.turns ?? []) {
    for (const item of turn.items ?? []) {
      if (item.role?.toLowerCase() !== 'user') {
        continue;
      }
      const text = summarizeCodexWebSessionInputText(item.text);
      if (text) {
        userInputs.push(text);
      }
    }
  }
  if (userInputs.length) {
    return {
      firstUserInput: userInputs[0] ?? null,
      lastUserInput: userInputs[userInputs.length - 1] ?? null,
    };
  }
  const fallback = summarizeCodexWebSessionInputText(thread.preview);
  return {
    firstUserInput: fallback,
    lastUserInput: fallback,
  };
}

export function summarizeCodexWebSessionInputText(text: string | null | undefined): string | null {
  const normalized = text?.replace(/\s+/gu, ' ').trim();
  if (!normalized) {
    return null;
  }
  if (normalized.length <= SESSION_INPUT_PREVIEW_MAX_LENGTH) {
    return normalized;
  }
  return `${normalized.slice(0, SESSION_INPUT_PREVIEW_MAX_LENGTH - 3).trimEnd()}...`;
}

export function isCodexWebSlashCommandText(text: string | null | undefined): boolean {
  return Boolean(parseHelpSlashCommand(String(text ?? '')) || parseGoalSlashCommand(String(text ?? '')));
}

interface ParsedGoalSlashCommand {
  action: 'show' | 'set' | 'pause' | 'resume' | 'clear';
  objective?: string;
}

function parseHelpSlashCommand(text: string): { action: 'show' } | null {
  const normalized = String(text ?? '').trim();
  if (normalized === '/help') {
    return { action: 'show' };
  }
  return null;
}

function parseGoalSlashCommand(text: string): ParsedGoalSlashCommand | null {
  const normalized = String(text ?? '').trim();
  if (!normalized.startsWith('/goal')) {
    return null;
  }
  const afterCommand = normalized.slice('/goal'.length);
  if (afterCommand && !/^\s/u.test(afterCommand)) {
    return null;
  }
  const rest = afterCommand.trim();
  if (!rest) {
    return { action: 'show' };
  }
  const [firstToken = '', ...remaining] = rest.split(/\s+/u);
  const keyword = firstToken.toLowerCase();
  if (keyword === 'clear') {
    return { action: 'clear' };
  }
  if (keyword === 'pause') {
    return { action: 'pause' };
  }
  if (keyword === 'resume') {
    return { action: 'resume' };
  }
  if (keyword === 'edit' || keyword === 'set') {
    const objective = remaining.join(' ').trim();
    return objective ? { action: 'set', objective } : { action: 'show' };
  }
  return { action: 'set', objective: rest };
}

function createGoalCommandResult({
  action,
  goal,
  message,
}: {
  action: CodexWebCommandResult['command']['action'];
  goal: ProviderThreadGoal | null;
  message: string;
}): CodexWebCommandResult {
  return {
    type: 'command',
    command: {
      name: 'goal',
      action,
      message,
      goal,
    },
  };
}

function composeSessionTimeline(
  thread: ProviderThreadSummary,
  extraEntries: CodexWebTimelineMessage[],
): CodexWebTimelineMessage[] {
  const history = timelineMessagesFromThread(thread);
  if (!extraEntries.length) {
    return history;
  }
  const seen = new Set(history.map((entry) => timelineDedupKey(entry)));
  const extras = extraEntries
    .map((entry) => ({ ...entry }))
    .filter((entry) => {
      const key = timelineDedupKey(entry);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  if (!extras.length) {
    return history;
  }
  const extrasByAfterHistoryIndex = new Map<number, CodexWebTimelineMessage[]>();
  for (const entry of extras) {
    const anchoredHistoryIndex = entry.afterHistoryId
      ? history.findIndex((item) => item.id === entry.afterHistoryId)
      : -1;
    const afterHistoryIndex = entry.afterHistoryId
      ? anchoredHistoryIndex >= 0 ? anchoredHistoryIndex + 1 : 0
      : Number.isFinite(entry.afterHistoryIndex)
        ? Math.max(0, Math.min(history.length, Math.floor(Number(entry.afterHistoryIndex))))
        : history.length;
    const entries = extrasByAfterHistoryIndex.get(afterHistoryIndex) ?? [];
    entries.push(entry);
    extrasByAfterHistoryIndex.set(afterHistoryIndex, entries);
  }
  const merged: CodexWebTimelineMessage[] = [];
  const leadingExtras = extrasByAfterHistoryIndex.get(0) ?? [];
  merged.push(...leadingExtras);
  for (let index = 0; index < history.length; index += 1) {
    merged.push(history[index]!);
    const anchoredExtras = extrasByAfterHistoryIndex.get(index + 1) ?? [];
    merged.push(...anchoredExtras);
  }
  return merged;
}

function normalizeSessionTimelineEntry(
  sessionId: string,
  input: AppendSessionTimelineEntryInput,
): CodexWebTimelineMessage | null {
  if (!sessionId || !input || !['user', 'assistant', 'system'].includes(input.role)) {
    return null;
  }
  const text = String(input.text || '').trim();
  if (!text) {
    return null;
  }
  const role = input.role;
  const meta = typeof input.meta === 'string' ? input.meta.trim() : '';
  const label = typeof input.label === 'string' && input.label.trim()
    ? input.label.trim()
    : role === 'system' && input.severity === 'error'
      ? 'Error'
      : role === 'system'
        ? 'System'
        : role === 'assistant'
          ? 'Assistant'
          : 'You';
  return {
    id: typeof input.id === 'string' && input.id.trim()
      ? input.id.trim()
      : createSessionTimelineEntryId(sessionId, role, meta, text),
    kind: 'message',
    role,
    label,
    meta,
    text,
    clientMessageId: normalizeString(input.clientMessageId) || undefined,
    severity: input.severity === 'error' ? 'error' : undefined,
    afterHistoryIndex: Number.isFinite(input.afterHistoryIndex) ? Math.max(0, Math.floor(Number(input.afterHistoryIndex))) : undefined,
    afterHistoryId: typeof input.afterHistoryId === 'string' && input.afterHistoryId.trim()
      ? input.afterHistoryId.trim()
      : undefined,
  };
}

function publicSessionTimelineEntry(entry: CodexWebTimelineMessage): CodexWebTimelineMessage {
  const {
    afterHistoryIndex: _afterHistoryIndex,
    afterHistoryId: _afterHistoryId,
    ...publicEntry
  } = entry;
  return publicEntry;
}

function upsertSessionTimelineEntry(
  existing: CodexWebTimelineMessage[],
  entry: CodexWebTimelineMessage,
): CodexWebTimelineMessage[] {
  const next = existing.map((item) => ({ ...item }));
  const index = next.findIndex((current) => current.id === entry.id);
  if (index >= 0) {
    next[index] = { ...entry };
    return next;
  }
  next.push({ ...entry });
  return next;
}

function createSessionTimelineEntryId(
  sessionId: string,
  role: AppendSessionTimelineEntryInput['role'],
  meta: string,
  text: string,
): string {
  const digest = crypto.createHash('sha1')
    .update(`${sessionId}:${role}:${meta}:${text}`)
    .digest('hex')
    .slice(0, 12);
  return `timeline_${role}_${digest}`;
}

function timelineMessagesFromThread(thread: ProviderThreadSummary): CodexWebTimelineMessage[] {
  const items: CodexWebTimelineMessage[] = [];
  for (const turn of thread.turns ?? []) {
    const turnItems = turn.items ?? [];
    let initialUserSeen = false;
    const explicitFinalIndexes = new Set<number>();
    let fallbackFinalIndex = -1;
    for (let index = 0; index < turnItems.length; index += 1) {
      const item = turnItems[index]!;
      if (
        isTimelineAssistantMessageItem(item)
        && normalizeTimelineAssistantPhase(item.phase) === 'final_answer'
      ) {
        explicitFinalIndexes.add(index);
      }
    }
    if (explicitFinalIndexes.size === 0 && isSuccessTurnStatus(turn.status)) {
      for (let index = turnItems.length - 1; index >= 0; index -= 1) {
        const item = turnItems[index]!;
        if (
          isTimelineAssistantMessageItem(item)
          && !normalizeTimelineAssistantPhase(item.phase)
        ) {
          fallbackFinalIndex = index;
          break;
        }
      }
    }
    for (let itemIndex = 0; itemIndex < turnItems.length; itemIndex += 1) {
      const item = turnItems[itemIndex]!;
      const role = normalizeTimelineMessageRole(item.role, item.type);
      const text = typeof item.text === 'string' ? item.text.trim() : '';
      if (!role || !text) {
        continue;
      }
      const itemId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : null;
      const clientMessageId = timelineClientMessageId(item);
      const isFinal = role === 'assistant'
        && (explicitFinalIndexes.has(itemIndex) || fallbackFinalIndex === itemIndex);
      const phase = role === 'assistant' ? historicalTimelineAssistantPhase(item, isFinal) : null;
      const initialUser = role === 'user' && !initialUserSeen;
      if (role === 'user') initialUserSeen = true;
      items.push({
        // Automatic goal turns can start with assistant output. Their first
        // user item is a steer, whose client identity must match the live event.
        ...(initialUser && !clientMessageId ? { canonicalKey: 'initial-user' } : {}),
        id: `history_${turn.id}_${itemIndex}`,
        kind: 'message',
        role,
        label: role === 'user' ? 'You' : 'Assistant',
        meta: role === 'assistant' ? timelineAssistantMeta(phase, isFinal) : 'history',
        text,
        turnId: turn.id,
        ...(itemId ? {
          itemId,
          projectionKey: `${turn.id}\u0000${itemId}`,
        } : {}),
        ...(clientMessageId ? { clientMessageId } : {}),
        ...(phase ? { phase } : {}),
        lifecycle: 'completed',
      });
    }
    if (isFailureTurnStatus(turn.status)) {
      items.push({
        id: `error_${turn.id || `history_failed_${items.length}`}`,
        kind: 'message',
        role: 'system',
        label: 'Error',
        meta: 'failed',
        text: runtimeTurnErrorMessage(turn) || 'Turn failed',
        turnId: turn.id,
        lifecycle: 'completed',
        severity: 'error',
      });
    }
  }
  if (!items.length) {
    const preview = summarizeCodexWebSessionInputText(thread.preview);
    if (preview) {
      items.push({
        id: `history_preview_${thread.threadId}`,
        kind: 'message',
        role: 'user',
        label: 'You',
        meta: 'preview',
        text: preview,
      });
    }
  }
  return items;
}

function timelineClientMessageId(item: ProviderThreadTurnItem): string | null {
  const clientId = typeof item.raw?.clientId === 'string' ? item.raw.clientId.trim() : '';
  return clientId ? crypto.createHash('sha256').update(clientId).digest('hex').slice(0, 24) : null;
}

function normalizeTimelineMessageRole(role: string | null | undefined, type: string | null | undefined): 'user' | 'assistant' | null {
  const normalizedRole = typeof role === 'string' ? role.trim().toLowerCase() : '';
  if (normalizedRole === 'user' || normalizedRole === 'assistant') {
    return normalizedRole;
  }
  const normalizedType = typeof type === 'string' ? type.replace(/[^a-z]/giu, '').toLowerCase() : '';
  if (normalizedType.includes('assistant') || normalizedType.includes('agent') || normalizedType.includes('reasoning')) {
    return 'assistant';
  }
  if (normalizedType.includes('user')) {
    return 'user';
  }
  return null;
}

function normalizeTimelineAssistantPhase(phase: string | null | undefined): string {
  return typeof phase === 'string'
    ? phase.trim().toLowerCase().replace(/[\s-]+/gu, '_')
    : '';
}

function isTimelineAssistantMessageItem(item: ProviderThreadTurnItem): boolean {
  if (normalizeTimelineMessageRole(item.role, item.type) !== 'assistant') {
    return false;
  }
  const normalizedType = String(item.type || '').replace(/[^a-z]/giu, '').toLowerCase();
  return !normalizedType || normalizedType.includes('message');
}

function historicalTimelineAssistantPhase(
  item: ProviderThreadTurnItem,
  isFinal: boolean,
): string {
  const normalizedType = String(item.type || '').replace(/[^a-z]/giu, '').toLowerCase();
  if (normalizedType.includes('reasoning')) {
    return 'reasoning_summary';
  }
  if (isFinal) {
    return 'final_answer';
  }
  return normalizeTimelineAssistantPhase(item.phase) || 'commentary';
}

function timelineAssistantMeta(phase: string | null, isFinal: boolean): string {
  if (isFinal || phase === 'final_answer' || phase === 'final') {
    return 'final';
  }
  if (phase?.includes('reasoning') && phase.includes('summary')) {
    return 'reasoning-summary';
  }
  if (phase === 'commentary' || phase === 'analysis') {
    return 'commentary';
  }
  return phase || 'commentary';
}

function timelineDedupKey(entry: CodexWebTimelineMessage): string {
  return `${entry.id}\u0001${entry.role}\u0001${entry.meta}\u0001${entry.text}`;
}

function runtimeTurnErrorMessage(turn: Pick<ProviderThreadTurn, 'error' | 'items'> & {
  details?: unknown;
  message?: unknown;
}): string {
  return normalizeRuntimeErrorText(turn?.details)
    || normalizeRuntimeErrorText(turn?.error)
    || normalizeRuntimeErrorText(turn?.message)
    || runtimeTurnItemErrorMessage(turn)
    || 'Turn failed';
}

function publicRuntimeTurnFailureMessage(error: unknown): string {
  const message = runtimeTurnErrorMessage({
    error: (error as Error | undefined)?.message ?? null,
    details: (error as Error & { details?: unknown } | undefined)?.details ?? null,
    items: [],
    message: error instanceof Error ? error.message : String(error || ''),
  });
  return isRuntimeRequestTimeoutMessage(message) ? 'Turn failed' : message;
}

function isRuntimeRequestTimeoutMessage(message: string): boolean {
  return /\brequest\s+(?:timed\s*out|timeout)\b|\btimed\s*out\s+waiting\s+for\s+codex\s+turn\b/iu.test(message);
}

function runtimeTurnItemErrorMessage(turn: {
  items?: ProviderThreadTurnItem[];
}): string | null {
  const items = Array.isArray(turn?.items) ? turn.items : [];
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (!item) {
      continue;
    }
    const raw: Record<string, unknown> = isRecord(item.raw) ? item.raw : {};
    const marker = [
      item.type,
      item.phase,
      raw.status,
      raw.severity,
      raw.type,
      raw.status,
    ].map((value) => String(value || '').toLowerCase()).join(' ');
    const hasErrorMarker = /error|fail|denied|unauthorized|forbidden|rate[_\s-]*limit/u.test(marker);
    const candidate = normalizeRuntimeErrorText(raw.details)
      || normalizeRuntimeErrorText(raw.error)
      || normalizeRuntimeErrorText(raw.message)
      || normalizeRuntimeErrorText(item.result)
      || normalizeRuntimeErrorText(raw.details)
      || normalizeRuntimeErrorText(raw.message)
      || normalizeRuntimeErrorText(raw.error);
    if (candidate && (hasErrorMarker || /unexpected status|unauthorized|forbidden|too many requests|rate limit|error|failed|failure|401|403|429/u.test(candidate.toLowerCase()))) {
      return candidate;
    }
    const text = normalizeRuntimeErrorText(item.text);
    if (text && hasErrorMarker) {
      return text;
    }
  }
  return null;
}

function normalizeRuntimeErrorText(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (!isRecord(value)) {
    return null;
  }
  return normalizeRuntimeErrorText(value.details)
    || normalizeRuntimeErrorText(value.rawMessage)
    || normalizeRuntimeErrorText(value.errorMessage)
    || normalizeRuntimeErrorText(value.message)
    || normalizeRuntimeErrorText(value.error)
    || normalizeRuntimeErrorText(value.stderr)
    || normalizeRuntimeErrorText(value.stack)
    || null;
}

function isFailureTurnStatus(status: string | null | undefined): boolean {
  return ['failed', 'error', 'timedout', 'timeout'].includes(normalizeTurnStatus(status));
}

function isSuccessTurnStatus(status: string | null | undefined): boolean {
  return ['completed', 'complete', 'succeeded', 'success', 'finished'].includes(normalizeTurnStatus(status));
}

function isInterruptedTurnStatus(status: string | null | undefined): boolean {
  return ['interrupted', 'cancelled', 'canceled', 'aborted'].includes(normalizeTurnStatus(status));
}

function normalizeTurnStatus(status: string | null | undefined): string {
  return String(status || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

function isActiveTurnStatus(status: string | null | undefined): boolean {
  const normalized = normalizeTurnStatus(status);
  return Boolean(normalized)
    && !isSuccessTurnStatus(normalized)
    && !isFailureTurnStatus(normalized)
    && !isInterruptedTurnStatus(normalized);
}

function isTerminalThreadTurn(thread: ProviderThreadSummary, turnId: string): boolean {
  const turns = Array.isArray(thread.turns) ? thread.turns : [];
  const turn = turns.find((entry) => entry.id === turnId);
  return Boolean(turn && !isActiveTurnStatus(turn.status));
}

function latestActiveThreadTurnId(thread: ProviderThreadSummary | null): string | null {
  const turns = Array.isArray(thread?.turns) ? thread.turns : [];
  let latestTurnId: string | null = null;
  let latestStartedAt = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index];
    if (turn?.id && isActiveTurnStatus(turn.status)) {
      const startedAt = Number((turn as typeof turn & { startedAt?: number | null }).startedAt);
      const comparableStartedAt = Number.isFinite(startedAt) && startedAt > 0 ? startedAt : index;
      if (comparableStartedAt >= latestStartedAt) {
        latestTurnId = turn.id;
        latestStartedAt = comparableStartedAt;
      }
    }
  }
  return latestTurnId;
}

function threadRuntimeStatusType(thread: ProviderThreadSummary | null): string | null {
  const runtimeStatus = thread?.runtimeStatus ?? null;
  return typeof runtimeStatus?.type === 'string' && runtimeStatus.type.trim()
    ? runtimeStatus.type.trim()
    : null;
}

function sessionActivityState(
  thread: ProviderThreadSummary,
  activeTurnId: string | null,
  hasPendingApproval: boolean,
  activity?: { at: number; failed: boolean; interrupted?: boolean; latestTurn?: { id: string; status: string } },
): CodexWebSessionActivityState {
  const updatedAt = Number(thread.updatedAt) || 0;
  const updatedMs = updatedAt < 1e12 ? updatedAt * 1000 : updatedAt;
  const observedTerminal = activity?.latestTurn && !isActiveTurnStatus(activity.latestTurn.status)
    && updatedMs <= activity.at;
  if (!activeTurnId && !hasPendingApproval && observedTerminal) return activity.failed || isFailureTurnStatus(activity.latestTurn?.status) ? 'failed' : null;
  const activeFlags = Array.isArray(thread.runtimeStatus?.activeFlags)
    ? thread.runtimeStatus.activeFlags.map((flag) => normalizeTurnStatus(flag))
    : [];
  if (hasPendingApproval || activeFlags.includes('waitingonapproval')) {
    return 'waiting_approval';
  }
  if (activeTurnId || normalizeTurnStatus(threadRuntimeStatusType(thread)) === 'active') {
    return activity && (activity.interrupted || Date.now() - activity.at > 120_000) ? 'stale' : 'running';
  }
  if (activity?.failed || normalizeTurnStatus(thread.turns?.at(-1)?.status) === 'failed') return 'failed';
  return null;
}

function createTurnConflictError(sessionId: string, activeTurnId: string): CodexWebTurnConflictError {
  const error = new Error(`Session ${sessionId} already has an active turn (${activeTurnId}).`) as CodexWebTurnConflictError;
  error.code = 'turn_conflict';
  error.activeTurnId = activeTurnId;
  return error;
}

function createActiveTurnNotSteerableError(message: string): CodexWebActiveTurnNotSteerableError {
  const error = new Error(message) as CodexWebActiveTurnNotSteerableError;
  error.code = 'active_turn_not_steerable';
  return error;
}

function preserveActiveTurnNotSteerableError(error: unknown): CodexWebActiveTurnNotSteerableError {
  if (!(error instanceof Error)) {
    return createActiveTurnNotSteerableError(String(error));
  }
  const preserved = error as Error & { code?: string };
  preserved.code = 'active_turn_not_steerable';
  return preserved as CodexWebActiveTurnNotSteerableError;
}

function isActiveTurnNotSteerableError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const code = String((error as Error & { code?: unknown }).code ?? '').toLowerCase();
  const message = error.message;
  return code === 'active_turn_not_steerable'
    || code === 'activeturnnotsteerable'
    || /active.?turn.?not.?steerable/iu.test(message)
    || /cannot steer (?:a )?(?:review|compact) turn/iu.test(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function createHelpCommandResult(): CodexWebCommandResult {
  return {
    type: 'command',
    command: {
      name: 'help',
      action: 'show',
      message: [
        '支持的命令：',
        '- `/help` - 显示这份命令列表。',
        '- `/goal` - 显示当前会话的目标。',
        '- `/goal <objective>` - 设置当前会话目标。',
        '- `/goal set <objective>` 或 `/goal edit <objective>` - 替换当前会话目标。',
        '- `/goal pause` - 暂停当前目标。',
        '- `/goal resume` - 恢复当前目标。',
        '- `/goal clear` - 清除当前会话目标。',
      ].join('\n'),
      goal: null,
    },
  };
}

function formatGoalMessage(goal: ProviderThreadGoal | null): string {
  if (!goal) {
    return 'No goal is set.';
  }
  const status = goal.status ? ` (${goal.status})` : '';
  return `Goal${status}: ${goal.objective}`;
}

function summarizeRuntimeTurnResult(result: ProviderTurnResult): Record<string, unknown> {
  const withDetails = result as ProviderTurnResult & { details?: unknown };
  return {
    turnId: result.turnId ?? null,
    threadId: result.threadId ?? null,
    status: result.status ?? null,
    outputState: result.outputState ?? null,
    finalSource: result.finalSource ?? null,
    outputTextLength: String(result.outputText ?? '').length,
    previewTextLength: String(result.previewText ?? '').length,
    errorMessage: result.errorMessage ?? null,
    details: withDetails.details ?? null,
  };
}

function summarizeRuntimeEvent(event: CodexWebEvent): Record<string, unknown> {
  if (event.type === 'turn.completed') {
    return {
      type: event.type,
      turnId: event.turnId,
      threadId: event.threadId,
      status: event.status,
      raw: summarizeRuntimeValue(event.raw),
    };
  }
  if (event.type === 'turn.failed') {
    return {
      type: event.type,
      turnId: event.turnId,
      threadId: event.threadId,
      message: event.message,
      details: event.details ?? null,
      raw: summarizeRuntimeValue(event.raw),
    };
  }
  return {
    type: event.type,
    turnId: 'turnId' in event ? event.turnId : null,
  };
}

function finalAnswerItemIdFromResult(result: Partial<ProviderTurnResult>): string | null {
  const responseItems = Array.isArray(result.responseItems) ? result.responseItems : [];
  const outputText = normalizeComparableAssistantText(result.outputText ?? result.previewText);
  let fallbackId: string | null = null;
  for (let index = responseItems.length - 1; index >= 0; index -= 1) {
    const item = responseItems[index];
    if (!isFinalAssistantResponseItem(item)) {
      continue;
    }
    const itemId = responseItemId(item);
    if (!itemId) {
      continue;
    }
    fallbackId ??= itemId;
    const itemText = normalizeComparableAssistantText(responseItemText(item));
    if (
      itemText
      && outputText
      && (itemText === outputText || outputText.endsWith(itemText))
    ) {
      return itemId;
    }
  }
  return fallbackId;
}

function isFinalAssistantResponseItem(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const item = value as Record<string, unknown>;
  const type = String(item.type ?? '').replace(/[^a-z]/giu, '').toLowerCase();
  const role = String(item.role ?? '').replace(/[^a-z]/giu, '').toLowerCase();
  const assistant = type === 'agentmessage'
    || type === 'assistantmessage'
    || (type === 'message' && role === 'assistant');
  if (!assistant) {
    return false;
  }
  const phase = String(item.phase ?? '').replace(/[^a-z]/giu, '').toLowerCase();
  return !phase || ['answer', 'final', 'finalanswer', 'finalresponse', 'response'].includes(phase);
}

function responseItemId(item: Record<string, unknown>): string | null {
  for (const value of [item.itemId, item.item_id, item.id]) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

function responseItemText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(responseItemText).join('');
  }
  if (!value || typeof value !== 'object') {
    return '';
  }
  const record = value as Record<string, unknown>;
  for (const key of ['text', 'delta', 'value', 'message'] as const) {
    if (typeof record[key] === 'string') {
      return record[key];
    }
  }
  return responseItemText(record.content ?? record.parts ?? record.segments);
}

function normalizeComparableAssistantText(value: unknown): string {
  return String(value ?? '').trim().replace(/\r\n/gu, '\n');
}

function summarizeRuntimeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      details: (error as Error & { details?: unknown }).details ?? null,
      stack: error.stack?.split('\n').slice(0, 4).join('\n') ?? null,
    };
  }
  return {
    value: summarizeRuntimeValue(error),
  };
}

function summarizeRuntimeValue(value: unknown): unknown {
  if (!value || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Error) {
    return summarizeRuntimeError(value);
  }
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return String(value);
  }
}

function buildCodexTurnInput(
  text: string,
  attachments: ProviderTurnAttachment[] | undefined,
): CodexTurnInput[] | null {
  const normalizedAttachments = Array.isArray(attachments)
    ? attachments
      .map(normalizeTurnAttachment)
      .filter((attachment): attachment is ProviderTurnAttachment => attachment !== null)
    : [];
  if (!normalizedAttachments.length) {
    return null;
  }
  const input: CodexTurnInput[] = [{
    type: 'text',
    text: buildAttachmentPrompt(text, normalizedAttachments),
    text_elements: [],
  }];
  for (const attachment of normalizedAttachments) {
    if (attachment.kind !== 'image') {
      continue;
    }
    input.push({
      type: 'localImage',
      path: attachment.localPath,
    });
  }
  return input;
}

function normalizeTurnAttachment(value: ProviderTurnAttachment | null | undefined): ProviderTurnAttachment | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const localPath = normalizeString(value.localPath);
  if (!localPath) {
    return null;
  }
  return {
    kind: value.kind === 'image' ? 'image' : 'file',
    localPath,
    fileName: normalizeString(value.fileName) || null,
    mimeType: normalizeString(value.mimeType) || null,
    transcriptText: normalizeString(value.transcriptText) || null,
    durationSeconds: typeof value.durationSeconds === 'number' && Number.isFinite(value.durationSeconds)
      ? value.durationSeconds
      : null,
  };
}

function buildAttachmentPrompt(text: string, attachments: readonly ProviderTurnAttachment[]): string {
  const normalizedText = normalizeString(text);
  const lines: string[] = [];
  if (normalizedText) {
    lines.push(normalizedText, '');
  } else {
    lines.push('User sent attachments without additional text.', '');
  }
  lines.push('Attachments:');
  attachments.forEach((attachment, index) => {
    lines.push(`${index + 1}. ${describeAttachment(attachment)}`);
    lines.push(`   path: ${attachment.localPath}`);
    if (attachment.fileName) {
      lines.push(`   filename: ${attachment.fileName}`);
    }
    if (attachment.mimeType) {
      lines.push(`   mime: ${attachment.mimeType}`);
    }
    if (typeof attachment.durationSeconds === 'number' && Number.isFinite(attachment.durationSeconds)) {
      lines.push(`   duration_seconds: ${attachment.durationSeconds}`);
    }
    if (attachment.transcriptText) {
      lines.push(`   transcript_hint: ${attachment.transcriptText}`);
    }
    if (attachment.kind === 'image') {
      lines.push('   attached_as: localImage');
    }
  });
  lines.push('', 'Use the local file paths above when you inspect these attachments.');
  return lines.join('\n');
}

function describeAttachment(attachment: ProviderTurnAttachment): string {
  switch (attachment.kind) {
    case 'image':
      return 'image';
    case 'voice':
      return 'voice message';
    case 'video':
      return 'video';
    case 'file':
    default:
      return 'file';
  }
}

function normalizeString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function mergeEffectiveModelSettings(
  settings: CodexWebStoredSessionSettings,
  source: unknown,
): CodexWebStoredSessionSettings {
  const value = source && typeof source === 'object' ? source as Record<string, unknown> : {};
  const config = value.config && typeof value.config === 'object'
    ? value.config as Record<string, unknown>
    : value;
  const model = normalizeString(config.model);
  const reasoningEffort = normalizeString(config.reasoningEffort)
    || normalizeString(config.modelReasoningEffort)
    || normalizeString(config.model_reasoning_effort);
  const nextModel = settings.model || model || null;
  const nextReasoningEffort = settings.reasoningEffort || reasoningEffort || null;
  if (nextModel === settings.model && nextReasoningEffort === settings.reasoningEffort) {
    return settings;
  }
  return {
    ...settings,
    model: nextModel,
    reasoningEffort: nextReasoningEffort,
    metadata: {
      ...(settings.metadata ?? {}),
      codexWebModelDefaultsVersion: CODEX_WEB_MODEL_DEFAULTS_VERSION,
    },
    updatedAt: Date.now(),
  };
}

function migrateLegacyModelDefaults(
  settings: CodexWebStoredSessionSettings | null | undefined,
): CodexWebStoredSessionSettings | null {
  if (!settings) {
    return null;
  }
  const metadata = settings.metadata ?? {};
  if (Number(metadata.codexWebModelDefaultsVersion) >= CODEX_WEB_MODEL_DEFAULTS_VERSION) {
    return settings;
  }
  if (settings.model !== LEGACY_DEFAULT_MODEL || settings.reasoningEffort !== LEGACY_DEFAULT_REASONING_EFFORT) {
    return settings;
  }
  return {
    ...settings,
    model: null,
    reasoningEffort: null,
    metadata: {
      ...metadata,
      codexWebModelDefaultsVersion: CODEX_WEB_MODEL_DEFAULTS_VERSION,
    },
    updatedAt: Date.now(),
  };
}

function createDefaultSettings(sessionId: string): CodexWebStoredSessionSettings {
  return {
    bridgeSessionId: sessionId,
    model: null,
    reasoningEffort: null,
    serviceTier: null,
    collaborationMode: 'default',
    personality: 'pragmatic',
    accessPreset: 'full-access',
    approvalPolicy: 'never',
    sandboxMode: 'danger-full-access',
    locale: null,
    metadata: { codexWebModelDefaultsVersion: CODEX_WEB_MODEL_DEFAULTS_VERSION },
    updatedAt: Date.now(),
    favorite: false,
    favoriteOrder: null,
  };
}

function resolveResumePermissions(settings: CodexWebStoredSessionSettings): {
  approvalPolicy: string;
  sandboxMode: string;
} {
  const presetDefaults = settings.accessPreset === 'read-only'
    ? { approvalPolicy: 'never', sandboxMode: 'read-only' }
    : settings.accessPreset === 'default'
      ? { approvalPolicy: 'on-request', sandboxMode: 'workspace-write' }
      : { approvalPolicy: 'never', sandboxMode: 'danger-full-access' };
  return {
    approvalPolicy: settings.approvalPolicy || presetDefaults.approvalPolicy,
    sandboxMode: settings.sandboxMode || presetDefaults.sandboxMode,
  };
}

function mapApprovalDecision(decision: 'accept' | 'accept_for_session' | 'deny'): 1 | 2 | 3 {
  switch (decision) {
    case 'accept':
      return 1;
    case 'accept_for_session':
      return 2;
    case 'deny':
      return 3;
  }
}

function mapResolvedDecision(
  decision: 'accept' | 'accept_for_session' | 'deny',
): 'accepted' | 'accepted_for_session' | 'denied' {
  switch (decision) {
    case 'accept':
      return 'accepted';
    case 'accept_for_session':
      return 'accepted_for_session';
    case 'deny':
      return 'denied';
  }
}

function isIncludeTurnsRetryableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /includeTurns is unavailable before first user message/i.test(message)
    || /ephemeral threads do not support includeTurns/i.test(message)
    || /list_turns is not supported yet/i.test(message)
    || /not materialized yet/i.test(message)
    || /empty session file/i.test(message)
    || /rollout .* is empty/i.test(message);
}

function isListTurnsUnsupportedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /list_turns is not supported yet/i.test(message);
}

export function isMissingThreadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /thread not found/i.test(message)
    || /thread not loaded/i.test(message)
    || /session not found/i.test(message)
    || /unknown thread/i.test(message);
}

function isUnavailableThreadError(error: unknown): boolean {
  return isMissingThreadError(error) || isMissingRolloutError(error);
}

function isMissingRolloutError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /no rollout found for thread id/i.test(message)
    || /rollout .* is empty/i.test(message);
}

function isThreadClosingError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /thread .* is closing.*retry after .*thread is closed/iu.test(message);
}

function normalizeDelay(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function waitForDelay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function normalizeTurnSnapshotItem(item: ProviderThreadTurnItem): CodexWebTurnSnapshotItem {
  const rawContent = isArchivedRecord(item.raw) ? item.raw.content : undefined;
  const content = normalizeTurnSnapshotOutputTextContent(rawContent);
  const type = normalizeString(item.type).replace(/[^a-z]/giu, '').toLowerCase();
  const role = normalizeString(item.role).toLowerCase() || (type === 'agentmessage' ? 'assistant' : '');
  const phase = normalizeString(item.phase).toLowerCase().replace(/[\s-]+/gu, '_');
  const explicitFinal = ['message', 'agentmessage', 'assistantmessage'].includes(type)
    && role === 'assistant'
    && phase === 'final_answer';
  const fallbackText = explicitFinal ? normalizeString(item.text) : '';
  const finalContent = content.length > 0
    ? content
    : fallbackText
      ? [{ type: 'output_text', text: fallbackText }]
      : [];
  return {
    ...item,
    ...(explicitFinal ? { type: 'message', role: 'assistant', phase: 'final_answer' } : {}),
    ...(finalContent.length > 0 ? { content: finalContent } : {}),
  };
}

async function archiveMayMatch(filePath: string, threadId: string): Promise<boolean> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(filePath, 'r');
    // Instructions often push session_meta past 16 KiB. Decode only a
    // complete line, including when a read splits a UTF-8 character.
    const chunks: Buffer[] = [];
    for (let part = 0; part < 8; part++) {
      const buffer = Buffer.allocUnsafe(32 * 1024);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      const bytes = buffer.subarray(0, bytesRead);
      const end = bytes.indexOf(10);
      chunks.push(end < 0 ? bytes : bytes.subarray(0, end));
      if (end < 0 && bytesRead) continue;
      const first = parseArchivedSessionLine((chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks)).toString('utf8'));
      const id = first?.type === 'session_meta' && isArchivedRecord(first.payload) ? normalizeString(first.payload.id) : null;
      return !id || id === threadId;
    }
    return true; // Oversized/legacy metadata still gets the full parser.
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function readArchivedThreadFromFile(filePath: string, threadId: string): Promise<ProviderThreadSummary | null> {
  let lines: string[] = [];
  try {
    lines = (await fs.readFile(filePath, 'utf8')).split('\n');
  } catch {
    return null;
  }
  const turns: ProviderThreadTurn[] = [];
  let cwd: string | null = null;
  let title: string | null = null;
  let updatedAt: number | null = null;
  let preview: string | null = null;
  let matchedThread = false;
  let currentTurn: ProviderThreadTurn | null = null;
  let currentTurnId: string | null = null;

  for (const line of lines) {
    const entry = parseArchivedSessionLine(line);
    if (!entry) {
      continue;
    }
    const payload = isArchivedRecord(entry.payload) ? entry.payload : null;
    if (entry.type === 'session_meta' && payload) {
      const payloadId = normalizeString(payload.id);
      if (payloadId && payloadId !== threadId) {
        return null;
      }
      matchedThread = payloadId === threadId || matchedThread;
      cwd = normalizeString(payload.cwd) || cwd;
      title = normalizeString(payload.title) || title;
      updatedAt = parseArchivedTimestamp(payload.timestamp) ?? updatedAt;
      continue;
    }
    if (entry.type === 'turn_context' && payload) {
      const turnId = normalizeString(payload.turn_id);
      if (!turnId) {
        continue;
      }
      currentTurnId = turnId;
      currentTurn = {
        id: turnId,
        status: null,
        error: null,
        items: [],
      };
      turns.push(currentTurn);
      continue;
    }
    if (entry.type === 'event_msg' && payload) {
      if (payload.type === 'task_started') {
        const turnId = normalizeString(payload.turn_id);
        if (turnId && turnId !== currentTurnId) {
          currentTurnId = turnId;
          currentTurn = {
            id: turnId,
            status: 'running',
            error: null,
            items: [],
          };
          turns.push(currentTurn);
        }
        continue;
      }
      if (payload.type === 'task_complete') {
        if (currentTurn) {
          currentTurn.status = 'completed';
        }
        updatedAt = parseArchivedTimestamp(entry.timestamp) ?? updatedAt;
        continue;
      }
      continue;
    }
    if (entry.type !== 'response_item' || !payload) {
      continue;
    }
    if (payload.type !== 'message') {
      continue;
    }
    const role = normalizeArchivedMessageRole(payload.role);
    const text = extractArchivedMessageText(payload.content);
    if (!role || !text) {
      continue;
    }
    if (!currentTurn) {
      currentTurn = {
        id: `archived_${turns.length + 1}`,
        status: 'completed',
        error: null,
        items: [],
      };
      currentTurnId = currentTurn.id;
      turns.push(currentTurn);
    }
    currentTurn.items.push({
      type: 'message',
      role,
      phase: null,
      text,
    });
    preview ||= text;
    updatedAt = parseArchivedTimestamp(entry.timestamp) ?? updatedAt;
  }

  if (!matchedThread && !path.basename(filePath).includes(threadId)) {
    return null;
  }
  if (!turns.length && !preview) {
    return null;
  }
  for (const turn of turns) {
    turn.status ||= 'completed';
  }
  return {
    threadId,
    cwd,
    title,
    updatedAt,
    preview,
    turns,
    path: filePath,
  };
}

function parseArchivedSessionLine(line: string): { type?: unknown; payload?: unknown; timestamp?: unknown } | null {
  const text = line.trim();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text) as { type?: unknown; payload?: unknown; timestamp?: unknown };
  } catch {
    return null;
  }
}

function normalizeArchivedMessageRole(role: unknown): 'user' | 'assistant' | null {
  const normalized = normalizeString(role).toLowerCase();
  if (normalized === 'user' || normalized === 'assistant') {
    return normalized;
  }
  return null;
}

function extractArchivedMessageText(content: unknown): string | null {
  if (!Array.isArray(content)) {
    return null;
  }
  const parts = content
    .map((item) => {
      if (!isArchivedRecord(item)) {
        return '';
      }
      const type = normalizeString(item.type).toLowerCase();
      if (type !== 'input_text' && type !== 'output_text' && type !== 'text') {
        return '';
      }
      return normalizeString(item.text);
    })
    .filter(Boolean);
  if (!parts.length) {
    return null;
  }
  return parts.join('\n\n');
}

function parseArchivedTimestamp(value: unknown): number | null {
  const normalized = normalizeString(value);
  if (!normalized) {
    return null;
  }
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

function isArchivedRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isObservationInterruptedError(error: unknown): boolean {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  return code === 'app_server_observation_interrupted' || code === 'app_server_response_uncertain';
}
