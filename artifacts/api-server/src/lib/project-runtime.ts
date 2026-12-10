import { randomUUID } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import net from "node:net";
import {
  activity, checkpoint, fail, fingerprint, projectDir, projectRow, sqlite, withProjectLock,
} from "./local-store";
import { runtimePlan } from "./runtime-plan";
import { createRuntimeProxy } from "./runtime-proxy";
import { isDependencyInstallActive } from "./project-dependencies";

export const runtimeExecutionEnabled = process.argv.includes("--local");
export type RuntimeRun = {
  id: string; projectId: string; status: "starting" | "running" | "stopped" | "failed" | "interrupted";
  framework: string; command: string; output: string; sourceHash: string;
  startedAt: string; finishedAt: string | null; exitCode: number | null; previewUrl: string | null; repairAttempts: number;
};
type Job = {
  run: RuntimeRun; cancelled: boolean; child?: ChildProcess;
  proxy?: Awaited<ReturnType<typeof createRuntimeProxy>>;
  timer?: ReturnType<typeof setTimeout>; closed?: Promise<unknown>; outputBytes: number;
};
const jobs = new Map<string, Job>();
sqlite.exec(`CREATE TABLE IF NOT EXISTS runtime_runs(
 id TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 status TEXT NOT NULL,framework TEXT NOT NULL,command TEXT NOT NULL,output TEXT NOT NULL,sourceHash TEXT NOT NULL,
 startedAt TEXT NOT NULL,finishedAt TEXT,exitCode INTEGER,previewUrl TEXT,repairAttempts INTEGER NOT NULL DEFAULT 0
)`);
sqlite.prepare("UPDATE runtime_runs SET status='interrupted',previewUrl=NULL,finishedAt=?,output=output||? WHERE status IN ('starting','running')")
  .run(new Date().toISOString(), "\nThe platform restarted. This process is not reported as running. Start again to verify it.");
function save(run: RuntimeRun) {
  sqlite.prepare("UPDATE runtime_runs SET status=?,framework=?,command=?,output=?,finishedAt=?,exitCode=?,previewUrl=?,repairAttempts=? WHERE id=?")
    .run(run.status, run.framework, run.command, run.output, run.finishedAt, run.exitCode, run.previewUrl, run.repairAttempts, run.id);
}
export function getRuntimeState(id: string) {
  projectRow(id);
  return { executionEnabled: runtimeExecutionEnabled, latest: (sqlite.prepare("SELECT * FROM runtime_runs WHERE projectId=? ORDER BY startedAt DESC,rowid DESC LIMIT 1").get(id) as RuntimeRun | undefined) ?? null };
}
export function getRuntimeRun(id: string, runId: string) {
  projectRow(id);
  const run = sqlite.prepare("SELECT * FROM runtime_runs WHERE id=? AND projectId=?").get(runId, id) as RuntimeRun | undefined;
  if (!run) fail("Runtime run not found.", 404);
  return run;
}
export const isRuntimeActive = (id: string) => jobs.has(id);
function killOwned(child?: ChildProcess) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    if (child.exitCode === null) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 5000 });
  } else {
    try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
  }
}
function append(job: Job, value: string) {
  job.outputBytes += Buffer.byteLength(value);
  job.run.output = (job.run.output + value).slice(-128_000);
  save(job.run);
  if (job.outputBytes > 2_000_000 && ["starting", "running"].includes(job.run.status)) finish(job, "failed", "Output exceeded the 2 MB per-run limit. Inspect the repeated log before restarting.");
}
function finish(job: Job, status: RuntimeRun["status"], message: string, exitCode: number | null = null) {
  if (!["starting", "running"].includes(job.run.status)) return;
  job.cancelled = true;
  clearTimeout(job.timer);
  job.proxy?.close();
  killOwned(job.child);
  job.run.status = status;
  job.run.previewUrl = null;
  job.run.exitCode = exitCode;
  job.run.finishedAt = new Date().toISOString();
  job.run.output = (job.run.output + "\n" + message).slice(-128_000);
  save(job.run);
  if (jobs.get(job.run.projectId) === job) jobs.delete(job.run.projectId);
}
export async function stopRuntime(id: string) {
  projectRow(id);
  const job = jobs.get(id);
  if (job) {
    finish(job, "stopped", "The project's owned process tree and preview listener were stopped.");
    if (job.closed) await Promise.race([job.closed, new Promise((resolve) => setTimeout(resolve, 5000).unref())]);
  }
  return getRuntimeState(id);
}
export function shutdownRuntimes() {
  for (const job of [...jobs.values()]) finish(job, "interrupted", "Platform shutdown stopped this project's owned processes.");
}
async function freePort() {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const port = (server.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
export async function startRuntime(id: string, input: { approvedExecution: boolean; entry?: string; maxMinutes?: number; memoryMb?: number }) {
  projectRow(id);
  if (!runtimeExecutionEnabled || !input.approvedExecution) fail("Application execution requires the loopback local installation and explicit approval. Project code runs as your user; this is not a sandbox.", 403);
  if (jobs.has(id)) fail("Stop this project's existing runtime before starting another.", 409);
  if (isDependencyInstallActive(id)) fail("Finish or cancel dependency installation before starting the application.", 409);
  const maxMinutes = input.maxMinutes ?? 15, memoryMb = input.memoryMb ?? 1024;
  if (!Number.isInteger(maxMinutes) || maxMinutes < 1 || maxMinutes > 120 ||
      !Number.isInteger(memoryMb) || memoryMb < 128 || memoryMb > 4096) fail("Runtime limits are outside their supported ranges.");
  if (jobs.size >= 3) fail("The local runtime supports at most three simultaneous applications. Stop another project first.", 409);
  const run: RuntimeRun = {
    id: randomUUID(), projectId: id, status: "starting", framework: "Detecting entry", command: "",
    output: "Approved LOCAL code execution. Not a sandbox. No platform secrets are passed to the child.\n",
    sourceHash: fingerprint(id), startedAt: new Date().toISOString(), finishedAt: null, exitCode: null, previewUrl: null, repairAttempts: 0,
  };
  const job: Job = { run, cancelled: false, outputBytes: 0 };
  jobs.set(id, job);
  sqlite.prepare("INSERT INTO runtime_runs(id,projectId,status,framework,command,output,sourceHash,startedAt) VALUES(?,?,?,?,?,?,?,?)")
    .run(run.id, id, run.status, run.framework, run.command, run.output, run.sourceHash, run.startedAt);
  void (async () => {
    try {
      await withProjectLock(id, () => checkpoint(id, "Before approved runtime launch"));
      if (job.cancelled) return;
      const port = await freePort();
      if (job.cancelled) return;
      const plan = runtimePlan(id, port, input.entry);
      run.framework = plan.framework;
      run.command = [plan.command, ...plan.args].map((arg) => JSON.stringify(arg)).join(" ");
      append(job, `Launching ${plan.framework}\n${run.command}\nPORT=${port}; Node/Python TCP listeners are forced to this assigned loopback port. Limit=${maxMinutes} minutes; Node heap cap=${memoryMb} MB (not an OS memory sandbox).\n`);
      const child = spawn(plan.command, plan.args, {
        cwd: projectDir(id), shell: false, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"],
        env: {
          PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
          PORT: String(port), HOST: "127.0.0.1", BROWSER: "none", PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1",
          NEXBUILD_PARENT_PID: String(process.pid), NODE_OPTIONS: `--max-old-space-size=${memoryMb} --require=${JSON.stringify(plan.nodeGuard)}`,
        },
      });
      job.child = child;
      job.closed = new Promise((resolve) => child.once("close", resolve));
      child.stdout?.on("data", (data: Buffer) => { if (!job.cancelled) append(job, data.toString()); });
      child.stderr?.on("data", (data: Buffer) => { if (!job.cancelled) append(job, data.toString()); });
      child.once("error", (error) => finish(job, "failed", `Process launch failed: ${error.message}`));
      child.once("close", (code, signal) => {
        finish(job, "failed", `Application exited (${code === null ? `signal ${signal}` : `exit ${code}`}). A stopped or crashed process is not a running application.`, code);
      });
      job.timer = setTimeout(() => finish(job, "stopped", "Configured runtime duration reached. Start again with explicit approval if needed."), maxMinutes * 60_000);
      job.timer.unref();
      let status = 0;
      const deadline = Date.now() + 30_000;
      for (let retry = 0; retry < 150 && !job.cancelled && Date.now() < deadline; retry++) {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/`, { redirect: "manual", signal: AbortSignal.timeout(800) });
          status = response.status;
          let diagnostic = "";
          if (status >= 500 && retry % 20 === 0) {
            const reader = response.body?.getReader();
            let bytes = 0;
            while (reader && bytes < 4000) {
              const chunk = await reader.read(); if (chunk.done) break;
              bytes += chunk.value.length; diagnostic += Buffer.from(chunk.value).toString().slice(0, 4000 - diagnostic.length);
            }
            await reader?.cancel().catch(() => {});
            if (diagnostic) append(job, "\nHTTP startup failure: " + diagnostic);
          }
          await response.body?.cancel().catch(() => {});
          if (status < 500) break;
        } catch { /* Startup is still pending; absence is never a passing result. */ }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      if (job.cancelled) return;
      if (!status || status >= 500) { finish(job, "failed", `No usable HTTP listener appeared on assigned PORT=${port} within the startup deadline. Ensure the server uses PORT; check dependency and compilation errors above.`); return; }
      if (fingerprint(id) !== run.sourceHash) { finish(job, "failed", "Source changed during startup. Start again against the latest files."); return; }
      job.proxy = await createRuntimeProxy(port);
      if (job.cancelled) { job.proxy.close(); return; }
      run.status = "running";
      run.previewUrl = job.proxy.url;
      append(job, `\nActual HTTP listener responded with ${status}. Preview: ${run.previewUrl}\nStartup is not a feature or end-to-end test. Use configured tests to verify behavior.\n`);
      activity(id, "Started an approved local application runtime");
    } catch (error) { finish(job, "failed", error instanceof Error ? error.message : "Runtime launch failed."); }
  })();
  return { ...run };
}
