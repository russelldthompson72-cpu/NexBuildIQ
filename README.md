# NexBuildIQ

A portable, single-owner software development workspace. This is the **working foundation**, not the completed replacement for a hosted development platform.

## Working in this version

- Actual on-disk projects, SQLite metadata and settings, folder/multi-file/ZIP imports, public GitHub archive imports, and local Git imports with branch selection, history and tags. Private Git access uses an already-authorized local Git Credential Manager or SSH agent with a trusted host key; NexBuildIQ never requests or stores a token.
- Project source ZIP downloads, verified Git bundle export/import, and static-site ZIPs preserve the appropriate project files. Git bundles restore offline with a selected branch. Static exports include a Dockerfile only when selected; NexBuildIQ does not build or publish them. Per-file history with diffs and restore, detected project setup/dependencies, project task tracking, rename, duplicate, star, archive, restore and delete.
- Eleven functional starter templates: business website, portfolio, analytics, storefront cart (no payments), task app, sports standings, blank HTML, React/Vite, Node REST API, Python/SQLite API, and a Node/Ollama AI app. The local launcher runs actual static HTML, supported React/Vite, Node and Python servers with live preview.
- Source-file creation, editing, deletion and saving, file search, editor tabs and auto-save. JavaScript/TypeScript syntax diagnostics and formatting are available in the editor; diagnostics do not claim semantic type checking or application tests.
- HTML/CSS/vanilla JavaScript runs from actual source in an isolated browser iframe; saved changes refresh the preview. Console messages and runtime errors are collected from that iframe.
- Real Git-based named checkpoints, automatic checkpoints before source changes and full-project restore with a safety checkpoint.
- Real restricted commands: `help`, `pwd`, `ls`, `tree`, `cat <path>`, `git status`, `git log`, `git diff`, `node --version`, `check`. `check` syntax-checks JavaScript without executing it.
- Real Ollama connectivity, installed-model detection and coding responses, with no paid fallback. Ask/Plan are read-only. Other modes can return file proposals that must be explicitly approved. Applying checks for intervening edits and creates a recovery checkpoint.
- Ollama function-calling tools for source listing/reading/search, architecture and managed SQLite schema inspection, live runtime diagnostics, staged file creation/edit/deletion and proposed SQL migration files. Tool calls are validated; source stays unchanged until review and approval. Migrations are never run by an AI tool.
- Natural-language project creation saves a pending request, creates a real project without requiring a template and opens its workspace. PNG/JPEG/WebP image references are sent to the selected local Ollama model only when that installed model reports vision support. Text/source references are explicitly bounded.
- Project-owned SQLite files can be created, inspected, queried, browsed and edited by primary key, checkpointed before writes, restored, imported from CSV and downloaded. Query results can be exported as CSV; declared foreign-key relationships appear in the schema. The SQL console blocks attached databases, extension loading, PRAGMA changes, triggers, views and multi-statement input. Inline row edits use bound values and follow the database's declared constraints and triggers.
- Editable persistent project memory and relevant, budgeted source retrieval. Conversations and proposals persist locally.
- Per-project Manual, Assisted and Autonomous AI permissions. Manual holds all AI changes for review. Assisted applies ordinary source changes after checkpointing. Autonomous also starts JavaScript syntax verification. Dependency/configuration/security changes remain proposals in every profile.
- The Tasks panel records real JavaScript/Python syntax checks, Node tests, Python unittest, configured build/test scripts and project-owned Playwright browser tests. Code execution requires a local installation and explicit approval; syntax-only checks do not execute application behavior. Results retain output, exit status, source fingerprint, cancellation and interruption. Each verification has a 60-second limit.
- Failed verification can be sent to the local model for a targeted repair, limited to two requests per failed run. A proposal is not a verified fix: apply it if needed and run verification again.
- A bounded development workflow coordinates generation, permission-controlled approval, actual verification and up to three configured repair attempts. Failed workflows can restore their initial checkpoint, but never automatically overwrite source edited outside the workflow. Manual permission profiles pause at every source proposal. A passing syntax check is explicitly not reported as verified application functionality.
- Incremental persistent source indexing supplies imports, dependency names, source-declared routes/tables and known issues to the local model. Visual selections can open candidate HTML/JSX/TSX/Vue/Svelte source files; candidates are labeled by their matching evidence, not falsely described as compiler source maps.
- Named source-history branches can be saved inside an editable project without switching its working files. Full-project restoration saves a safety checkpoint, which can be restored again to redo the prior source state.
- The Visual tab selects elements in supported HTML previews and sends selectors/text to the design mode for source proposals. It does not claim a framework source map or silently apply temporary DOM changes as the result.
- On the loopback local install, explicitly approved application processes expose their actual HTTP output in Preview. The runner detects root HTML, installed Vite/React/TypeScript, installed Next.js, Node apps and Python apps using a `PORT` listener. Start, restart and stop are project-scoped; child processes receive no app secrets; live web sockets and actual browser console/runtime/network errors are proxied from a separate loopback origin. Selected elements in the running preview can resolve to candidate source locations with disclosed confidence, not a compiler source map.
- Actual startup checks and bounded AI debugging use saved process logs. A failed launch can request a source repair, followed by another real launch; a successful launch remains running in Preview and is never described as an exited process or a complete feature test. Browser errors can also be sent with the selected running source fingerprint. Repair attempts are bounded and review follows the selected AI permissions.
- Optional dependency installation is separately approved and runs locally. Public npm install uses the exact project manifest, disables lifecycle scripts and lockfile writes, and blocks URLs/local paths, `.npmrc`, custom registries and workspace overrides. Python uses the public PyPI index and installs in a project-only package directory. Python build backends can execute code. Installs are timed, cancellable, and checkpointed. Review imported manifests before approving; this is not a sandbox.
- Actual server CPU, total/available RAM, storage and supported GPU inventory. Local inference automatically selects a low/balanced/high/maximum RAM profile, caps context accordingly, runs one Ollama request at a time, and shortens model retention on low-memory systems. Profiles are recalculated from current hardware; model-fit estimates are not guarantees or measured speed claims.
- Route-level lazy loading, bounded source-context retrieval, persistent incremental indexing, shorter nonessential polling and cached Ollama capability checks reduce avoidable app and API work without removing features. Ollama remains local-only; no model is downloaded or sent to a paid provider automatically.
- Dark/light/system appearance, configurable model/context size, portable source ZIP and Windows setup/start/backup/restore scripts.

Every button representing one of these features calls actual application behavior. The three included starter projects are genuine editable starter files, not claimed user activity.

## Windows installation

### One-command install and update (recommended)

Install **Node.js 24.10+** and **Git 2.28+** once. Then paste this into PowerShell (Windows PowerShell 5.1 or PowerShell 7). It downloads the updater from the public GitHub repository https://github.com/russelldthompson72-cpu/NexBuildIQ, checks its SHA-256 fingerprint, and runs it only if the fingerprint matches:

```powershell
$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.ServicePointManager]::SecurityProtocol -bor 3072; $f="$env:TEMP\nexbuildiq-update.ps1"; Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/russelldthompson72-cpu/NexBuildIQ/main/update-windows.ps1" -OutFile $f; if ((Get-FileHash $f -Algorithm SHA256).Hash -ne '479543B9EC07352A4993DDDD253A21344C806E0E6A87A82B84B616F0D8DE77AC') { Remove-Item $f; throw 'Download verification failed. Nothing was run.' }; powershell -NoProfile -ExecutionPolicy Bypass -File $f
```

The updater then downloads the latest `main` from GitHub and checks every file against `release-manifest.json` before installing. Any download or verification failure stops the update before anything changes. No GitHub account, Replit preview or paid service is needed.

The same command installs the first time and updates afterwards. Everything lives in `%LOCALAPPDATA%\NexBuildIQ`, with no folders to manage:

- `app` is the current version, and `app.previous-*` is the last working version.
- `data` holds all projects and the SQLite database.
- `backups\data-*` keeps the last five pre-update data backups.
- `Start NexBuildIQ.cmd` starts the app, and `Update NexBuildIQ.cmd` updates it again.
- `update-*.log` is the full log of each update.

Each update:

1. Downloads the latest source and checks it is complete before changing anything.
2. Stops only a running NexBuildIQ server. Other programs, including anything else on port 3000, are never stopped.
3. Finds existing projects. This includes older extracted copies in Downloads, Desktop or Documents, which are validated and copied, never moved or deleted.
4. Validates and backs up your data.
5. Installs the new version and its free npm dependencies, then rebuilds.
6. Runs the Phase 1 check: create a project, save a file, restart the server and re-read both. It uses a free port if 3000 is busy.

If any step fails, the previous version and the pre-update data backup are restored automatically. Add `-ExpectedProjectId <id>` to confirm a specific earlier project is present after the update.

### Manual installation

1. Install **Node.js 24.10+** from https://nodejs.org and **Git 2.28+** from https://git-scm.com/download/win .
2. Download **Platform source** in Settings. Extract the ZIP.
3. Open PowerShell in the extracted `NexBuildIQ` folder:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1
   powershell -ExecutionPolicy Bypass -File .\start-windows.ps1
   ```

4. Visit **http://127.0.0.1:3000**.

Setup downloads free packages from npm and builds the frontend and backend. It does **not** install/download AI models, subscribe to services, create cloud resources or activate billing. Startup checks the required Node/Git versions, explicit data paths and port availability. The PowerShell scripts have static regression checks but have not been executed on a Windows machine in this hosted Linux environment; Windows-specific behavior still needs validation.

Back up projects and databases only after stopping the local server:

```powershell
powershell -ExecutionPolicy Bypass -File .\backup-windows.ps1 -DataDirectory "D:\NexBuildIQ-data"
```

The backup script checks that NexBuildIQ is stopped, verifies SQLite integrity and each project's Git folder, then copies hidden files such as `.git`. It checks the copy and removes it if validation fails. Restore validates the selected backup before replacing anything, verifies the restored copy, and puts the previous live data folder back if the restore fails. It preserves the previous live folder beside the restored one:

```powershell
powershell -ExecutionPolicy Bypass -File .\restore-windows.ps1 -BackupDirectory ".\backups\data-20261130-120000" -DataDirectory "D:\NexBuildIQ-data"
```

On Linux/macOS with Node.js 24.10+ and Git:

```sh
npx --yes pnpm@10.26.1 install
npx --yes pnpm@10.26.1 --filter @workspace/api-server run build
npx --yes pnpm@10.26.1 --filter @workspace/nexbuildiq run build
node artifacts/api-server/dist/index.mjs --local
```

Run local startup from the extracted root folder. The local server serves both built frontend and API, binds to loopback, and rejects non-loopback Host values. A hosting subscription is not needed.

Keep the folder structure intact. On Windows, projects and the SQLite database live in one stable per-user folder, `%LOCALAPPDATA%\NexBuildIQ\data`, so restarting from another folder or re-extracting a newer platform ZIP opens the same projects. The first start after upgrading copies an existing install-local `data` folder there after validating SQLite and Git history; the original folder is left untouched. Every start prints the active data folder, and startup stops with the owning process ID when port 3000 is busy (use `-Port 3001` to pick another port). Server processes are never killed by the scripts.

To check Windows creation, saving, restart and persistence in one step, stop any running NexBuildIQ window (Ctrl+C) and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\verify-windows.ps1
```

To put data and project files elsewhere, pass an existing absolute path as `-DataDirectory`:

```powershell
powershell -ExecutionPolicy Bypass -File .\start-windows.ps1 -DataDirectory "D:\NexBuildIQ-data"
```

Projects imported from ZIP/folder/Git should be reviewed before launching. Open Preview → Runtime options → Start application. A separate confirmation is required for every start. Vite/Next need installed project dependencies; use Approved dependency installation after inspecting `package.json`. Node/Python TCP listeners are forced onto NexBuildIQ's assigned `PORT` and loopback address; project apps should use one main HTTP listener. Restart explicitly after changes or use the AI development workflow with **Actual application startup** verification. A separate-origin proxy supplies the actual HTTP/WebSocket preview, isolated from platform APIs. Runtime output shows actual stdout/stderr, startup failures and process state.

The runtime is **not a hostile-code sandbox**. A local server executes project code as the Windows user. The UI prompts before it runs; processes are limited by time, log output and concurrency, and Node gets a configurable V8 heap cap. These are operational limits, not OS-enforced memory, CPU, filesystem or network isolation. Only run projects you trust. Hosts are rewritten to loopback for ordinary Node/Python server APIs; this is not a substitute for Windows process isolation against malicious native modules or code.

## Local AI

Install Ollama from https://ollama.com on the **same computer as the NexBuildIQ server**. Select and download a model yourself:

```text
ollama pull qwen2.5-coder:7b
```

Start Ollama if it is not already running:

```text
ollama serve
```

The default provider URL is `http://127.0.0.1:11434`. Select the exact installed model name in AI Models or Settings. The supported provider is local Ollama only; there is no paid fallback. To use another **trusted loopback-only Ollama-compatible** HTTP endpoint, pass it when starting NexBuildIQ:

```powershell
powershell -ExecutionPolicy Bypass -File .\start-windows.ps1 -OllamaEndpoint "http://127.0.0.1:11435"
```

Only loopback HTTP/HTTPS origins are accepted, without credentials or URL paths. Do not expose Ollama on a public interface. Do not use a tunnel to route the hosted NexBuildIQ server into a private service.

In a hosted preview, localhost means the **hosted server**. It does not mean your Windows computer. Disconnected status is expected when no Ollama daemon is running there. We have not claimed to test model generation without a real local model.

Small models can run with less memory but may make more coding errors. A 7B quantized model typically needs several GB for weights plus working memory/context; actual requirements vary by quantization and context. The System and AI Intelligence pages query available GPU hardware tools, but hardware detection does not prove that Ollama is using GPU acceleration. Choose an appropriate model based on the model's published requirements.

No paid API, credit meter, automatic provider switch, imposed message quota or project quota is used. Models consume your own hardware, storage, bandwidth and electricity. Model licenses are separate from this application's MIT license.

## Development roadmap and phase status

[DEVELOPMENT-ROADMAP.md](DEVELOPMENT-ROADMAP.md) is the authoritative phase,
feature, test-evidence, limitation, and backlog record. The original full
platform brief was not divided into six named phases; the six areas in the
newer roadmap are the current phase structure.

- **Phase 1 — Platform foundation:** a Windows restart previously opened a
  different database; the stable data-folder fix is verified on Linux and awaits
  the owner's `verify-windows.ps1` run.
- **Phase 2 — Core software development engine:** core implementation is
  present, but the complete phase is not acceptance-complete. The owner
  confirmed that the remaining full-brief editor, database, import/export, and
  deployment gaps stay in Phase 2; real Windows/Ollama workflows also remain to
  be verified.
- **Phase 3 — Advanced AI intelligence:** in progress; the documented 66%
  implementation-coverage estimate is not an AI accuracy score. Real-model
  Windows acceptance and benchmark results remain outstanding.
- **Phase 4 — Autonomous development capabilities:** not started or approved.
- **Phases 5–6 — Professional platform expansion and production readiness:**
  not started as phases; detailed acceptance criteria remain to be defined.

See [PHASE-2-STATUS.md](PHASE-2-STATUS.md) and
[PHASE-3-STATUS.md](PHASE-3-STATUS.md) for detailed implementation evidence and
manual acceptance procedures. These records do not supersede the authoritative
status in `DEVELOPMENT-ROADMAP.md`.

### Important operation limits

The hosted preview cannot run user application processes or reach Ollama on the
owner's computer. Application execution is available only in the explicitly
approved loopback-local installation, and project code runs as the current OS
user rather than inside a security sandbox. NexBuildIQ is a private single-owner
tool; do not expose it publicly with private project data. Full import/export,
editor, database, and deployment limits are listed in
`DEVELOPMENT-ROADMAP.md`.

Safety limits on imports (200 files, 5 MB total, 500 KB per file, 8 MB compressed ZIP) prevent accidental dependency/vendor imports and oversized archives. This is not a project/message credit system. Binary imports and credential files are rejected. Memory/history remain on the server computer.

## Ownership, export, backup and restoration

- **Project Export ZIP** contains that project's current editable text source. SQLite databases are downloaded separately from the Database panel. The ZIP excludes Git history, memory and conversation records.
- **Git bundle export/import** contains or restores the project's Git history, tags and branches without exporting the local credential helper or credential values. Bundle restore works offline and allows branch selection. A commit history can contain credentials that were committed in the past, so inspect a bundle before sharing it.
- **Static site export** is available for projects with a root `index.html` or a built `dist`, `build` or `out` folder. It includes safe site assets and excludes credentials/symlinks; optional Docker files are added only by the separate Docker export action. NexBuildIQ does not run Docker, upload files or activate hosting.
- **Git repository import** is available from the loopback local installation. Choose a visible branch; its history, tags and branches are retained. Private access uses pre-authorized Git Credential Manager entries or SSH agent/default keys with a previously trusted host key. Credentials are not requested, embedded in repository URLs, or stored by NexBuildIQ. The hosted preview cannot access local Git credentials.
- **Platform source ZIP** contains the application source and setup instructions. It deliberately excludes all private projects, data, local credentials, dependency downloads and build output.
- **Complete local backup:** stop NexBuildIQ with Ctrl+C, then use `backup-windows.ps1` or copy the **entire `data` folder**. It contains the SQLite database and project folders including Git history. Do not copy only the database while the app is running; SQLite may be using WAL sidecar files.
- **Restore a backup:** stop the app and use `restore-windows.ps1`. It validates SQLite and Git object integrity before replacing anything, verifies the restored copy, and preserves the previous live data folder beside the restored one.
- **Within a project:** use Checkpoints to restore a version. Restoration first saves the current source as a safety checkpoint. Deleting a project permanently deletes its local project files/history; export or back up first.

Credentials are intentionally not managed in this foundation. Do not paste secrets into the editor, chat or project memory. No analytics, paid AI provider, managed database, mandatory Replit authentication or cloud file storage is needed for local operation.

### Local verification prerequisites

- Python checks require Python 3 on PATH (`python` on Windows, `python3` elsewhere). Syntax checks use AST parsing; tests use Python's built-in `unittest`.
- Build/test scripts require Node.js with npm and the project's dependencies already installed. They run the real `build`/`test` package script and record its exit code, not a fabricated functional verdict.
- `start-windows.ps1 -DataDirectory <absolute-path>` chooses an existing absolute folder for the independent local installation's projects, databases, history and settings. Back up this directory only after stopping NexBuildIQ.
- `backup-windows.ps1` and `restore-windows.ps1` copy the complete stopped SQLite/project data folder, including hidden Git repositories, and validate SQLite and Git object integrity before and after copying. Restore preserves the old data side-by-side rather than deleting it. Static script checks pass, but the PowerShell scripts still require an actual Windows run for acceptance.
- Browser tests require a project-local `@playwright/test`, a locally installed browser, and a working Playwright configuration/test suite. Install these yourself only in a trusted project, for example `npm install --save-dev @playwright/test` followed by `npx playwright install chromium`. These are free open-source tools, not paid APIs. The application does not install them or download a browser without approval.
- Test code runs on the local computer and is not a security sandbox. Do not execute untrusted imported tests or package scripts. Approval is scoped to a single check or the explicitly confirmed bounded workflow, not arbitrary future execution.

## Architecture

React/TypeScript/Vite frontend, Express/Node backend, Node's built-in SQLite, ordinary project files and local Git. Source is divided between `artifacts/nexbuildiq` (frontend), `artifacts/api-server` (backend) and `lib/api-*` (generated contract libraries). OpenAPI lives in `lib/api-spec/openapi.yaml`; run `pnpm --filter @workspace/api-spec run codegen` after changing it.

The unused database library in the template is not used by NexBuildIQ; no PostgreSQL connection is required. Data paths are resolved relative to the workspace's `pnpm-workspace.yaml` root. Keep that root structure intact when exporting/running independently.
