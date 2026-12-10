import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useListDependencyInstalls, useInstallProjectDependencies, useCancelDependencyInstall, getListDependencyInstallsQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { errMsg } from "@/lib/format";

export function DependencyControls({ projectId, runtimeActive }: { projectId: string; runtimeActive: boolean }) {
  const query = useListDependencyInstalls(projectId, { query: { refetchInterval: 1500 } });
  const install = useInstallProjectDependencies(), cancel = useCancelDependencyInstall();
  const client = useQueryClient();
  const [kind, setKind] = useState<"node" | "python">("node");
  const [confirm, setConfirm] = useState(false), [error, setError] = useState("");
  const latest = query.data?.runs[0], running = latest?.status === "running";
  const refresh = () => client.invalidateQueries({ queryKey: getListDependencyInstallsQueryKey(projectId) });
  return <details className="space-y-2">
    <summary className="cursor-pointer text-muted-foreground">Approved dependency installation{latest ? ` · ${latest.kind} ${latest.status}` : ""}</summary>
    {query.isError && <p role="alert" className="text-destructive">{errMsg(query.error)}</p>}
    <p className="mt-2 text-muted-foreground">Local public-registry downloads only. Review the manifest first. Stop the runtime before installing. No billing or paid APIs are configured.</p>
    <div className="flex flex-wrap gap-2">
      <select aria-label="Project dependency manager" value={kind} onChange={(event) => setKind(event.target.value as "node" | "python")} className="min-w-0 rounded border bg-background text-[10px]">
        <option value="node">npm · package.json</option><option value="python">pip · requirements.txt</option>
      </select>
      <Button size="sm" variant="outline" className="h-6 text-[10px]" disabled={!query.data?.executionEnabled || running || runtimeActive || install.isPending} onClick={() => { setError(""); setConfirm(true); }}>Install dependencies</Button>
      {running && <Button size="sm" variant="outline" className="h-6 text-[10px]" disabled={cancel.isPending} onClick={() => cancel.mutate({ id: projectId }, { onSuccess: refresh, onError: (error) => setError(errMsg(error)) })}>Cancel installation</Button>}
    </div>
    {latest && <pre aria-label="Dependency operation output" className="max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px]">{latest.output}{latest.exitCode !== null ? `\nExit ${latest.exitCode}` : ""}</pre>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <AlertDialog open={confirm} onOpenChange={setConfirm}><AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>Install these project dependencies?</AlertDialogTitle>
        <AlertDialogDescription>Review {kind === "node" ? "package.json" : "requirements.txt"} in the editor before approving. Packages are downloaded from the public {kind === "node" ? "npm" : "PyPI"} registry. This writes project package/cache files. Package build code can run as your computer user; this is not a sandbox. npm lifecycle scripts are disabled; Python build backends may execute code. Installation is limited to three minutes and requires no paid API, account token or subscription. Cancellation may leave partial packages.</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => install.mutate({ id: projectId, data: { kind, approvedExecution: true } }, { onSuccess: refresh, onError: (error) => setError(errMsg(error)) })}>Approve installation</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
  </details>;
}
