import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import type { TaskCategory } from "./model-routing";
import { randomUUID, createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { getStarter, type StarterFile } from "./templates";
import { localOption } from "./local-options";

const executeFile = promisify(execFile);
function findWorkspaceFrom(start: string): string | undefined {
  let current = path.resolve(start);
  while (current !== path.dirname(current)) {
    if (fs.existsSync(path.join(current, "pnpm-workspace.yaml"))) return current;
    current = path.dirname(current);
  }
  return undefined;
}
function findRoot(): string {
  // Resolve from the running server file first. The installation (and therefore
  // its database) must not change when a terminal or shortcut starts it elsewhere.
  let moduleDirectory: string | undefined;
  try { moduleDirectory = path.dirname(fileURLToPath(import.meta.url)); } catch { moduleDirectory = undefined; }
  return (moduleDirectory && findWorkspaceFrom(moduleDirectory)) ?? findWorkspaceFrom(process.cwd()) ?? process.cwd();
}
export const platformRoot = findRoot();
function windowsLocalDataRoot(): string | undefined {
  if (process.platform !== "win32" || !process.argv.includes("--local")) return undefined;
  const base = process.env["LOCALAPPDATA"] || (process.env["USERPROFILE"] ? path.join(process.env["USERPROFILE"], "AppData", "Local") : undefined);
  if (!base) throw new Error("Could not determine the Windows per-user data folder. Start with --data-dir <absolute path>.");
  const stable = path.join(base, "NexBuildIQ", "data");
  const legacy = path.join(platformRoot, "data");
  const hasData = (directory: string) => fs.existsSync(path.join(directory, "nexbuildiq.sqlite"));
  if (!hasData(stable) && hasData(legacy) && path.resolve(stable).toLowerCase() !== path.resolve(legacy).toLowerCase()) {
    throw new Error(`Existing NexBuildIQ data was found at ${legacy}, but the stable Windows data folder ${stable} is not initialized. Run start-windows.ps1 once to copy and validate it, or pass --data-dir "${legacy}". Nothing was changed.`);
  }
  return stable;
}
function resolveDataRoot(): string {
  const selected = localOption("--data-dir");
  if (selected) {
    if (!path.isAbsolute(selected)) throw new Error("--data-dir must be an absolute path so restarts from another folder use the same database.");
    return path.resolve(selected);
  }
  return path.resolve(windowsLocalDataRoot() ?? path.join(platformRoot, "data"));
}
export const dataRoot = resolveDataRoot();
const projectsRoot = path.join(dataRoot, "projects");
const disabledGitHooksPath = path.join(dataRoot, ".nexbuildiq-disabled-hooks");
fs.mkdirSync(projectsRoot, { recursive: true });
fs.mkdirSync(disabledGitHooksPath, { recursive: true });
export const sqlite = new DatabaseSync(path.join(dataRoot, "nexbuildiq.sqlite"));
sqlite.exec(`
  PRAGMA journal_mode=WAL;
  PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    framework TEXT NOT NULL, templateId TEXT NOT NULL, color TEXT NOT NULL,
    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0, starred INTEGER NOT NULL DEFAULT 0,
    memory TEXT NOT NULL DEFAULT '', memoryEnabled INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS activity (
    id TEXT PRIMARY KEY, projectId TEXT NOT NULL, projectName TEXT NOT NULL,
    action TEXT NOT NULL, createdAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS checkpoints (
    id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL, hash TEXT NOT NULL, fileCount INTEGER NOT NULL, createdAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS project_tasks (
    id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','in_progress','done')),
    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    role TEXT NOT NULL, content TEXT NOT NULL, mode TEXT NOT NULL,
    changes TEXT NOT NULL DEFAULT '[]', applied INTEGER NOT NULL DEFAULT 0,
    baseline TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '', attachments TEXT NOT NULL DEFAULT '[]',
    contextWindow INTEGER NOT NULL DEFAULT 0, temperature REAL NOT NULL DEFAULT -1
  );
  CREATE TABLE IF NOT EXISTS project_databases (
    id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL, filePath TEXT NOT NULL, createdAt TEXT NOT NULL,
    UNIQUE(projectId, name), UNIQUE(projectId, filePath)
  );
  CREATE TABLE IF NOT EXISTS project_database_snapshots (
    id TEXT PRIMARY KEY, databaseId TEXT NOT NULL REFERENCES project_databases(id) ON DELETE CASCADE,
    projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL, createdAt TEXT NOT NULL, filePath TEXT NOT NULL
  );
`);
const projectColumns = new Set((sqlite.prepare("PRAGMA table_info(projects)").all() as { name: string }[]).map(column => column.name));
if (!projectColumns.has("memoryEnabled")) sqlite.exec("ALTER TABLE projects ADD COLUMN memoryEnabled INTEGER NOT NULL DEFAULT 1");
const messageColumns = new Set((sqlite.prepare("PRAGMA table_info(messages)").all() as { name: string }[]).map(column => column.name));
if (!messageColumns.has("model")) sqlite.exec("ALTER TABLE messages ADD COLUMN model TEXT NOT NULL DEFAULT ''");
if (!messageColumns.has("attachments")) sqlite.exec("ALTER TABLE messages ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]'");
if (!messageColumns.has("contextWindow")) sqlite.exec("ALTER TABLE messages ADD COLUMN contextWindow INTEGER NOT NULL DEFAULT 0");
if (!messageColumns.has("temperature")) sqlite.exec("ALTER TABLE messages ADD COLUMN temperature REAL NOT NULL DEFAULT -1");
if (!messageColumns.has("rejected")) sqlite.exec("ALTER TABLE messages ADD COLUMN rejected INTEGER NOT NULL DEFAULT 0");

export function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}
type ProjectRow = {
  id: string; name: string; description: string; framework: string; templateId: string;
  color: string; createdAt: string; updatedAt: string; archived: number; starred: number; memory: string; memoryEnabled: number;
};
export function projectRow(id: string): ProjectRow {
  if (!/^[a-f0-9-]{36}$/.test(id)) fail("Project not found.", 404);
  const row = sqlite.prepare("SELECT * FROM projects WHERE id=?").get(id) as ProjectRow | undefined;
  if (!row) fail("Project not found.", 404);
  return row;
}
export function projectDir(id: string): string {
  projectRow(id);
  return path.join(projectsRoot, id);
}
const blockedSegments = new Set([".git", "node_modules", ".ssh", ".aws", ".agents", ".local", ".nexbuildiq-db-history", ".nexbuildiq-python", ".npmrc", ".pypirc", "dist", "build", ".next", "coverage", "__pycache__", ".pytest_cache", ".vite", "test-results", "playwright-report", "id_rsa", "id_ed25519"]);
export function validateFilePath(relative: string): string {
  if (!relative || relative.length > 200 || relative.includes("\\") || /[\x00-\x1f<>:"|?*]/.test(relative) || path.isAbsolute(relative)) fail("Invalid project file path.");
  const segments = relative.split("/");
  if (segments.some(segment => !segment || segment === "." || segment === ".." ||
    blockedSegments.has(segment.toLowerCase()) || segment.toLowerCase().startsWith(".env") ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(segment) || /[. ]$/.test(segment))) {
    fail("This file path is restricted. Credentials, dependency folders and Git internals cannot be accessed.");
  }
  return segments.join("/");
}
export function safeFile(id: string, relative: string): string {
  const clean = validateFilePath(relative);
  const root = projectDir(id);
  let current = root;
  if (fs.lstatSync(root).isSymbolicLink()) fail("Symbolic links are not allowed.");
  for (const segment of clean.split("/")) {
    current = path.join(current, segment);
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) fail("Symbolic links are not allowed.");
  }
  if (!current.startsWith(root + path.sep)) fail("Path outside project.");
  return current;
}
export function language(relative: string): string {
  const extension = path.extname(relative).toLowerCase();
  return ({ ".html": "html", ".css": "css", ".js": "javascript", ".jsx": "javascript", ".ts": "typescript", ".tsx": "typescript", ".json": "json", ".py": "python", ".md": "markdown", ".sql": "sql", ".yaml": "yaml", ".yml": "yaml" } as Record<string, string>)[extension] ?? "plaintext";
}
export function listFiles(id: string): { path: string; content: string; language: string }[] {
  const root = projectDir(id);
  const result: { path: string; content: string; language: string }[] = [];
  function walk(dir: string, prefix = "") {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && ["dist", "build", ".next", "coverage", "__pycache__", ".pytest_cache", ".vite", "test-results", "playwright-report"].includes(entry.name)) continue;
      const relative = prefix + entry.name;
      try { validateFilePath(relative); } catch { continue; }
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { walk(path.join(dir, entry.name), relative + "/"); continue; }
      if (!entry.isFile() || fs.statSync(path.join(dir, entry.name)).size > 500000) continue;
      const bytes = fs.readFileSync(path.join(dir, entry.name));
      if (bytes.includes(0)) continue;
      result.push({ path: relative, content: bytes.toString("utf8"), language: language(relative) });
    }
  }
  walk(root);
  return result.sort((a, b) => a.path.localeCompare(b.path));
}
export function publicProject(row: ProjectRow) {
  const { memory: _memory, memoryEnabled: _memoryEnabled, ...project } = row;
  return { ...project, archived: !!row.archived, starred: !!row.starred, status: row.archived ? "archived" as const : "ready" as const, fileCount: listFiles(row.id).length };
}
export function allProjects() {
  return (sqlite.prepare("SELECT * FROM projects ORDER BY updatedAt DESC").all() as ProjectRow[]).map(publicProject);
}
export function touchProject(id: string) {
  sqlite.prepare("UPDATE projects SET updatedAt=? WHERE id=?").run(new Date().toISOString(), id);
}
export function activity(id: string, action: string) {
  const project = projectRow(id);
  sqlite.prepare("INSERT INTO activity(id,projectId,projectName,action,createdAt) VALUES(?,?,?,?,?)").run(randomUUID(), id, project.name, action, new Date().toISOString());
}
const locks = new Map<string, Promise<unknown>>();
export async function withProjectLock<T>(id: string, action: () => Promise<T>): Promise<T> {
  const previous = locks.get(id) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(action);
  locks.set(id, next);
  try { return await next; } finally { if (locks.get(id) === next) locks.delete(id); }
}
export async function git(id: string, args: string[]): Promise<string> {
  const { stdout } = await executeFile("git", [
    "-c", `core.hooksPath=${disabledGitHooksPath}`,
    "-c", "commit.gpgSign=false", "-c", "user.name=NexBuildIQ", "-c", "user.email=local@nexbuildiq.invalid",
    ...args,
  ], { cwd: projectDir(id), timeout: 15000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
  return stdout.trim();
}
export function writeFile(id: string, relative: string, content: string) {
  const destination = safeFile(id, relative);
  if (fs.existsSync(destination) && fs.statSync(destination).isDirectory()) fail("A folder already exists at that path.");
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const temporary = path.join(path.dirname(destination), `.nex-write-${randomUUID()}`);
  fs.writeFileSync(temporary, content, "utf8");
  fs.renameSync(temporary, destination);
}
export async function checkpoint(id: string, name: string) {
  const files = listFiles(id);
  // Stage only managed source, including files a project's .gitignore would omit.
  // Never force-add dependency folders or credentials from the local filesystem.
  await git(id, ["add", "--update"]);
  if (files.length) await git(id, ["add", "--force", "--", ...files.map(file => file.path)]);
  await git(id, ["commit", "--allow-empty", "-m", name]);
  const hash = await git(id, ["rev-parse", "HEAD"]);
  const result = { id: randomUUID(), name, createdAt: new Date().toISOString(), fileCount: files.length };
  sqlite.prepare("INSERT INTO checkpoints(id,projectId,name,hash,fileCount,createdAt) VALUES(?,?,?,?,?,?)").run(result.id, id, name, hash, result.fileCount, result.createdAt);
  return result;
}
export function fingerprint(id: string): string {
  return createHash("sha256").update(JSON.stringify(listFiles(id))).digest("hex");
}
export function validateFiles(files: StarterFile[]) {
  if (files.length > 200) fail("Import supports up to 200 source files at once.");
  let size = 0;
  const names = new Set<string>();
  for (const file of files) {
    validateFilePath(file.path);
    if (names.has(file.path)) fail("Duplicate file path in import.");
    names.add(file.path);
    if (file.content.includes("\0")) fail("Only text source files are supported.");
    if (Buffer.byteLength(file.content) > 500000) fail("Individual source files must be under 500 KB.");
    size += Buffer.byteLength(file.content);
  }
  if (size > 5 * 1024 * 1024) fail("Source imports must be under 5 MB.");
}
export async function createProject(
  input: { name: string; templateId: string; description?: string; initialPrompt?: string; framework?: string; agentMode?: string; model?: string; attachments?: { name: string; mediaType: string; data: string }[]; contextWindow?: number; temperature?: number },
  imported?: StarterFile[],
) {
  let templateId = imported ? "blank" : input.templateId;
  if (!imported && templateId === "auto") {
    const request = input.initialPrompt?.toLowerCase() ?? "";
    templateId = input.framework && input.framework !== "auto"
      ? ({ html: "blank", react: "react", api: "api", python: "database" } as Record<string, string>)[input.framework] ?? "blank"
      : /\b(python|sqlite|fastapi|flask)\b/.test(request) ? "database"
      : /\b(rest api|backend api|node api|api server)\b/.test(request) ? "api"
      : /\breact\b/.test(request) ? "react"
      : "blank";
  }
  const starter = getStarter(templateId);
  const files = imported ?? starter.files;
  validateFiles(files);
  const prompt = input.initialPrompt?.trim();
  if (prompt && (prompt.length > 16000 || prompt.includes("\0"))) fail("The build prompt is too long or contains an invalid character.");
  const attachments = input.attachments ?? [];
  if (attachments.length > 4 || attachments.some(a => !/^image\/(png|jpeg|webp)$/.test(a.mediaType) || !/^[\w .()\-]{1,120}$/.test(a.name) || !/^[A-Za-z0-9+/]+={0,2}$/.test(a.data) || a.data.length > 2_500_000)) fail("Only PNG, JPEG and WebP image references up to 1.8 MB each are accepted.");
  if (attachments.reduce((sum, image) => sum + image.data.length, 0) > 3_500_000) fail("Image references must total under 2.5 MB.");
  const id = randomUUID();
  const now = new Date().toISOString();
  sqlite.prepare("INSERT INTO projects(id,name,description,framework,templateId,color,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?)")
    .run(id, input.name.trim(), input.description ?? (prompt ? prompt.slice(0, 240) : starter.description), imported ? "Imported project" : starter.framework, imported ? "imported" : starter.id, starter.color, now, now);
  fs.mkdirSync(projectDir(id), { recursive: true });
  try {
    for (const file of files) writeFile(id, file.path, file.content);
    await git(id, ["init", "-b", "main"]);
    await checkpoint(id, "Initial project");
    if (prompt) {
      const messageId = randomUUID();
      const agentMode = input.agentMode ?? "build";
      if (!["build", "plan", "debug", "ask", "optimize", "design", "review"].includes(agentMode)) fail("Unsupported AI mode.");
      sqlite.prepare("INSERT INTO messages(id,projectId,role,content,mode,model,attachments,createdAt,contextWindow,temperature) VALUES(?,?,?,?,?,?,?,?,?,?)")
        .run(messageId, id, "user", prompt, agentMode + "-pending", input.model ?? "", JSON.stringify(attachments), new Date().toISOString(), input.contextWindow ?? 0, input.temperature ?? -1);
    }
    activity(id, prompt ? "Created project from a natural-language request" : imported ? "Imported project files" : "Created from " + starter.name);
    return publicProject(projectRow(id));
  } catch (error) {
    fs.rmSync(path.join(projectsRoot, id), { recursive: true, force: true });
    sqlite.prepare("DELETE FROM projects WHERE id=?").run(id);
    throw error;
  }
}
export async function restoreProject(id: string, checkpointId: string) {
  const record = sqlite.prepare("SELECT hash FROM checkpoints WHERE id=? AND projectId=?").get(checkpointId, id) as { hash: string } | undefined;
  if (!record) fail("Checkpoint not found.", 404);
  await checkpoint(id, "Safety checkpoint before restoration");
  // This repo contains only managed project files, never host paths or credentials.
  await git(id, ["restore", "--source=" + record.hash, "--staged", "--worktree", "--", "."]);
  touchProject(id);
  activity(id, "Restored a project checkpoint");
}
export function getSettings() {
  const row = sqlite.prepare("SELECT value FROM settings WHERE id=1").get() as { value: string } | undefined;
  const stored = row ? JSON.parse(row.value) as Partial<AppSettings> : {};
  return {
    model: stored.model ?? "qwen2.5-coder:7b",
    contextWindow: stored.contextWindow ?? 8192,
    theme: stored.theme ?? "dark" as const,
    autoSave: stored.autoSave ?? true,
    documentationResearchEnabled: stored.documentationResearchEnabled ?? false,
    modelRouting: stored.modelRouting === "automatic" ? "automatic" as const : "manual" as const,
    modelAssignments: stored.modelAssignments ?? {},
  };
}
type AppSettings = {
  model: string;
  contextWindow: number;
  theme: "dark" | "light" | "system";
  autoSave: boolean;
  documentationResearchEnabled: boolean;
  modelRouting: "manual" | "automatic";
  modelAssignments: Partial<Record<TaskCategory, string>>;
};
export function saveSettings(value: Omit<AppSettings, "modelRouting" | "modelAssignments" | "documentationResearchEnabled"> & Partial<Pick<AppSettings, "modelRouting" | "modelAssignments" | "documentationResearchEnabled">>) {
  const current = getSettings();
  const next: AppSettings = {
    ...current,
    ...value,
    documentationResearchEnabled: value.documentationResearchEnabled ?? current.documentationResearchEnabled,
    modelRouting: value.modelRouting ?? current.modelRouting,
    modelAssignments: { ...current.modelAssignments, ...value.modelAssignments },
  };
  sqlite.prepare("INSERT INTO settings(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value").run(JSON.stringify(next));
  return next;
}
export async function initializeProjects() {
  // A server restart aborts in-flight requests; make their original prompts retryable.
  sqlite.prepare("UPDATE messages SET mode=substr(mode,1,length(mode)-8)||'-pending' WHERE mode LIKE '%-running'").run();
  const initialized = sqlite.prepare("SELECT value FROM settings WHERE id=1").get();
  if (initialized) return;
  // Real editable starters, explicitly labeled; no fabricated user history.
  if ((sqlite.prepare("SELECT count(*) AS count FROM projects").get() as { count: number }).count === 0) {
    await createProject({ name: "Forma — Starter", templateId: "business" });
    await createProject({ name: "Creative portfolio — Starter", templateId: "portfolio" });
    await createProject({ name: "Pulse analytics — Starter", templateId: "dashboard" });
  }
  saveSettings(getSettings());
}
