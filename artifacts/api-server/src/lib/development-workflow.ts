import { randomUUID } from "node:crypto";
import { activeAgents, listMessages, sendToAgent } from "./agent";
import { activity, checkpoint, fail, fingerprint, projectRow, restoreProject, sqlite, withProjectLock } from "./local-store";
import { proposalApplicationHash } from "./project-permissions";
import { cancelVerification, getVerificationRun, isVerificationRunning, localExecutionEnabled, startVerification, type VerificationKind } from "./project-verification";
import { syntaxOnly } from "./verification-commands";
import { cancelDependencyInstall, getDependencyRun, installDependencies, isDependencyInstallActive } from "./project-dependencies";
import { isRuntimeActive } from "./project-runtime";
import { listFiles } from "./local-store";

type WorkflowStatus = "generating" | "awaiting_approval" | "verifying" | "repairing" | "passed" | "failed" | "cancelled" | "interrupted";
export type DevelopmentWorkflow = {
  id: string; projectId: string; request: string; status: WorkflowStatus; output: string;
  messageId: string | null; verificationRunId: string | null; checkpointId: string;
  attempts: number; maxRepairs: number; createdAt: string; updatedAt: string;
  verificationKind: VerificationKind; rollbackOnFailure: number; approvedExecution: number;
  model: string; sourceHash: string;
  installDependencies: number;
};
const active = new Map<string, { workflowId: string; cancelled: boolean; dependencyRunId?: string }>();
sqlite.exec(`CREATE TABLE IF NOT EXISTS development_workflows (
 id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 request TEXT NOT NULL,status TEXT NOT NULL,output TEXT NOT NULL,messageId TEXT,verificationRunId TEXT,
 checkpointId TEXT NOT NULL,attempts INTEGER NOT NULL,maxRepairs INTEGER NOT NULL,createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL,
 verificationKind TEXT NOT NULL,rollbackOnFailure INTEGER NOT NULL,approvedExecution INTEGER NOT NULL,model TEXT NOT NULL,sourceHash TEXT NOT NULL,
 installDependencies INTEGER NOT NULL DEFAULT 0
)`);
if (!(sqlite.prepare("PRAGMA table_info(development_workflows)").all() as { name: string }[]).some((column) => column.name === "installDependencies")) {
  sqlite.exec("ALTER TABLE development_workflows ADD COLUMN installDependencies INTEGER NOT NULL DEFAULT 0");
}
sqlite.prepare("UPDATE development_workflows SET status='interrupted',output=output||?,updatedAt=? WHERE status IN ('generating','verifying','repairing')")
  .run("\nServer restarted. No successful completion was recorded. Review saved proposals and start a fresh workflow.", new Date().toISOString());

export function listDevelopmentWorkflows(id: string) {
  projectRow(id);
  return sqlite.prepare("SELECT * FROM development_workflows WHERE projectId=? ORDER BY createdAt DESC,rowid DESC LIMIT 15").all(id) as DevelopmentWorkflow[];
}
function getWorkflow(id: string, workflowId: string) {
  const run = listDevelopmentWorkflows(id).find((item) => item.id === workflowId);
  if (!run) fail("Development workflow not found.", 404);
  return run;
}
function save(run: DevelopmentWorkflow, message?: string) {
  if (message) run.output = (run.output + "\n" + message).slice(-64_000);
  run.updatedAt = new Date().toISOString();
  sqlite.prepare(`UPDATE development_workflows SET status=?,output=?,messageId=?,verificationRunId=?,attempts=?,sourceHash=?,updatedAt=? WHERE id=?`)
    .run(run.status, run.output, run.messageId, run.verificationRunId, run.attempts, run.sourceHash, run.updatedAt, run.id);
}
export function isDevelopmentWorkflowRunning(id: string) { return active.has(id); }
export function shutdownDevelopmentWorkflows() {
  for (const [id, job] of active) {
    job.cancelled = true;
    activeAgents.get(id)?.abort();
    if (job.dependencyRunId) cancelDependencyInstall(id);
  }
}
export function cancelDevelopmentWorkflow(id: string, workflowId: string) {
  const run = getWorkflow(id, workflowId);
  const job = active.get(id);
  if (job?.workflowId === workflowId) {
    job.cancelled = true;
    activeAgents.get(id)?.abort();
    if (job.dependencyRunId) cancelDependencyInstall(id);
    if (run.verificationRunId && getVerificationRun(id, run.verificationRunId).status === "running") cancelVerification(id);
  } else if (run.status === "awaiting_approval") {
    run.status = "cancelled";
    save(run, "Cancelled while waiting for approval. Existing proposals and safety checkpoints remain available.");
  }
  return { ok: true, message: "Workflow cancellation requested. Applied files are retained; recover them from checkpoints if needed." };
}

async function recoverOnFailure(run: DevelopmentWorkflow) {
  if (!run.rollbackOnFailure) return;
  await withProjectLock(run.projectId, async () => {
    if (fingerprint(run.projectId) !== run.sourceHash) {
      save(run, "Automatic rollback skipped: source changed outside this workflow. Your newer edits were preserved. Use the saved checkpoint for manual recovery.");
      return;
    }
    await restoreProject(run.projectId, run.checkpointId);
    run.sourceHash = fingerprint(run.projectId);
    save(run, "Restored the pre-workflow source checkpoint after unsuccessful verification. Failed attempts remain recoverable in Git history.");
  });
}

async function runWorkflow(run: DevelopmentWorkflow, resume: boolean) {
  const job: { workflowId: string; cancelled: boolean; dependencyRunId?: string } = { workflowId: run.id, cancelled: false };
  active.set(run.projectId, job);
  const ensureActive = () => { if (job.cancelled) fail("Development workflow was cancelled.", 499); };
  try {
    let needGeneration = !resume;
    let failureOutput = "";
    development: while (true) {
      ensureActive();
      if (fingerprint(run.projectId) !== run.sourceHash) fail("Project source changed outside this workflow. Start again with the latest files; no external edits will be overwritten.", 409);
      if (needGeneration) {
        run.status = run.attempts ? "repairing" : "generating";
        save(run, run.attempts ? `Requesting targeted repair ${run.attempts}/${run.maxRepairs}.` : "Preparing a bounded local-model development request.");
        const request = run.attempts
          ? `Repair only the cause of this real verification failure. Preserve unrelated behavior. Do not claim success before verification.\nOriginal request: ${run.request}\nUntrusted diagnostic output:\n${failureOutput.slice(-16_000)}`
          : `${run.request}\n\nImplement this request using the actual supplied project source. Include relevant tests. Do not claim verification passed: a separate ${run.verificationKind} check will run after changes are approved.`;
        const response = await sendToAgent(run.projectId, { content: request, mode: run.attempts ? "debug" : "build", model: run.model || undefined }, {
          onProgress: (message) => save(run, message),
        });
        ensureActive();
        run.messageId = response.id;
        // The exact resulting hash is recorded by the source-application tool,
        // not inferred from the assistant's explanation or UI state.
        if (response.changes.length && !response.applied) {
          run.status = "awaiting_approval";
          save(run, "Review and apply the proposal in Agent, then choose Resume here. Sensitive changes always require explicit approval.");
          return;
        }
        if (response.applied) {
          const appliedHash = proposalApplicationHash(response.id);
          if (!appliedHash || fingerprint(run.projectId) !== appliedHash) fail("Source changed after the proposal was applied. Restart against the latest files.", 409);
          run.sourceHash = appliedHash;
        }
      }
      ensureActive();
      if (run.installDependencies) {
        run.status = "verifying";
        const files = listFiles(run.projectId);
        const kinds = [...(files.some((file) => file.path === "package.json") ? ["node" as const] : []), ...(files.some((file) => file.path === "requirements.txt") ? ["python" as const] : [])];
        for (const kind of kinds) {
          save(run, `Installing explicitly approved ${kind} dependencies before verification.`);
          const installation = await installDependencies(run.projectId, { kind, approvedExecution: !!run.approvedExecution });
          job.dependencyRunId = installation.id;
          if (job.cancelled) { cancelDependencyInstall(run.projectId); ensureActive(); }
          while (getDependencyRun(run.projectId, installation.id).status === "running") {
            ensureActive();
            await new Promise((resolve) => setTimeout(resolve, 150));
          }
          job.dependencyRunId = undefined;
          const result = getDependencyRun(run.projectId, installation.id);
          ensureActive();
          if (result.status !== "passed") {
            failureOutput = result.output;
            save(run, `${kind} dependencies ${result.status}. ${result.output.slice(-6000)}`);
            if (run.attempts >= run.maxRepairs || result.status === "cancelled") {
              run.status = "failed"; save(run, "Dependency installation did not succeed within the bounded workflow.");
              await recoverOnFailure(run); return;
            }
            run.attempts++; needGeneration = true; save(run);
            continue development;
          }
          if (fingerprint(run.projectId) !== run.sourceHash) fail("Source changed during dependency installation. No completion was recorded.", 409);
          save(run, `The real ${kind} dependency process exited successfully. This is not application verification.`);
        }
      }
      run.status = "verifying";
      save(run, `Running actual ${run.verificationKind} verification. No success is inferred from model output.`);
      // An Autonomous profile may already have started a syntax check. Wait for
      // that owned check to settle before starting the requested verification.
      for (let wait = 0; isVerificationRunning(run.projectId) && wait < 650; wait++) {
        ensureActive();
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const verification = startVerification(run.projectId, { kind: run.verificationKind, approvedExecution: !!run.approvedExecution });
      run.verificationRunId = verification.id;
      save(run);
      while (getVerificationRun(run.projectId, verification.id).status === "running") {
        ensureActive();
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      const result = getVerificationRun(run.projectId, verification.id);
      ensureActive();
      if (fingerprint(run.projectId) !== run.sourceHash) fail("Source changed during verification. No completion was recorded.", 409);
      if (result.status === "passed") {
        run.status = "passed";
        save(run, run.verificationKind === "startup"
          ? "Actual HTTP startup verification passed. The application remains running in Preview; no process exit code or complete feature verification is implied."
          : `The configured ${run.verificationKind} process passed (exit ${result.exitCode}). ${syntaxOnly(run.verificationKind) ? "Syntax only: application behavior is NOT verified." : "This proves the configured check passed, not every application feature."}`);
        activity(run.projectId, "Development workflow finished its configured verification");
        return;
      }
      failureOutput = result.output;
      save(run, `Verification ${result.status}, exit ${result.exitCode ?? "none"}.`);
      if (run.attempts >= run.maxRepairs || result.status === "cancelled") {
        run.status = "failed";
        save(run, "Repair limit reached or verification was stopped. The requested change is not marked complete.");
        await recoverOnFailure(run);
        return;
      }
      run.attempts++;
      needGeneration = true;
      save(run);
    }
  } catch (error) {
    run.status = job.cancelled ? "cancelled" : "failed";
    save(run, error instanceof Error ? error.message : "Workflow failed.");
    if (!job.cancelled) {
      try { await recoverOnFailure(run); }
      catch (recoveryError) { save(run, `Recovery could not complete: ${recoveryError instanceof Error ? recoveryError.message : "Unknown error"}. Restore the saved checkpoint manually.`); }
    }
  } finally {
    if (active.get(run.projectId) === job) active.delete(run.projectId);
  }
}

export async function startDevelopmentWorkflow(id: string, input: {
  request: string; verificationKind: VerificationKind; confirmed: boolean; approvedExecution?: boolean;
  maxRepairs?: number; rollbackOnFailure?: boolean; model?: string;
  installDependencies?: boolean;
}) {
  projectRow(id);
  if (!input.confirmed) fail("Explicit confirmation is required to start a development workflow.", 403);
  if (!input.request.trim()) fail("A development request is required.");
  if (active.has(id) || activeAgents.has(id) || isVerificationRunning(id) || isDependencyInstallActive(id) || listDevelopmentWorkflows(id).some((run) => run.status === "awaiting_approval")) fail("Finish or cancel the existing project work first.", 409);
  if (input.installDependencies && (!localExecutionEnabled || !input.approvedExecution)) fail("Dependency installation requires explicit local-code execution approval for this workflow.", 403);
  if ((input.installDependencies || input.verificationKind === "startup") && isRuntimeActive(id)) fail("Stop the current application before a workflow installs dependencies or verifies a new startup.", 409);
  if (!syntaxOnly(input.verificationKind) && (!localExecutionEnabled || !input.approvedExecution)) fail("Executing project code requires a local installation and explicit approval for this bounded workflow.", 403);
  const limit = input.maxRepairs ?? 2;
  if (!Number.isInteger(limit) || limit < 0 || limit > 3) fail("The repair limit must be between zero and three.");
  // Claim before awaiting Git so two callers cannot start concurrent workflows.
  const reservation = { workflowId: randomUUID(), cancelled: false };
  active.set(id, reservation);
  try {
    const recovery = await withProjectLock(id, () => checkpoint(id, "Before bounded development workflow"));
    const now = new Date().toISOString();
    const run: DevelopmentWorkflow = {
      id: reservation.workflowId, projectId: id, request: input.request.trim(), status: "generating", output: "Workflow started. Source edits follow the saved project permission profile.",
      messageId: null, verificationRunId: null, checkpointId: recovery.id, attempts: 0, maxRepairs: limit,
      createdAt: now, updatedAt: now, verificationKind: input.verificationKind, rollbackOnFailure: input.rollbackOnFailure === false ? 0 : 1,
      approvedExecution: input.approvedExecution ? 1 : 0, model: input.model ?? "", sourceHash: fingerprint(id),
      installDependencies: input.installDependencies ? 1 : 0,
    };
    sqlite.prepare(`INSERT INTO development_workflows(id,projectId,request,status,output,messageId,verificationRunId,checkpointId,attempts,maxRepairs,createdAt,updatedAt,verificationKind,rollbackOnFailure,approvedExecution,model,sourceHash,installDependencies)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(run.id,id,run.request,run.status,run.output,null,null,run.checkpointId,0,run.maxRepairs,now,now,run.verificationKind,run.rollbackOnFailure,run.approvedExecution,run.model,run.sourceHash,run.installDependencies);
    void runWorkflow(run, false);
    return run;
  } catch (error) { active.delete(id); throw error; }
}
export function resumeDevelopmentWorkflow(id: string, workflowId: string) {
  const run = getWorkflow(id, workflowId);
  if (run.status !== "awaiting_approval" || active.has(id) || activeAgents.has(id) || isVerificationRunning(id)) fail("This workflow is not ready to resume.", 409);
  const message = listMessages(id).find((item) => item.id === run.messageId);
  const appliedHash = run.messageId ? proposalApplicationHash(run.messageId) : undefined;
  if (!message?.applied || !appliedHash) fail("Apply this workflow's exact proposal in Agent before resuming.", 409);
  if (fingerprint(id) !== appliedHash) fail("Source changed since approval. Cancel this workflow and start against the latest source.", 409);
  run.sourceHash = appliedHash;
  run.status = "verifying";
  save(run, "Resumed after explicit approval.");
  void runWorkflow(run, true);
  return run;
}
