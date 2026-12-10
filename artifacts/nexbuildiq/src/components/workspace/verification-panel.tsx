import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCheck, Loader2, Square, Wrench } from "lucide-react";
import {
  useListVerificationRuns, getListVerificationRunsQueryKey, useStartVerification,
  useCancelVerification, useRequestVerificationRepair, getListMessagesQueryKey,
  getListFilesQueryKey, getListCheckpointsQueryKey, getGetPreviewQueryKey,
  useCancelAgent,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { errMsg } from "@/lib/format";
import { isSyntaxCheck, verificationLabels, type VerificationKind } from "@/lib/verification-options";

export function VerificationPanel({ projectId }: { projectId: string }) {
  const client = useQueryClient();
  const runs = useListVerificationRuns(projectId, { query: { refetchInterval: 2000 } });
  const start = useStartVerification();
  const cancel = useCancelVerification();
  const repair = useRequestVerificationRepair();
  const stopRepair = useCancelAgent();
  const [confirmTests, setConfirmTests] = useState<VerificationKind | null>(null);
  const [extraKind, setExtraKind] = useState<VerificationKind>("python-syntax");
  const [error, setError] = useState("");
  const [repairMessage, setRepairMessage] = useState("");
  const busy = !!runs.data?.runs.some((run) => run.status === "running");
  const refresh = () => client.invalidateQueries({ queryKey: getListVerificationRunsQueryKey(projectId) });
  const launch = (kind: VerificationKind) => {
    setError("");
    start.mutate({ id: projectId, data: { kind, approvedExecution: !isSyntaxCheck(kind) } }, {
      onSuccess: () => { setConfirmTests(null); void refresh(); },
      onError: (error) => setError(errMsg(error)),
    });
  };
  return (
    <section className="mb-4 rounded-md border bg-background/40 p-3" data-testid="verification-panel">
      <div className="flex items-center gap-2 text-xs font-medium"><CheckCheck className="h-4 w-4 text-primary" />Verification</div>
      <p className="mt-1 text-[10px] text-muted-foreground">Saved results from actual processes. Syntax checks are not application tests.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy || start.isPending || repair.isPending} onClick={() => launch("syntax")} data-testid="button-check-syntax">
          {start.isPending && <Loader2 className="h-3 w-3 animate-spin" />}Check JS syntax
        </Button>
        <Button size="sm" variant="outline" disabled={busy || start.isPending || repair.isPending || !runs.data?.localExecutionEnabled}
          title={runs.data?.localExecutionEnabled ? "Run approved node:test files" : "Available in the local installation only"}
          onClick={() => setConfirmTests("node-tests")} data-testid="button-run-node-tests">Run Node tests</Button>
        {busy && <Button size="sm" variant="destructive" disabled={cancel.isPending} onClick={() => cancel.mutate({ id: projectId }, {
          onSuccess: () => void refresh(), onError: (error) => setError(errMsg(error)),
        })}><Square className="h-3 w-3" />Stop</Button>}
        {repair.isPending && <Button size="sm" variant="destructive" disabled={stopRepair.isPending}
          onClick={() => stopRepair.mutate({ id: projectId }, { onError: (error) => setError(errMsg(error)) })}>
          <Square className="h-3 w-3" />Stop repair
        </Button>}
      </div>
      <div className="mt-2 flex gap-2">
        <select aria-label="Additional verification" value={extraKind} onChange={(event) => setExtraKind(event.target.value as VerificationKind)} className="min-w-0 flex-1 rounded border bg-background px-2 text-xs">
          {Object.entries(verificationLabels).filter(([kind]) => kind !== "syntax" && kind !== "node-tests").map(([kind, label]) => <option key={kind} value={kind}
            disabled={!isSyntaxCheck(kind as VerificationKind) && !runs.data?.localExecutionEnabled}>{label}{!isSyntaxCheck(kind as VerificationKind) && !runs.data?.localExecutionEnabled ? " · local only" : ""}</option>)}
        </select>
        <Button size="sm" variant="outline" disabled={busy || start.isPending || repair.isPending || (!isSyntaxCheck(extraKind) && !runs.data?.localExecutionEnabled)}
          onClick={() => isSyntaxCheck(extraKind) ? launch(extraKind) : setConfirmTests(extraKind)}>Run check</Button>
      </div>
      {!runs.data?.localExecutionEnabled && <p className="mt-2 text-[10px] text-muted-foreground">Executing project code is disabled in hosted preview. Start the local installation to run node:test files.</p>}
      {(error || runs.isError) && <p className="mt-2 text-xs text-destructive" role="alert">{error || errMsg(runs.error)}</p>}
      {repairMessage && <p className="mt-2 text-xs text-primary" role="status">{repairMessage}</p>}
      {runs.isLoading && <p className="mt-2 text-xs text-muted-foreground">Loading verification history…</p>}
      <div className="mt-3 space-y-2">
        {runs.data?.runs.slice(0, 5).map((run) => (
          <details key={run.id} open={run.status === "running" || run.id === runs.data?.runs[0]?.id} className="rounded border p-2" data-testid={`verification-run-${run.id}`}>
            <summary className="cursor-pointer text-[11px]">
              {verificationLabels[run.kind]} · <strong className={run.status === "passed" ? "text-emerald-500" : run.status === "failed" ? "text-destructive" : "text-muted-foreground"}>{run.status}</strong>
              <span className="ml-1 text-[9px] text-muted-foreground">{new Date(run.startedAt).toLocaleString()}</span>
            </summary>
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px]" data-testid="verification-output">{run.output}</pre>
            <p className="mt-1 text-[9px] text-muted-foreground">Snapshot {run.sourceHash.slice(0, 10)} · {run.exitCode === null ? "No exit code yet" : `Exit ${run.exitCode}`}</p>
            {run.status === "failed" && <Button size="sm" variant="outline" className="mt-2" disabled={repair.isPending || busy || run.repairAttempts >= 2}
              onClick={() => {
                setError(""); setRepairMessage("");
                repair.mutate({ id: projectId, data: { runId: run.id } }, {
                  onSuccess: (message) => {
                    setRepairMessage(message.applied ? "Repair saved under your permission profile. Run verification again." : "Repair proposal ready in Agent. Review it, then run verification again.");
                    [getListMessagesQueryKey(projectId), getListFilesQueryKey(projectId), getListCheckpointsQueryKey(projectId), getGetPreviewQueryKey(projectId)]
                      .forEach((queryKey) => client.invalidateQueries({ queryKey }));
                    void refresh();
                  },
                  onError: (error) => { setError(errMsg(error)); void refresh(); },
                });
              }} data-testid="button-request-repair">
              {repair.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wrench className="h-3 w-3" />}
              Ask AI to repair · {run.repairAttempts}/2 used
            </Button>}
          </details>
        ))}
      </div>
      <AlertDialog open={confirmTests !== null} onOpenChange={(open) => !open && setConfirmTests(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Execute {confirmTests ? verificationLabels[confirmTests] : "project code"} locally?</AlertDialogTitle>
            <AlertDialogDescription>
              This executes project code on the computer running NexBuildIQ. It is not a sandbox: tests can access that computer’s files and network.
              Only run code you trust. The runner does not inherit app secrets, limits captured output, and stops after 60 seconds.
              This approval applies to this run only. Build/test checks may invoke your configured package scripts. No dependencies, browsers or services are installed automatically.
              {confirmTests === "startup" && " Startup verification leaves its actual application process running locally for up to 15 minutes after an HTTP listener responds. Stop it in Preview. A startup pass is not proof of feature correctness."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={start.isPending} onClick={(event) => { event.preventDefault(); if (confirmTests) launch(confirmTests); }} data-testid="button-approve-node-tests">Approve this test run</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
