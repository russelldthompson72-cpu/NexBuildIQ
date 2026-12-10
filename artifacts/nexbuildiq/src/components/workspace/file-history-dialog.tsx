import { useEffect, useMemo, useState } from "react";
import { diffLines } from "diff";
import { History, Loader2, RotateCcw } from "lucide-react";
import { getFileVersionContent, listFileVersions, useRestoreFileVersion } from "@workspace/api-client-react";
import type { FileVersion } from "@workspace/api-client-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { ago, errMsg } from "@/lib/format";

const MAX_DIFF_CHARS = 150_000;
const MAX_DIFF_LINES = 5_000;

export function FileHistoryDialog({
  open, onOpenChange, projectId, path, currentContent, onRestored,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  path: string;
  currentContent: string;
  onRestored: () => void;
}) {
  const [versions, setVersions] = useState<FileVersion[]>([]);
  const [selected, setSelected] = useState<string>();
  const [content, setContent] = useState<string>();
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [loadingContent, setLoadingContent] = useState(false);
  const [problem, setProblem] = useState("");
  const [confirmRestore, setConfirmRestore] = useState(false);
  const { toast } = useToast();
  const restore = useRestoreFileVersion();
  const selectedVersion = versions.find((version) => version.checkpointId === selected);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setLoadingVersions(true);
    setVersions([]);
    setSelected(undefined);
    setContent(undefined);
    setProblem("");
    listFileVersions(projectId, { path }).then((result) => {
      if (!current) return;
      setVersions(result);
      setSelected(result[0]?.checkpointId);
    }).catch((error) => {
      if (current) setProblem(errMsg(error));
    }).finally(() => {
      if (current) setLoadingVersions(false);
    });
    return () => { current = false; };
  }, [open, projectId, path]);

  useEffect(() => {
    if (!open || !selected) return;
    let current = true;
    setLoadingContent(true);
    setContent(undefined);
    getFileVersionContent(projectId, { path, checkpointId: selected }).then((result) => {
      if (current) setContent(result.content);
    }).catch((error) => {
      if (current) setProblem(errMsg(error));
    }).finally(() => {
      if (current) setLoadingContent(false);
    });
    return () => { current = false; };
  }, [open, projectId, path, selected]);

  const diff = useMemo(() => {
    if (content === undefined || content.length + currentContent.length > MAX_DIFF_CHARS) return null;
    if (content.split("\n").length + currentContent.split("\n").length > MAX_DIFF_LINES) return null;
    return diffLines(content, currentContent);
  }, [content, currentContent]);

  const applyRestore = () => {
    if (!selected || !selectedVersion) return;
    restore.mutate({ id: projectId, data: { checkpointId: selected, path } }, {
      onSuccess: (result) => {
        toast({ title: "File restored", description: result.message });
        setConfirmRestore(false);
        onRestored();
        onOpenChange(false);
      },
      onError: (error) => toast({ title: "Could not restore file", description: errMsg(error), variant: "destructive" }),
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><History className="h-4 w-4 text-primary" />File history</DialogTitle>
            <DialogDescription>Compare saved checkpoints with the current editor contents, or restore one version. A safety checkpoint is created before restoring.</DialogDescription>
          </DialogHeader>
          <div className="grid min-h-[360px] grid-cols-1 gap-3 sm:grid-cols-[220px_minmax(0,1fr)]">
            <div className="min-h-0 rounded-md border">
              <div className="border-b px-3 py-2 text-xs font-mono truncate" title={path}>{path}</div>
              <div className="max-h-48 overflow-y-auto sm:max-h-[340px]">
                {loadingVersions && <p className="p-3 text-xs text-muted-foreground">Loading saved versions…</p>}
                {!loadingVersions && versions.length === 0 && !problem && (
                  <p className="p-3 text-xs text-muted-foreground">No saved checkpoints contain this file yet.</p>
                )}
                {versions.map((version) => (
                  <button key={version.checkpointId} type="button" onClick={() => setSelected(version.checkpointId)}
                    className={`block w-full border-b px-3 py-2.5 text-left transition-colors ${selected === version.checkpointId ? "bg-primary/10" : "hover:bg-muted/50"}`}
                    data-testid={`file-history-version-${version.checkpointId}`}>
                    <span className="block truncate text-xs font-medium">{version.name}</span>
                    <span className="mt-1 block text-[10px] text-muted-foreground">{ago(version.createdAt)}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="min-h-0 overflow-hidden rounded-md border">
              <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium">{selectedVersion?.name ?? "Select a saved version"}</div>
                  <div className="text-[10px] text-muted-foreground">− saved version · + current editor</div>
                </div>
                <Button size="sm" variant="outline" disabled={!selected || loadingContent || restore.isPending || content === currentContent}
                  onClick={() => setConfirmRestore(true)} data-testid="button-restore-file-version">
                  {restore.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                  Restore
                </Button>
              </div>
              {problem && <p className="m-3 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">{problem}</p>}
              {loadingContent && <p className="p-3 text-xs text-muted-foreground">Loading saved file…</p>}
              {diff && (
                <pre className="max-h-[300px] overflow-auto p-2 font-mono text-[10px] leading-5 sm:max-h-[340px]">
                  {diff.map((part, index) => (
                    <span key={index} className={part.added ? "bg-emerald-500/10 text-emerald-300" : part.removed ? "bg-red-500/10 text-red-300" : "text-muted-foreground"}>
                      {part.value.split("\n").map((line, lineIndex, lines) => (
                        <span key={lineIndex} className="block whitespace-pre">
                          {part.added ? "+" : part.removed ? "−" : " "}{line}{lineIndex < lines.length - 1 ? "\n" : ""}
                        </span>
                      ))}
                    </span>
                  ))}
                </pre>
              )}
              {content !== undefined && !diff && (
                <p className="p-3 text-xs text-muted-foreground">This file is too large for an inline diff. Restore is still available.</p>
              )}
            </div>
          </div>
          <DialogFooter><Button variant="ghost" onClick={() => onOpenChange(false)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirmRestore} onOpenChange={setConfirmRestore}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore this file version?</AlertDialogTitle>
            <AlertDialogDescription>
              {path} will be replaced with the selected checkpoint contents. Your current project files will be checkpointed first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={restore.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={restore.isPending} onClick={applyRestore} data-testid="button-confirm-restore-file">
              {restore.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Restore file
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
