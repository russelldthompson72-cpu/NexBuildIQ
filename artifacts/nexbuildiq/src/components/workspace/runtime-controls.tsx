import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  type RuntimeState, useStartProjectRuntime, useStopProjectRuntime, useRepairProjectRuntime,
  getGetProjectRuntimeQueryKey, getListMessagesQueryKey, getListFilesQueryKey, getListCheckpointsQueryKey,
} from "@workspace/api-client-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { errMsg } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { DependencyControls } from "./dependency-controls";

export function RuntimeControls({ projectId, state, browserErrors }: { projectId: string; state?: RuntimeState; browserErrors: string[] }) {
  const start = useStartProjectRuntime(), stop = useStopProjectRuntime(), repair = useRepairProjectRuntime();
  const client = useQueryClient();
  const { toast } = useToast();
  const [confirm, setConfirm] = useState(false);
  const [entry, setEntry] = useState("");
  const [minutes, setMinutes] = useState(15);
  const [memory, setMemory] = useState(1024);
  const [error, setError] = useState("");
  const run = state?.latest;
  const active = run?.status === "running" || run?.status === "starting";
  const refresh = () => client.invalidateQueries({ queryKey: getGetProjectRuntimeQueryKey(projectId) });
  return <div className="border-b px-3 py-2 text-[11px] space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-medium">Application runtime</span>
      <span className={run?.status === "failed" ? "text-destructive" : "text-muted-foreground"}>{run?.status ?? "not started"}</span>
      <Button size="sm" variant="outline" className="ml-auto h-6 text-[10px]" disabled={!state?.executionEnabled || start.isPending || stop.isPending || run?.status === "starting"}
        onClick={() => { setError(""); setConfirm(true); }}>{active ? "Restart" : "Start application"}</Button>
      <Button size="sm" variant="outline" className="h-6 text-[10px]" disabled={!active || stop.isPending} title="Terminates this project's process tree; persist application data first"
        onClick={() => stop.mutate({ id: projectId }, { onSuccess: refresh, onError: (error) => setError(errMsg(error)) })}>Stop</Button>
      {(run?.status === "failed" || (active && browserErrors.length > 0)) && <Button size="sm" variant="outline" className="h-6 text-[10px]" disabled={repair.isPending}
        onClick={() => run && repair.mutate({ id: projectId, data: { runId: run.id, browserErrors: browserErrors.slice(-20).map((error) => error.slice(0, 4000)) } }, {
          onSuccess: () => {
            [getListMessagesQueryKey(projectId), getListFilesQueryKey(projectId), getListCheckpointsQueryKey(projectId)].forEach((queryKey) => client.invalidateQueries({ queryKey }));
            toast({ title: "Repair response saved", description: "Review it in Agent. Apply any pending proposal, then restart and verify the application." }); void refresh();
          }, onError: (error) => setError(errMsg(error)),
        })}>{repair.isPending ? "Requesting repair…" : "Ask AI to repair"}</Button>}
    </div>
    {!state?.executionEnabled && <p className="text-muted-foreground">Live process execution is local-only. Hosted static previews still work; no untrusted server code is executed here.</p>}
    <DependencyControls projectId={projectId} runtimeActive={active} />
    {run?.previewUrl && run.status === "running" && <a href={run.previewUrl} target="_blank" rel="noreferrer" className="block truncate font-mono text-primary underline">{run.previewUrl} · open application</a>}
    <details><summary className="cursor-pointer text-muted-foreground">Runtime options</summary>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="col-span-2">Entry override (optional)
          <input aria-label="Runtime entry file" className="mt-1 w-full rounded border bg-background px-2 py-1 font-mono" value={entry} maxLength={240} onChange={(event) => setEntry(event.target.value)} placeholder="Auto-detect, or server.js / app.py" />
        </label>
        <label>Minutes<input aria-label="Runtime duration" type="number" min={1} max={120} value={minutes} onChange={(event) => setMinutes(Number(event.target.value))} className="ml-1 w-14 rounded border bg-background px-1" /></label>
        <label>Node heap MB<input aria-label="Runtime Node heap cap" type="number" min={128} max={4096} step={128} value={memory} onChange={(event) => setMemory(Number(event.target.value))} className="ml-1 w-16 rounded border bg-background px-1" /></label>
        <p className="col-span-2 text-muted-foreground">Up to three simultaneous app processes. Each requires its own explicit launch approval.</p>
      </div>
      <p className="mt-2 text-muted-foreground">Servers must listen on PORT. Vite/Next use installed project dependencies. Plain Python servers must use PORT too. The Node heap cap is not an OS-level memory sandbox.</p>
    </details>
    {run && <details open={run.status === "failed"}><summary className="cursor-pointer text-muted-foreground">Actual process output · {run.framework}{run.exitCode !== null ? ` · exit ${run.exitCode}` : ""}</summary>
      <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px]" aria-label="Application process output">{run.output}</pre>
    </details>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <AlertDialog open={confirm} onOpenChange={setConfirm}><AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>{active ? "Restart" : "Start"} this application locally?</AlertDialogTitle>
        <AlertDialogDescription>This executes trusted project code and configuration as your computer user, not in a security sandbox. It may read or write local files and make network requests. No platform secrets are passed to the child. Servers are bound to loopback, limited in duration, and checkpointed first. Restart/Stop terminates the owned process tree: save application data first. No dependencies or paid services are installed automatically.</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={async () => {
        try {
          if (active) await stop.mutateAsync({ id: projectId });
          await start.mutateAsync({ id: projectId, data: { approvedExecution: true, entry: entry.trim() || undefined, maxMinutes: minutes, memoryMb: memory } });
          await refresh();
        } catch (error) { setError(errMsg(error)); }
      }}>Approve and {active ? "restart" : "start"}</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
  </div>;
}
