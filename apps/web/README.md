# Shared Web workbench

React + TypeScript + Vite presentation shared by the browser and Desktop renderer. The module follows [architecture](../../docs/agent-runtime/architecture.md) and [Web UI](../../docs/quant-harness/web-ui.md). It replaces the retired static design renderer.

The interface defaults to English. Choose English or Simplified Chinese under **Settings → Interface → Language**. The choice is saved in the current client. Research content and saved reports retain their original language.

## Run

From the repository root:

```sh
bun install --cwd apps/web --frozen-lockfile
bun run web:dev       # application entry: explicit disconnected Host state
bun run dev:web       # Vite hot reload with a local Agent Host
bun run web:start     # build + start/reuse the local Agent Host; prints its loopback URL
bun run web:check     # types, client/editor/boundary tests, production build and fixture exclusion
```

Development binds 127.0.0.1:4176. The build writes `dist/`. Plain Vite preview displays the disconnected state. A Host-backed test can serve the same build with isolated test data.

For the real Agent, install root dependencies too. Select a local configuration directory explicitly before starting; in PowerShell:

```powershell
$env:OHQUANT_DIR = 'E:\path\to\private-workspace'
$env:WHYJ_WEB_PORT = '4182' # optional
bun run web:start
```

The directory uses the existing `.ohquant` settings format: configure the provider, credentials and model through the existing local configuration workflow. No credentials or history are copied automatically. `web:host` serves an already built `dist/`; plain Vite/preview remains disconnected. The launcher returns after authenticated readiness and the detached Host survives its terminal. Use `bun run host:stop` to explicitly stop the selected workspace backend, including active research. Workspace discovery reuses a compatible instance; an incompatible or uncertain owner is diagnosed instead of starting another writer. See the [Host lifecycle](../../docs/agent-runtime/host.md).

The Host reuses the Quant/Pi Agent and registered research tools, excluding shell tools and external skills for this initial connection. The model panel edits the selected provider's model ID and supported thinking level; keys stay on the server. A saved configuration is not proof of a successful provider request. Use the hypothetical-data starter to verify a real tool call before configuring market sources.

Browser disconnect/reload preserves live work and restores workspace-scoped selection/drafts. Host restart restores private conversation checkpoints; explicit follow-ups reopen the original Quant journal. Interrupted requests are never replayed automatically, and uncertain tool outcomes require acknowledgement before a new question. See [conversation continuity](../../docs/quant-harness/workbench-sessions.md) for format and recovery boundaries. Live market Overview, file references, report/evidence projection, cross-entry continuation and automatic discovery remain separate work. An Agent answer is not a verified research report.

## Ownership

| Path | Responsibility |
| --- | --- |
| `src/main.tsx`, `mount.tsx` | Bootstrap, adapter selection and React mounting |
| `src/components/` | Header, Sessions, conversation, Overview, Composer, modal/settings and footer |
| `src/presentation.ts` | Localized state labels, send eligibility and honest snapshot-summary export |
| `src/state/` | Async snapshot projection and session selection; never owns execution |
| `src/client/` | Typed UI port and unavailable-Host adapter |
| `src/features/composer/` | Pure token editing; references are resolved by the client |
| `src/styles/`, `public/assets/` | Presentation and licensed shared brand/font/icon assets |
| `dev/` | Build and browser verification entrypoints |
| `test/` | Lifecycle, concurrency, editor and dependency regressions |

`mountWorkbench(element, client)` is the integration seam. It accepts a `WorkbenchClient`; unmount releases observers and never cancels a run. Only an explicit cancel action targets a run. Production builds exclude test fixtures. `src/app/workbench` owns the initial HTTP/SSE Host; `src/types/workbench.ts` owns neutral DTOs, re-exported by the UI contract. The renderer cannot import provider, storage or service implementations.

The package foundation and detach/cancel contract originate in [PR #81](https://github.com/yangjingo/WhyJ-Quant/pull/81) at `a5ac07d` (Liears). This migration preserves result access while applying #84's terminal layout, and extends events with session/run identity. It does not close #50/#81 or implement #46/#75.

## Review evidence

During a run, Enter keeps the next draft; the stop button or Ctrl+G cancels the selected run. Model responses support Markdown and GFM tables without raw HTML or automatic remote-image loading. Settings report rejected saves in place. Research results have a separate dialog for conclusions, evidence availability and report-version metadata; export downloads only the visible summary, not the stored report. Raw evidence inspection, report-body comparison and re-research remain Host integration work.

The Web review workflow runs ordinary builds against an isolated Host with a controlled provider. It checks layout, settings, session switching, drafts, submission, cancellation, and Overview. A separate preview verifies the disconnected state. Captures go to `output/web-react/`. Screenshots are attached to the PR, never committed. Native IME, screen readers and installed Electron acceptance remain target-environment checks.

## Session streaming baseline

Use Node 24 and the locked dependencies. Run the following from the repository root with a fresh directory for the comparison checkout. Omit `WHYJ_REVIEW_BASE_ROOT` to measure the current tree alone. The benchmark builds both Web entries in memory, alternates their order and never starts a model or reads account settings.

```sh
bun install --frozen-lockfile
bun install --cwd apps/web --frozen-lockfile
git worktree add --detach ../whyj-baseline 7cd3baa3d8c3f4593f6ba7e86ab5a401f25c84b0
bun install --cwd ../whyj-baseline/apps/web --frozen-lockfile
npm install --prefix ./output/browser --no-save --ignore-scripts playwright@1.64.1
node output/browser/node_modules/playwright/cli.js install chromium
WHYJ_BROWSER_RUNTIME=./output/browser WHYJ_REVIEW_BASE_ROOT=../whyj-baseline node apps/web/dev/session-stream-bench.mjs
```

Set `WHYJ_CHROMIUM` for an existing Chromium executable. Keep the browser, hardware and viewport fixed. The script replaces `output/session-stream/samples.json` after a successful run. Archive it with the exact tested revisions. Each case has 30 prior exchanges and one streaming reply.

| ID | Workload |
| --- | --- |
| `short` | Short plain reply |
| `text` | One GFM section |
| `long` | 40 GFM sections, 5,807 characters at the final update |
| `tools` | 30 completed tool records |
| `tsp` | Three historical daily indicator results |
| `h60`, `h180`, `h720` | Historical price tables of 1 × 60, 3 × 60 and 6 × 120 rows |
| `active` | 120 rows in the active reply |

Each fresh page warms up for ten updates. Pool three rounds of 32 measured updates per case and take rank 92 of 96 for P95. The four columns in each sample are total, parse and validation, store through observed DOM change, and synchronous layout, in milliseconds. The trace build records totals over five separate updates per case. Review the scoped source probes whenever a rendering boundary moves. See the [measurement details](../../docs/quant-harness/web-ui.md#session-stream-benchmark).

The last Markdown block of a running reply uses the existing GFM parser to find closed paragraphs or tables. Completion, cancellation, text replacement and ambiguous syntax fall back to canonical rendering. GenUI remains a separately keyed sibling. Only a test adapter can encode the comparison build's old wire format.

The paired run enforces a threefold reduction in P95 for each of `h180`, `h720` and `long`, a 50 ms limit for `h720`, and a 10% regression budget per remaining control. The counter build checks unchanged rows, blocks, tool activity, numeric formats and chart work. A separate run schedules 200 full snapshots 50 ms apart, combining a long answer and an active price chart. The report includes arrivals, missed visible updates and time from the last arrival to layout. The script records raw samples before failing any threshold. Run on an idle machine with no parallel builds or tests.

On 2026-12-24 the paired run against `7cd3baa` (Linux x64, Chromium 138, EPYC 9V74, CPUs 2–5) measured P95 changes of 52.0 → 16.5 ms for 180 rows, 162.8 → 34.0 ms for 720 rows and 78.5 → 7.4 ms for 40 sections. All six controls passed. The last of 200 revisions reached layout in 4.3 ms with zero missed or pending revisions. These are single-machine measurements. See [the measurement details](../../docs/quant-harness/web-ui.md#session-stream-benchmark) for scope.

Run `bun run web:dev` and open [the standalone gallery](http://127.0.0.1:4176/dev/session-chart-gallery.html) for synthetic charts without a Host. The isolated Host's `--session-showcase` still exercises a streaming reply. The Web evidence workflow captures both the production Session and the development gallery.
