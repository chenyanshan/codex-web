# Frontend Batch 1 verification — 2026-12-07

Batch 1 implementation is complete in the working tree. The requested unit suite,
TypeScript checks and production build pass. **Browser acceptance remains blocked
by this session's sandbox:** localhost listening returns `EPERM`. This is not a
fully passed verification loop. No commit, push or deployment was performed.
Main-page CSS, layout, colors and copy were not changed (the disclosure character's
HTML spelling changed from `&#8250;` to the equivalent `›`).

## Trigger/Ownership/Capacity Summary

- Streaming frames update composer status/errors and individual timeline rows.
  Click handlers belong to the current document-render/timeline AbortController,
  rather than replaced buttons. A retained timeline reuses its delegated handler;
  a changed timeline/full render releases the previous listener.
- Composer/header ResizeObservers follow DOM identity. Unchanged CSS dimensions
  are not written. Window resize bursts share one animation frame; unchanged
  layout mode/view/overlay avoids full rendering. Reading capture measures at
  most three visible anchors, with saved-position parsing cached by owner/raw
  storage value. User input, navigation and generation guards remain in place.
- Shared session transports still coalesce reads and preserve independent
  cancellation. Responses are copied per caller, with nested status/replay data
  isolated between progress stages and timeline aliases/attachments isolated
  between the session projection and page result. Final delivery reuses the last
  completed build instead of rebuilding it a third time.
- Old completed work is pruned during timeline persistence toward **120 batches /
  4 MiB estimated UTF-16 string content**, and **120 resolved approvals**.
  Current/latest/open-detail turns and unresolved approvals are protected: these
  thresholds are not hard limits on live authoritative work or total heap.
  Evicted legacy inline work references are removed and timeline indexes invalidated.
  Authoritative message history and terminal-event deduplication are not truncated.
- In-memory draft and archive-override maps retain at most **50 / 200 entries**.
  Existing durable draft storage and recovery behavior remain covered by the UI
  suite. These entry limits do not measure bytes in arbitrary draft strings.
- Serialization retains **512 × 1024 characters total per owning cache Map**,
  shared between full-entry JSON and at most **800 record fragments**. A session
  exceeding the budget retains reusable fragments that fit; the remainder is
  re-encoded, without truncating output. Full-entry work-only changes reuse
  timeline/history string spans. Dropped sessions/owner Maps release their memo.
- Markdown uses the existing **100-entry / 4 MiB estimated text** limit with LRU
  recency; oversized element trees are not retained. Session-attention changes
  batch within a microtask, flush on owner change/page exit, and retain the
  existing 2,000-marker persistence limit. Reading storage retains 20 sessions.
- Message readers retain at most three 8 Ki UTF-16-unit `<pre>` windows and reuse
  their nodes. Collapsing work diff details releases the fetched diff record.
- SSE excludes time waiting for network reads from CPU-time accounting, while
  preserving the shared 32-work-unit / approximately 8 ms cooperative yield,
  serial backpressure, abort cleanup, frame bounds and complete cumulative output.
  Recovery backoff and independent cancellation were not loosened.
- Service Worker shell writes during installation, refill and navigation require
  script/stylesheet build IDs matching the worker. Missing critical-asset checks
  run concurrently. Partial/mixed builds preserve fallback caches.

## Implemented Changes

All paths below are relative to `packages/codex-web/public/`.

| File | Exact symbols and behavior |
| --- | --- |
| `app.js` | `syncComposerStatusDisplay`, `syncComposerErrorDisplay`, `bindComposerStatusAction`: unchanged-node reuse, decoded disclosure, document delegation. `refreshChatDynamicUi`, `bindTimelineActionEvents`, `updateTimelineProjectionDom`: one timeline click handler and single-item DOM path. |
| `app.js` | `syncComposerOffset`, `measureComposerOffset`, `resetComposerOffset`, `handleWindowResize`, `applyWindowResize`, `scrollTimelineToBottomIfFollowingLatest`, `updateTimelineFollowState`, `rememberCurrentTimelineViewport`: retained observer, cached dimensions, coalesced resize and reduced repeated capture. |
| `app.js` | `renderChatContent`, `renderNewSessionContent`, `renderDesktopSettingsPanel`: remove nested fragment scans; the `ADMIN_UI` context callback for `renderChatContent` keeps one translation boundary before the protected observed panel. |
| `app.js` | `setBoundedEntry`, `pruneRetainedWork`, `saveCurrentTimeline`, `scheduleCurrentTimelineSave`: bounded auxiliary retention and one combined validation/cache persist per applied open snapshot. `renderSessionCards`, `pendingSubmissionForSessionCard`: pre-index submissions. `refreshBackgroundSessionAttention`: skip unchanged card refresh, including title/preview/project/favorite fields. `renderMarkdown`: LRU. `upsertAssistantProjection`: reverse lookup. `mergeIncompleteTurnAssistantProjection`: indexed anchors preserving first-match semantics. |
| `timeline-model.js` | `serializeTimelineCache`: bounded full-entry/record-fragment memo and unchanged timeline/history span reuse. `canonicalizeStoredTimelineEntries`: indexed role/text queues preserve forward preference and fallback. `pruneWorkMaps`, `retainedWorkBytes`: reclaim eligible old work, retaining protected turns. |
| `session-reading.js` | `capture`, `restore`, `read`, `remember`, `saved`, `flush`, `clear`: early anchor exit, reuse captured position, cached parsing, isolated returned anchors and owner/cache cleanup. |
| `ui-localization.js` | `voidTags`, `skipAttribute`, `attributePatterns`, `hasHtmlAttribute`, `findProtectedUiContentRanges`, `restoreProtectedUiContentBlocks`: bounded regex reuse, protected-subtree fast path and early restoration exit; linear-slice regression retained. |
| `session-attention.js` | `createController`, `save`, `flush`, `load`: batch persistence and flush at lifecycle/owner boundaries; synchronous fallback remains tested. |
| `session-loader.js` | `loadSessionOpenData` / inner `request`, `build`, `copyTimelineItem`, `readAnchoredTimeline`: memoized final build and nested payload isolation. |
| `network-recovery.js` | `bounded`, `createTaskBudget`, `consumeSse`: observe operation rejections and exclude network wait from CPU budget without disabling buffered-burst yielding. |
| `service-worker.js` | `shellMatchesBuild`, `cacheCurrentAsset`, `fillMissingCurrentCriticalAssets`, install/fetch handlers: mixed-build shell guard and parallel cache checks. |
| `message-preview.js` | `createReader` scroll handler, `drawWindow`, `openReader`, `receiveLive`, `dispose`: reuse `<pre>` nodes, ignore programmatic scroll notifications and remove per-delta `reader.tail` retention/allocation. |
| `work-details-view.js` | `numberFormatter`, `projectDetail`, `renderActivityState`, `patchBody`, `patchRows`, `bind`: reuse number formatter, skip command/read file-diff processing, patch output text in place and clear `scope.diffRecord` on collapse. |

## OPT-01..OPT-21 Mapping

“Unit-covered” means the relevant focused tests passed; it does not imply browser
or production acceptance. No backend transport/authentication/service changes were made.

| OPT | Impact and evidence |
| --- | --- |
| OPT-01 | Recovery CPU/operation handling; `network_recovery`, `sse_consumer` unit-covered. Real weak-network browser scenarios unverified. |
| OPT-02 | SSE replay/cursor behavior retained; `sse_consumer`, `network_recovery`, `public_ui` unit-covered. |
| OPT-03 | Per-session cache serialization and bounded memo; `timeline_cache`, `public_ui` unit-covered. |
| OPT-04 | Submission-card indexing/delegation; pending outbox behavior retained in `public_ui`. |
| OPT-05 | Retry/cancel delegation; receipt and duplicate-submission paths retained in `public_ui`. No backend receipt changes. |
| OPT-06 | Draft map capacity and DOM reuse; draft/owner/storage-failure assertions in `public_ui` retained. Real browser draft interaction unverified. |
| OPT-07 | Lifecycle attention/reading flush and recovery; `session_attention`, `session_reading`, `network_recovery`, `public_ui` unit-covered. |
| OPT-08 | Memoized progressive loader; `session_loader` preserves partial results, progress, cancellation and fallback. |
| OPT-09 | Anchor/canonical matching and reading; `session_loader`, `timeline_reconciliation`, `public_ui`, `message_preview` unit-covered. Browser pagination unverified. |
| OPT-10 | Anchor capture/restore, following latest and resize; `session_reading`, `public_ui` unit-covered. Actual mobile geometry unverified. |
| OPT-11 | Composer/timeline delegation, DOM fast paths, markdown LRU; `public_ui`, `markdown_cache`, work-details tests unit-covered. Real DOM work-reader paths unverified. |
| OPT-12 | Attention batching and combined open-snapshot persistence; `session_attention`, `timeline_cache`, `public_ui` unit-covered. |
| OPT-13 | Shared-response isolation and stale ownership guards; `session_loader`, `network_recovery`, `public_ui`, `message_preview` unit-covered. |
| OPT-14 | Attachment references copied in loader; nested isolation tested. Upload execution/concurrency unchanged; dedicated upload/browser suite not run. |
| OPT-15 | Shell build validation and complete-cache fallback; `service_worker_cache`, `build_public` unit-covered. Browser installation/offline update acceptance blocked. |
| OPT-16 | Owner-scoped attention persistence batching; all existing and new `session_attention` assertions pass. |
| OPT-17 | Resize coalescing, localization and formatters; `public_ui`, `ui_localization`, `work_details_dates` unit-covered. CSS/copy unchanged; visual/browser acceptance blocked. |
| OPT-18 | Build graph and critical gzip budget checked by `build_public`, `frontend_budget`. Server compression/ETag implementation unchanged; built HTTP smoke blocked. |
| OPT-19 | Backend query caches unchanged; no dedicated server-cache regression run. |
| OPT-20 | Work retention, serialization memo, markdown/reader capacities and SSE yielding; focused units pass. No long-run heap/RSS stability claim. |
| OPT-21 | Shared loader identity/cancellation and protected work state retained; unit access-control assertions pass. No backend auth changes or production authorization audit. |

## Verification Results

Final production code: `app.js` source **499,643 bytes** (existing 500,000-byte
source test unchanged). Build emitted **52 public assets / 1,061,024 bytes**.

| Command | Result |
| --- | --- |
| `npm run typecheck` | PASS, exit 0. Includes core, web TypeScript, checked frontend files and app-server scripts. |
| Focused command below | PASS: **650 tests, 650 passed, 0 failed, 0 skipped**. |
| `npm run build` | PASS, exit 0. |
| `npm run test:built-public --workspace packages/codex-web` | BLOCKED/exit 1: `listen EPERM: operation not permitted 127.0.0.1`; browser assertions did not start. |
| Supplementary preview/cache command below | PASS: **10 tests, 10 passed, 0 failed**. |
| Browser command below | BLOCKED/exit 1: fixture server cannot listen on `127.0.0.1:41739`; browser cases did not start. |
| `git diff --check` | PASS. |

Exact requested focused command:

```bash
node --conditions=development --import tsx --test packages/codex-web/test/session_loader.test.ts packages/codex-web/test/sse_consumer.test.ts packages/codex-web/test/network_recovery.test.ts packages/codex-web/test/ui_localization.test.ts packages/codex-web/test/work_details_dates.test.ts packages/codex-web/test/work_details_content.test.ts packages/codex-web/test/session_reading.test.ts packages/codex-web/test/session_attention.test.ts packages/codex-web/test/timeline_cache.test.ts packages/codex-web/test/timeline_reconciliation.test.ts packages/codex-web/test/service_worker_cache.test.ts packages/codex-web/test/build_public.test.ts packages/codex-web/test/frontend_budget.test.ts packages/codex-web/test/public_ui.test.ts
```

Supplementary commands:

```bash
node --conditions=development --import tsx --test packages/codex-web/test/message_preview.test.ts packages/codex-web/test/markdown_cache.test.ts
npx playwright test packages/codex-web/test/browser/browser-allocation-regression.spec.js packages/codex-web/test/browser/session-reading.spec.js packages/codex-web/test/browser/message-preview.spec.js --project=desktop --project=mobile-portrait --workers=2
```

Exact critical-path gzip, computed from emitted `dist/public` with the same
`compressStaticAssetGzip` and dependency extraction used by `frontend_budget.test.ts`:

| Asset | Gzip bytes |
| --- | ---: |
| `index.html` | 753 |
| `boot-recovery.js` | 699 |
| `theme-init.js` | 335 |
| `styles.css` | 13,893 |
| `approval-ui.css` | 858 |
| `boot-dependencies.js` | 48,793 |
| `app.js` | 75,421 |
| **Total / limit** | **140,752 / 143,360** |
| **Headroom** | **2,608** |

The requested suite gained 15 focused regressions; the supplementary Markdown
suite gained an LRU/oversized-tree regression. Existing assertions were retained.
DOM fixtures gained event-target/CSS capabilities; the serialization observer now
forwards the native replacer; the SW fixture/expected shell now contains matching
build markup instead of the former placeholder text `asset`.

Unverified: actual browser rendering/layout/scroll behavior, work-reader DOM
retention and diff collapse in a browser, production HTTP smoke, offline SW
installation, and 30–60 minute comparable memory/GC measurements. No claim is
made about the cause of the prior production renderer crash or zero residual bugs.
The two blocked commands must be rerun in an environment permitted to bind
localhost before calling Batch 1 browser acceptance complete. No test was skipped
or altered to turn these environment failures into a pass.
