# Local browser soak

## Allocation sampling on an existing browser

`browser-allocation-profile.mjs` uses Node 24's built-in WebSocket and raw CDP. It does not launch a browser. Chrome must already expose a local debugging endpoint. Select an explicit page target ID from that browser's `/json/list`; the recorder does not select a page by its title or read page text, cookies or tokens.

```sh
node scripts/diagnostics/browser-allocation-profile.mjs --cdp=http://127.0.0.1:9222 --target-id=EXISTING_PAGE_ID --output="$HOME/diagnostics/codex-allocation"
```

To capture allocations **before growth begins**, create a new blank page, start profiling, then navigate using `--url` instead of `--target-id`:

```sh
node scripts/diagnostics/browser-allocation-profile.mjs --url=https://example.com/ --duration-seconds=300 --output="$HOME/diagnostics/codex-allocation"
```

An attached existing page is never navigated. New pages are left open after recording. The tool never refreshes/closes a page, kills the browser, increases its heap allowance, forces GC, or automatically takes a heap snapshot. Do not attach while another profiler is sampling the same target: CDP profilers are shared target facilities, not independent sessions.

Defaults: five minutes, 65,536-byte allocation sampling interval, metrics every two seconds, a heap allocation profile every five seconds, five-second timeout per CDP command. Sampling includes allocations subsequently collected by minor or major GC, so churn remains visible. Override duration, `--sampling-interval=65536`, or `--command-timeout-ms=5000` if needed. Probes are sequential; a slow response can delay the requested cadence. A command timeout clears pending commands and stops further regular probes; bounded final CPU/heap profile requests are still attempted. Ctrl-C also attempts finalization and disconnects only the recorder's CDP connection.

The output argument must be a directory. Each run creates a private subdirectory (0700) and files (0600), preferably outside the repository. The console prints `timeline.jsonl`, containing timestamped heap/DOM metrics, macOS host pressure, profile paths, pruning records, and stop reason. The initial allocation profile and at most the latest 20 profiles are retained; `final.cpuprofile` is saved separately when finalization succeeds. Source URLs/function names can occur in profiles and can themselves contain sensitive URL parameters: treat all artifacts as private even though the recorder never requests credentials or page contents. File-count retention is not a byte quota; one unusually large profile can still consume substantial disk space.

At JS heap usage above 256 MiB the recorder stops and leaves the user's page running; this boundary also applies before sampling starts. macOS memory pressure >=2 refuses new-page creation/navigation and stops new-page recording. Existing-page attachment may continue passive observation under pressure, subject to the heap boundary. Unsupported/unreadable host pressure is recorded as unknown, never as healthy. Sampling and CPU profiling still add overhead; attachment after a page has already hung may only yield a timeout, not a useful profile.

Sampling profiles identify allocation stacks, **not retained heap size or retaining paths**. Starting before growth helps attribute allocations but does not prove what remains reachable after completion/navigation/GC. Compare metrics at equivalent lifecycle points; obtain a carefully bounded heap snapshot when retaining paths are needed. This recorder does not identify a renderer PID or measure its RSS. Correlate those separately: native allocations such as ICU date formatters may increase renderer memory without a comparable JS heap increase. No long-run production conclusion follows from a short recording or from allocation totals alone.

Local mock checks (no browser startup):

```sh
node scripts/diagnostics/browser-allocation-profile.mjs --help
node --test scripts/diagnostics/browser-allocation-profile.test.mjs
```

## Dedicated synthetic before/after soak

`browser-soak.mjs` opens one persistent page in a fresh headless Chromium instance. A loopback server delivers fixed synthetic history and real SSE. The browser context blocks Service Workers and requests outside that origin. The report contains asset hashes, version and counters. It never reads a user profile or a production Codex session.

```sh
node --test scripts/diagnostics/browser-soak.test.mjs scripts/diagnostics/browser-allocation-profile.test.mjs
node scripts/diagnostics/browser-soak.mjs --preflight-only --public-root=/tmp/before/public
```

The preflight command validates the snapshot, records the pressure level, and exits successfully only when macOS reports level 1. It starts no browser. Check that the host stays at level 1 before launching each run. If bundled Chromium is unavailable, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to the same Chrome binary for both runs.

Use immutable public snapshots from the same build mode. Run them sequentially, with an unused output directory per run.

```sh
node scripts/diagnostics/browser-soak.mjs --duration-seconds=1800 --cycle-seconds=30 --public-root=/tmp/before/public --output=test-results/soak-before
node scripts/diagnostics/browser-soak.mjs --duration-seconds=1800 --cycle-seconds=30 --public-root=/tmp/after/public --output=test-results/soak-after
node scripts/diagnostics/browser-soak-report.mjs test-results/soak-before test-results/soak-after > test-results/soak-comparison.md
```

The default schedule is 60 cycles in 30 minutes. Each opens the same latest history page of a fixed 240-row session, uses a unique turn ID, sends 64 Markdown-rich deltas at nominal 20 ms intervals, verifies a new DOM acknowledgement and reply marker, completes the turn, waits for status and history reconciliation, then switches to the idle session. The fixture returns the completed turn and its authoritative text on subsequent reads and rejects any reconnect after completion. The smoke option `--verify-reader` checks the visible live tail inline or through the actual in-card reader. Use it on both snapshots in a separate short run, for example with `--duration-seconds=24 --cycle-seconds=12`.

The output contains `samples.jsonl` and `summary.json`. Samples capture output, completion, navigation, and post-GC separately, plus initial and final idle GC checkpoints. They include JS isolate heap, DOM/listener counters, request counts and concurrency, and OS browser-tree RSS. Renderer RSS is available only when a page trace marker matches the main frame and the OS PID also matches Chromium's renderer list and the dedicated browser process tree. Missing or unverified mappings produce null. Summed tree RSS can count shared pages repeatedly. RSS includes both JS and native resident memory. The counters do not measure physical footprint or retaining paths.

Each run stops on macOS pressure levels other than 1, unavailable pressure/RSS measurements, 256 MiB JS isolate heap, 1 GiB dedicated browser-tree RSS, fixture errors or workload overruns. A two-second watchdog and phase checks enforce these sampled limits. The dedicated browser is terminated on failure. No snapshots, reloads or allocation profiles run during the measured workload. Use the separate allocation recorder for stack evidence.

The comparison rejects incomplete or mismatched runs, asset identity or lifecycle failures, and gaps in phase samples. It reports sampled values at equivalent points. This workload isolates page rendering and idle retention under fixed synthetic conditions. Its scope excludes the production app-server, actual old-tab crashes, mobile OS suspension, and manual deep pagination.

## Local performance comparisons

Use Node 24 and a production build. The browser probe launches a separate Chromium instance. It binds the fixture only to loopback and uses disposable authentication, settings, SQLite history, archives and browser storage. The provider supplies deterministic turns and never sends a model prompt. The optional native probe requires the local Codex CLI. It uses an empty temporary Codex home and an ephemeral read-only thread.

```sh
npm run build
INPUT_PROBE=1 RUNS=7 node scripts/diagnostics/performance.mjs
INPUT_PROBE=1 RUNS=5 LINK_RTT_MS=80 node scripts/diagnostics/performance.mjs
INPUT_PROBE=1 RUNS=5 RTT_MS=80 node scripts/diagnostics/performance.mjs
node scripts/diagnostics/performance-projection.mjs
node scripts/diagnostics/performance-native.mjs
```

Use Playwright's Chromium headless shell or supply an installed browser through `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. For a comparison, run the same scripts, browser and options against each revision's own build in separate checkouts. Keep the web assets under `packages/codex-web/dist/public`. Run the measurements sequentially with tests and builds idle. JSON goes to stdout, with samples and diagnostics on stderr. A failed trial returns a nonzero process status and is listed separately from the successful timings. `TRACE_RUN=1` includes fixture requests and resource timing details. `PROFILE=/tmp/web.cpu` saves the last browser CPU profile.

- The browser opens a fresh, already authenticated mobile session. `fcp` comes from the Paint Timing API. `listDom`, `openDom`, `firstDom` and `lastDom` end when the expected content is in the DOM. Their counterparts `list`, `open`, `sendFirst` and `sendLast` wait for two animation frames as a display approximation. Browser scheduling affects those numbers. All durations are in milliseconds.
- `inputHandler` measures the input event from capture through bubbling. `INPUT_PROBE=1` adds a separate 120-edit scenario with one forced layout check per edit. `editLayouts` counts browser layout passes during that batch.
- `LINK_RTT_MS` adds half the requested delay before forwarding a request and half before returning response headers in a separate worker. It paces aggregate body transfers at 1 MB/s down and 0.5 MB/s up. `RTT_MS` instead applies Chromium CDP network emulation with the same nominal rates. These controls are mutually exclusive. The direct Node HTTP probes always use the original loopback endpoint.
- `submitBytes` counts decoded response bytes. `preTerminalBytes` counts decoded SSE data reported by Chromium through observation of the last output. The fixture waits for the full ordered answer before triggering the terminal event. `replay` measures a separate already-buffered 2,048-frame consumer pass. One single-user project catalog 404 is recorded separately. Other HTTP errors, missing output and failure to exit the running state fail the trial.
- The projection probe measures a 10,000-delta answer and 256 additional deltas after reaching the retained text limit. It compares the output against the reference truncation rules outside the timed section. The native probe times startup, listing, thread creation and reading metadata. Neither includes inference latency.
