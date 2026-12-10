import { randomUUID } from "node:crypto";
import { sqlite, projectRow } from "./local-store";

sqlite.exec(`CREATE TABLE IF NOT EXISTS ai_run_metrics (
  id TEXT PRIMARY KEY,
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  category TEXT NOT NULL,
  roles TEXT NOT NULL,
  contextWindow INTEGER NOT NULL DEFAULT 8192,
  status TEXT NOT NULL CHECK(status IN ('running','completed','failed')),
  startedAt TEXT NOT NULL,
  finishedAt TEXT,
  durationMs REAL NOT NULL DEFAULT 0,
  promptTokens INTEGER,
  generatedTokens INTEGER,
  peakPromptTokens INTEGER,
  proposalMessageId TEXT
)`);
const metricColumns = new Set((sqlite.prepare("PRAGMA table_info(ai_run_metrics)").all() as { name: string }[]).map(column => column.name));
if (!metricColumns.has("contextWindow")) sqlite.exec("ALTER TABLE ai_run_metrics ADD COLUMN contextWindow INTEGER NOT NULL DEFAULT 8192");
if (!metricColumns.has("peakPromptTokens")) sqlite.exec("ALTER TABLE ai_run_metrics ADD COLUMN peakPromptTokens INTEGER");

export function startAiMetric(projectId: string, model: string, category: string, roles: string[], contextWindow: number) {
  projectRow(projectId);
  const id = randomUUID();
  const startedAt = new Date().toISOString();
  sqlite.prepare("INSERT INTO ai_run_metrics(id,projectId,model,category,roles,contextWindow,status,startedAt) VALUES(?,?,?,?,?,?,'running',?)")
    .run(id, projectId, model, category, JSON.stringify(roles), contextWindow, startedAt);
  return { id, startedAt };
}

export function updateAiMetricRoles(id: string, roles: string[]) {
  sqlite.prepare("UPDATE ai_run_metrics SET roles=? WHERE id=? AND status='running'").run(JSON.stringify(roles), id);
}

export function finishAiMetric(id: string, input: { durationMs: number; promptTokens?: number; generatedTokens?: number; peakPromptTokens?: number; proposalMessageId: string; roles: string[] }) {
  sqlite.prepare("UPDATE ai_run_metrics SET status='completed',finishedAt=?,durationMs=?,promptTokens=?,generatedTokens=?,peakPromptTokens=?,proposalMessageId=?,roles=? WHERE id=? AND status='running'")
    .run(new Date().toISOString(), Math.max(0, Math.round(input.durationMs)), input.promptTokens ?? null, input.generatedTokens ?? null, input.peakPromptTokens ?? null, input.proposalMessageId, JSON.stringify(input.roles), id);
}

export function failAiMetric(id: string, durationMs: number, roles: string[]) {
  sqlite.prepare("UPDATE ai_run_metrics SET status='failed',finishedAt=?,durationMs=?,roles=? WHERE id=? AND status='running'")
    .run(new Date().toISOString(), Math.max(0, Math.round(durationMs)), JSON.stringify(roles), id);
}

export function getAiMetrics() {
  const counts = sqlite.prepare(`SELECT
    COUNT(*) AS totalRuns,
    SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completedRuns,
    SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failedRuns,
    AVG(CASE WHEN status='completed' THEN durationMs END) AS averageDurationMs,
    SUM(promptTokens) AS promptTokens,
    SUM(generatedTokens) AS generatedTokens,
    SUM(CASE WHEN promptTokens IS NOT NULL OR generatedTokens IS NOT NULL THEN 1 ELSE 0 END) AS tokenMeasuredRuns
    FROM ai_run_metrics`).get() as {
      totalRuns: number; completedRuns: number | null; failedRuns: number | null;
      averageDurationMs: number | null; promptTokens: number | null; generatedTokens: number | null; tokenMeasuredRuns: number | null;
    };
  const byModel = sqlite.prepare(`SELECT model,COUNT(*) AS runs,
    SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completedRuns,
    AVG(CASE WHEN status='completed' THEN durationMs END) AS averageDurationMs
    FROM ai_run_metrics GROUP BY model ORDER BY runs DESC,model LIMIT 20`).all() as {
      model: string; runs: number; completedRuns: number | null; averageDurationMs: number | null;
    }[];
  const recentRows = sqlite.prepare(`SELECT r.id,r.projectId,p.name AS projectName,r.model,r.category,r.roles,r.status,r.startedAt,r.durationMs,r.promptTokens,r.generatedTokens,r.peakPromptTokens,r.contextWindow,r.proposalMessageId
    FROM ai_run_metrics r JOIN projects p ON p.id=r.projectId ORDER BY r.startedAt DESC,r.rowid DESC LIMIT 30`).all() as {
      id: string; projectId: string; model: string; category: string; roles: string; status: string;
      projectName: string; startedAt: string; durationMs: number; promptTokens: number | null; generatedTokens: number | null;
      peakPromptTokens: number | null; contextWindow: number; proposalMessageId: string | null;
    }[];
  const verificationTable = !!sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='verification_runs'").get();
  const verification = verificationTable
    ? sqlite.prepare("SELECT SUM(CASE WHEN status='passed' THEN 1 ELSE 0 END) AS passed, SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed FROM verification_runs").get() as { passed: number | null; failed: number | null }
    : { passed: 0, failed: 0 };
  const appliedProposals = (sqlite.prepare("SELECT COUNT(*) AS count FROM messages WHERE role='assistant' AND applied=1").get() as { count: number }).count;
  const indexedFiles = sqlite.prepare("SELECT metadata FROM project_source_index").all() as { metadata: string }[];
  let indexedSymbols = 0;
  let syntaxIssues = 0;
  for (const row of indexedFiles) {
    try {
      const metadata = JSON.parse(row.metadata) as { symbols?: unknown; parseErrors?: unknown };
      if (Array.isArray(metadata.symbols)) indexedSymbols += metadata.symbols.length;
      if (Array.isArray(metadata.parseErrors)) syntaxIssues += metadata.parseErrors.length;
    } catch { /* Legacy metadata is limited to import arrays. */ }
  }
  const indexedProjects = (sqlite.prepare("SELECT COUNT(DISTINCT projectId) AS count FROM project_source_index").get() as { count: number }).count;
  const taskRows = sqlite.prepare("SELECT status,COUNT(*) AS count FROM project_tasks GROUP BY status").all() as { status: string; count: number }[];
  const trackedTasks = { total: 0, open: 0, done: 0, blocked: 0 };
  for (const row of taskRows) {
    trackedTasks.total += row.count;
    if (row.status === "done") trackedTasks.done += row.count;
    else {
      trackedTasks.open += row.count;
      if (row.status === "blocked") trackedTasks.blocked += row.count;
    }
  }
  return {
    totalRuns: counts.totalRuns,
    completedRuns: counts.completedRuns ?? 0,
    failedRuns: counts.failedRuns ?? 0,
    averageDurationMs: counts.averageDurationMs === null ? null : Math.round(counts.averageDurationMs),
    promptTokens: counts.promptTokens,
    generatedTokens: counts.generatedTokens,
    tokenMeasuredRuns: counts.tokenMeasuredRuns ?? 0,
    appliedProposals,
    verificationPassed: verification.passed ?? 0,
    verificationFailed: verification.failed ?? 0,
    projectKnowledge: { indexedProjects, indexedFiles: indexedFiles.length, indexedSymbols, syntaxIssues },
    trackedTasks,
    byModel: byModel.map(row => ({ ...row, completedRuns: row.completedRuns ?? 0, averageDurationMs: row.averageDurationMs === null ? null : Math.round(row.averageDurationMs) })),
    recent: recentRows.map(row => ({
      ...row,
      roles: JSON.parse(row.roles) as string[],
      durationMs: Math.round(row.durationMs),
      contextPercent: row.peakPromptTokens === null || !row.contextWindow ? null : Math.round(row.peakPromptTokens / row.contextWindow * 100),
    })),
  };
}
