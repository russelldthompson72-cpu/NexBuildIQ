# Phase 3 — implementation and verification record

**Status: in progress. Phase 4 has not started.**

`DEVELOPMENT-ROADMAP.md` is the authoritative phase summary. This file remains
the detailed Phase 3 acceptance and evidence record.

**Estimated Phase 3 completion: 66%.** This is an implementation-coverage estimate,
not an AI accuracy score. The eight acceptance tests are weighted equally; partial
credit is used wherever the code path is tested but real Ollama-on-Windows acceptance
has not been run.

## Acceptance status

| Test | Coverage | Current status |
| --- | ---: | --- |
| Complex full-stack application | 0.50 | Guarded source proposals, planning, real app runtimes and verification exist. A multi-page app generated and tested by the user's real local model has not been accepted. |
| Project understanding | 0.75 | Incremental TypeScript/JavaScript AST and Python indexing, dependency/source search and bounded retrieval are implemented and tested. Real-model understanding of an imported app is unverified. |
| Persistent memory | 0.75 | Editable project notes and local SQLite request history persist. Notes can be disabled without deleting them. A Windows app restart has not been checked here. |
| Specialist cooperation | 0.50 | Architect, optional Design Agent, Testing Agent and Reviewer roles run sequentially through the same selected model. Orchestration is tested with mock model responses; live contributions are unverified. |
| Model selection | 0.75 | Installed-model metadata, reported capabilities, task category, free RAM, manual assignments and owner-rated benchmark feedback influence routing. The user's Windows model inventory is unavailable to this hosted server. |
| Error prevention | 0.75 | Actual syntax/build/test/runtime verification and bounded repair flows are tested. Repair suggestions use an isolated mock model in tests; real-model error detection has not been run. |
| Requirement tracking | 0.75 | Original requests, extracted requirements, source-file matches, proposals, rejections, failures and actual verification output are stored locally. Tests exercise proposal and verification status transitions using a mock model. |
| Intelligence comparison | 0.50 | The dashboard runs and saves two real sequential Ollama responses when Ollama is reachable, using the same model and challenge with different context. Owner ratings can adjust later automatic routing. Only mocked-provider tests have run here; no real benchmark result exists yet. |

The estimate is the arithmetic mean of the eight coverage values above:
`5.25 / 8 = 65.625%`, rounded to **66%**.

## Verified in this workspace

- `pnpm --filter @workspace/api-server run test`: **89 passed, 0 failed**.
- `pnpm run typecheck`: **passed** for workspace libraries, API server, web app and scripts.
- API tests use a mock Ollama endpoint unless explicitly stated otherwise. They
  verify application behavior and do not count as real-model acceptance.
- The actual local Ollama benchmark has **no results yet**. No speed, accuracy or
  quality figure is inferred from mock responses.
- RAM-aware workload profiles are calculated from current total/available memory.
  On low-memory machines, requests use a smaller context cap and Ollama receives
  a shorter idle-retention setting; only one local request is allowed at a time.
  The app shell lazy-loads route pages and caches Ollama model-capability lookups.
  These changes are functionally tested but have not been benchmarked on the
  user's 8 GB Windows computer, so no measured performance gain is claimed.

## Remaining work and limits

- The NexBuildIQ API running in hosted Replit cannot access Ollama at
  `127.0.0.1` on the user's Windows computer. This is a network boundary, not an
  Ollama installation failure. The user reported Ollama and a coding model are
  installed, but the hosted server cannot verify that installation.
- Run the Windows-local app and the eight acceptance tests against the installed
  model before declaring Phase 3 complete.
- GPU inventory now uses fixed, bounded platform queries (`nvidia-smi`, Windows
  video-controller inventory, Linux DRM metadata, or macOS display information).
  Tests use mocked command output; Windows hardware has not been checked here.
  Detection identifies hardware only and does not claim Ollama uses GPU acceleration.
- Official documentation retrieval is user-initiated from AI Intelligence and
  restricted to a fixed allowlist of public official documentation URLs. It
  caches bounded, sanitized page text locally for 30 days. No user prompt is sent
  to documentation sites. AI context inclusion is off by default in Settings.
- Older saved conversation turns are condensed locally using extractive text,
  stored across restarts, and shown in the Agent panel. The original messages
  remain available; no extra model call or claimed AI-generated summary is used.
- Benchmark quality ratings are owner judgments, not automated correctness scores.
  The rating affects automatic routing modestly within the benchmarked task category.
- Specialist roles are prompts for one local model, not separate trained agents.
  The Testing Agent proposes checks; only the verification runner records executed
  test results.

## Manual acceptance needed

1. Start Ollama on the Windows computer and run NexBuildIQ locally using the
   included Windows launcher. The hosted preview cannot reach Windows localhost.
2. Open **AI Intelligence**, run the same challenge with an installed model, and
   inspect both outputs. Repeat for other installed models if comparing models.
3. Run the real-model portions of the eight acceptance tests, including a generated
   multi-page app, imported-app understanding, restart persistence, a controlled bug,
   and actual verification of every tracked requirement.
4. Review the real benchmark outputs and record the human quality rating. Do not
   mark Phase 3 complete until this local acceptance is recorded.

No Phase 4 work is included.
