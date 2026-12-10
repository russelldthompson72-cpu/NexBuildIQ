# Phase 2 — implementation and verification record

**Phase 2 local-first implementation: complete for supported capabilities. Windows/Ollama acceptance: open.**
This report is detailed evidence, not the authoritative phase summary.
`DEVELOPMENT-ROADMAP.md` records current completion wording and known gaps. The
confirmed Git, editor, database, portability, runtime-diagnostics, and optional
static/Docker implementation gaps have working code and regression coverage.
This hosted Linux process has not verified real Ollama generation or Windows
PowerShell/runtime behavior; those are separate acceptance checks, not a reason
to claim a real-model result.

## Implemented in the main workspace

- Local Ollama model discovery, streamed coding responses, saved initial/follow-up
  requests, cancellation, retry and model selection. Provider calls are real;
  isolated regression tests use a mocked provider and are not real-model acceptance.
- Manual AI permissions by default. Confirmed Assisted permits ordinary source
  edits after a checkpoint. Confirmed Autonomous also starts JS syntax verification.
  Configuration, dependency, security-related, large and unknown changes require
  explicit approval. Credentials, billing, public publishing and system installs
  are not enabled by any profile.
- Stale proposals are rejected before checkpointing or writing. Whole change
  batches are preflighted for path conflicts; a write failure attempts recovery.
- Real Git checkpoints, full-project recovery and per-file comparisons/recovery.
- Folder/file/ZIP imports, remote Git repository import with branch selection,
  and offline Git-bundle import/export. Remote HTTPS/SSH may use authorized local
  credential helpers or SSH keys; credentials are not embedded in remotes or
  exports. Imported branch history/tags remain in Git, and bundle restore can
  select a branch. Source credentials, dependency folders and unsafe paths are
  filtered. Replit Secrets, managed services and hosting are not migrated.
- Structured Build/Plan tasks with objectives, files, validated project-owned
  acyclic dependencies, verification requirements, problems and recorded results.
  Planned work starts pending. Unfinished dependencies block execution/completion;
  reopening a prerequisite blocks its dependents. Completion requires recorded
  verification and actual result notes, explicitly labeled user-entered evidence.
  Source-derived framework/dependency/setup summaries, editable project memory
  and relevant bounded source retrieval are also available.
- Element selection in supported HTML previews, with candidate source locations
  and an open-source-file action. Matching evidence is shown; this is not a
  compiler source map. Requests produce underlying
  source proposals or permission-controlled edits, not a cosmetic DOM-only result.
- Persisted verification output, exit codes, cancellation and restart interruption.
  JS/Python syntax checks run without executing application code. With `--local`,
  explicitly approved Node tests, Python unittest, package build/test scripts and
  project-local Playwright tests run as real processes. Neither process type is
  presented as a secure sandbox.
- Repair requests use a saved failed verification's actual output. Changed sources
  require a fresh verification first. At most two repair requests are accepted for
  one failed run. This is a bounded user-directed workflow, not an endless loop.
- A confirmed development workflow coordinates local-model generation, source
  approval, actual verification, bounded repairs and guarded rollback. Manual
  profiles pause for explicit approval, including repairs. An external edit blocks
  resume/automatic rollback. Only the configured check's result is reported;
  syntax alone never establishes complete requested functionality.
- The Ollama agent exposes native structured tools for listing, reading and searching
  source; inspecting project architecture, managed SQLite schemas and actual runtime
  diagnostics; staging guarded source changes/deletions; and proposing SQL migration
  files. Every source write remains a pending proposal until approval. Migration
  tools only create source files and never run database statements. Older Ollama
  builds without tool support fall back to streamed JSON responses.
- The SQLite panel imports bounded CSV files into new tables only, stores every
  imported value as text, and saves a recovery snapshot before writing. It
  browses table rows, edits records with bound SQL values by primary key (including
  composite key ordering), and displays declared foreign-key relationships.
  Query-result CSV export, SQLite-file export, and snapshot restore remain available.
- The editor supports multiple open-file tabs, desktop split panes, JSON
  formatting/live diagnostics, and JavaScript/TypeScript formatting and
  syntax diagnostics on unsaved buffers. JavaScript/TypeScript, HTML, CSS, JSON,
  Python, Markdown and SQL syntax modes remain available. Full language-server
  completion and semantic diagnostics for every language are not implemented.
- Local runtime management is integrated in the main workspace: approved process
  start/stop/restart, loopback-only app listeners, real bounded logs, actual HTTP
  startup detection, and a separate-origin preview proxy with HTTP/WebSocket
  forwarding. Static HTML, Vite/React/TypeScript, installed Next.js, Node apps,
  Flask/FastAPI and other explicit Node/Python entries are recognized. Unsupported
  or missing-dependency frameworks fail with a recorded explanation.
- Runtime launch uses real checkpoints, a fixed three-process ceiling,
  configurable duration and Node heap, an output cap, no inherited app secrets,
  and project-owned process-tree cleanup. It is still NOT an OS sandbox: approved
  project code runs as the local user and has unrestricted local filesystem/network
  access. A Node heap limit is not an OS memory cap.
- The live proxy reports browser console, uncaught JS, failed Fetch/XHR responses
  and network errors to the existing preview panel. Visual select mode works in running previews and
  returns confidence-labeled source candidates, not fabricated source maps.
- Separately approved npm/PyPI installs are available locally, timed and
  cancellable. Public registry only, blocked lifecycle scripts for npm, Python
  packages isolated to the project path, and pre/post Git checkpoints. Python
  package build backends can still execute local code. Unsupported/private/custom
  registries and complex npm workspace configuration require manual setup.
- Actual startup checks leave a successful server running in Preview. The bounded
  AI workflow can approve dependency setup, inspect startup output, generate a
  targeted repair, and verify a new real HTTP server afterward. Failed starts,
  actual SQLite app behavior, package lifecycle blocking, concurrency limits and
  clean stop/restart have targeted local tests.
- Persistent incremental import relationships, dependency names, declared routes
  and tables, current-source verification failures and recorded task problems.
  Derived context is sent to the local model as untrusted source context.
- Named source-history branches within managed projects, without changing the
  implementation workspace's branch or switching project source. Existing safety
  checkpoints permit undo/redo of project restoration.
- Static-site export packages existing built assets; a separate opt-in export adds
  a Dockerfile and `.dockerignore`. NexBuildIQ does not run Docker, build the
  project, upload it, or activate an external host.

## External acceptance that cannot be executed by this hosted workspace

1. Run full end-to-end framework/API/browser test suites (and Playwright acceptance
   on supported Windows projects). The hosted Chromium acceptance opens a real
   static app in Live Preview and verifies visual selection/source opening. The
   Linux runtime fixtures verify Vite React/TypeScript transformation and actual
   Node/SQLite, Python and static servers, but not every framework, device or browser.
2. Verify source-selection and auto-repair behavior with real Ollama, not only the
   deterministic mocked model used in tool-call, workflow and repair regression tests.
3. Run the independent Windows setup, Node/Git/PowerShell and persistence checks
   on the owner's computer. This hosted Linux server cannot truthfully claim them.
4. Exercise real multi-file generation, approval, runtime launch and bounded repair
   against the owner's installed model using the local Windows acceptance procedure.
   The assistant never gets an unrestricted shell; dependency installation and
   application process execution remain separately approved. Element-to-source
   matches are evidence-labeled candidates, not exact compiler mappings.
5. Run the PowerShell setup/start and backup/restore scripts on Windows. Linux
   script-invariant checks cannot prove Windows path, process, or PowerShell behavior.

## Reproduce automated development checks

From the workspace root:

```sh
pnpm run typecheck
pnpm --filter @workspace/api-server test
pnpm --filter @workspace/nexbuildiq test
pnpm --filter @workspace/api-server run build
pnpm --filter @workspace/nexbuildiq run build
node --test artifacts/api-server/test/local-launch.test.mjs
node --test scripts/validate-local-data.test.mjs scripts/windows-scripts.test.mjs
```

The API test harness bundles tests into a temporary working directory and removes
it afterwards. Its generated projects/databases do not use the user's development
project data. Verification tests execute actual Node processes against fixtures;
AI tests use mocked Ollama responses. Neither is a substitute for the following
real-model acceptance procedure.

The API test harness passes 108 tests, including Git remote and bundle round trips,
branch/history preservation, SQLite CSV and composite-key row editing, editor
format/diagnostic behavior, provider normalization, static export credential
filtering, network bridge JavaScript syntax, real static/Node/SQLite/Python process
tests, approved npm behavior, bounded start-error repair, startup evidence, and
agent-tool safety. It uses fixtures and mocked Ollama output, not a real local model.

The web helper suite passes 11 tests. The Windows backup-integrity and script
invariant suite passes 7 tests. Workspace typecheck passes. API and web production
builds pass; the web build reports existing source-map and chunk-size advisories.

The local-launch test starts the actual built application with `--local` against
a temporary data directory, serves the built frontend, rejects non-loopback Host
headers, creates a blank project through the project-create API, saves a marker
source file, runs an explicitly approved Node test, verifies live Vite React/TSX
transformation, checks the runtime loopback preview and cross-origin platform API
guard, restarts, and verifies the created project's source and other state persist.
It passed on hosted Linux. This is evidence of independent local-mode behavior,
not a claim that Windows or a real Ollama generation was tested.

A disposable Chromium test also started an actual local HTML application, verified
the separate-origin iframe loaded its real HTTP output, selected a live element,
opened its evidence-labeled source candidate and completed without browser
JavaScript exceptions. Hosted API checks confirmed that runtime starts, dependency
installs, startup verification and startup workflows return HTTP 403.

## Local Windows and Ollama acceptance procedure

Use a disposable project for these checks, not valuable imported source.

1. Follow the Windows setup/start instructions in README. Confirm the local
   loopback URL loads and non-loopback Host access is rejected. Confirm Preview
   starts an actual Vite application and app API requests do not access the
   NexBuildIQ platform API. Record the actual
   Node, Git and Windows versions.
2. Install/start Ollama on that same computer and install a coding model yourself.
   In Models, confirm the installed model appears. Select it; no paid fallback is
   used. Record the exact installed model and available memory.
3. Keep **Manual** permissions. Ask for a small business site, confirm text arrives
   incrementally, inspect source proposals, approve, start its local server and
   interact with the actual live preview. Record actual results/screenshots; don't
   equate source generation or a ready HTTP listener with feature success.
4. Ask for a feature spanning multiple files. Save an intervening edit before
   approving an old proposal; confirm a conflict preserves that edit. Request a
   fresh proposal, approve and verify the feature.
5. Use a disposable JS file containing `function broken( {`. In Tasks run
   **Check JS syntax**. Confirm a failed result contains Node's actual SyntaxError.
   Ask AI to repair, review/apply its proposal, then run syntax verification again.
   A syntax pass does not prove correct application behavior.
6. Add a real Node test such as this CommonJS fixture:

   ```js
   // addition.test.cjs
   const test = require("node:test");
   const assert = require("node:assert/strict");
   test("addition", () => assert.equal(2 + 2, 4));
   ```

   Choose **Run Node tests**, read/approve the local-code execution warning and
   confirm actual output reports the test result. Change `4` to `5` and rerun:
   it must fail. Restore it and rerun: it must pass. Verify Stop on a long-running
   disposable test. Never run tests from untrusted imported projects.
7. In Agent switch permissions; cancel the confirmation once and verify the old
   setting remains. Confirm Assisted in the disposable project and ask for an
   ordinary source edit: it should be checkpointed/applied. A package.json or
   authentication-file proposal must still await approval. Autonomous should also
   start a syntax run when supported JS sources exist.
8. Open a source file's History, compare two versions, restore one, and verify only
   that file changes and a safety checkpoint exists. Stop/restart the app and check
   saved projects, conversations, permission profiles, task states and run output.
9. Disconnect Ollama, send a request and confirm it remains retryable. Reconnect
   and retry with another installed model. Stop a new initial request and verify
   retry reuses the same original prompt.
10. Export a project/platform source ZIP. Confirm source remains editable and the
    platform archive excludes private `data`, credentials, node_modules and build
    outputs. Copy the entire stopped `data` directory for a real backup.
11. If needed, inspect package manifests before explicit npm/PyPI installation.
    Confirm npm lifecycle scripts remain disabled. Then run a Vite production
    build and Playwright browser suite against the live app. Use only projects
    whose code and dependencies you trust; Windows project processes are not
    sandboxed.

## Original seven acceptance workflows

| Workflow | Completion evidence still required |
| --- | --- |
| Natural-language website creation | Real local-model generation, approval, actual local launch and working browser preview |
| Multi-file application development | Integrated launch/build plus end-to-end functional verification |
| Application modification | Real-model requested change with observed working browser result |
| Error detection and repair | Real-model targeted repair followed by relevant tests; deterministic regression fixture passes but real model acceptance remains |
| Version recovery | Per-file/full-project API checks exist; observe the real local workflow |
| Full-stack application | Node/SQLite actual frontend/backend service test passes in Linux fixture; real Windows-generated app still requires acceptance |
| Independent operation | Packaged local Linux/Vite test passes; actual Windows setup, Ollama and user-device persistence checks remain |

Phase 3 was subsequently approved and is in progress. Do not start additional
Phase 3 work as part of this Phase 2 closure. Its full intelligence benchmark is
not a Phase 2 requirement. This report does not establish Windows/real-model
acceptance or complete every optional platform expansion. Use
`DEVELOPMENT-ROADMAP.md` as the single source for current phase status and remaining
scope.
