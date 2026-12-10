import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useListDevelopmentWorkflows, useStartDevelopmentWorkflow, useResumeDevelopmentWorkflow, useCancelDevelopmentWorkflow,
  getListDevelopmentWorkflowsQueryKey, getListFilesQueryKey, getListMessagesQueryKey, getListCheckpointsQueryKey,
  getGetPreviewQueryKey, getListProjectTasksQueryKey, useListVerificationRuns,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { errMsg } from "@/lib/format";
import { isSyntaxCheck, verificationLabels, type VerificationKind } from "@/lib/verification-options";

export function DevelopmentWorkflowPanel({ projectId }: { projectId: string }) {
  const client = useQueryClient();
  const query = useListDevelopmentWorkflows(projectId, { query: { refetchInterval: 2000 } });
  const verification = useListVerificationRuns(projectId);
  const [installDependencies, setInstallDependencies] = useState(false);
  const start = useStartDevelopmentWorkflow();
  const resume = useResumeDevelopmentWorkflow();
  const cancel = useCancelDevelopmentWorkflow();
  const [request, setRequest] = useState("");
  const [kind, setKind] = useState<VerificationKind>("syntax");
  const [limit, setLimit] = useState(2);
  const [rollback, setRollback] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const stamp = useRef("");
  const latest = query.data?.[0];
  useEffect(() => {
    const next = latest ? `${projectId}:${latest.id}:${latest.updatedAt}` : "";
    if (next && next !== stamp.current) {
      stamp.current = next;
      [getListFilesQueryKey(projectId), getListMessagesQueryKey(projectId), getListCheckpointsQueryKey(projectId),
        getGetPreviewQueryKey(projectId), getListProjectTasksQueryKey(projectId)].forEach((queryKey) => client.invalidateQueries({ queryKey }));
    }
  }, [latest?.updatedAt, latest?.id, projectId, client]);
  const refresh = () => client.invalidateQueries({ queryKey: getListDevelopmentWorkflowsQueryKey(projectId) });
  const busy = query.data?.some((run) => ["generating", "repairing", "verifying", "awaiting_approval"].includes(run.status)) ?? false;
  return <section className="mb-4 rounded-md border p-3" data-testid="development-workflow-panel">
    <h3 className="text-xs font-medium">Bounded development workflow</h3>
    <p className="mt-1 text-[10px] text-muted-foreground">Generate → approve as required → verify → repair within the limit. A passing check is not proof of all requested functionality.</p>
    <textarea aria-label="Development workflow request" value={request} onChange={(event) => setRequest(event.target.value)} maxLength={16000} rows={3}
      placeholder="Describe the change and the relevant tests." className="mt-2 w-full resize-y rounded border bg-background p-2 text-xs" />
    <div className="flex flex-wrap gap-2">
      <select aria-label="Workflow verification" value={kind} onChange={(event) => setKind(event.target.value as VerificationKind)} className="h-8 min-w-0 flex-1 rounded border bg-background px-1 text-xs">
        {Object.entries(verificationLabels).map(([value, label]) => <option key={value} value={value}
          disabled={!isSyntaxCheck(value as VerificationKind) && !verification.data?.localExecutionEnabled}>{label}{!isSyntaxCheck(value as VerificationKind) && !verification.data?.localExecutionEnabled ? " · local only" : ""}</option>)}
      </select>
      <label className="text-[10px]">Repair limit<input aria-label="Repair limit" type="number" min={0} max={3} value={limit}
        onChange={(event) => setLimit(Number(event.target.value))} className="ml-1 w-10 rounded border bg-background p-1 text-xs" /></label>
    </div>
    <label className="my-2 flex items-start gap-1 text-[10px] text-muted-foreground"><input type="checkbox" checked={rollback} onChange={(event) => setRollback(event.target.checked)} />Restore the pre-workflow source if verification still fails. Newer external edits are never automatically reverted.</label>
    <label className="my-2 flex items-start gap-1 text-[10px] text-muted-foreground"><input type="checkbox" checked={installDependencies} disabled={!verification.data?.localExecutionEnabled}
      onChange={(event) => setInstallDependencies(event.target.checked)} />Approve public-registry project dependency installation before checks. Local only; package build code may execute. npm lifecycle scripts remain disabled.</label>
    {kind === "startup" && <p className="mb-2 text-[10px] text-muted-foreground">Startup verification launches the actual server and leaves it running in Preview after its HTTP listener responds. It is not a complete feature test. Use Stop in Preview when finished.</p>}
    <Button size="sm" variant="outline" disabled={busy || start.isPending || !request.trim() || !Number.isInteger(limit) || limit < 0 || limit > 3 || (!isSyntaxCheck(kind) && !verification.data?.localExecutionEnabled)}
      onClick={() => setConfirm(true)}>Start development workflow</Button>
    {(error || query.isError) && <p role="alert" className="mt-2 text-xs text-destructive">{error || errMsg(query.error)}</p>}
    {query.data?.slice(0, 3).map((run) => <details key={run.id} open={run.id === latest?.id} className="mt-2 rounded border p-2">
      <summary className="cursor-pointer text-[11px]"><strong>{run.status.replaceAll("_", " ")}</strong> · {verificationLabels[run.verificationKind]} · repairs {run.attempts}/{run.maxRepairs}{run.installDependencies ? " · approved dependency installation" : ""}</summary>
      <p className="mt-1 whitespace-pre-wrap text-[10px] text-muted-foreground">{run.request}</p>
      <p className="mt-1 text-[9px] text-muted-foreground">Source snapshot {run.sourceHash.slice(0, 10)} · rollback on failure {run.rollbackOnFailure ? "enabled (only if no outside edits)" : "disabled"} · dependency approval {run.installDependencies ? "enabled" : "not requested"}</p>
      <pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap text-[10px]">{run.output}</pre>
      <div className="mt-2 flex gap-2">
        {run.status === "awaiting_approval" && <Button size="sm" variant="outline" disabled={resume.isPending} onClick={() => {
          setError("");
          resume.mutate({ id: projectId, workflowId: run.id }, { onSuccess: () => void refresh(), onError: (error) => setError(errMsg(error)) });
        }}>Resume after approval in Agent</Button>}
        {["generating", "repairing", "verifying", "awaiting_approval"].includes(run.status) && <Button size="sm" variant="destructive" disabled={cancel.isPending}
          onClick={() => cancel.mutate({ id: projectId, workflowId: run.id }, { onSuccess: () => void refresh(), onError: (error) => setError(errMsg(error)) })}>Stop workflow</Button>}
      </div>
    </details>)}
    <AlertDialog open={confirm} onOpenChange={setConfirm}>
      <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Start this bounded workflow?</AlertDialogTitle>
        <AlertDialogDescription>
          A source checkpoint is saved first. Your permission profile controls automatic edits; sensitive proposals still need approval.
          {" "}{isSyntaxCheck(kind) ? "This check only verifies syntax, not functionality." : "This authorizes project code execution for this workflow, including its bounded repair checks. It is not sandboxed: code can access local files and network. Only run trusted projects."}
          {" "}At most {limit} repair attempts will run. No paid AI service, package installation or public publishing is enabled.
            {installDependencies && " This also approves public npm/PyPI dependency downloads for this bounded workflow. npm lifecycle scripts are disabled; Python package build backends may execute. Each installation has a three-minute limit and may leave partial packages if stopped."}
            {kind === "startup" && " Startup verification leaves the actual application running locally for up to 15 minutes after a passing listener check. Stop it in Preview. It does not prove full application behavior."}
          </AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={start.isPending} onClick={(event) => {
            event.preventDefault(); setError("");
            start.mutate({ id: projectId, data: { request, verificationKind: kind, maxRepairs: limit, rollbackOnFailure: rollback, installDependencies, approvedExecution: !isSyntaxCheck(kind) || installDependencies, confirmed: true } }, {
              onSuccess: () => { setConfirm(false); setRequest(""); void refresh(); }, onError: (error) => { setConfirm(false); setError(errMsg(error)); },
            });
          }}>Confirm and start</AlertDialogAction>
        </AlertDialogFooter></AlertDialogContent>
    </AlertDialog>
  </section>;
}
