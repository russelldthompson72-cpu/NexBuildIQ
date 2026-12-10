import fs from "node:fs";
import {
  fail, listFiles, projectDir, projectRow, safeFile, validateFilePath,
} from "./local-store";
import { getProjectIntelligence } from "./project-intelligence";
import { inspectProjectDatabase, listProjectDatabases } from "./project-database";
import { getRuntimeState } from "./project-runtime";
import type { ProviderTool } from "./model-provider";

export type ProposedSourceChange = { path: string; content: string; delete?: boolean };
export type AgentToolCall = { id?: string; type?: string; function?: { name?: string; arguments?: unknown } };
export type ToolContext = { completePaths: Set<string>; changes: Map<string, ProposedSourceChange>; readonly: boolean };

const textSchema = { type: "string" };
export const agentToolDefinitions: ProviderTool[] = [
  { name: "list_project_files", description: "List real, editable project text source files.", parameters: { type: "object", properties: {}, required: [] } },
  { name: "read_project_file", description: "Read one complete indexed project source file. Read before editing.", parameters: { type: "object", properties: { path: textSchema }, required: ["path"] } },
  { name: "search_project", description: "Search literal text across actual project source. Returns evidence excerpts.", parameters: { type: "object", properties: { query: textSchema }, required: ["query"] } },
  { name: "inspect_project_architecture", description: "Inspect source-derived framework, imports, dependencies, routes, tables and known problems. Declarations are not execution evidence.", parameters: { type: "object", properties: {}, required: [] } },
  { name: "inspect_sqlite_schemas", description: "Read schemas of databases registered in the NexBuildIQ database panel.", parameters: { type: "object", properties: {}, required: [] } },
  { name: "read_runtime_diagnostics", description: "Read the latest real local runtime status and bounded stdout/stderr. This never starts or changes an application.", parameters: { type: "object", properties: {}, required: [] } },
  { name: "propose_file_change", description: "Stage a complete source-file create or replacement as a reviewable proposal. Never writes to disk. Read existing source first.", parameters: { type: "object", properties: { path: textSchema, content: textSchema }, required: ["path", "content"] } },
  { name: "apply_text_edit", description: "Stage one exact, unique text replacement inside an existing indexed source file. Supports larger files without replacing omitted content. Never writes to disk.", parameters: { type: "object", properties: { path: textSchema, findText: textSchema, replaceWith: textSchema }, required: ["path", "findText", "replaceWith"] } },
  { name: "propose_file_deletion", description: "Stage deletion of an existing indexed text source file. The owner must approve separately before it is deleted.", parameters: { type: "object", properties: { path: textSchema }, required: ["path"] } },
  { name: "propose_sqlite_migration", description: "Create a reviewable .sql migration source proposal. It is never run automatically; schema changes require a separate database action.", parameters: { type: "object", properties: { path: textSchema, rationale: textSchema, sql: textSchema }, required: ["path", "rationale", "sql"] } },
];

function recordArguments(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { fail("Tool arguments must be valid JSON.", 502); }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("Tool arguments must be a JSON object.", 502);
  return value as Record<string, unknown>;
}
function requiredText(args: Record<string, unknown>, name: string, maxLength = 10000): string {
  const value = args[name];
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) fail(`Tool argument '${name}' must be non-empty text within ${maxLength} characters.`, 502);
  return value;
}
function isProtectedDatabasePath(value: string): boolean { return /\.(?:db|sqlite|sqlite3)$/i.test(value); }
function latestFiles(projectId: string, staged: Map<string, ProposedSourceChange>) {
  const files = new Map(listFiles(projectId).map(file => [file.path, file.content]));
  for (const [filePath, change] of staged) {
    if (change.delete) files.delete(filePath);
    else files.set(filePath, change.content);
  }
  return files;
}
function ensureMutable(context: ToolContext) {
  if (context.readonly) fail("This is a read-only AI mode. It cannot stage file changes or migrations.", 403);
}

export function runAgentTool(projectId: string, name: string, value: unknown, context: ToolContext): string {
  const args = recordArguments(value);
  switch (name) {
    case "list_project_files":
      return JSON.stringify({ files: [...latestFiles(projectId, context.changes).keys()].slice(0, 500), note: "Generated, binary, credentials and dependency folders are deliberately excluded." });
    case "read_project_file": {
      const filePath = requiredText(args, "path", 300);
      validateFilePath(filePath);
      const staged = context.changes.get(filePath);
      if (staged?.delete) return JSON.stringify({ error: "This source file is already proposed for deletion; it is not yet deleted." });
      const diskFile = listFiles(projectId).find(file => file.path === filePath);
      if (!diskFile && !staged) return JSON.stringify({ error: "Source file does not exist or is not an indexed text file." });
      const content = staged?.content ?? diskFile!.content;
      const truncated = content.length > 48000;
      if (!truncated && !staged?.delete) context.completePaths.add(filePath);
      return JSON.stringify({ path: filePath, content: content.slice(0, 48000), truncated, replaceBlockedUntilCompleteSourceIsAvailable: truncated });
    }
    case "search_project": {
      const query = requiredText(args, "query", 200).toLocaleLowerCase();
      const matches: { path: string; line: number; text: string }[] = [];
      for (const [filePath, content] of latestFiles(projectId, context.changes)) {
        const lines = content.split(/\r?\n/);
        for (let index = 0; index < lines.length && matches.length < 40; index++) {
          if (lines[index]!.toLocaleLowerCase().includes(query)) matches.push({ path: filePath, line: index + 1, text: lines[index]!.slice(0, 500) });
        }
        if (matches.length >= 40) break;
      }
      return JSON.stringify({ query, matches, truncated: matches.length >= 40 });
    }
    case "inspect_project_architecture": {
      const intelligence = getProjectIntelligence(projectId);
      return JSON.stringify({ framework: projectRow(projectId).framework, summary: intelligence.summary.slice(0, 12000), dependencies: intelligence.dependencies.slice(0, 100), routes: intelligence.routes.slice(0, 100), tables: intelligence.databaseTables.slice(0, 100), knownIssues: intelligence.knownIssues.slice(0, 30), note: "This is source-derived context; declared routes and tables are not proof of running functionality." });
    }
    case "inspect_sqlite_schemas": {
      const databases = listProjectDatabases(projectId).slice(0, 10);
      return JSON.stringify({
        databases: databases.map(database => {
          if (!database.available) return { database, tables: [], unavailable: true };
          const inspected = inspectProjectDatabase(projectId, database.id);
          return { database: inspected.database, tables: inspected.tables.slice(0, 40).map(table => ({ ...table, columns: table.columns.slice(0, 40) })), truncated: inspected.tables.length > 40 };
        }),
        truncated: listProjectDatabases(projectId).length > 10,
      });
    }
    case "read_runtime_diagnostics": {
      const { executionEnabled, latest } = getRuntimeState(projectId);
      return JSON.stringify({ executionEnabled, latest: latest ? { status: latest.status, framework: latest.framework, startedAt: latest.startedAt, finishedAt: latest.finishedAt, exitCode: latest.exitCode, repairAttempts: latest.repairAttempts, output: latest.output.slice(-12000) } : null });
    }
    case "propose_file_change": {
      ensureMutable(context);
      const filePath = requiredText(args, "path", 300);
      const content = requiredText(args, "content", 500000);
      validateFilePath(filePath);
      if (isProtectedDatabasePath(filePath)) fail("Database files cannot be changed through AI source proposals. Use the database tools.", 403);
      const current = listFiles(projectId).find(file => file.path === filePath);
      if (fs.existsSync(safeFile(projectId, filePath)) && !current) fail("AI cannot replace a binary, oversized or otherwise unindexed file.", 409);
      if (current && !context.completePaths.has(filePath)) fail("Read the entire existing source file before proposing its replacement.", 409);
      context.changes.set(filePath, { path: filePath, content });
      return JSON.stringify({ staged: true, path: filePath, bytes: Buffer.byteLength(content), writtenToDisk: false, proposalRequiresOwnerApproval: true });
    }
    case "apply_text_edit": {
      ensureMutable(context);
      const filePath = requiredText(args, "path", 300);
      const findText = requiredText(args, "findText", 50000);
      const replacement = args.replaceWith;
      if (typeof replacement !== "string" || replacement.length > 50000) fail("Tool argument 'replaceWith' must be text up to 50,000 characters.", 502);
      validateFilePath(filePath);
      if (isProtectedDatabasePath(filePath)) fail("Database files cannot be changed through AI source proposals. Use the database tools.", 403);
      const diskFile = listFiles(projectId).find(file => file.path === filePath);
      const priorProposal = context.changes.get(filePath);
      if (priorProposal?.delete) fail("A deleted source cannot be edited in the same proposal.", 409);
      const original = priorProposal?.content ?? diskFile?.content;
      if (original === undefined) fail("Only existing indexed text source files can be edited.", 404);
      const firstIndex = original.indexOf(findText);
      if (firstIndex < 0) fail("The exact source text was not found. Search and read the relevant source before retrying.", 409);
      if (original.indexOf(findText, firstIndex + findText.length) >= 0) fail("The exact source text appears more than once. Narrow the edit so it identifies one location.", 409);
      const content = original.slice(0, firstIndex) + replacement + original.slice(firstIndex + findText.length);
      context.completePaths.add(filePath);
      context.changes.set(filePath, { path: filePath, content });
      return JSON.stringify({ staged: true, path: filePath, bytes: Buffer.byteLength(content), occurrencesReplaced: 1, writtenToDisk: false, proposalRequiresOwnerApproval: true });
    }
    case "propose_file_deletion": {
      ensureMutable(context);
      const filePath = requiredText(args, "path", 300);
      validateFilePath(filePath);
      if (isProtectedDatabasePath(filePath)) fail("Database files cannot be deleted through AI source proposals.", 403);
      const current = listFiles(projectId).find(file => file.path === filePath);
      if (!current || !context.completePaths.has(filePath)) fail("Read the complete existing indexed source file before proposing its deletion.", 409);
      context.changes.set(filePath, { path: filePath, content: "", delete: true });
      return JSON.stringify({ staged: true, path: filePath, deleted: false, writtenToDisk: false, proposalRequiresOwnerApproval: true });
    }
    case "propose_sqlite_migration": {
      ensureMutable(context);
      const filePath = requiredText(args, "path", 300);
      const rationale = requiredText(args, "rationale", 1000);
      const sql = requiredText(args, "sql", 50000);
      if (!/^migrations\/[a-zA-Z0-9_.-]+\.sql$/.test(filePath)) fail("Migration source must be a .sql file under the migrations/ directory.", 400);
      validateFilePath(filePath);
      const existing = listFiles(projectId).find(file => file.path === filePath);
      if (fs.existsSync(safeFile(projectId, filePath)) && !existing) fail("AI cannot replace an unindexed, binary or oversized migration file.", 409);
      if (existing && !context.completePaths.has(filePath)) fail("Read an existing migration before proposing its replacement.", 409);
      const content = `-- Proposed migration: ${rationale.replace(/[\r\n]+/g, " ").slice(0, 500)}\n-- Review, back up the database, then apply separately. This file is not executed automatically.\n${sql}`;
      context.changes.set(filePath, { path: filePath, content });
      return JSON.stringify({ staged: true, path: filePath, writtenToDisk: false, executed: false, requiresOwnerReview: true, rationale });
    }
    default:
      return JSON.stringify({ error: `Unknown or unavailable development tool: ${String(name).slice(0, 100)}` });
  }
}

export function getStagedAgentChanges(context: ToolContext): ProposedSourceChange[] {
  return [...context.changes.values()];
}
