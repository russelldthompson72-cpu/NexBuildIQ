import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { activity, checkpoint, dataRoot, fail, fingerprint, listFiles, projectDir, projectRow, sqlite, withProjectLock } from "./local-store";
import { npmCommand } from "./verification-commands";

export type DependencyKind = "node" | "python";
export type DependencyRun = { id: string; projectId: string; kind: DependencyKind; status: "running" | "passed" | "failed" | "cancelled" | "interrupted"; output: string; startedAt: string; finishedAt: string | null; exitCode: number | null; sourceHash: string };
const jobs = new Map<string, { run: DependencyRun; child?: ChildProcess; cancelled: boolean }>();
export const dependencyExecutionEnabled = process.argv.includes("--local");
sqlite.exec(`CREATE TABLE IF NOT EXISTS dependency_runs(
 id TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 kind TEXT NOT NULL,status TEXT NOT NULL,output TEXT NOT NULL,startedAt TEXT NOT NULL,finishedAt TEXT,exitCode INTEGER,sourceHash TEXT NOT NULL
)`);
sqlite.prepare("UPDATE dependency_runs SET status='interrupted',finishedAt=?,output=output||? WHERE status='running'")
  .run(new Date().toISOString(), "\nPlatform restarted before installation completed. Inspect dependencies and retry explicitly.");
function save(run: DependencyRun) {
  sqlite.prepare("UPDATE dependency_runs SET status=?,output=?,finishedAt=?,exitCode=? WHERE id=?").run(run.status, run.output, run.finishedAt, run.exitCode, run.id);
}
export function getDependencyState(id: string) {
  projectRow(id);
  return { executionEnabled: dependencyExecutionEnabled, runs: sqlite.prepare("SELECT * FROM dependency_runs WHERE projectId=? ORDER BY startedAt DESC,rowid DESC LIMIT 10").all(id) as DependencyRun[] };
}
export function getDependencyRun(id: string, runId: string) {
  const run = getDependencyState(id).runs.find((run) => run.id === runId);
  if (!run) fail("Dependency operation not found.", 404);
  return run;
}
export const isDependencyInstallActive = (id: string) => jobs.has(id);
function kill(child?: ChildProcess) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    if (child.exitCode === null) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 5000, stdio: "ignore" });
  } else { try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); } }
}
export function cancelDependencyInstall(id: string) {
  projectRow(id);
  const job = jobs.get(id);
  if (job) { job.cancelled = true; kill(job.child); }
  return { ok: true, message: "Dependency cancellation requested. Partially installed packages may remain; retry explicitly when ready." };
}
export function shutdownDependencyInstalls() {
  for (const [id] of jobs) cancelDependencyInstall(id);
}
export function dependencyPlan(id: string, kind: DependencyKind) {
  const files = listFiles(id);
  if (kind === "python") {
    const requirements = files.find((file) => file.path === "requirements.txt");
    if (!requirements) fail("No root requirements.txt was found.", 422);
    const lines = requirements.content.split(/\r?\n/).map((line) => line.split("#")[0].trim()).filter(Boolean);
    if (!lines.length || lines.length > 100 || lines.some((line) => !/^[A-Za-z0-9][A-Za-z0-9_.[\],<>=!~*+ -]{0,200}$/.test(line))) {
      fail("Automatic Python installation accepts 1–100 public package requirements only. URLs, local paths, installer flags and environment markers require manual trusted setup.", 422);
    }
    return { command: process.platform === "win32" ? "python" : "python3", args: ["-m", "pip", "--isolated", "--disable-pip-version-check", "install", "--no-input", "--keyring-provider=disabled", "--index-url", "https://pypi.org/simple", "--target", path.join(projectDir(id), ".nexbuildiq-python"), "-r", path.join(projectDir(id), "requirements.txt")] };
  }
  if (kind !== "node") fail("Unsupported dependency manager.");
  const manifest = files.find((file) => file.path === "package.json");
  if (!manifest) fail("No root package.json was found.", 422);
  let pkg;
  try { pkg = JSON.parse(manifest.content); } catch { return fail("package.json contains invalid JSON.", 422); }
  if (pkg.workspaces || pkg.overrides || pkg.resolutions || fs.existsSync(path.join(projectDir(id), ".npmrc"))) fail("Workspace, override, resolution and project .npmrc configurations require manual trusted dependency setup.", 422);
  const dependencies = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies };
  const entries = Object.entries(dependencies);
  if (entries.length > 150 || entries.some(([name, version]) =>
    !/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/.test(name) ||
    typeof version !== "string" || !/^[a-zA-Z0-9.*+_~^<>=| -]{1,160}$/.test(version))) {
    fail("Automatic npm installation accepts public registry package names and version ranges only, not URLs or local paths.", 422);
  }
  const cache = path.join(dataRoot, "dependency-cache");
  fs.mkdirSync(cache, { recursive: true });
  const emptyConfig = path.join(cache, "empty.npmrc");
  fs.writeFileSync(emptyConfig, "", "utf8");
  const npm = npmCommand();
  return { command: npm.command, args: [...npm.args, "install", "--ignore-scripts", "--no-audit", "--no-fund", "--no-update-notifier", "--package-lock=false", "--registry=https://registry.npmjs.org", `--userconfig=${emptyConfig}`, `--globalconfig=${path.join(cache, "global.npmrc")}`, `--cache=${path.join(cache, "npm")}`] };
}
export async function installDependencies(id: string, input: { kind: DependencyKind; approvedExecution: boolean }) {
  projectRow(id);
  if (!dependencyExecutionEnabled || !input.approvedExecution) fail("Dependency installation requires a local installation and explicit approval. Downloads and package build code run on your computer.", 403);
  if (!["node", "python"].includes(input.kind)) fail("Unsupported dependency manager.");
  if (jobs.has(id)) fail("A dependency installation is already running.", 409);
  const run: DependencyRun = { id: randomUUID(), projectId: id, kind: input.kind, status: "running", output: "Approved public-registry dependency operation. Not a feature verification.\n", startedAt: new Date().toISOString(), finishedAt: null, exitCode: null, sourceHash: fingerprint(id) };
  const job = { run, child: undefined as ChildProcess | undefined, cancelled: false };
  jobs.set(id, job);
  sqlite.prepare("INSERT INTO dependency_runs(id,projectId,kind,status,output,startedAt,sourceHash) VALUES(?,?,?,?,?,?,?)").run(run.id, id, run.kind, run.status, run.output, run.startedAt, run.sourceHash);
  void (async () => {
    let timedOut = false;
    let bytes = 0;
    const append = (value: string) => {
      bytes += Buffer.byteLength(value); run.output = (run.output + value).slice(-128_000); save(run);
      if (bytes > 2_000_000) { job.cancelled = true; kill(job.child); }
    };
    const timer = setTimeout(() => { timedOut = true; job.cancelled = true; kill(job.child); }, 180_000);
    try {
      await withProjectLock(id, () => checkpoint(id, `Before approved ${input.kind} dependency installation`));
      if (job.cancelled) return;
      const plan = dependencyPlan(id, input.kind);
      append(input.kind === "node" ? "npm lifecycle scripts disabled; lockfile changes disabled. Native modules requiring install scripts may need manual trusted setup.\n" : "Python packages are installed in a project-private package directory. Build backends may execute trusted package code.\n");
      const home = path.join(dataRoot, "dependency-cache/home");
      fs.mkdirSync(home, { recursive: true });
      const code = await new Promise<number>((resolve) => {
        const child = spawn(plan.command, plan.args, {
          cwd: projectDir(id), shell: false, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"],
          env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, HOME: home, USERPROFILE: home, PYTHONDONTWRITEBYTECODE: "1" },
        });
        job.child = child;
        child.stdout?.on("data", (data: Buffer) => append(data.toString()));
        child.stderr?.on("data", (data: Buffer) => append(data.toString()));
        child.once("error", (error) => { append("\nCannot start installer: " + error.message); resolve(1); });
        child.once("close", (code) => { kill(child); resolve(code ?? 1); });
        if (job.cancelled) kill(child);
      });
      run.exitCode = job.cancelled || !job.child?.pid ? null : code;
      run.status = timedOut ? "failed" : job.cancelled ? "cancelled" : code === 0 ? "passed" : "failed";
      if (fingerprint(id) !== run.sourceHash && run.status === "passed") { run.status = "failed"; append("\nSource changed during dependency installation; no clean completion is recorded."); }
      if (timedOut) append("\nDependency operation exceeded its three-minute limit.");
    } catch (error) {
      run.status = "failed"; run.exitCode = null; append("\n" + (error instanceof Error ? error.message : "Dependency operation failed."));
    } finally {
      clearTimeout(timer); kill(job.child);
      if (job.cancelled && run.status === "running") run.status = "cancelled";
      run.finishedAt = new Date().toISOString(); save(run);
      if (jobs.get(id) === job) jobs.delete(id);
      activity(id, `${input.kind} dependency operation ${run.status}`);
    }
  })();
  return { ...run };
}
