import { randomUUID } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { syntaxOnly, verificationCommands, verificationKinds, type VerificationKind } from "./verification-commands";
import { getRuntimeState, isRuntimeActive, startRuntime, stopRuntime } from "./project-runtime";
import {
  activity, fail, fingerprint, projectDir, projectRow, sqlite,
} from "./local-store";
import { updateRequirementVerification } from "./project-requirements";

export type { VerificationKind } from "./verification-commands";
type VerificationStatus = "running" | "passed" | "failed" | "cancelled" | "interrupted";
export type VerificationRun = {
  id: string; projectId: string; kind: VerificationKind; status: VerificationStatus;
  output: string; startedAt: string; finishedAt: string | null;
  exitCode: number | null; sourceHash: string; repairAttempts: number;
};
const MAX_OUTPUT = 128_000;
const TIMEOUT = 60_000;
type VerificationJob = { child?: ChildProcess; stopped: boolean; runtimeId?: string };
const running = new Map<string, VerificationJob>();
export const localExecutionEnabled = process.argv.includes("--local");

sqlite.exec(`CREATE TABLE IF NOT EXISTS verification_runs (
  id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, status TEXT NOT NULL, output TEXT NOT NULL DEFAULT '',
  startedAt TEXT NOT NULL, finishedAt TEXT, exitCode INTEGER, sourceHash TEXT NOT NULL,
  repairAttempts INTEGER NOT NULL DEFAULT 0
)`);
sqlite.prepare("UPDATE verification_runs SET status='interrupted',finishedAt=?,output=output||? WHERE status='running'")
  .run(new Date().toISOString(), "\nServer restarted before verification completed. Run again; no passing result was recorded.");

export function listVerificationRuns(id: string) {
  projectRow(id);
  return sqlite.prepare("SELECT * FROM verification_runs WHERE projectId=? ORDER BY startedAt DESC,rowid DESC LIMIT 20").all(id) as VerificationRun[];
}
export function getVerificationRun(id: string, runId: string) {
  projectRow(id);
  const row = sqlite.prepare("SELECT * FROM verification_runs WHERE id=? AND projectId=?").get(runId, id) as VerificationRun | undefined;
  if (!row) fail("Verification run not found.", 404);
  return row;
}

function killChild(child?: ChildProcess) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    if (child.exitCode === null) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 5000, stdio: "ignore" });
  } else {
    try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
  }
}
export function isVerificationRunning(id: string) { return running.has(id); }
export function shutdownVerifications() {
  for (const [id, job] of running) {
    job.stopped = true;
    killChild(job.child);
    stopOwnedRuntime(id, job);
    sqlite.prepare("UPDATE verification_runs SET status='interrupted',finishedAt=?,output=output||? WHERE projectId=? AND status='running'")
      .run(new Date().toISOString(), "\nServer shutdown interrupted this check. No passing result was recorded.", id);
  }
}

export function cancelVerification(id: string) {
  projectRow(id);
  const job = running.get(id);
  if (job) { job.stopped = true; killChild(job.child); stopOwnedRuntime(id, job); }
  return { ok: true, message: job ? "Verification stop requested." : "No verification is running." };
}
function stopOwnedRuntime(id: string, job: VerificationJob) {
  if (job.runtimeId && getRuntimeState(id).latest?.id === job.runtimeId) void stopRuntime(id);
}

export function startVerification(id: string, input: { kind: VerificationKind; approvedExecution?: boolean }): VerificationRun {
  projectRow(id);
  if (!verificationKinds.includes(input.kind)) fail("Unsupported verification kind.");
  if (running.has(id)) fail("A verification is already running for this project.", 409);
  if (!syntaxOnly(input.kind) && (!localExecutionEnabled || !input.approvedExecution)) {
    fail(localExecutionEnabled
      ? "Executing project tests requires explicit approval for each run. Project code is not sandboxed."
      : "Project test execution is available only in the loopback local installation (--local), not the hosted preview.", 403);
  }
  if (input.kind === "startup" && isRuntimeActive(id)) fail("Stop the existing application before running a new startup verification.", 409);
  const commands = input.kind === "startup" ? [] : verificationCommands(id, input.kind);
  const run: VerificationRun = {
    id: randomUUID(), projectId: id, kind: input.kind, status: "running",
    output: syntaxOnly(input.kind) ? "Syntax checks only. No application behavior is tested.\n" : "Running approved project code locally. This is not a sandbox.\n",
    startedAt: new Date().toISOString(), finishedAt: null, exitCode: null,
    sourceHash: fingerprint(id), repairAttempts: 0,
  };
  sqlite.prepare("INSERT INTO verification_runs(id,projectId,kind,status,output,startedAt,sourceHash) VALUES(?,?,?,?,?,?,?)")
    .run(run.id, id, run.kind, run.status, run.output, run.startedAt, run.sourceHash);
  updateRequirementVerification(id, run.sourceHash, run.kind, "running", `Verification ${run.kind} started (${run.id}).`);
  const job: VerificationJob = { child: undefined, stopped: false };
  running.set(id, job);

  const append = (value: string) => {
    run.output = (run.output + value).slice(-MAX_OUTPUT);
    sqlite.prepare("UPDATE verification_runs SET output=? WHERE id=?").run(run.output, run.id);
  };
  void (async () => {
    let exitCode = 0;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; job.stopped = true; killChild(job.child); stopOwnedRuntime(id, job); }, TIMEOUT);
    const execute = (command: string, args: string[]) => new Promise<number>((resolve) => {
      // No shell and no inherited secrets, NODE_OPTIONS, NODE_PATH or package hooks.
      const child = spawn(command, args, {
        cwd: projectDir(id), shell: false, detached: process.platform !== "win32",
        windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP },
      });
      job.child = child;
      child.stdout?.on("data", (chunk: Buffer) => append(chunk.toString()));
      child.stderr?.on("data", (chunk: Buffer) => append(chunk.toString()));
      child.once("error", (error) => { append(`\nCould not launch ${command}: ${error.message}\n`); resolve(1); });
      child.once("close", (code) => { killChild(child); resolve(code ?? 1); });
      if (job.stopped) killChild(child);
    });
    try {
      if (input.kind === "startup") {
        const started = await startRuntime(id, { approvedExecution: !!input.approvedExecution });
        job.runtimeId = started.id;
        let previousOutput = "";
        while (true) {
          if (job.stopped) { stopOwnedRuntime(id, job); break; }
          const current = getRuntimeState(id).latest;
          if (!current || current.id !== started.id) { exitCode = 1; append("\nRuntime was replaced. No startup pass was recorded."); break; }
          if (current.output !== previousOutput) {
            append(current.output.startsWith(previousOutput) ? current.output.slice(previousOutput.length) : "\n" + current.output);
            previousOutput = current.output;
          }
          if (current.status !== "starting") {
            exitCode = current.status === "running" ? 0 : 1;
            if (current.status === "running") append("\nStartup-only verification passed: an actual HTTP listener is running. It has NOT exited, and application features have not been tested.\n");
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      for (const command of commands) {
        if (job.stopped) break;
        append(`\n${command.label}\n`);
        const code = await execute(command.command, command.args);
        if (code !== 0) exitCode = code;
      }
      if (exitCode === 0 && ((input.kind === "python-tests" && /Ran 0 tests/.test(run.output)) ||
        (input.kind === "node-tests" && /(?:#|ℹ)\s*tests\s+0(?:\s|$)/.test(run.output)))) {
        exitCode = 1;
        append("\nNo actual tests ran. Add tests before recording a passing test result.\n");
      }
      // A passing result only describes exactly the sources that were checked.
      if (!job.stopped && fingerprint(id) !== run.sourceHash) {
        exitCode = 1;
        append("\nSource files changed during verification. Run again against the current files.\n");
      }
      run.status = timedOut ? "failed" : job.stopped ? "cancelled" : exitCode === 0 ? "passed" : "failed";
      if (timedOut) append("\nVerification exceeded the 60-second limit and was stopped.\n");
    } catch (error) {
      run.status = "failed";
      exitCode = 1;
      append(`\nVerification failed: ${error instanceof Error ? error.message : "Unknown execution error"}\n`);
    } finally {
      clearTimeout(timeout);
      killChild(job.child);
      if (run.status !== "passed") stopOwnedRuntime(id, job);
      run.exitCode = job.stopped || (input.kind === "startup" && run.status === "passed") ? null : exitCode;
      run.finishedAt = new Date().toISOString();
      sqlite.prepare("UPDATE verification_runs SET status=?,exitCode=?,finishedAt=? WHERE id=?")
        .run(run.status, run.exitCode, run.finishedAt, run.id);
      updateRequirementVerification(id, run.sourceHash, run.kind, run.status, `${run.kind} verification ${run.status}; exit code ${run.exitCode ?? "not reported"}. ${run.output.slice(-600)}`);
      if (running.get(id) === job) running.delete(id);
      activity(id, `${input.kind} verification ${run.status}`);
    }
  })();
  return run;
}
