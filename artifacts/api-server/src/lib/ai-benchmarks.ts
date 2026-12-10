import { randomUUID } from "node:crypto";
import { projectRow, sqlite } from "./local-store";
import type { TaskCategory } from "./model-routing";

sqlite.exec(`CREATE TABLE IF NOT EXISTS ai_benchmarks (
  id TEXT PRIMARY KEY,
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'complex-reasoning',
  request TEXT NOT NULL,
  baselineResponse TEXT NOT NULL,
  upgradedResponse TEXT NOT NULL,
  baselineDurationMs INTEGER NOT NULL,
  upgradedDurationMs INTEGER NOT NULL,
  baselinePromptTokens INTEGER,
  baselineGeneratedTokens INTEGER,
  upgradedPromptTokens INTEGER,
  upgradedGeneratedTokens INTEGER,
  contextFiles TEXT NOT NULL,
  qualityRating INTEGER,
  createdAt TEXT NOT NULL
)`);
const benchmarkColumns = new Set((sqlite.prepare("PRAGMA table_info(ai_benchmarks)").all() as { name: string }[]).map(column => column.name));
if (!benchmarkColumns.has("qualityRating")) sqlite.exec("ALTER TABLE ai_benchmarks ADD COLUMN qualityRating INTEGER");
if (!benchmarkColumns.has("category")) sqlite.exec("ALTER TABLE ai_benchmarks ADD COLUMN category TEXT NOT NULL DEFAULT 'complex-reasoning'");

const RATING_TO_NUMBER = { useful: 1, "not-useful": -1, uncertain: 0 } as const;
type QualityRating = keyof typeof RATING_TO_NUMBER;

export function saveBenchmark(projectId: string, input: {
  model: string;
  category: TaskCategory;
  request: string;
  baselineResponse: string;
  upgradedResponse: string;
  baselineDurationMs: number;
  upgradedDurationMs: number;
  baselinePromptTokens?: number;
  baselineGeneratedTokens?: number;
  upgradedPromptTokens?: number;
  upgradedGeneratedTokens?: number;
  contextFiles: string[];
}) {
  projectRow(projectId);
  const record = {
    id: randomUUID(),
    projectId,
    ...input,
    baselineDurationMs: Math.max(0, Math.round(input.baselineDurationMs)),
    upgradedDurationMs: Math.max(0, Math.round(input.upgradedDurationMs)),
    baselinePromptTokens: input.baselinePromptTokens ?? null,
    baselineGeneratedTokens: input.baselineGeneratedTokens ?? null,
    upgradedPromptTokens: input.upgradedPromptTokens ?? null,
    upgradedGeneratedTokens: input.upgradedGeneratedTokens ?? null,
    contextFiles: input.contextFiles,
    qualityRating: "not-rated" as const,
    createdAt: new Date().toISOString(),
  };
  sqlite.prepare(`INSERT INTO ai_benchmarks(id,projectId,model,category,request,baselineResponse,upgradedResponse,
    baselineDurationMs,upgradedDurationMs,baselinePromptTokens,baselineGeneratedTokens,upgradedPromptTokens,upgradedGeneratedTokens,contextFiles,createdAt)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    record.id, record.projectId, record.model, record.category, record.request, record.baselineResponse, record.upgradedResponse,
    record.baselineDurationMs, record.upgradedDurationMs, input.baselinePromptTokens ?? null, input.baselineGeneratedTokens ?? null,
    input.upgradedPromptTokens ?? null, input.upgradedGeneratedTokens ?? null, JSON.stringify(record.contextFiles), record.createdAt,
  );
  return record;
}

export function listBenchmarks(projectId: string) {
  projectRow(projectId);
  const rows = sqlite.prepare("SELECT * FROM ai_benchmarks WHERE projectId=? ORDER BY createdAt DESC LIMIT 10").all(projectId) as {
    id: string; projectId: string; model: string; category: TaskCategory; request: string; baselineResponse: string; upgradedResponse: string;
    baselineDurationMs: number; upgradedDurationMs: number; baselinePromptTokens: number | null;
    baselineGeneratedTokens: number | null; upgradedPromptTokens: number | null; upgradedGeneratedTokens: number | null;
    contextFiles: string; createdAt: string; qualityRating: number | null;
  }[];
  return rows.map(row => ({
    ...row,
    contextFiles: JSON.parse(row.contextFiles) as string[],
    qualityRating: row.qualityRating === null ? "not-rated" : row.qualityRating > 0 ? "useful" : row.qualityRating < 0 ? "not-useful" : "uncertain",
  }));
}

export function rateBenchmark(projectId: string, benchmarkId: string, rating: QualityRating | "not-rated") {
  projectRow(projectId);
  const value = rating === "not-rated" ? null : RATING_TO_NUMBER[rating];
  const result = sqlite.prepare("UPDATE ai_benchmarks SET qualityRating=? WHERE id=? AND projectId=?").run(value, benchmarkId, projectId);
  if (!result.changes) throw Object.assign(new Error("Benchmark not found."), { status: 404 });
  return listBenchmarks(projectId).find(benchmark => benchmark.id === benchmarkId)!;
}

export function getBenchmarkModelScores() {
  const rows = sqlite.prepare(`SELECT category,model,AVG(qualityRating) AS averageRating,COUNT(*) AS samples
    FROM ai_benchmarks WHERE qualityRating IN (-1,1) GROUP BY category,model`).all() as { category: TaskCategory; model: string; averageRating: number; samples: number }[];
  const scores: Partial<Record<TaskCategory, Record<string, number>>> = {};
  for (const row of rows) {
    const categoryScores = scores[row.category] ??= {};
    categoryScores[row.model] = Math.max(-12, Math.min(12, row.averageRating * Math.min(12, row.samples * 4)));
  }
  return scores;
}
