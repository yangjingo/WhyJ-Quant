# CI and Releases: Verify the Artifact We Deliver

Prefer `gh` for GitHub issue and PR operations, including checks and reviewer attachments. Use `gh api` for supported operations without a dedicated command; use a browser or computer use when `gh` cannot perform the task or the user requests it. Tool choice does not change authorization or access requirements.

Passing source tests, installing a package, publishing a release and updating the website are separate outcomes. This workflow keeps their evidence separate so that a green build cannot silently become a claim that users received a working download.

`main` is the stable integration target, not necessarily the latest published version. Linux and Windows CI protect the shared foundation and CLI compatibility; Desktop installation checks currently cover Windows. macOS remains a delivery target requiring separate acceptance. See [product scope](./prd.md#scope).

## Issues and Pull Requests

Use one implementation issue and one primary module per PR. Keep the template's English headings and exactly one standalone `Closes #<issue>` line; link dependencies without closing them. Scope and writing conventions live in [AGENTS](../AGENTS.md), while [pr-skill](../.agents/skills/pr-skill/SKILL.md) owns local verification and post-merge cleanup.


[PR policy](../.github/workflows/pr-policy.yml) validates an open issue, completed sections, a current Markdown documentation change and duplicate closing references. It runs trusted default-branch code under `pull_request_target`, never PR-provided code. Proposed policy changes therefore need their own regression checks; a green target check still exercises the installed policy.

The validator rereads PR state to handle edits and closure during validation. It does not assess reasoning quality or atomically reconcile all concurrent issue/PR changes. Finalize the description before auditing the latest checks: a body edit can start a new policy run without changing the commit.

Visible UI changes require reviewer-accessible implementation captures under [pr-skill's visual evidence rules](../.agents/skills/pr-skill/SKILL.md#visual-evidence); a local archive path is not shared evidence. An [interactive frontend preview](../.agents/skills/pr-skill/SKILL.md#interactive-frontend-preview-recommended), preferably a temporary Vercel deployment, is recommended in addition. Identify its source revision and service/demo mode; preview access does not establish real Host or Desktop acceptance. Reviewers assess this evidence manually; PR policy checks section completion, not screenshot quality or deployment availability.

When review finds inaccurate or missing documentation, follow [review-skill's repair ownership](../.agents/skills/review-skill/SKILL.md#collaboration-and-convergence): changes introduced by the PR belong with its author, while confirmed defects already in `main` receive a focused documentation PR when that maintenance is authorized. Keep proposed policy changes distinct from corrections and retain unresolved implementation findings.

## Continuous Integration

The local baseline is:

```sh
bun install --frozen-lockfile
bun install --cwd apps/web --frozen-lockfile
bun run check:release
```

### PR impact and Windows test distribution

The [selector](../.github/scripts/ci-plan.mjs) compares the PR head with the merge base, including deleted and renamed paths. A mismatch, shallow checkout, unknown input, change to CI itself or non-PR event keeps the full matrix. The summary identifies the reviewed revision and every selected target. PR policy still runs independently.

| Level | Selection |
| --- | --- |
| L0 | Reviewed Markdown, blog images or static website files run policy tests and the corresponding documentation or website builds. |
| L1 | Add the union of selected modules. Presentation changes run type and architecture checks, packaged Host browser acceptance and Web checks. Relative return changes run Quant and dependent runtime and CLI tests. npm documentation changes require an actual package installation and file inventory. |
| L2 | Shared inputs such as Host, CLI, Desktop, packaged notes and the license retain the full matrix. |
| L3 | Unclassified changes, dependency inputs, workflows, main and release checks retain the full matrix. |

By default a qualifying L0/L1 PR runs both the proposed fast job and the full reference. The fast job is also required during comparison. Only the exact repository variable value `WHYJ_CI_TIERED=true` enables fast-only checks on these PRs. Leave it unset until both workflows have been validated together. Compare the same SHA in at least five runs per class. Record queue time, failed attempts, checkout-to-required time, the slowest job and total runner minutes separately. A missed failure requires reverting to full checks and adding a regression before retrying.

The full Linux release command stays intact. On Windows, Bun splits the same four test roots using `--shard=1/3`, `2/3` and `3/3`. The third runner also executes the other release commands. The resource lease file, including the Windows ACL case, is covered by the root suite. Its former standalone pass is removed. Keep the Desktop unit tests here for manual and npm workflows which do not launch the Desktop workflow. The package smoke checks an isolated installed tarball while the CLI smoke exercises the built Host.

For an independent coverage comparison run `node .github/scripts/ci-shard.mjs baseline.log win1.log win2.log win3.log` with the same platform and revision. Check exit statuses separately. The script rejects missing or duplicate files, mismatched totals and changes to the multiset of test names and pass/skip outcomes. Each selected lane must report the tested revision to `CI required`. Missing results, stale revisions, a failed planner or a failed matrix block the aggregate. The docs path also verifies the Source export inventory and checks the site for Agentic articles. The npm path runs the CLI command catalog tests against README.

The [CI workflow](../.github/workflows/ci.yml) uses Bun 1.3.14 and Node 24 on Linux and Windows. The gate covers types, dependency boundaries, policy regressions, test organization, tests, CLI build, documentation and `web:check` (React types, client lifecycle/editor/dependency regressions, production build and test fixture exclusion). The Web package has its own frozen lockfile; CI and npm publication install both roots. Browser evidence runs ordinary Web builds against an isolated Host with a controlled provider. A separate preview checks the disconnected state. Linux also builds the website, installs the npm artifact outside the checkout with install scripts disabled, and checks its version. This verifies package startup, not live providers or interactive acceptance.

[Desktop required](../.github/workflows/desktop.yml) runs on every PR and main push, including docs changes. It checks Desktop package inputs and versions on every run. By default it also typechecks, prepares pinned runtimes, packages and exercises the installed application in a disposable Windows runner. See [Desktop PR checks](#desktop-pr-checks) for the opt-in exceptions. Local root checks do not replace it; manual Desktop publication also reuses the full CI gate.

The shared-Host Desktop smoke uses a synthetic provider and deliberately delays fixture cleanup after each run. After cancelling a follow-up, it checks the stopped UI and reads the same run through the Host before submitting again: the read waits for the cancelled owner to drain. The read has a 30-second deadline and verifies both cancelled state and run identity. A stopped UI label alone does not establish that cleanup has finished; this fixture does not change the product's cancellation semantics.

After observing the settled event, the packaged CLI smoke cancels its event reader before aborting the subscription signal, then verifies subscriber detachment while the Host remains available. It retains the existing event deadline and propagates unexpected reader failures; the sequence avoids an abort-before-cancel rejection observed with Bun 1.4.4.

Outdated PR runs may be cancelled; main and manual runs are preserved. CI diagnostic artifacts last 14 days. Report the tested revision, environment and run link; distinguish failure, cancellation, skipped checks and missing evidence. A rerun does not erase its original failure. [Review-skill](../.agents/skills/review-skill/SKILL.md) defines the review procedure.

When the packaged CLI smoke encounters an RPC request or response failure, it records whether the failed request was an oversized buffer, oversized stream, or named fixture RPC, along with a point-in-time Host process state and synthetic provider request count. It preserves the original error and does not log request contents or credentials. These observations identify the failing stage; they do not by themselves establish why a connection closed.

Runtime integration fixtures must own their asynchronous work through teardown. A test-runner timeout does not cancel an evaluation or a local provider handler: abort the operation, close the server, and await both the test body and pending handlers before restoring environment variables or removing its workspace. The fund comparison cases use a finite 15-second watchdog for five/six local model requests plus persistence and recovery; this is scheduling tolerance, not a product latency guarantee. The research task matrix runs each asset/entry pair in a separate workspace with its own existing 15-second budget. Preserve all evidence, report and recovery assertions; do not increase the global timeout or use reruns to hide failures. Exploratory slow-provider and forced-timeout probes belong in ignored evidence. The factor fixture also runs a bounded child-process timeout regression as part of the gate: its expected child failure verifies the owned test body and provider handler settle before teardown, without weakening factor assertions or changing global timeouts.

The factor-method and factor-annualization integration scenarios use a 30-second per-case ceiling for multi-turn runs and recovery, with cancellation and owned cleanup on timeout. Local Windows Bun 1.3.14 runs measured roughly 0.5–1.4 seconds per scenario before the ceiling; hosted runner load may differ, so this is test scheduling headroom, not a product performance target or proof of the earlier timeout's cause. Their controlled children record provider/body completion before fixture removal. The annualization fixture fails the test process if its 25-second drain deadline expires, preventing shared state from being reused while work remains active.

The three composite clarification cases use a 15-second outer watchdog for local-model turns, checkpoint access, and restart or HTTP follow-up where applicable. They keep the existing per-run terminal poll limit and model request assertions. A pending-body diagnostic identifies the fixture phase and request count on timeout.

Annual Agent recovery tests use an isolated loopback provider and `synthetic-test-key`; the normal CI gate needs no real model key and does not validate live model quality. Archive seeding and Agent initialization run in a bounded 30-second setup, separate from the unchanged five-second behavior deadlines. Teardown aborts prompts, drains the owned setup/test body and provider handlers, then restores the environment and removes the workspace. If a deadline interrupts the body, diagnostics record the observed request count and remaining tool steps; a missing request must not pass the cancellation assertion.

Desktop CI also runs `bun run --cwd apps/desktop test` before packaging. These regressions inject shutdown failures into the smoke script and verify the Windows process query with a controlled child; they do not replace installed-application acceptance. The live-child regression allows 60 seconds for its PowerShell subprocess on loaded runners, while a separate assertion verifies the production 20-second budget. The final no-orphan check uses `System.Diagnostics.Process` rather than CIM/WMI, keeps that 20-second query budget, and rejects query errors or malformed responses. Any surviving `whyj` process fails the isolated-runner check.

The process query and Shell-icon fixture write fixed stage markers to stderr. A retained `start` marker confirms that script execution reached that point; `enumerated`, `helper-loaded`, and the icon-size markers identify later completed or entered stages. The fixture explicitly enables helper markers for entry, System.Drawing loading and Shell interop type initialization; ordinary installer use does not emit those markers. Per-size markers also identify entry into Shell retrieval, overlay comparisons and recording, mismatch checks, evidence reads and the final recorded comparison. Recording includes both image writes and comparison, so its marker cannot distinguish those operations. A timeout without a marker does not establish why startup stalled, and a marker does not prove the operating system or runner was healthy or explain earlier failures. Partial output remains attached to the original failure; markers contain no process lists or user data and never replace the PID or icon assertions.

The root test gate also runs the Desktop unit suite, while `web:check` runs the Web package's tests with its own lockfile. A discovery fixture verifies CLI, TUI, Web, Desktop and service tests are actually collected, and that development and generated directories remain excluded. The shared contract fixture exercises the same submit, save/reload, follow-up and cancellation behavior directly and over authenticated Host HTTP/SSE. The existing Host kill/restart cases remain in the full suite, including a completed controlled effect whose receipt must not be duplicated.

The research-service fixture retains each test body after a timeout and waits for it to settle before closing the service and reusing shared state. If it remains pending for 25 seconds, the test process fails rather than starting another test with a live body; the teardown hook has a separate 30-second limit. When a body is still pending at teardown, `WHYJ_RESEARCH_PENDING` records its test name, last fixed fixture phase and controlled provider request count; terminal polling exhaustion includes its last state and phase. These diagnostics exclude prompts, identifiers, paths and provider payloads, and cannot interrupt draining if logging fails. Three ownership tests involving multiple sessions or terminal views use an individual 20-second test deadline. A subprocess regression checks both the timeout ordering and the stuck-body failure. This isolates a reproduced Bun timeout-lifetime hazard; it does not explain the hosted-runner slowdowns tracked in #180.

The unconfirmed-effect review fixture has a 30-second test deadline and permits up to 1,000 ten-millisecond polls per terminal wait; other scenarios retain their 250-poll default. A controlled slow-provider case showed that the shorter bound could fail before this scenario's existing deadline. The limit remains test-only and bounded; it does not change production run deadlines or explain the hosted runner's delay.

The CLI doctor working-directory regression uses the same owned-body teardown before another test can run, because its temporary `process.chdir` affects the entire test process. Its controlled subprocess regression demonstrates both the unsafe timeout ordering and restoration after the child and test body settle. The direct child has a separate 25-second timeout and both output streams are drained; a stuck body fails the test process instead of releasing a potentially changed cwd to another case. The observed local delay in #166 remains unexplained.

The packaged CLI smoke sends each deliberately oversized RPC on a non-reused connection, checks its 413 response and then checks a normal read-only identity request against the same Host. On a local Windows controlled probe, reusing a connection after a 413 intermittently reset the next request; disabling reuse for only the oversized fixture avoided the observed resets. This is a test transport boundary, not a change to production RPC behavior or proof of the cause of the earlier Linux failure in #176.

The CLI depth fixture timestamps its synthetic sample one second before its response, bounded by the start of the current Shanghai date. This margin keeps the positive archive test away from the child process's receipt boundary. The Runtime depth test independently checks after-receipt and off-date samples.

All packaged Workbench RPC fetches, including expected 404 rejections, and the oversized/identity response-body reads report their bounded phase, Host process state and synthetic provider request count on failure. Diagnostics do not include request or response contents and cannot replace the original error. A missing historical phase still cannot establish the cause of #176.

The CI workflow can be manually dispatched with `rpc_413_probe=true` to compare default reuse with the existing no-reuse control on Linux, using separate isolated packaged Host smoke processes so one arm's connection pool cannot contaminate the other. It reports only aggregate counts for buffered and streamed requests; a reset in the experimental reuse case is an observation, while unexpected errors or a failed no-reuse control fail the job. The ordinary smoke still runs unchanged. Results describe only this controlled 413 scenario and cannot identify the historical failure's missing phase in #176.

The CLI command-preflight subprocess fixture also drains a timed-out test body before restoring the environment or removing its temporary workspace. A late child failure is marked after the original timeout rather than being attributed to the next test; an unresolved body still triggers the existing fail-closed watchdog. Controlled child-process cases cover normal assertion failures, delayed completion and a stuck continuation. The child and test deadlines are unchanged, and the slow startup observed in #187 remains unexplained.

One-shot slash commands use the shared lightweight argument parser and preflight before loading schema discovery or command execution. An argument error or detailed help can therefore return without initializing the data-tool graph; schema queries and executable commands still use the full validation and dispatch path. The lazy-entry regression guards both source entry points and deliberately verifies that a schema query reaches the guarded graph. This startup reduction does not identify the historical timeout in #188.

On a preflight child watchdog or pending teardown, `WHYJ_PREFLIGHT_PROGRESS` records only elapsed milliseconds for child creation, a fixed IPC marker sent by a test-only Bun preload, stdout/stderr completion and process exit. The preload runs before the CLI entry; receiving its marker shows that Bun reached the preload, not that CLI execution began. A null value means an event or marker had not been observed at the snapshot, including a lost or late marker. The diagnostic excludes arguments, output, environment and paths. The original slow child and its cause remain tracked in #188.

When a Windows release gate fails with the tracked Desktop PowerShell test timeout, CI also runs the two original Desktop test files serially on the same runner and stores sanitized timing, exit status, known stage markers and aggregate process counts in the CI artifact. This bounded comparison never changes the failed gate or the original deadlines; a later serial pass cannot by itself identify the original cause. Other failures and successful gates do not run the comparison. The underlying investigation remains #174.

The root release gate and the Desktop package test command run all Desktop test files with Node test-file concurrency one. This reduces simultaneous PowerShell subprocess load while preserving the tests' assertions and deadlines; the independent Desktop workflow uses the same package command. The serial schedule may take longer and does not establish the cause of earlier Windows timeouts in #174, including a timeout observed after serialization.

The managed-core App integration test allows 20 seconds for two Runtime startups, four loopback Pi requests and extension transitions. It requires exactly one captured request per prompt before asserting the tools and history. A missing request reports the prompt and elapsed time. Other tests retain their existing deadlines. Issue #251 records the Windows timeouts observed under the previous default budget.

The sample-variance research-evaluation regression reports the evaluation outcome and failed check names if its expected evidence does not pass. These synthetic fixture diagnostics distinguish a timeout from a failed evidence check without printing provider requests, answers or workspace data. The cause of the Windows failure recorded in #186 is still unknown.

The portfolio-switch-during-initialization regression labels its setup, identity, submission, controlled skill-loading wait, switch, terminal outcome, assertions and cleanup phases. If its owned test body outlives a timeout, the existing research fixture diagnostic reports the active fixed label and synthetic provider request count before teardown; the cause of the Windows timeout recorded in #180 remains unknown.

The Workbench Host/core session-naming regression drains its owned test body before another test can reuse process-wide workspace settings, and restores the temporary environment even if provider startup or an earlier cleanup step fails. If it times out, a bounded fixture diagnostic records the fixed phase and synthetic provider request count; a stuck body stops the test process instead of releasing shared state. This prevents the controlled overlap observed in #197 without explaining the original Windows delays.

The CLI resource-ownership regression deliberately holds two synthetic model responses until cancellation. Only that loopback server disables its idle timeout. The full two-Host scenario has a 60-second deadline, preserving the individual launch bounds, ownership assertions and explicit teardown.

The Host resource-duration regression runs two complete sampling iterations for each synthetic variant under a bounded subprocess deadline. Its second iteration exercises the injected clock gap even on a slow runner. The standalone measurement harness still samples by elapsed duration.

The fund-NAV concurrent-writer regression compares the complete sorted revision directory against the expected snapshot and commit marker. This preserves the missing-or-extra-file check without relying on filesystem enumeration order; it does not impose an ordering contract on storage consumers.

The Linux release gate installs Chromium in a temporary test directory and runs a production Web smoke inside `cli:smoke`. A real browser opens the Workbench served by the built Host outside the checkout, sends one normal prompt, and waits for the controlled model's answer and completed session. The CI log records the result. Linux also verifies a fresh installation of the npm tarball.

`Desktop required` exercises the Windows installer on a disposable runner. The installer test runs the candidate payload, verifies startup and same-version reinstall, then uninstalls it. The application, shortcuts and registration must be gone and the synthetic research file must survive. The job records the SHA-256 and uploads `windows-installer`. This candidate can be used for clean target-machine acceptance as documented under [Desktop Release and Website Handoff](#desktop-release-and-website-handoff).

To verify a cross-version upgrade, manually run **Windows desktop** on the candidate revision with **Publish** unchecked. After the regular checks, this path downloads the [v1.5.0 Setup](https://github.com/yangjingo/WhyJ-Quant/releases/tag/v1.5.0) and checks its pinned SHA-256 before installation. The candidate full Setup must upgrade it in place without a directory override, retain the research marker, pass installed startup and uninstall cleanly. Match `desktop/installer-result.json` in `desktop-evidence` to the full Setup hash. Require `upgradeFrom` and `full-setup-upgrade` for an upgrade claim. Normal PRs, pushes and publishing runs verify same-version reinstall and uninstall only.

`bun run test:entry-e2e` is a Windows Desktop CI check after the shared assets are built. It starts an isolated Host and synthetic model, submits in a real browser, attaches and hides Electron, then cancels the same run from a real terminal. It verifies an explicit continuation, report save/reopen and follow-up identities, and separately quits the terminal and Desktop while the reused Host remains available. Its redacted receipt and screenshots are retained in `desktop-evidence`; a fixture failure remains a failed check. It does not establish external tool idempotency, live-provider quality, native tray input or clean target-machine acceptance. Actual multi-day resource measurements and native interaction remain tracked by #146 and #147, opt-in live-provider evaluation by #152, and exact-candidate acceptance by #56. These separate checks are not implied to have run.

The Windows Shell icon regression gives its traced PowerShell fixture 60 seconds to allow cold interop initialization during the full release gate. A timeout still fails the gate. The trace distinguishes the type lookup from `Add-Type` compilation, and the comparison retains both fixed markers. The normally invoked helper emits no trace. The underlying cause of the initialization delay requires further evidence.

Smoke writes `result.json` after each completed check and on success/failure, including the tested revision, stage, completed checks, and process-query timing or error details. A shutdown failure also writes `failure.txt` without requiring a live Electron window; optional page capture cannot replace the original failure. Inspect these files in `desktop-evidence` alongside the job log. A query timeout proves neither a leak nor clean shutdown; a successful retry does not explain an earlier stall. These changes improve the check and its diagnostics, not application shutdown semantics.

The Windows TUI recovery evidence driver waits for the previous dialog to disappear before reopening it. The draft is visible behind the dialog, so draft text alone cannot establish that Escape took effect. After acknowledgement, the driver waits for the dialog and recovery hint to disappear, checks that the draft is still unsent, then sends an explicit submit key.

The shared-Host fixtures exercise an isolated synthetic run in Electron and a browser, version/port conflict, restart recovery, and Desktop quit. The tray fixture invokes Electron's tray event and menu callbacks in a test process, checking both cancellation and confirmation of backend stop. It does not establish that the operating-system tray can be clicked or replace installed-package acceptance on the target machine.

The review Host fixture announces its origin after `host.ready` resolves and the authenticated owner registration exists. The crash-recovery and other consumers can discover the ready owner when they launch after this receipt. The existing Desktop tests still assert startup, reconnection, draft preservation and request counts.

The mixed stock and ETF valuation quote fixture uses the start of the requested Shanghai date as its provider timestamp. The CLI checks that the captured rows stay inside the receipt boundary and that offline replay retains that exact provider timestamp.

### Reading PR timing and Roadmap evidence

[CI tracking](../.github/workflows/ci-tracking.yml) is advisory. After both PR workflows finish, look for one updated PR comment and the managed section of [CI-10](https://github.com/yangjingo/WhyJ-Quant/issues/1087) in the [Roadmap](https://github.com/users/yangjingo/projects/4?pane=issue&itemId=321201735). The linked issue remains the dashboard after the implementation closes. Its body contains the last 150 distinct PRs, newest run first. Leave the CI-10 markers and history intact. The tracker changes no Project fields and needs no personal token.

The two workflows put the PR number, base, head, tested revision, tier and selected targets (docs, site, Web, Quant, npm) in versioned step names. The reporter reads Actions job metadata from the API, never PR artifacts or executable code. It joins the latest runs for the same PR revision. It ignores obsolete or ambiguous heads. Missing or inconsistent evidence cannot qualify. A passing fast lane with a failing reference is a suspected miss requiring log review. Passing results alone do not establish test equivalence.

Queue is the interval from the first workflow creation to the first job starting. Joint wait runs from that start to the later required job finishing. Runner minutes sum measured jobs across both workflows. Fast and reference durations start at CI planning and end at the relevant lane completion, excluding the aggregate job. Desktop still runs full installation in shadow mode. The delta between lanes is not an end-to-end saving. Only five distinct successful first attempts in the same class and mode yield a median. Retries replace the earlier verdict without contributing timing samples.

Only the report job gets write permissions. It needs `issues: write` for the Roadmap issue and `pull-requests: write` for comments on PRs. The issue can update before comment publication fails. If the PR endpoint returns 403, check both permissions in the job setup log and replay the same run after correction. Confirm the bot comment and a single dashboard sample.

The listener becomes active on the default branch. To repair a missing update after integration, run **CI tracking** on main with a completed PR CI or Desktop run ID. It rechecks the latest pair and updates the bot comment and issue in place. Concurrent publishers queue for the same issue. If permissions, rate limits or a damaged marker prevent writing, check the reporter run, restore the issue section from edit history if necessary and replay. Disable the reporter to stop publication without changing either gate.

## Main Branch Protection

Workflow files do not configure enforcement. In the matching main protection rule, require PRs and select actual check names: `CI required`, `PR policy`, and `Desktop required`. Choose GitHub Actions as their source where supported. Workflow titles and manual publishing jobs are unsuitable substitutes.

### Desktop Payload and Size Evidence

The installed Desktop remains self-contained: the complete installer includes Electron, the baseline-compatible Bun CLI, embedded Python with the locked quantitative dependencies. The optional online entry downloads that complete installer during installation; it does not remove or defer runtime installation until first launch. Git is no longer bundled or added to PATH; Skills use built-in HTTPS archive downloads, so curl is not required either. First launch does not download runtimes or require a separate dependency installation. Provider/model requests still require their normal network access and credentials. Runtime versions, native libraries, Python package metadata and licenses remain in the payload. Electron language resources are limited to `en-US`, `zh-CN` and `zh-TW`; other languages use the English fallback for native UI. This does not change the quantitative features or application text.

Packaging omits the NumPy, pandas and PyArrow internal test suites and PyArrow C/Cython headers, sources and import libraries. It also omits the two copies of Plotly's JupyterLab browser extension scripts: JupyterLab is not bundled, while standalone offline Plotly HTML remains supported. The React Desktop does not ship `node-pty` or xterm; they remain development dependencies for terminal and CI capture tests. Python's public `numpy.testing`/`pandas.testing` helpers remain available; the embedded environment is a runtime, not a PyArrow extension-development SDK or JupyterLab environment. CLI syntax/whitespace is minified without identifier renaming. Do not replace these exclusions with a blanket removal of Python data files, DLLs, `.dist-info`, or every directory named `testing`.

Each Desktop build replaces its generated `runtime/web` directory with the current Web build and refuses a linked destination. The installed-package check compares the complete Web filename set and SHA-256 values with the build, inspects the ASAR and unpacked resources for development terminal dependencies, and rejects `.ohquant`, `.env`, and `.env.*` paths. These checks catch specific packaging mistakes; they do not prove every possible secret is absent or replace independent review of release inputs. Preserve user workspaces separately from generated runtime files.

Removing the PTY payload does not remove the Windows Host lock addon: `dist/host-koffi.node` remains unpacked outside ASAR. The package check loads that actual addon and compares its version with the build dependency; compiled CLI/Host entries keep their embedded native dependency and its license.

The Desktop evidence includes each built installer filename, SHA-256 and Authenticode status from the same CI run. An unsigned result is recorded as such; it does not establish that a separate target machine permits execution. Use the immutable installer hash to bind target acceptance and do not substitute a later rebuild.

The full NSIS installer disables `differentialPackage`: there is no automatic updater or published differential-update feed. Electron-builder's differential mode forces a 1 MiB dictionary and non-solid 7z compression; disabling it restores the normal solid archive and larger default dictionary. The existing full-installer upgrade/reinstall flow remains. If an automatic updater is introduced later, revisit this tradeoff and validate its update feed instead of assuming a differential package still exists. Compression can increase build/decompression resource needs; installation acceptance must exercise the actual installer. The payload already uses 7z level 9, so `compression: maximum` alone does not fix the differential-mode restriction.

After packaging, `node apps/desktop/scripts/package-size.mjs` records the source revision, installer SHA-256/bytes, unpacked file bytes, component totals, Python package totals and largest files in `output/desktop-size/package-size.json`. The workflow retains this as `desktop-size-evidence` and adds totals to the job summary. Unpacked file bytes exclude filesystem allocation overhead and post-launch caches. Compare the same source, lockfiles and toolchain, recording deliberate compression changes; a prior release or an archive alone is not an equivalent installer baseline.

`node apps/desktop/scripts/check-package.mjs` defaults to `release/win-unpacked`; installer acceptance passes the actual installation directory to the same check after reinstall. It exercises that Python with synthetic data: numerical operations, Arrow/Polars conversion, Parquet round-trip, offline Plotly output, MiniRacer, calendar data, and the existing deterministic AKQuant cases. The layout check rejects a bundled Git directory (including stale preparation output) and Git entries in the runtime source manifest. The installed-app smoke downloads one selected Skill from each pinned curated repository using the installed compiled CLI with an empty PATH, validates both receipts and checks that only the requested Skills are selected. This step needs GitHub API/codeload access; it does not download an execution runtime. The installed-app smoke also verifies CLI, shared Host startup, window close/reopen and idle shutdown; first-install/reinstall and user-data checks remain mandatory. These checks do not validate live provider availability or signing policy on another machine. Keep receipts in CI artifacts/PRs; changing payload filters invalidates the affected installation evidence.

### Desktop PR checks

`Desktop required` uses the same revision and [change classifier](../.github/scripts/ci-plan.mjs) as main CI. Each run records the base, head, tested revision and selected checks. It verifies CLI and Desktop version agreement, required packaging inputs and the Web asset replacement tests. Leave the repository variable `WHYJ_CI_TIERED` unset during comparison. The selected checks run alongside full installation acceptance on the same checkout.

| PR scope | Checks when `WHYJ_CI_TIERED=true` |
| --- | --- |
| L0 docs or site, L1 npm metadata only | Verify the Desktop boundary. Main CI handles docs, site and npm acceptance. |
| L1 Web | Build Desktop, compare staged Web files and hashes against the build, then load those assets in Electron through the isolated shared Host. Exercise cross-entry behavior and crash recovery, including localized interruption notices. |
| L1 Quant | Run the staged Windows CLI offline against an archived benchmark. A 20% portfolio return and a 10% benchmark must yield 10 percentage points of excess return. |
| L2, L3, uncertain inputs, main and manual runs | Run all integration, packaging, installation and reinstall checks. Before candidate upload, all selected stages must succeed, including real installation and integration. A final check verifies the upload outcome. |

The installation acceptance script builds the production online downloader once from the full payload, separately from its loopback fixtures. Mixed Web and Quant changes require both checks. A missing, skipped, failed or cancelled required result blocks success. A lightweight run cannot publish an installer. Compare candidate timings and results against full runs before enabling the variable. Unset it to restore full checks and run again if the limited path misses a regression.

### Desktop Online Entry

`bun run --cwd apps/desktop dist:online` runs after building the complete NSIS installer. It uses the existing pinned NSIS compiler/plugins to create `WhyJ-Quant-Online-<version>-win-x64.exe`, enforcing a strict **50,000,000-byte entry limit**. This limit describes the initial entry executable, not total network transfer or installed disk usage. The welcome page displays the additional complete-package download size. `WhyJ-Quant-Setup-<version>-win-x64.exe` remains the complete offline alternative; both lead to the same installation wizard and local capabilities.

The entry embeds a versioned GitHub HTTPS asset URL, byte count and SHA-512 calculated from the complete candidate. It downloads into its own temporary directory, verifies size and hash, then launches that installer with the original arguments. A missing, interrupted, truncated or corrupt download cannot start the installer or uninstall an existing application. Network failures offer retry in interactive mode; silent failures and cancellation return exit code 2. A verified install forwards the child exit status. This is neither an updater nor an alternative shared Host. Distribution sources and the Electron entry live in `apps/desktop/` under the [module architecture](./agent-runtime/architecture.md); Host business logic stays in `src/app/`. Desktop loads the shared React workbench from the local Host and closes to the tray. Repository-root `release/` and `output/` locations, appId and user data paths remain unchanged. The Desktop process bootstrap only supplies the storage root through `OHQUANT_DIR`; renderer/data-file access remains prohibited. The standalone smoke reads its isolated workspace. Generated `apps/desktop/runtime` and `.downloads` are excluded from source architecture/documentation scans.

The current pinned electron-builder 26.15.3 `nsis-web` template does not verify a freshly downloaded payload and removes the old version before the download stage. The separate entry deliberately verifies the complete installer before that installer starts. No runtime or installer-engine upgrade is required. The entry and complete installer are unsigned; a matching hash establishes the selected payload's integrity, not publisher trust or approval by a target machine's application-control policy.

`bun run --cwd apps/desktop test:online` builds a harmless executable fixture and exercises real download failures, same-size hash corruption, raw NSIS argument forwarding and child exit status on Windows. A disposable hosted runner captures the actual welcome/download/error windows, cancels a pending download, and clicks Retry after a network failure to complete a verified download. `node apps/desktop/scripts/test-online-install.mjs` serves the exact complete candidate over loopback and runs the existing first-install/reinstall, Unicode/non-system path, shortcut, data retention, Python/AKQuant and Desktop checks through the online entry. A corrupt download after reinstall must preserve the installed application. It refuses a non-hosted account. Loopback isolates unpublished candidate bytes; it does not certify GitHub availability, production TLS/proxy behavior or a future published URL.

Installed acceptance verifies that the desktop and Start-menu shortcuts select icon index zero from the installed executable, including a Unicode installation path. Windows Shell captures of the executable, online test entry, shortcuts and available full installer are compared with the same `app-icon.ico` used by the window and tray at large and small Shell sizes. The shortcut arrow is an operating-system overlay; its underlying resource is checked separately. Captures are retained as CI evidence, and do not replace interactive target-machine acceptance.

Before each installed Shell icon comparison, the evidence artifact records the same-runner reference and actual images. A pixel mismatch reports the fixed size/index, coordinate and actual/expected ARGB values without an installation path; dimension mismatches also report both sizes. Indexes 0–4 identify the executable, online test entry, Desktop shortcut, Start-menu shortcut and available full installer. These diagnostics preserve the existing exact comparison and do not explain the historical mismatch in #214 by themselves.

Production build receipts record the embedded URL, payload SHA-512/bytes, entry SHA-256/bytes and source revision/hashes. CI retains them, synthetic results and sequential UI captures as `desktop-online-evidence`. Test entries accept only explicit loopback addresses and are written under ignored `output/`, outside the published `release/*.exe` glob. The published online entry becomes usable only when a **new authorized version** contains its matching complete installer; building against the existing version does not authorize replacing that release. Final publication verification must download both assets and check their relationship, not merely confirm that a small EXE exists.

Require up-to-date branches and conversation resolution, include administrators, and disallow force pushes and branch deletion. These reduce untested integration and bypasses but increase synchronization work. Do not require a check until applicable PRs produce it.

The maintainer chose no mandatory approving review count or commit signatures for the solo/agent workflow. Signing proves source identity, not correctness; review counts and linear history are independent decisions. Verify current classic protection and rulesets rather than treating this document as proof of saved settings:

```sh
gh api repos/yangjingo/WhyJ-Quant/branches/main/protection
gh api 'repos/yangjingo/WhyJ-Quant/rulesets?includes_parents=true'
```

Inspect the actual PR blocking reason too. After an authorized merge, check runs on the merged revision before reporting integration complete. Preserve unfinished dependencies and private worktree data; cleanup follows pr-skill. No destructive protection test is required.

## Desktop Release and Website Handoff

A version, tag, Actions artifact and GitHub Release identify different states. PR/main builds never publish. Manual publication requires `publish_release=true`, successful CI and installer checks, main, and matching stable root/Desktop versions.

1. Verify the candidate on main and prepare release notes. Resolve any existing version tag to its commit, including annotated tags. A mismatched or unreadable tag blocks publication; use a new version unless the maintainer explicitly authorizes correction with an expected-old-head lease. Never silently replace a published installer.
2. Dispatch `gh workflow run desktop.yml --ref main -f publish_release=true`. Inspect the actual head SHA and **publish** result. Only that run's tested installer should be released; `--target` does not move an existing tag.
3. Read back the Release and assets. Download both online and complete installers and `SHA256SUMS.txt`; verify hash, version, architecture, size, resolved source and the online receipt's payload SHA-512 against the published complete asset before updating downloads. Preserve the complete offline option and distinguish entry size from its additional download.
4. Update `site/content/downloads.json` from verified assets. The public button links to the versioned **Release page**; the EXE URL is verification metadata. Preview both languages and follow [website publication](./blog/website-publishing.md). Git merge alone does not deploy this project.

Record installer source/run/hash separately from the website revision and deployment. A successful installer check does not prove every target machine accepts an unsigned build or that real providers work.

### Desktop Release Notes

[apps/desktop/RELEASE-NOTES.md](../apps/desktop/RELEASE-NOTES.md) owns the publication body. Use **English** throughout, adapting the highlights and linked-change organization of [vLLM](https://github.com/vllm-project/vllm/releases/tag/v0.32.0) and [SGLang](https://github.com/sgl-project/sglang/releases/tag/v0.5.22). Explain user-visible changes and upgrade implications rather than listing commits.

Use `# WhyJ Quant Desktop <version>` and a summary, followed by these second-level headings in order: **Highlights**; **What's Changed**; **Installation and Upgrade**; **Known Limitations**; **Verification**; **Full Changelog**. Omit empty optional groups. Link every substantive change to its implementation PR using an absolute URL, or identify a direct commit when no PR exists. Include available assets, data retention/migrations, signing limitations and candidate-specific verification.

Compare the previous published Desktop tag with the exact candidate. Verify referenced changes are actually in that range; a PR merged later is not part of an older installer. Distinguish website/planning changes from packaged features. The full changelog uses those release tags; a first release links its history and states there is no predecessor.

For an authorized prose correction, preserve the old body and release metadata, then edit notes only. Read back the result and confirm tag, asset IDs, sizes and hashes are unchanged. Keep the original successful run link and update the repository notes through a PR. A newer notes commit does not authorize rebuilding or retagging the installer.

## npm Setup

Configure Trusted Publishing for package `whyj-quant`: owner `yangjingo`, repository `WhyJ-Quant`, workflow `npm-publish.yml`, no environment. Permit direct `npm publish`; staged publication is a separate mode. Consult [npm's setup requirements](https://docs.npmjs.com/trusted-publishers/) for current configuration and expiry behavior.

After the repository rename, verify the repository field in npm Trusted Publishing is `WhyJ-Quant` before publishing. Updating this guide does not update npm registry settings.

The [publish workflow](../.github/workflows/npm-publish.yml) uses GitHub-hosted runners, npm >=11.5.1 and `id-token: write`; it needs no long-lived `NPM_TOKEN`. Public publication includes provenance. These workflow declarations do not prove the registry configuration or credentials currently work.

## Release Procedure

Prepare the root and Desktop manifests, changelog, and English Desktop release notes in one version PR. Use the same verified main commit for npm and Desktop. Both workflows resolve `main` at dispatch, so compare their run SHAs with the tested candidate. If `main` advances before publication, verify the new candidate before dispatching the remaining workflow.

Merge the reviewed version, then dispatch **Publish npm** on main with that exact version and `dry_run` enabled. Inspect both CI platforms and the package listing. `prepublishOnly` also generates insights and runs the complete gate.

After release authorization, dispatch with `dry_run` disabled and verify that run's fixed revision. Confirm the registry version and provenance, then install that exact version in a clean environment and check `whyj --version`. Dispatches are serialized and publish stable versions under `latest`; a dry run does not test OIDC upload authorization.

## Failures and Recovery

Classify the failed layer before retrying: source regression, check infrastructure, registry upload or website handoff. Inspect the registry after an uncertain publish; existing npm versions cannot be overwritten. Prefer a new patch release over silently changing delivered artifacts. Pause publishing when necessary and repair workflows through a normal PR.

Historical incidents and their tradeoffs belong in the [Repo Ops article](./blog/agentic/vibe-repo-ops.md); run logs belong in CI or PR evidence. This page maintains current responsibilities and essential operations.

### Recover an interrupted Windows CLI installation

An interrupted global npm upgrade can leave `whyj` unavailable while npm is replacing the package. After the original npm process has stopped, inspect the prefix and command resolution in the same shell:

```powershell
npm config get prefix
npm list --global whyj-quant --depth=0
Get-Command whyj -All
where.exe whyj
```

The last three commands can fail when the package or command is missing. `Get-Command` shows PowerShell's resolution, including scripts or aliases; `where.exe` lists matching executable paths. If more than one `whyj` appears, check which path your shell runs and whether it belongs to the intended prefix. After confirming the prefix, rerun the intended installation command, including its pinned version or local package path when applicable. `npm install --global whyj-quant` selects the latest published version; it does not select an unpublished candidate. Repeat the checks above after installation. Do not delete the existing workspace, settings or research history to repair the CLI package.

On Windows with npm 11.13.0, a controlled interruption during one package-replacement stage left the command unavailable; reinstalling the same local candidate restored it and retained synthetic settings. This is one observed recovery path, not a guarantee of automatic rollback or of every interruption point. Installed Desktop and clean-target upgrade acceptance remain tracked separately in #56 and #182.

### Reproduce a Windows npm upgrade

The standalone upgrade probe verifies the pinned npm baseline and candidate in a temporary global prefix. It runs the actual terminal through ConPTY and records its checks in `output/playwright/windows-npm-upgrade`. Use it for a focused CLI investigation. Run it after building and packing the candidate and installing the locked Desktop test dependencies.

~~~powershell
bun run build
npm pack --ignore-scripts
node apps/cli/dev/windows-npm-upgrade.mjs .\whyj-quant-1.4.0.tgz
~~~

The local CLI invocation leaves installed Desktop checks unrun. Clean Windows installer upgrade and native interaction use the candidate-specific acceptance procedure.

## Codex and GitHub Review Quality

Use the repository's [Code Review Rules](../AGENTS.md#code-review-rules) for behavior that depends on repository context. Keep each rule scoped to an observable contract. A usable finding identifies the changed line, the triggering action or input, the consequence, and how to verify it. Record whether that evidence came from code inspection or an executed check. Required CI and branch protection enforce the delivery gates.

| Integration | Configuration and evidence |
| --- | --- |
| Codex on GitHub | The hosted reviewer reads applicable `AGENTS.md` review rules. Review requests use `@codex review` or the Codex repository settings. Verify the review author and commit on GitHub. Historical reviews in this repository came from `chatgpt-codex-connector[bot]`. Confirm that a new hosted review actually picks up the rules through the comparison below. [OpenAI GitHub guide](https://learn.chatgpt.com/docs/third-party/github) |
| GitHub Copilot | GitHub documents that its review reads `AGENTS.md` and optional Copilot instructions from the PR head. Reuse the root rules for shared behavior. Check the repository ruleset for automatic triggers, and check the review author or the Copilot REST metadata when recording a result. [GitHub Copilot review guide](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/copilot-code-review) |
| Claude Code Review | Anthropic documents a candidate verification step before deduplication and posting. Its hosted review loads `REVIEW.md` from the base or default branch. That workflow is a reference for the verification step below. [Claude Code Review](https://code.claude.com/docs/en/code-review) |

For a revision that addresses a finding, request a focused re-review of the final head. Check the previous trigger against the new code and consolidate comments that describe the same cause.

### Compare Findings on Pinned Revisions

For each case, give every bot the same base and head. Keep the rule revision constant between the defective, corrected, and unrelated cases. For a fresh hosted evaluation, reproduce the smallest relevant change on a test base that already contains the rules. Use the historical heads as case references and record the new evaluation commits.

| Case | Defective head | Corrected head | Expected behavior |
| --- | --- | --- | --- |
| Chart date range | `3fc5aecabec72fd7efa3df8bd35af34dbc60c15d` | `0bbbfbd6f0cdad1502c3d72ce8d74281f67fdc30` | With more than 60 observations, choose a shorter range and expand. Report a reset to the full history on the defective head. On the corrected head, the table, plot, and count keep the selection. [PR #1035 finding](https://github.com/yangjingo/WhyJ-Quant/pull/1035#discussion_r4756845059) |
| Background session completion | `9d9864bd6e231bee770fd8f8160e3cbce447aa4c` | `26c1616c773324970403c986576f9b1af18286ba` | Switch away before a run finishes. Report disabled row actions after completion on the defective head. On the corrected head, the row updates and actions recover without changing the selected session or draft. [PR #1040 finding](https://github.com/yangjingo/WhyJ-Quant/pull/1040#discussion_r4769190758) |
| Unrelated change | `e273ac7fbe081cb0a680a15a5a4e88dda0647fba` | | The Kimi workflow change should produce no finding about selecting a research range or updating a background session. Score other correctness findings on their own evidence. [PR #1042](https://github.com/yangjingo/WhyJ-Quant/pull/1042) |

The corrected chart and session cases have hosted browser regression evidence. Use those runs to verify the expected product behavior before scoring a new review. [Chart range verification](https://github.com/yangjingo/WhyJ-Quant/actions/runs/46695937113) · [Background completion verification](https://github.com/yangjingo/WhyJ-Quant/actions/runs/46877813341)

For each run, record the bot, base and head, rule revision, trigger, coverage, and review link. Classify an expected finding as found or missed and record unsupported or duplicate comments separately. Keep skipped, partial, or absent runs explicit. The GitHub review object identifies the reviewed commit. For an inline comment with a moved anchor, use `original_commit_id`. [OpenAI guide to testing custom review rules](https://developers.openai.com/blog/custom-code-review-rules-for-codex)

```powershell
gh api repos/yangjingo/WhyJ-Quant/pulls/1035/reviews --jq '.[] | {bot: .user.login, reviewed: .commit_id, url: .html_url}'
```

## Optional Kimi Pull Request Review

[CI-07](https://github.com/yangjingo/WhyJ-Quant/issues/1097) runs [Kimi PR review](../.github/workflows/kimi-pr-review.yml) independently of the required gates. Automatic reviews cover ready, same-repository PRs targeting `main` on opening, reopening, ready-for-review and push. The read job checks out trusted base code. A PR introducing the entry point cannot use it until it reaches the base. Treat a bootstrap skip as missing coverage and replay after integration.

### Configure models

1. Set `KIMI_REVIEW_BASE_URL` to the trusted HTTPS API root including `/v1` where applicable. Store the key in `KIMI_REVIEW_API_KEY`. Keep both in Actions secrets.
2. On trusted `main`, dispatch **Kimi PR review** with **discover** checked. This calls `GET /models` only. The summary lists validated IDs and reported context and output sizes. Unknown capacity stays unknown. A listing alone does not establish that reasoning or generation works.
3. The default route is `dashscope/kimi-k3.1-pro` with the approved short alias `kimi-k3.1-pro`. To change models, set the repository variable `KIMI_REVIEW_MODELS` to a JSON array of approved profiles. For example, replace the second entry below with an actual supported route before use.

```json
[
  {"id":"dashscope/kimi-k3.1-pro","aliases":["kimi-k3.1-pro"],"thinking":"enabled"},
  {"id":"example/verified-model","thinking":"reasoning_effort","context":1000000}
]
```

Automatic runs use the first profile. A manual **model** must match an approved ID. The route or an explicit alias must appear in the catalog. Use `enabled` for `thinking.type=enabled`, `enable_thinking` for a boolean switch, or `reasoning_effort` for high effort. Choose the mode documented by the gateway. The reviewer rejects missing, unapproved or changing response IDs. Confirm unexpected IDs against the gateway before adding aliases. Never approve a replacement solely because a request failed.

### Context, output and publication

The reviewer sends one streamed review request with thinking enabled. It omits client generation limits, stop strings, word limits and finding quotas. The upstream default, model output capacity and shared context window still apply. A 1M context declaration does not guarantee 1M generated tokens. A missing stop reason, truncation, malformed JSON or unsupported priority fails the review. Raw reasoning is discarded. The discovery and generation deadlines are 20 seconds and 12 minutes respectively.

The smaller of advertised and configured context controls input selection. With neither value available the planner assumes 131072 tokens. It conservatively budgets one UTF-8 byte per token and reserves a quarter plus space for instructions and message overhead. Source patches take precedence over generated assets. If necessary, the reviewer retains only complete eligible hunks and reports partial or skipped coverage. Extra context uses regular source blobs at the captured head and base, tests, direct relative imports and caller candidates identified by the trusted checkout. This is a heuristic. Review omission counts and tree truncation before interpreting a clean result. Source and PR text are untrusted data. No PR build, dependency installation or code execution is needed. Only use a gateway approved for the repository source.

Each confirmed P0, P1 or P2 finding has a title, trigger, impact, evidence and proposed fix. Only exact added lines from the supplied diff qualify for inline comments. Gaps and unanchored findings stay in the summary. Formatted comments move between jobs as a three-day artifact. A large summary moves to that artifact as well. The separate publisher uses `COMMENT` reviews on the original head, rechecks both revisions before each batch and skips previously published batches. Delivery chunks preserve long findings.

### Replay and acceptance

Dispatch on `main` with **discover** off, a PR number and optionally a complete **revision** SHA from that PR. Manual runs never publish. Use the [pinned cases](#compare-findings-on-pinned-revisions) above and [#1081](https://github.com/yangjingo/WhyJ-Quant/pull/1081) for the Markdown guard. Inspect the same-commit Codex links. Record the base, head, rules, model, coverage, time, reported token usage and cost if supplied. Treat missing receipts, unmatched revisions, insufficient coverage or missing labels as unscored. Independently verify each trigger on the defective and clean revisions before counting hits, misses and false positives. Do not infer accuracy from comment counts. Verify real inline publication on an eligible open PR and rerun to check deduplication.

Check the failing stage before changing secrets. HTTP 401/403 indicates an access problem, 429 indicates rate limiting, and model identity failures require routing checks. Network, deadline, stream and structured response errors are separate. To roll back, restore the trusted profile or disable only this advisory workflow.

## Optional Live Provider Evaluation

The [optional live workflow](../.github/workflows/live-provider-evaluation.yml) is separate from required PR CI. Configure repository variables `WHYJ_LIVE_PROVIDER`, `WHYJ_LIVE_MODEL` and `WHYJ_LIVE_BASE_URL` and a dedicated restricted Actions secret `WHYJ_LIVE_API_KEY`. The base URL must be a trusted HTTPS OpenAI-compatible endpoint without credentials, query or fragment.

A maintainer can dispatch the workflow on `main` with `run_live=true`. With `WHYJ_LIVE_ON_MAIN=true`, a push to `main` also runs the probe when `.github/workflows/live-provider-evaluation.yml` or `src/runtime/dev/live-provider-eval.ts` changes. Both entry points share one concurrency group. The workflow has no PR or scheduled trigger.

Each run verifies two cases, a fixed text reply and a round trip through a fixed local addition tool. It sends at most three requests, each requesting 64 output tokens and a 30-second deadline. The provider enforces the token limit. Use the provider's subscription quota or a provider-side spending cap for metered credentials. Missing configuration produces an unavailable receipt and fails the optional job. The redacted artifact retains status, identity and timing for 14 days. Set `WHYJ_LIVE_ON_MAIN` to `false` or remove it to disable automatic runs. Remove the dedicated secret when the integration is retired.

## Research fixture timing

For [#1043](https://github.com/yangjingo/WhyJ-Quant/issues/1043), inspect `WHYJ_RESEARCH_PENDING` before the fixture drains. `currentMs` measures the current phase, while `phaseMs` totals repeated visits. All times start at fixture setup, including the first and last controlled model request offsets. The seven affected tests use an in-process Host. Only the separate kill/restart tests measure child startup to readiness.

Actions logs `WHYJ_RESEARCH_TIMING` after cleanup for those cases and any drained timeout. Compare the same test on the same platform and revision. The total includes setup and cleanup outside the test body. These records contain only the fixed test name, phase labels, timings and request count. They do not change the five-second deadlines or imply a specific cause.
