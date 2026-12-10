# NexBuildIQ Development Roadmap and Architecture Audit

**Authoritative status record — 2026-12-09**

This file is the single current status source for the six roadmap areas named in
the Foundation Audit brief. `PHASE-2-STATUS.md` and `PHASE-3-STATUS.md` remain
detailed evidence and acceptance guides; they do not override the status and
scope recorded here.

## Scope and status rules

The original **Full AI Software Development Platform** brief describes product
requirements and a 15-step implementation order, but does not assign all
requirements to six numbered phases. The six phase names below come from the
newer **Foundation Audit and Development Roadmap** brief. Phase 2 and Phase 3
also have separate detailed specifications. Where no original phase-specific
requirement exists, this roadmap labels the item as a proposed roadmap item
rather than historical scope.
The older `.local/tasks/complete-phase-2-development.md` is an implementation
plan, not a live task-state or phase-status record; its prerequisite sequence is
not authoritative.

Statuses distinguish source implementation from evidence:

- **Not implemented:** no working implementation was found.
- **Partially implemented:** a working subset exists; requirements remain.
- **Implemented:** code is present; this alone is not a verification claim.
- **Functionally tested:** an automated test passed for the stated mock, fixture
  or local-process scope.
- **Independently verified:** a real Windows/Ollama use has been observed and
  recorded. No such test was performed for this audit.
- **Blocked for verification:** the hosted Linux workspace cannot test a
  capability that requires the user's Windows computer or its local Ollama.

Passing mocked-model tests is not real-model acceptance. A running HTTP listener
is not proof that an application feature works. No performance gain or model
quality score is inferred from these checks.

## Executive status

| Phase | Roadmap area | Current status | What closes the phase |
|---|---|---|---|
| 1 | Platform foundation | **Windows restart-persistence failure fixed; re-verification pending.** Windows setup, build, start, creation and saving passed; a restart read a different database. The data-folder and port-diagnostics fix is Linux-verified. | Owner runs the one-command updater (it runs `verify-windows.ps1`); Phase 1 is accepted only when it prints PASS on Windows. |
| 2 | Core software development engine | **Local-first implementation scope complete for supported capabilities; external acceptance remains open.** Git portability, editor tools, database browsing/editing, local diagnostics, optional static/Docker export, and Windows launch/backup safeguards are implemented and regression-tested. | Keep Phase 2 implementation separate from Windows/Ollama acceptance; verify startup, persistence, and real-model workflows on the owner's Windows computer. |
| 3 | Advanced AI intelligence | **In progress.** `PHASE-3-STATUS.md` estimates 66% implementation coverage across eight partially covered acceptance tests. This is not an accuracy score. | Run the eight real-model Windows acceptance tests, capture the actual benchmark comparison, and close any failures. |
| 4 | Autonomous development capabilities | **Not started as a phase; not approved.** Phase 2 supplies bounded workflow, proposal, test, repair, and rollback building blocks. | Requires Phase 3 exit evidence and the owner's explicit approval before Phase 4 work begins. |
| 5 | Professional platform expansion | **Not started as a phase.** Several professional workspace features already exist, but the phase has no detailed acceptance specification yet. | Define new requirements and acceptance criteria before implementation. |
| 6 | Production readiness and continuous improvement | **Not started as a phase.** Local launch, backups, health checks, and regression tests are foundations, not a production-readiness sign-off. | Define release/security/upgrade criteria, verify Windows operation, and collect real reliability and performance evidence. |

### Phase 2 completion wording

The accurate label is **“Phase 2 local-first implementation complete for
supported capabilities; Windows/Ollama acceptance remains open.”** The confirmed
editor, database, Git import/export, portability, diagnostics, and optional
static/Docker export gaps now have implementations and regression coverage.
This does not certify Windows startup, real-model behavior, every application
framework, or public hosting. Optional external hosting is intentionally not
activated and is not required for local operation.

### Phase 1 verification

- **Main integration:** The checked-out branch is `main`, the working tree is
  clean, and it matches the tracked main snapshot. The `replit-agent` branch has
  the same file tree. One older `subrepl` branch contains a static-preview
  implementation based on a previous API/UI; its static and live runtime
  responsibilities are handled by the current sandboxed static preview and
  project-scoped local runtime, so that stale patch was not merged over the
  current implementation.
- **Linux local-mode evidence:** The local-launch test builds and starts the
  independent local server, creates a blank project through the create route,
  saves a marker file, stops/restarts the server, then confirms the project and
  marker file persist. It passed in this workspace.
- **Windows evidence (2026-12-09): FAILED, fix pending re-verification.** Setup,
  builds, startup, project creation and file saving passed. After a restart,
  project `143debbc-…` returned "Project not found": the restarted server was
  reading a different database. Root cause: the install root, and therefore the
  default `data` folder, was derived from the process's working directory, and
  `--data-dir` accepted relative paths; the restart path and port checks did not
  report which data folder or process was in use.
- **Fix:** the server resolves its install root from its own file location;
  `--data-dir` must be absolute; Windows local mode uses one stable per-user
  folder (`%LOCALAPPDATA%\NexBuildIQ\data`) and copies an existing install-local
  `data` folder there only after SQLite/Git validation, leaving the original in
  place. Startup prints the PID, data folder and database file; port conflicts
  name the owning process for any address, and a second NexBuildIQ instance is
  refused. `verify-windows.ps1` runs create → save → restart → re-read in one
  window and searches known folders (read-only) for an earlier project ID.
- **Tests:** Linux local-launch (starts from an unrelated working directory,
  rejects a relative data path, verifies the logged data folder, persistence
  across restart), 10 script tests, all PowerShell scripts parse under
  PowerShell 7.1, and the data-folder resolution/migration logic was executed
  with PowerShell on Linux. Windows-only cmdlets (`Get-NetTCPConnection`,
  `Get-CimInstance`) and the full Windows run still need the owner's
  `verify-windows.ps1` result before Phase 1 is accepted.
- **One-command updater (2026-12-09):** `update-windows.ps1` installs or updates
  into `%LOCALAPPDATA%\NexBuildIQ`. It downloads the latest export, finds and
  copies older install data, backs up the data, rebuilds and runs
  `verify-windows.ps1`. On failure it restores the previous app and data. Under
  PowerShell 7 on Linux, with Windows-only process and port cmdlets stubbed,
  these cases passed end to end through the hosted bootstrap URL: first install
  with migration plus a passing restart check, a repeat update with backup, a
  simulated build failure (previous app restored, data untouched), and a
  verification failure (previous app and data backup restored).
- **Distribution fix (2026-12-10):** the owner's first run failed because the
  replit.dev preview address answers scripted downloads with a browser
  challenge. Updates now come from the free public GitHub repository
  `russelldthompson72-cpu/NexBuildIQ`, which contains only the platform source
  (no user data). The copy-paste command downloads `update-windows.ps1`, checks
  its SHA-256 before running it, and stops on any download error. The updater
  resolves the latest `main` commit, downloads that exact commit's archive and
  checks every file against `release-manifest.json` before installing. The
  scripts are ASCII-only for Windows PowerShell 5.1. The download, verification,
  migration and restart check passed end to end under PowerShell 7 on Linux.

## Verification baseline

These checks were run during the current main-workspace implementation. API and
frontend tests use fixtures for the tested behaviors; local-launch is a Linux
fixture, not Windows/Ollama acceptance.

| Check | Result | What it proves | What it does not prove |
|---|---|---|---|
| `pnpm --filter @workspace/api-server test` | **108 passed, 0 failed** | API behavior, mocked Ollama control flows, safety cases, real fixture processes, Git repository/bundle round trips, editor tools, static export, network-diagnostic bridge syntax, and SQLite CSV/row-edit/recovery regressions. | Real model quality, Windows behavior, or the user's imported application working end to end. |
| `pnpm --filter @workspace/nexbuildiq test` | **11 passed, 0 failed** | Stream parsing, Git bundle header parsing, ZIP import validation/limits, and JSON formatting/diagnostic helpers. | Full interactive browser acceptance or Windows behavior. |
| `node --test scripts/validate-local-data.test.mjs scripts/windows-scripts.test.mjs` | **7 passed, 0 failed** | SQLite/Git backup integrity checks and static Windows-script invariants. | Running PowerShell scripts or accepting Windows startup on Windows. |
| `node --test artifacts/api-server/test/local-launch.test.mjs` | **1 passed, 0 failed** | Built local-mode application serves its UI, creates a blank project, saves source, runs Vite/React/TypeScript fixtures and approved checks, then confirms project/source persistence after restart in Linux. | Windows-specific installation, user-device restart behavior, or real Ollama generation. |
| `pnpm run typecheck` | **Passed** | Workspace libraries, API, web app, and scripts type-check. | Runtime correctness or user-device acceptance. |
| API and web production builds | **Passed** | API bundle and optimized web assets build successfully. | Build output is not a Windows installation test; Vite reports existing source-map and large-chunk advisories. |
| `git diff --check` | **Passed** | No whitespace errors in the final source changes. | Functional behavior or security certification. |

The API suite uses a mock Ollama endpoint for AI behavior. The process tests use
real local processes with test fixtures. No Windows/Ollama acceptance, full
benchmark, dependency-vulnerability audit, SAST scan, privacy/dataflow scan, or
performance measurement on the 8 GB laptop was performed for this report. The
production builds passed with the advisories above. Do not require the Phase 3
intelligence benchmark to report Phase 2 implementation status.

The API suite had one transient child-process `ESRCH` when run concurrently with
the production builds. It passed all 108 tests when rerun alone; the other checks
also passed. This is recorded as test-run contention, not silently counted as a
pass on the initial attempt.

## Architecture audit

### Architecture that exists

- **Frontend:** React, TypeScript, Vite, Wouter, and React Query in
  `artifacts/nexbuildiq`; CodeMirror provides the source editor. Pages are
  route-lazy-loaded.
- **Backend/API:** Express in `artifacts/api-server`; OpenAPI contracts and
  generated API/Zod clients live under `lib/api-*`.
- **Persistence:** Node's built-in SQLite stores platform metadata and histories;
  managed project files and Git repositories live under private `data/`.
  Project data is deliberately excluded from source ZIPs.
- **AI:** Ollama is the only configured model provider. The default endpoint is
  loopback; a custom Ollama-compatible endpoint is accepted only in local mode
  and only for loopback hosts. The hosted API cannot access Ollama on the
  owner's Windows computer.
- **Agent safety:** Agent edits are proposals, with permission checks,
  checkpoints, stale-source detection, path validation, and recovery. Imported
  project content is treated as untrusted context.
- **Indexing and context:** Incremental TypeScript/JavaScript and Python source
  indexing, dependency/declaration extraction, bounded relevance-ranked context,
  project notes, and extractive conversation summaries are present. Search is
  not a general semantic embedding engine.
- **Runtime and preview:** Explicitly approved, local-only Node/Python/static
  processes receive loopback ports, bounded lifetime/output, a maximum of three
  concurrent apps, and a separate loopback preview proxy. Static `srcDoc`
  previews remain sandboxed. Live app processes are not OS-sandboxed.
- **Windows operations:** Setup/start/backup/restore PowerShell scripts and
  instructions exist. Backup/restore require the app to be stopped and preserve
  the full `data/` directory.

### Architectural constraints and debt

1. **No OS-level isolation for user code.** Approved project processes and test
   scripts run with the local user's filesystem and network permissions. The
   Node heap cap, process timeout, loopback binding, and limited environment are
   safeguards, not a sandbox. Do not run untrusted imported projects or tests.
2. **Single-owner local product.** There is no public multi-user authentication
   boundary. Do not expose this workspace publicly with private project data.
3. **Ollama boundary.** Hosted localhost means the Replit server, not the
   Windows laptop. Only a local installation can validate the owner's model.
4. **Source mapping is heuristic.** Visual selection returns evidence-labeled
   candidate files/lines, not compiler source maps or guaranteed component
   identity.
5. **Execution support is bounded, not universal.** Frameworks requiring
   missing dependencies or unsupported launch behavior fail with an explanation.
   Runtime startup proves an HTTP listener responded, not that features work.
6. **Database tools are SQLite-focused.** The workspace includes a SQL console,
   table browser, primary-key row editing, CSV import/export, schema and
   relationship inspection, and pre-write snapshots. Inline editing requires a
   non-binary primary key and does not edit BLOB fields; SQL migrations remain
   reviewable source and the AI does not execute them automatically.
7. **Import/export preserves local project state without moving platform-private
   data.** Remote Git import selects a branch, supports local credential-helper
   or SSH authorization, and preserves repository history. Git bundles export
   all refs and can be restored offline with branch selection. Project source
   ZIPs intentionally exclude Git history, conversations, local databases and
   private `data/`; database files and complete stopped-app backups have separate
   export/restore paths.
8. **Publishing remains optional.** Static-site ZIP export is implemented for
   already-built output; a separate opt-in export adds Docker configuration.
   NexBuildIQ does not run Docker, build the project, upload it, or configure an
   external hosting provider. No hosting service is activated.
9. **Dependency review is incomplete.** Package manifests were inspected, but
   this audit did not establish that every dependency is necessary or
   vulnerability-free. No unused-dependency or vulnerability scan was run.
10. **Performance claims are not measured.** RAM profiles, context caps, serial
    model requests, model idle-retention settings, and route lazy-loading are
    implemented and covered by functional tests. Their effect on latency,
    memory use, and freezing on the owner's Windows hardware is unknown.
11. **Hardware policy is RAM-led.** CPU/GPU inventory is displayed where
    available, but current adaptive context decisions use total/available RAM;
    CPU cores do not affect the policy, and GPU detection does not change model
    routing or prove inference offload.
12. **Agent orchestration is concentrated.** `agent.ts` coordinates routing,
    context construction, streaming, specialist calls, tool rounds, proposals,
    and benchmark requests. This is functional, but increases the regression
    surface when shared orchestration changes. No duplicate-code scanner was
    run, so no broader duplication claim is made.
13. **Preview policy is repeated.** `side-panels.tsx` and
    `visual-editor-panel.tsx` each define iframe sandbox attributes. Their
    capabilities differ for visual selection, but future changes must keep the
    static-preview restrictions and separate live-preview origin consistent.
14. **Retrieval still scales with source text.** The persistent index avoids
    reparsing unchanged files, but query-time ranking still examines managed
    source contents. Measure large-project query time before claiming indexing
    makes request cost independent of project size.

## Feature inventory

“Functionally tested” below always names the test boundary. It does not mean
independently accepted on Windows.

Priorities: **P0** blocks a phase exit or independent-use claim; **P1** is a
core requirement gap to resolve; **P2** is expansion work outside the current
phase gate. Acceptance criteria below are proposed checks where the original
brief did not specify one.

| Feature area | Status | Priority, dependency, and acceptance | Evidence and limitation |
|---|---|---|---|
| Dashboard, project CRUD, archive, duplicate, templates | **Implemented; partially functionally tested** | **P1** — local database and browser; verify create/import/rename/duplicate/archive/delete and template launch on Windows. | Project routes and template catalog are in `projects.ts` and `templates.ts`. AI creation/lifecycle tests pass; complete Windows UI workflow is not recorded. |
| Local source files and safe paths | **Functionally tested** | **P0** — imported/project files; verify traversal, symlink, size, and overwrite cases remain rejected. | `local-store.ts` enforces project-root paths; traversal and overwrite cases are covered by API tests. |
| Ollama discovery and model routing | **Functionally tested with mocked provider** | **P0** — Ollama on the same Windows computer; verify real discovery, capability reporting, automatic routing, and manual override. | `agent.ts`, `model-routing.ts`, and `platform.ts`; no real Ollama response was verified in this environment. |
| Provider-independent AI interface | **Implemented; functionally tested with mocked Ollama** | **P0** — keep Ollama as the only active provider and verify normalized listing, capability metadata, completion, streaming and tool-call fallback. | A provider-neutral interface wraps the active Ollama implementation. No cloud or paid provider is enabled, and real Ollama behavior was not tested here. |
| Streaming, cancellation, retry | **Functionally tested** | **P0** — live local model request; verify incremental text, stop, disconnect, and retry on Windows. | API and frontend tests cover chunks, interrupted streams, retryable requests, and cancellation. |
| Agent tools and source proposals | **Functionally tested with mocked model** | **P0** — disposable local project and real model; verify multi-file proposal, review, approval checkpoint, and preservation of an intervening edit. | `agent-tools.ts` and `agent.ts`; mock tests cover read/search/staging, approval, stale proposals, and unsafe paths. |
| Permission levels and bounded workflow | **Functionally tested with fixtures/mocks** | **P0** — local installation; verify Manual/Assisted/Autonomous behavior and confirmation for every sensitive action. | Workflow and permission tests pass. Sensitive operations still require approval. |
| Project tasks and requirement tracking | **Functionally tested with mocked responses** | **P0** — real-model multi-requirement request; verify each item links to relevant source and actual test output before completion. | `project-tasks.ts`, `project-requirements.ts`, and routes record dependencies/evidence; real-model acceptance is absent. |
| Project indexing and context retrieval | **Functionally tested** | **P0** — import a representative project; verify retrieved files/dependencies and model explanations against the source, then measure query time on a large project. | `project-intelligence.ts` indexes supported declarations and ranks bounded snippets. Query-time scoring still reads source contents; this is not proof of semantic understanding or size-independent performance. |
| Project notes and conversation history | **Functionally tested** | **P0** — save notes, stop/restart Windows app, and verify notes/history persist and can be edited/disabled. | Local SQLite persistence and summary reuse are tested. Summaries are extractive; memory does not retrain the model. Windows restart persistence remains unverified. |
| Local runtime and live preview | **Functionally tested in Linux fixtures** | **P0** — supported Windows project; verify actual server start, browser interactions, console errors, stop/restart, and data persistence. | API/local-launch tests run real static, Node/SQLite, and Python fixtures. All frameworks/browsers are not covered. |
| Terminal and verification | **Partially implemented; functionally tested** | **P0** — trusted local project; verify supported command workflows and ensure unsupported commands fail clearly. | Hosted console exposes restricted checks, not a general shell. Local project scripts run as the user; this is not a sandbox. |
| Browser automation | **Partially implemented; fixture-tested** | **P0** — trusted project with local Playwright setup; verify actual browser interactions and show actual test output. | Local Playwright tests can run when the project supplies a compatible package/configuration; no managed browser suite covers all frameworks. |
| Debugging and repair | **Functionally tested with fixture failures and mocked model** | **P0** — controlled Windows bug and real model; inspect diagnosis, targeted diff, checkpoint, repair limit, and passing follow-up test. | Startup/syntax/test fixtures, bounded repair, checkpoints, and restore are exercised; the live preview reports console errors, uncaught JS, Fetch/XHR HTTP failures and network errors. Real-model diagnosis and broader browser network inspection are unverified. |
| SQLite explorer and recovery | **Functionally tested** | **P0** — disposable SQLite app; verify table browsing, primary-key editing, query/snapshot/restore, CSV import, relationships, and CSV/database export. | Tests cover quoted/multiline CSV, data insertion, limits, invalid input, pre-write snapshots, composite keys, parameterized row editing, restore and foreign-key metadata. Binary BLOB editing is not exposed. |
| Editor and workspace layout | **Implemented; functionally tested** | **P0** — trusted project; verify file tabs, split view, supported syntax modes, JS/TS formatting and syntax diagnostics, JSON formatting/diagnostics, keyboard actions, and resizable panels. | Open-file tabs and desktop split panes are present. JS/TS parser diagnostics and formatting run on unsaved buffers; JSON has its own formatter/diagnostics. Full language-server completion, semantic diagnostics and specialized formatting for every language are not implemented. |
| Visual editing | **Partially implemented; functionally tested in hosted browser fixture** | **P0** — supported live preview and source; verify selection-to-source accuracy and edits against real applications; require owner review before applying changes. | Candidate paths/lines are heuristic, not exact compiler mappings. |
| Import/export | **Functionally tested for ZIP, remote Git and Git bundles** | **P0** — verify ZIP/folder/Git/Replit-source import, source and Git export, selected-branch restore, path safety, and data/credential exclusions. | HTTPS/SSH imports can use local authorized credentials; branches are selectable and history is retained. Git bundle round-trip covers refs/tags/history offline. Replit Secrets/service migration is not included; the hosted server cannot read the owner's local disk. |
| Git checkpoints/history | **Functionally tested** | **P0** — local project; verify pre-edit checkpoints, file compare/restore, full restore, and bundle import/export through the UI. | Pre-edit recovery, file-level history, branch-selectable remote/bundle import, and all-ref Git bundle export are implemented. Interactive branch switching/merging inside an open project is not provided. |
| Windows setup/backup/restore | **Implemented; Windows verification blocked** | **P0** — Windows, Node.js 24.10+, Git 2.28+, PowerShell; run setup/start, backup and restore on a disposable data directory. | Startup validates supported Node/Git versions, port use and explicit data-directory paths. Backup/restore validate SQLite and Git integrity, including copied hidden `.git` history. Script invariants and Linux local-launch tests pass; PowerShell and Windows persistence were not run here. |
| System and AI metrics | **Partially implemented; functionally tested** | **P0** — local Windows system; verify displayed RAM/CPU/GPU/model/process data matches OS/model telemetry. | System memory/CPU identity/storage and AI timing/token metrics are shown where available. Hosted values are not the laptop; GPU discovery does not prove model offload. |
| RAM-aware profiles | **Functionally tested with synthetic resource inputs** | **P0** — 8 GB Windows laptop; record profile behavior under real available-memory conditions without asserting a gain before measurement. | `performance-policy.ts` uses RAM to choose context/idle-retention; one request runs at a time. CPU cores do not affect this policy. GPU detection does not affect routing. No laptop measurement exists. |
| Documentation retrieval | **Functionally tested** | **P1** — selected official documentation source; verify returned references before a model uses them. | User-initiated, allowlisted, sanitized local cache; no arbitrary crawl or automatic command execution. |
| AI comparison benchmark | **Implemented; functionally tested with mocked provider** | **P0** — real local model(s) and identical challenges; record quality, time, tokens/resources, regressions, and owner ratings. | UI/API stores a narrow same-model baseline-versus-indexed-context comparison; no real results exist. |
| Static/Docker export and optional hosting | **Static export implemented; Docker files opt-in; external hosting not configured** | **P1** — verify export contents and keep Docker/hosting opt-in; only add a hosting provider after the owner chooses one. | Static ZIPs include built assets only and omit credential files/symlinks; a separate endpoint adds a Dockerfile and `.dockerignore`. Export code never builds or deploys. No hosting integration is enabled. |
| Independent security certification | **Not performed** | **P1** — run dependency, static, and privacy/dataflow scans; review findings before any public deployment claim. | Targeted safety tests pass; no full scan, penetration test, or proof of containment was performed. |

## Prioritized implementation and acceptance backlog

The backlog below is a roadmap, not a claim that work has started. External
acceptance items are blocked only because the hosted process cannot inspect or
control the owner's Windows machine.

### Separate Phase 2 Windows and real-Ollama acceptance

- **Current status:** Phase 2 local-first implementation and hosted regression
  checks are complete for supported capabilities. Windows/real-model acceptance
  remains separate and has not been recorded. The owner reported Ollama and a
  coding model installed, but this workspace has no independent Windows/model
  result.
- **Dependencies:** Updated source ZIP, Node.js 24.10+, Git 2.28+, Windows
  PowerShell, Ollama and a model installed by the owner, disposable project.
- **Implementation required:** None unless the local acceptance procedure exposes
  a reproducible defect. Do not block implementation status on a real-model
  result or require the Phase 3 intelligence benchmark.
- **Acceptance:** Record local startup, model discovery, one actual streamed
  generation, approval/checkpoint behavior, and restart/persistence on Windows.
  Then record all seven Phase 2 workflows: website creation, multi-file feature,
  modification, controlled error repair, recovery, full-stack SQLite app, and
  independent operation.
- **Known limit:** Do not route hosted NexBuildIQ through a tunnel to the
  private Ollama service. The test must run locally.
- **Evidence:** `PHASE-2-STATUS.md`; automated suite results in the verification
  baseline above.

### P0 — Complete the eight Phase 3 real-model acceptance tests

This is Phase 3 follow-up, not a Phase 2 implementation gate. The owner asked to
defer the full intelligence benchmark; do not start or require it as part of this
Phase 2 closure.

For all eight items, the current implementation has test coverage or UI support,
but no recorded real-model Windows acceptance. Keep actual result notes and
screenshots locally; do not fabricate a pass.

| Acceptance item | Dependency and required verification | Current evidence / limitation |
|---|---|---|
| Complex application creation | Local Ollama; ask for a multi-page frontend/backend/database app; run it and verify user-visible functions and tests. | Proposal, runtime, and verification paths exist; no real-model app accepted. |
| Imported-project understanding | Import a disposable existing project; ask for architecture/dependency analysis; compare claims to actual source. | Incremental parser/index/search tests pass; real-model accuracy is unknown. |
| Persistent memory | Save a project instruction, stop/restart local NexBuildIQ, confirm it remains and affects context. | SQLite notes/history are implemented; Windows restart not checked. |
| Specialist cooperation | Run a task engaging Architect/Developer/Reviewer/Testing roles; inspect distinct outputs and actual test evidence. | Sequential orchestration passes mocked tests; real role contributions unverified. |
| Model selection | Install multiple suitable models; test automatic category routing and manual override using actual installed capabilities and RAM. | Routing tests pass with fixture model metadata; Windows model inventory unavailable here. |
| Error prevention | Introduce a controlled bug; request review/repair; rerun relevant checks and inspect the diff. | Fixture repair tests pass with mock AI; real-model detection/repair unverified. |
| Requirement tracking | Submit a request with multiple explicit requirements; inspect each status and link it to actual verification. | Persistence/state-transition tests pass with mocked responses; real-model tracking unverified. |
| Intelligence improvement | Run identical challenges through baseline and upgraded paths; compare accuracy, regressions, completion time, token/resource use; record owner ratings. | Benchmark UI saves a narrow same-model comparison; **no real benchmark results**. |

- **Additional Phase 3 requirement:** Verify RAM/GPU detection and the adaptive
  8 GB profile on the Windows laptop. Current policy tests use synthetic memory
  readings; hosted system readings are not the laptop's hardware.
- **Known constraints:** Specialist roles use the same selected model
  sequentially. Documentation retrieval is allowlisted and user-initiated.
  Extractive summaries are not AI-generated summaries. GPU detection is not
  evidence of GPU inference.
- **Evidence:** `PHASE-3-STATUS.md`, `artifacts/api-server/test/agent.test.ts`,
  `artifacts/api-server/test/performance-policy.test.ts`, and the passing
  baseline commands above.

### Phase 2 implementation closure

- **Current status:** The owner-confirmed local-first implementation gaps have
  been addressed in the main workspace. The Git source path now supports
  branch-selectable HTTPS/SSH import, authorized local credential helpers,
  history-preserving bundle export, and offline bundle restoration. Project
  portability includes source/database export and validated full-data backup
  and restore scripts. The workspace now has JS/TS syntax diagnostics and
  formatting, SQLite table browsing and primary-key record editing, Fetch/XHR
  browser error reporting, and optional static/Docker packaging.
- **Verification:** The current API suite, frontend helpers, Windows-script
  invariants, workspace typecheck, both production builds and Linux local-launch
  test passed. The detailed commands and boundaries appear above and in
  `PHASE-2-STATUS.md`.
- **Remaining boundaries, not a Phase 2 implementation gate:** Full language
  server/autocomplete coverage and semantic diagnostics for every language,
  exact compiler source maps, built-in browser installation for every framework,
  editing BLOB or keyless SQLite rows, and a free-hosting-provider integration
  are not provided. Hosting remains optional; no Docker build, upload, or public
  service is activated. Windows startup, real Ollama, and end-to-end acceptance
  remain separate local verification items.
- **Safety constraints:** Keep credentials out of remotes and exports, execute
  only explicitly approved local processes, describe local project code as
  unsandboxed, and never enable a paid provider/service or public hosting
  automatically.
- **Phase 3:** The real-model intelligence benchmark remains a Phase 3 activity
  and is not required to report Phase 2 implementation complete.

### P1 — Establish security and dependency evidence

- **Current status:** Defensive controls have targeted tests, but no full
  security/dependency audit was run for this report.
- **Dependencies:** A dedicated scanner run and Windows review of local
  execution/backup behavior.
- **Implementation required:** Review critical/high findings before changing
  packages or runtime permissions; preserve the loopback and approval model.
- **Acceptance:** Record dependency vulnerability, static analysis, and privacy
  dataflow results; resolve or explicitly accept findings; add regression tests
  for any repaired boundary.
- **Known limit:** Even after checks pass, project code remains unsandboxed on
  the user's local computer.
- **Evidence:** Existing targeted tests cover unsafe paths, permissions,
  loopback hosts, imports, and secret omission; those tests are not a complete
  security certification.

### P1 — Measure retrieval cost and preserve preview isolation

- **Current status:** Source indexing is incremental, but ranking scans source
  text at query time. The preview components repeat sandbox declarations.
- **Dependencies:** Representative small and large projects, plus static and
  live preview fixtures.
- **Implementation required:** Profile query-time work before choosing an index
  optimization. Centralize preview policy only if static and live preview
  security requirements remain distinct and explicit.
- **Acceptance:** Record query latency and memory for both project sizes; add
  regression tests that static previews stay restricted and live previews use
  the separate loopback origin with only required capabilities.
- **Known limit:** This focused profiling is not the deferred full AI
  comparison benchmark and must not be reported as a quality/performance win
  without measured data.
- **Evidence:** `project-intelligence.ts`, `runtime-proxy.ts`,
  `side-panels.tsx`, and `visual-editor-panel.tsx`; no large-project profile or
  dedicated sandbox-policy test was run for this audit.

### P2 — Define Phase 4, 5, and 6 exit criteria before implementation

- **Current status:** These phases are not started. Phase 4 is not approved.
- **Dependencies:** Phase 3 acceptance, explicit approval for Phase 4, and
  written acceptance criteria for Phases 4–6.
- **Implementation candidates:** Phase 4 autonomy beyond bounded approval and
  repair flows; Phase 5 professional workspace expansion; Phase 6 packaging,
  upgrades, operational monitoring, security and reliability readiness.
- **Acceptance:** Define safety model, supported operations, regression tests,
  Windows verification, and release criteria before work begins.
- **Known limit:** These are newly proposed roadmap areas from the latest
  Foundation Audit brief, not detailed historical phase specifications.
- **Evidence:** The six phase headings are in that brief; detailed acceptance
  for these phases is not present in earlier project records.

## Regression protection

Critical behavior that future changes must preserve:

- No paid provider, automatic cloud fallback, credit system, subscription, or
  automatic model download.
- Ollama endpoint remains loopback-only; hosted localhost is never presented as
  the owner's Windows service.
- No AI-proposed source change is written without the configured approval path,
  checkpoint, and stale-source check.
- Imported files and paths remain bounded and validated; private data and
  credentials stay out of source exports.
- Hosted preview stays non-executable; local execution remains explicitly
  approved, loopback-bound, bounded, and accurately described as unsandboxed.
- Tests display actual output/exit status; syntax or startup success is not
  described as end-to-end feature success.
- Cancellation, retryable requests, stopped-process reporting, full-data backup,
  and safe restoration remain covered.
- Preserve the existing NexBuildIQ design and user project data.

Baseline commands and expected current results are recorded under
**Verification baseline**. Re-run them after relevant code changes; add focused
regression cases for each repaired gap.
