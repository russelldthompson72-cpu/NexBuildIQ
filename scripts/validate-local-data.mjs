import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

export function validateLocalData(directory) {
  const root = path.resolve(directory);
  const databasePath = path.join(root, "nexbuildiq.sqlite");
  const projectsPath = path.join(root, "projects");
  if (!fs.statSync(root).isDirectory()) throw new Error("The data path is not a directory.");
  if (!fs.statSync(projectsPath).isDirectory()) throw new Error("The projects folder is missing.");
  if (!fs.statSync(databasePath).isFile()) throw new Error("The NexBuildIQ SQLite database is missing.");

  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const integrity = database.prepare("PRAGMA quick_check").all();
    if (integrity.length !== 1 || integrity[0]?.quick_check !== "ok") {
      throw new Error("SQLite integrity validation failed.");
    }
    const tables = new Set(
      database.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((row) => row.name),
    );
    if (!tables.has("projects")) throw new Error("The project metadata table is missing.");
    const projects = database.prepare("SELECT id FROM projects").all();
    for (const row of projects) {
      const id = row.id;
      if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id)) {
        throw new Error("A stored project has an invalid identifier.");
      }
      const projectPath = path.join(projectsPath, id);
      const gitPath = path.join(projectPath, ".git");
      let projectStat;
      let gitStat;
      let headStat;
      try {
        projectStat = fs.lstatSync(projectPath);
        gitStat = fs.lstatSync(gitPath);
        headStat = fs.lstatSync(path.join(gitPath, "HEAD"));
      } catch {
        throw new Error("A project folder or its Git history is missing.");
      }
      if (!projectStat.isDirectory() || projectStat.isSymbolicLink() ||
          !gitStat.isDirectory() || gitStat.isSymbolicLink() ||
          !headStat.isFile() || headStat.isSymbolicLink()) {
        throw new Error("A project folder or its Git history is missing.");
      }
      try {
        execFileSync("git", ["-C", projectPath, "fsck", "--connectivity-only", "--no-reflogs", "--no-dangling"], {
          encoding: "utf8",
          timeout: 60_000,
          maxBuffer: 1024 * 1024,
          stdio: "ignore",
          windowsHide: true,
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_OPTIONAL_LOCKS: "0" },
        });
      } catch {
        throw new Error("A project's Git objects failed integrity validation.");
      }
    }
    return { projectCount: projects.length, sqliteIntegrity: "ok" };
  } finally {
    database.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = process.argv[2];
  if (!directory) {
    process.stderr.write("Usage: node scripts/validate-local-data.mjs <data-directory>\n");
    process.exitCode = 2;
  } else {
    try {
      const result = validateLocalData(directory);
      process.stdout.write(`Validated local data: SQLite OK; ${result.projectCount} project(s).\n`);
    } catch (error) {
      process.stderr.write(`Local data validation failed: ${error instanceof Error ? error.message : "Unknown error"}\n`);
      process.exitCode = 1;
    }
  }
}
