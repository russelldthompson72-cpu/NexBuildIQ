import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw, MonitorPlay, History, RotateCcw, Plus, Terminal, Save, Loader2, Info } from "lucide-react";
import {
  useGetPreview, getGetPreviewQueryKey, useListCheckpoints, getListCheckpointsQueryKey, useCreateCheckpoint, useRestoreCheckpoint,
  useGetMemory, getGetMemoryQueryKey, useSaveMemory, getListFilesQueryKey, getGetProjectQueryKey, getGetDashboardQueryKey,
  useGetProjectRuntime,
} from "@workspace/api-client-react";
import { RuntimeControls } from "./runtime-controls";
import { Switch } from "@/components/ui/switch";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { ago, errMsg } from "@/lib/format";
import { cn } from "@/lib/utils";

export function PreviewPanel({ projectId, framework }: { projectId: string; framework: string }) {
  const runtime = useGetProjectRuntime(projectId, { query: { refetchInterval: 1000 } });
  const live = runtime.data?.executionEnabled && runtime.data.latest?.status === "running" ? runtime.data.latest.previewUrl : null;
  const [device, setDevice] = useState("100%");
  const { data, isLoading, isError, refetch, isFetching } = useGetPreview(projectId, { query: { queryKey: getGetPreviewQueryKey(projectId) } });
  const [nonce, setNonce] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const [logs, setLogs] = useState<{ level: string; message: string }[]>([]);
  const [showLogs, setShowLogs] = useState(true);
  useEffect(() => {
    const h = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const d = e.data as { type?: string; level?: string; message?: unknown };
      if (!d || d.type !== "nexbuildiq:console") return;
      setLogs((l) => [...l.slice(-199), { level: String(d.level ?? "log").slice(0, 20), message: String(d.message ?? "").slice(0, 4000) }]);
    };
    window.addEventListener("message", h);
    return () => window.removeEventListener("message", h);
  }, []);
  useEffect(() => { setLogs([]); }, [data?.html, nonce, runtime.data?.latest?.id]);
  const errs = logs.filter((l) => l.level === "error").length;
  return (
    <div className="h-full flex flex-col">
      <RuntimeControls projectId={projectId} state={runtime.data} browserErrors={logs.filter((log) => log.level === "error").map((log) => log.message)} />
      {runtime.isError && <p role="alert" className="px-3 py-1 text-xs text-destructive">Runtime status could not be loaded: {errMsg(runtime.error)}</p>}
      <div className="flex items-center gap-2 h-9 px-3 border-b text-xs">
        <span className={cn("h-1.5 w-1.5 rounded-full", data?.supported ? "bg-ok" : "bg-muted-foreground")} />
        <span className="text-muted-foreground font-mono truncate">{live ? "actual local application · separate origin" : data?.supported ? "sandbox · scripts only, no same-origin" : `${framework} · preview unavailable`}</span>
        <select aria-label="Preview device width" value={device} onChange={(event) => setDevice(event.target.value)} className="min-w-0 rounded border bg-background text-[10px]">
          <option value="100%">Desktop</option><option value="768px">Tablet</option><option value="390px">Mobile</option>
        </select>
        <button data-testid="button-refresh-preview" onClick={() => { refetch(); setNonce((n) => n + 1); }} className="ml-auto p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground"><RefreshCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin")} /></button>
      </div>
      <div className="flex-1 min-h-0 bg-muted/30 overflow-auto">
        {live ? <iframe ref={frame} key={`${runtime.data?.latest?.id}:${nonce}`} title="Running application preview" data-testid="iframe-live-runtime"
            sandbox="allow-scripts allow-forms allow-same-origin allow-modals allow-downloads" src={live} style={{ width: device, minWidth: device === "100%" ? undefined : device }} className="mx-auto h-full border-0 bg-white" />
          : isLoading ? <div className="h-full grid place-items-center text-xs text-muted-foreground">Building preview</div>
          : isError ? <div className="h-full grid place-items-center text-xs text-destructive">Preview request failed.</div>
          : data?.supported ? (
            <iframe ref={frame} key={nonce} title="Project preview" data-testid="iframe-preview" sandbox="allow-scripts" srcDoc={data.html} style={{ width: device, minWidth: device === "100%" ? undefined : device }} className="mx-auto h-full bg-white" />
          ) : (
            <div className="h-full grid place-items-center p-6 text-center">
              <div className="max-w-xs">
                <MonitorPlay className="h-8 w-8 mx-auto text-muted-foreground" />
                <p className="mt-3 text-sm font-medium">Start the local application to preview it</p>
                <p className="mt-1 text-xs text-muted-foreground leading-relaxed">{runtime.data?.executionEnabled ? "Use Start application above. Its actual process output and startup status will appear here." : data?.message || "This project type requires the local installation and an approved development server."}</p>
              </div>
            </div>
          )}
      </div>
      {(data?.supported || live) && (
        <div className="border-t bg-sidebar">
          <button data-testid="button-toggle-console" onClick={() => setShowLogs(!showLogs)} className="w-full h-7 px-3 flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.14em] text-muted-foreground hover:text-foreground">
            <Terminal className="h-3 w-3" />Browser console
            <span className="normal-case tracking-normal">{logs.length} entries</span>
            {errs > 0 && <span className="normal-case tracking-normal text-destructive">{errs} errors</span>}
            <span onClick={(e) => { e.stopPropagation(); setLogs([]); }} className="ml-auto normal-case tracking-normal hover:text-foreground">clear</span>
          </button>
          {showLogs && (
            <div className="max-h-40 overflow-y-auto scroll-thin px-3 pb-2 font-mono text-[11.5px] space-y-0.5" data-testid="list-preview-console">
              {logs.length === 0 ? <div className="text-muted-foreground/70">No output from the preview yet.</div> : logs.map((l, i) => (
                <pre key={i} className={cn("whitespace-pre-wrap break-words", l.level === "error" ? "text-destructive" : l.level === "warn" ? "text-warn" : "text-foreground/80")}>{l.message}</pre>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function CheckpointsPanel({ projectId, onRestored }: { projectId: string; onRestored: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading } = useListCheckpoints(projectId, { query: { queryKey: getListCheckpointsQueryKey(projectId) } });
  const create = useCreateCheckpoint();
  const restore = useRestoreCheckpoint();
  const [name, setName] = useState("");
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null);

  const add = () => {
    if (!name.trim()) return;
    create.mutate({ id: projectId, data: { name: name.trim() } }, {
      onSuccess: () => { setName(""); qc.invalidateQueries({ queryKey: getListCheckpointsQueryKey(projectId) }); toast({ title: "Checkpoint saved" }); },
      onError: (e) => toast({ title: "Checkpoint failed", description: errMsg(e), variant: "destructive" }),
    });
  };
  const doRestore = () => {
    if (!target) return;
    restore.mutate({ id: projectId, data: { checkpointId: target.id } }, {
      onSuccess: () => {
        [getListFilesQueryKey(projectId), getGetPreviewQueryKey(projectId), getGetProjectQueryKey(projectId), getListCheckpointsQueryKey(projectId), getGetDashboardQueryKey()]
          .forEach((k) => qc.invalidateQueries({ queryKey: k }));
        onRestored(); toast({ title: "Restored", description: target.name });
      },
      onError: (e) => toast({ title: "Restore failed", description: errMsg(e), variant: "destructive" }),
    });
  };

  return (
    <div className="h-full flex flex-col">
      <form className="p-3 border-b flex gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input data-testid="input-checkpoint-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="Checkpoint name"
          className="flex-1 h-8 rounded-md border bg-background px-2.5 text-xs outline-none focus:border-primary/60" />
        <button data-testid="button-create-checkpoint" disabled={!name.trim() || create.isPending} className="h-8 px-3 rounded-md bg-primary text-primary-foreground text-xs flex items-center gap-1 disabled:opacity-40 active:scale-95 transition">
          {create.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}Save
        </button>
      </form>
      <div className="flex-1 overflow-y-auto scroll-thin p-3">
        {isLoading ? <p className="text-xs text-muted-foreground">Loading</p> : !data?.length ? (
          <div className="text-center py-10"><History className="h-7 w-7 mx-auto text-muted-foreground" /><p className="mt-2 text-xs text-muted-foreground">No checkpoints yet. Save one before big changes.</p></div>
        ) : (
          <ol className="relative border-l ml-1.5 space-y-4">
            {data.map((c) => (
              <li key={c.id} className="pl-4 relative group" data-testid={`row-checkpoint-${c.id}`}>
                <span className="absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-primary bg-background" />
                <div className="text-[13px] font-medium">{c.name}</div>
                <div className="text-[11px] font-mono text-muted-foreground">{c.fileCount} files · {ago(c.createdAt)}</div>
                <button data-testid={`button-restore-checkpoint-${c.id}`} onClick={() => setTarget({ id: c.id, name: c.name })}
                  className="mt-1 text-[11px] text-primary flex items-center gap-1 opacity-70 group-hover:opacity-100 hover:underline"><RotateCcw className="h-3 w-3" />Restore</button>
              </li>
            ))}
          </ol>
        )}
      </div>
      <AlertDialog open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore "{target?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>Current files are replaced with this checkpoint. Unsaved editor changes are discarded. Save a checkpoint first if you may want the current state back.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={doRestore} data-testid="button-confirm-restore">Restore</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function MemoryPanel({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading } = useGetMemory(projectId, { query: { queryKey: getGetMemoryQueryKey(projectId) } });
  const save = useSaveMemory();
  const [text, setText] = useState("");
  const [savedText, setSavedText] = useState("");
  const [enabled, setEnabled] = useState(true);
  const init = useRef<string | null>(null);
  useEffect(() => { if (data && init.current !== projectId) { init.current = projectId; setText(data.content); setSavedText(data.content); setEnabled(data.enabled ?? true); } }, [data, projectId]);
  const savedEnabled = data?.enabled ?? true;
  const dirty = text !== savedText || enabled !== savedEnabled;

  return (
    <div className="h-full flex flex-col">
      <div className="p-3 border-b text-[11px] text-muted-foreground flex items-center gap-2">
        <Info className="h-3.5 w-3.5 shrink-0" />
        <span className="flex-1">{enabled ? "Persistent project notes are included as context; one-time requests stay in the request tracker." : "Persistent notes are saved but excluded; one-time requests remain in the request tracker."}</span>
        <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Include project memory in AI context" data-testid="switch-memory-enabled" />
      </div>
      {isLoading ? <div className="p-3 text-xs text-muted-foreground">Loading</div> : (
        <textarea data-testid="textarea-memory" value={text} maxLength={50000} onChange={(e) => setText(e.target.value)} placeholder="Use semantic HTML. Keep JS dependency-free. Target mobile first."
          className="flex-1 resize-none bg-transparent p-3 text-[13px] font-mono leading-relaxed outline-none scroll-thin" />
      )}
      <div className="border-t p-2 flex items-center justify-between">
        <span className="text-[11px] font-mono text-muted-foreground">{text.length.toLocaleString()} / 50,000</span>
        <button data-testid="button-save-memory" disabled={!dirty || save.isPending}
          onClick={() => save.mutate({ id: projectId, data: { content: text, enabled } }, {
            onSuccess: (m) => { setSavedText(m.content); setEnabled(m.enabled ?? true); qc.setQueryData(getGetMemoryQueryKey(projectId), m); toast({ title: "Memory saved" }); },
            onError: (e) => toast({ title: "Save failed", description: errMsg(e), variant: "destructive" }),
          })}
          className="h-7 px-3 rounded-md bg-primary text-primary-foreground text-xs flex items-center gap-1 disabled:opacity-40 transition">
          {save.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}{dirty ? "Save" : "Saved"}
        </button>
      </div>
    </div>
  );
}
