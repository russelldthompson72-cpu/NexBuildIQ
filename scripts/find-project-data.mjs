import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

// Read-only diagnostic: reports which NexBuildIQ data folders contain a project.
export function findProjectData(projectId, directories) {
  if (!/^[a-f0-9-]{36}$/i.test(projectId)) throw new Error("A project UUID is required.");
  const seen = new Set();
  const results = [];
  for (const candidate of directories) {
    if (!candidate) continue;
    const directory = path.resolve(candidate);
    const key = process.platform === "win32" ? directory.toLowerCase() : directory;
    if (seen.has(key)) continue;
    seen.add(key);
    const databaseFile = path.join(directory, "nexbuildiq.sqlite");
    const projectFolder = fs.existsSync(path.join(directory, "projects", projectId));
    if (!fs.existsSync(databaseFile)) {
      results.push({ directory, database: false, projectRow: false, projectFolder, projectCount: 0 });
      continue;
    }
    const database = new DatabaseSync(databaseFile, { readOnly: true });
    try {
      const row = database.prepare("SELECT name FROM projects WHERE id=?").get(projectId);
      const count = database.prepare("SELECT count(*) AS count FROM projects").get();
      results.push({ directory, database: true, projectRow: !!row, projectName: row?.name ?? null, projectFolder, projectCount: count?.count ?? 0 });
    } catch (error) {
      results.push({ directory, database: true, projectRow: false, projectFolder, projectCount: 0, error: error instanceof Error ? error.message : String(error) });
    } finally {
      database.close();
    }
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const json = process.argv.includes("--json");
  const [projectId, ...directories] = process.argv.slice(2).filter((value) => value !== "--json");
  try {
    if (json) {
      process.stdout.write(JSON.stringify(findProjectData(projectId ?? "", directories)) + "\n");
    } else for (const result of findProjectData(projectId ?? "", directories)) {
      const state = !result.database ? "no NexBuildIQ database"
        : result.projectRow ? `FOUND "${result.projectName}" (${result.projectCount} project(s) total)`
        : `database present, project not listed (${result.projectCount} project(s) total)`;
      process.stdout.write(`${result.directory}: ${state}${result.projectFolder ? "; project folder present" : ""}${result.error ? `; error: ${result.error}` : ""}\n`);
    }
  } catch (error) {
    process.stderr.write(`Project search failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
