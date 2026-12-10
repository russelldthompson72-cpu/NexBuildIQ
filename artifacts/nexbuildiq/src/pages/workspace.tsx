import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Panel, PanelGroup, PanelResizeHandle, type ImperativePanelHandle } from "react-resizable-panels";
import {
  ArrowLeft, Star, Download, GitBranch, PanelLeft, PanelRight, PanelBottom, Save, X, Bot, MonitorPlay, History, BookText, Circle, Loader2, FileCode2, TerminalSquare, FolderTree, Database, MousePointer2, ListTodo, Columns2,
} from "lucide-react";
import {
  useGetProject, getGetProjectQueryKey, useListFiles, getListFilesQueryKey, useSaveFile, useDeleteFile, useGetSettings, getGetSettingsQueryKey,
  getGetPreviewQueryKey, getListProjectsQueryKey, getGetDashboardQueryKey, getListCheckpointsQueryKey, useUpdateProject,
  useExportProjectGitBundle, formatEditorSource,
} from "@workspace/api-client-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Logo } from "@/components/app-shell";
import { ProjectActionsMenu } from "@/components/project-card";
import { CodeEditor } from "@/components/workspace/code-editor";
import { FileHistoryDialog } from "@/components/workspace/file-history-dialog";
import { VisualEditorPanel } from "@/components/workspace/visual-editor-panel";
import { ProjectTasksPanel } from "@/components/workspace/project-tasks-panel";
import { FileExplorer } from "@/components/workspace/file-explorer";
import { Terminal } from "@/components/workspace/terminal";
import { AgentPanel } from "@/components/workspace/agent-panel";
import { PreviewPanel, CheckpointsPanel, MemoryPanel } from "@/components/workspace/side-panels";
import { DatabasePanel } from "@/components/workspace/database-panel";
import { formatJson, isJsonFile } from "@/lib/editor-utils";
import { useToast } from "@/hooks/use-toast";
import { apiBase, errMsg } from "@/lib/format";
import { cn } from "@/lib/utils";
import { safeDownloadName, saveBlobAsFile } from "@/lib/download";

type RightTab = "agent" | "preview" | "visual" | "tasks" | "checkpoints" | "memory" | "database";
type MobileView = "files" | "editor" | "agent" | "preview" | "visual" | "tasks" | "terminal" | "database";

function useIsMobile() {
  const [m, setM] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  useEffect(() => { const q = window.matchMedia("(max-width: 767px)"); const h = () => setM(q.matches); q.addEventListener("change", h); return () => q.removeEventListener("change", h); }, []);
  return m;
}

function IconBtn({ label, onClick, active, children, testId }: { label: string; onClick: () => void; active?: boolean; children: React.ReactNode; testId: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button data-testid={testId} onClick={onClick} aria-label={label} className={cn("p-1.5 rounded-md transition-colors", active ? "text-primary bg-primary/10" : "text-muted-foreground hover:text-foreground hover:bg-muted")}>{children}</button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

const Handle = ({ dir }: { dir: "h" | "v" }) => (
  <PanelResizeHandle className={cn("relative bg-border transition-colors data-[resize-handle-state=hover]:bg-primary/60 data-[resize-handle-state=drag]:bg-primary", dir === "h" ? "w-px" : "h-px")}>
    <div className={cn("absolute", dir === "h" ? "inset-y-0 -left-1.5 -right-1.5" : "inset-x-0 -top-1.5 -bottom-1.5")} />
  </PanelResizeHandle>
);

export default function Workspace() {
  const params = useParams<{ id: string }>();
  const id = params.id ?? "";
  const qc = useQueryClient();
  const { toast } = useToast();
  const mobile = useIsMobile();

  const project = useGetProject(id, { query: { enabled: !!id, queryKey: getGetProjectQueryKey(id) } });
  const filesQ = useListFiles(id, { query: { enabled: !!id, queryKey: getListFilesQueryKey(id) } });
  const settings = useGetSettings({ query: { queryKey: getGetSettingsQueryKey() } });
  const saveFile = useSaveFile();
  const deleteFile = useDeleteFile();
  const update = useUpdateProject();
  const gitBundle = useExportProjectGitBundle();

  const files = useMemo(() => filesQ.data ?? [], [filesQ.data]);
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState<string | undefined>();
  const [splitPath, setSplitPath] = useState<string | undefined>();
  const [buffers, setBuffers] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [right, setRight] = useState<RightTab>("agent");
  const [mview, setMview] = useState<MobileView>("editor");
  const [toDelete, setToDelete] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [formattingPath, setFormattingPath] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState({ left: false, right: false, bottom: false });
  const forceResync = useRef(false);
  const leftRef = useRef<ImperativePanelHandle>(null);
  const rightRef = useRef<ImperativePanelHandle>(null);
  const bottomRef = useRef<ImperativePanelHandle>(null);

  const dirty = useMemo(() => new Set(Object.keys(buffers).filter((p) => buffers[p] !== saved[p])), [buffers, saved]);
  const bufRef = useRef(buffers); bufRef.current = buffers;
  const savedRef = useRef(saved); savedRef.current = saved;

  // Open first file once loaded
  const initFor = useRef<string | null>(null);
  useEffect(() => {
    if (!filesQ.data || initFor.current === id) return;
    initFor.current = id;
    const first = filesQ.data.find((f) => /index\.html$|main\.|app\.|readme/i.test(f.path)) ?? filesQ.data[0];
    setBuffers({}); setSaved({}); setTabs([]); setActive(undefined); setSplitPath(undefined);
    if (first) { setTabs([first.path]); setActive(first.path); setBuffers({ [first.path]: first.content }); setSaved({ [first.path]: first.content }); }
  }, [filesQ.data, id]);

  // Sync clean buffers with server data (never clobber unsaved edits unless forced by restore/apply)
  useEffect(() => {
    if (!filesQ.data || initFor.current !== id) return;
    const map = new Map(filesQ.data.map((f) => [f.path, f.content]));
    const force = forceResync.current; forceResync.current = false;
    setBuffers((b) => {
      const n: Record<string, string> = {};
      for (const p of Object.keys(b)) {
        if (!map.has(p)) continue;
        const clean = b[p] === savedRef.current[p];
        n[p] = clean || force ? map.get(p)! : b[p];
      }
      return n;
    });
    setSaved((s) => { const n: Record<string, string> = {}; for (const p of Object.keys(s)) if (map.has(p)) n[p] = map.get(p)!; return n; });
    setTabs((t) => t.filter((p) => map.has(p)));
    setSplitPath((p) => p && map.has(p) ? p : undefined);
  }, [filesQ.data, id]);

  useEffect(() => { if (active && !tabs.includes(active)) setActive(tabs[tabs.length - 1]); }, [tabs, active]);

  const open = (p: string) => {
    const f = files.find((x) => x.path === p);
    if (!f) return;
    setTabs((t) => (t.includes(p) ? t : [...t, p]));
    setBuffers((b) => (p in b ? b : { ...b, [p]: f.content }));
    setSaved((s) => (p in s ? s : { ...s, [p]: f.content }));
    setActive(p);
    if (mobile) setMview("editor");
  };

  const close = (p: string) => {
    if (bufRef.current[p] !== savedRef.current[p] && !confirm(`Discard unsaved changes to ${p}?`)) return;
    setTabs((t) => t.filter((x) => x !== p));
    setSplitPath((current) => current === p ? undefined : current);
    setBuffers((b) => { const n = { ...b }; delete n[p]; return n; });
    setSaved((s) => { const n = { ...s }; delete n[p]; return n; });
  };

  const saveFn = useRef(saveFile.mutate); saveFn.current = saveFile.mutate;
  const savingPaths = useRef(new Set<string>());
  const doSave = useCallback((p: string) => {
    const content = bufRef.current[p];
    if (content === undefined || savingPaths.current.has(p)) return;
    savingPaths.current.add(p);
    setSaving((s) => new Set(s).add(p));
    saveFn.current({ id, data: { path: p, content } }, {
      onSuccess: () => {
        setSaved((s) => ({ ...s, [p]: content }));
        qc.invalidateQueries({ queryKey: getListFilesQueryKey(id) });
        qc.invalidateQueries({ queryKey: getGetPreviewQueryKey(id) });
        qc.invalidateQueries({ queryKey: getGetProjectQueryKey(id) });
        qc.invalidateQueries({ queryKey: getListProjectsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        qc.invalidateQueries({ queryKey: getListCheckpointsQueryKey(id) });
      },
      onError: (e) => toast({ title: `Could not save ${p}`, description: `${errMsg(e)}. Your edits are still in the editor.`, variant: "destructive" }),
      onSettled: () => { savingPaths.current.delete(p); setSaving((s) => { const n = new Set(s); n.delete(p); return n; }); },
    });
  }, [id, qc, toast]);

  // Auto-save
  const autoSave = !!settings.data?.autoSave;
  const timer = useRef<number | undefined>(undefined);
  const dirtyTabs = useMemo(() => tabs.filter((path) => dirty.has(path)), [tabs, dirty]);
  useEffect(() => {
    if (!autoSave || !dirtyTabs.length) return;
    window.clearTimeout(timer.current);
    const paths = [...dirtyTabs];
    timer.current = window.setTimeout(() => paths.forEach(doSave), 1200);
    return () => window.clearTimeout(timer.current);
  }, [dirtyTabs, autoSave, doSave]);

  const saveAll = () => dirty.forEach((p) => doSave(p));

  const formatActiveFile = async () => {
    if (!active) return;
    const targetPath = active;
    const original = bufRef.current[targetPath] ?? "";
    const json = isJsonFile(targetPath);
    if (!json && !/\.(?:[cm]?[jt]sx?)$/i.test(targetPath)) return;
    setFormattingPath(targetPath);
    try {
      const formatted = json
        ? { content: formatJson(original) }
        : await formatEditorSource(id, { path: targetPath, content: original });
      if (bufRef.current[targetPath] !== original) {
        toast({ title: "Formatting cancelled", description: "The file changed while formatting. Run Format again on the current contents." });
        return;
      }
      setBuffers((current) => ({ ...current, [targetPath]: formatted.content }));
    } catch (error) {
      toast({
        title: "Could not format file",
        description: errMsg(error),
        variant: "destructive",
      });
    } finally {
      setFormattingPath(null);
    }
  };

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty.size) { e.preventDefault(); } };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const createFile = (p: string) => {
    if (files.some((f) => f.path === p)) { open(p); return; }
    saveFile.mutate({ id, data: { path: p, content: "" } }, {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListFilesQueryKey(id) });
        qc.invalidateQueries({ queryKey: getGetProjectQueryKey(id) });
        qc.invalidateQueries({ queryKey: getListProjectsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        qc.invalidateQueries({ queryKey: getListCheckpointsQueryKey(id) });
        setTabs((t) => [...t, p]); setBuffers((b) => ({ ...b, [p]: "" })); setSaved((s) => ({ ...s, [p]: "" })); setActive(p);
      },
      onError: (e) => toast({ title: "Could not create file", description: errMsg(e), variant: "destructive" }),
    });
  };

  const doDelete = () => {
    if (!toDelete) return;
    const p = toDelete;
    deleteFile.mutate({ id, data: { path: p } }, {
      onSuccess: () => {
        [getListFilesQueryKey(id), getGetPreviewQueryKey(id), getGetProjectQueryKey(id), getListProjectsQueryKey()].forEach((k) => qc.invalidateQueries({ queryKey: k }));
        toast({ title: "File deleted", description: p });
      },
      onError: (e) => toast({ title: "Delete failed", description: errMsg(e), variant: "destructive" }),
    });
  };

  const resync = (discardUnsaved = true) => {
    forceResync.current = discardUnsaved;
    [getListFilesQueryKey(id), getGetPreviewQueryKey(id), getGetProjectQueryKey(id), getListCheckpointsQueryKey(id)]
      .forEach((queryKey) => qc.invalidateQueries({ queryKey }));
  };

  const toggle = (k: "left" | "right" | "bottom") => {
    const ref = k === "left" ? leftRef : k === "right" ? rightRef : bottomRef;
    const p = ref.current; if (!p) return;
    p.isCollapsed() ? p.expand() : p.collapse();
  };

  if (project.isLoading) return (
    <div className="h-[100dvh] flex flex-col"><div className="h-12 border-b" /><div className="flex-1 flex gap-px"><Skeleton className="w-60 rounded-none" /><Skeleton className="flex-1 rounded-none opacity-50" /><Skeleton className="w-96 rounded-none" /></div></div>
  );
  if (project.isError || !project.data) return (
    <div className="h-[100dvh] grid place-items-center text-center p-6">
      <div><p className="text-lg font-medium">Project not found</p><p className="text-sm text-muted-foreground mt-1">It may have been deleted.</p><Button asChild className="mt-4" variant="outline"><Link href="/"><ArrowLeft className="h-4 w-4" />Back to projects</Link></Button></div>
    </div>
  );

  const p = project.data;
  const previewable = p.framework.toLowerCase().match(/html|vanilla|static/);

  const editor = (
    <div className="h-full flex flex-col min-w-0">
      <div className="flex items-stretch h-9 border-b bg-sidebar/40 overflow-x-auto scroll-thin">
        {tabs.map((t) => (
          <div key={t} className={cn("group relative flex items-center gap-1.5 pl-3 pr-1.5 text-xs border-r cursor-pointer transition-colors shrink-0", active === t ? "bg-background text-foreground" : "text-muted-foreground hover:text-foreground")} onClick={() => setActive(t)} data-testid={`tab-${t}`}>
            {active === t && <span className="absolute inset-x-0 top-0 h-px bg-primary" />}
            <span className="font-mono">{t.split("/").pop()}</span>
            <button onClick={(e) => { e.stopPropagation(); close(t); }} className="p-0.5 rounded hover:bg-muted" aria-label={`Close ${t}`} data-testid={`button-close-tab-${t}`}>
              {dirty.has(t) ? <Circle className="h-2.5 w-2.5 fill-violet text-violet group-hover:hidden" /> : null}
              <X className={cn("h-3 w-3", dirty.has(t) && "hidden group-hover:block")} />
            </button>
          </div>
        ))}
        <div className="ml-auto flex items-center gap-2 px-2 shrink-0">
          {active && saving.has(active) && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
          {autoSave && <span className="text-[10px] font-mono text-muted-foreground">autosave</span>}
          <button data-testid="button-toggle-split-editor" disabled={mobile || (!splitPath && tabs.length < 2)}
            aria-label={splitPath ? "Close split editor" : "Open split editor"} aria-pressed={!!splitPath}
            title={mobile ? "Split view is available on wider screens" : tabs.length < 2 && !splitPath ? "Open two files to split the editor" : "Toggle split editor"}
            onClick={() => setSplitPath((current) => current ? undefined : tabs.find((tab) => tab !== active) ?? active)}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground transition enabled:hover:bg-muted enabled:hover:text-foreground disabled:opacity-35">
            <Columns2 className="h-3 w-3" /><span className="hidden xl:inline">{splitPath ? "Unsplit" : "Split"}</span>
          </button>
          {splitPath && (
            <select aria-label="File in split editor" data-testid="select-split-editor-file" value={splitPath}
              onChange={(event) => setSplitPath(event.target.value)}
              className="h-6 max-w-32 rounded border bg-background px-1 text-[10px] font-mono">
              {tabs.map((tab) => <option key={tab} value={tab}>{tab}</option>)}
            </select>
          )}
          {active && (isJsonFile(active) || /\.(?:[cm]?[jt]sx?)$/i.test(active)) && (
            <button data-testid={isJsonFile(active) ? "button-format-json" : "button-format-code"} disabled={!!formattingPath}
              onClick={() => void formatActiveFile()}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-40">
              <FileCode2 className="h-3 w-3" />{formattingPath === active ? "Formatting…" : isJsonFile(active) ? "Format JSON" : "Format code"}
            </button>
          )}
          {active && <button data-testid="button-file-history" disabled={dirty.has(active)} onClick={() => setHistoryOpen(true)}
            title={dirty.has(active) ? "Save this file before opening history" : "Compare or restore saved versions"}
            className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-md text-muted-foreground enabled:hover:text-foreground enabled:hover:bg-muted disabled:opacity-40">
            <History className="h-3 w-3" />History
          </button>}
          {active && <button data-testid="button-save-file" disabled={!dirty.has(active)} onClick={() => doSave(active)} className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-md text-muted-foreground enabled:hover:text-foreground enabled:hover:bg-muted disabled:opacity-40"><Save className="h-3 w-3" />Save</button>}
        </div>
      </div>
      <div className="flex-1 min-h-0">
        {active && buffers[active] !== undefined ? (
          <div className={cn("h-full min-h-0", splitPath && !mobile && "flex")} data-testid="editor-workspace">
            <div className={cn("h-full min-h-0 min-w-0", splitPath && !mobile ? "w-1/2 border-r" : "w-full")}>
              <CodeEditor projectId={id} path={active} value={buffers[active]} onChange={(v) => setBuffers((b) => ({ ...b, [active]: v }))} onSave={() => doSave(active)} />
            </div>
            {splitPath && !mobile && buffers[splitPath] !== undefined && (
              <div className="h-full min-h-0 min-w-0 w-1/2" data-testid="editor-split-pane">
                <CodeEditor projectId={id} path={splitPath} value={buffers[splitPath]}
                  onChange={(v) => setBuffers((b) => ({ ...b, [splitPath]: v }))} onSave={() => doSave(splitPath)} />
              </div>
            )}
          </div>
        ) : filesQ.isLoading ? <div className="p-4 space-y-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-4" style={{ width: `${40 + i * 10}%` }} />)}</div>
          : (
            <div className="h-full grid place-items-center text-center">
              <div><FileCode2 className="h-8 w-8 mx-auto text-muted-foreground/60" /><p className="mt-2 text-sm text-muted-foreground">Open a file from the explorer</p><p className="text-[11px] font-mono text-muted-foreground/60 mt-1">Ctrl+S saves · Tab indents</p></div>
            </div>
          )}
      </div>
      {active && <div className="h-6 border-t px-3 flex items-center gap-4 text-[10.5px] font-mono text-muted-foreground bg-sidebar/40">
        <span>{active}</span><span>{files.find((f) => f.path === active)?.language}</span><span className="ml-auto">{(buffers[active] ?? "").split("\n").length} lines</span>
        <span className={dirty.has(active) ? "text-violet" : "text-ok"}>{dirty.has(active) ? "modified" : "saved"}</span>
      </div>}
    </div>
  );

  const explorer = <FileExplorer files={files} active={active} dirty={dirty} onOpen={open} onCreate={createFile} onDelete={setToDelete} />;
  const terminal = (
    <div className="h-full flex flex-col">
      <div className="h-8 border-b flex items-center gap-2 px-3 text-[10px] font-mono uppercase tracking-[0.16em] text-muted-foreground bg-sidebar"><TerminalSquare className="h-3.5 w-3.5" />Terminal <span className="normal-case tracking-normal text-muted-foreground/70">restricted built-ins</span></div>
      <div className="flex-1 min-h-0"><Terminal projectId={id} /></div>
    </div>
  );
  const RT: { id: RightTab; label: string; icon: typeof Bot }[] = [
    { id: "agent", label: "Agent", icon: Bot }, { id: "preview", label: "Preview", icon: MonitorPlay },
    { id: "visual", label: "Visual", icon: MousePointer2 }, { id: "tasks", label: "Tasks", icon: ListTodo },
    { id: "checkpoints", label: "Checkpoints", icon: History }, { id: "memory", label: "Memory", icon: BookText },
    { id: "database", label: "Database", icon: Database },
  ];
  const inspector = (
    <div className="h-full flex flex-col bg-card/40">
      <div className="flex h-9 border-b">
        {RT.map((t) => (
          <button key={t.id} aria-label={t.label} title={t.label} data-testid={`tab-right-${t.id}`} onClick={() => setRight(t.id)} className={cn("relative flex-1 min-w-0 flex items-center justify-center gap-1.5 text-xs transition-colors", right === t.id ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
            <t.icon className={cn("h-3.5 w-3.5 shrink-0", right === t.id && (t.id === "agent" ? "text-violet" : "text-primary"))} /><span className="hidden 2xl:inline">{t.label}</span>
            {right === t.id && <span className="absolute bottom-0 inset-x-3 h-0.5 rounded-full bg-primary" />}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0">
        {right === "agent" && <AgentPanel projectId={id} onFilesChanged={() => resync(false)} />}
        {right === "preview" && <PreviewPanel projectId={id} framework={p.framework} />}
        {right === "visual" && <VisualEditorPanel projectId={id} onOpenSource={open} />}
        {right === "tasks" && <ProjectTasksPanel projectId={id} />}
        {right === "checkpoints" && <CheckpointsPanel projectId={id} onRestored={resync} />}
        {right === "memory" && <MemoryPanel projectId={id} />}
        {right === "database" && <DatabasePanel projectId={id} />}
      </div>
    </div>
  );

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden">
      <header className="h-12 shrink-0 border-b flex items-center gap-2 px-2 md:px-3 bg-sidebar">
        <Link href="/" data-testid="link-back" className="flex items-center gap-2 p-1 rounded-md hover:bg-muted transition-colors"><Logo className="h-6 w-6" /></Link>
        <span className="text-muted-foreground/40">/</span>
        <span className="h-2 w-2 rounded-full shrink-0" style={{ background: p.color }} />
        <span className="font-medium text-sm truncate max-w-[40vw]" data-testid="text-project-title">{p.name}</span>
        <span className="hidden sm:inline text-[11px] font-mono text-muted-foreground border rounded px-1.5 py-0.5">{p.framework}</span>
        {!previewable && <span className="hidden lg:inline text-[11px] text-warn border border-warn/30 rounded px-1.5 py-0.5">edit + export only, no host runtime</span>}
        {p.archived && <span className="text-[11px] text-muted-foreground border rounded px-1.5 py-0.5">archived</span>}
        <button data-testid="button-star-project" onClick={() => update.mutate({ id, data: { starred: !p.starred } }, { onSuccess: () => { qc.invalidateQueries({ queryKey: getGetProjectQueryKey(id) }); qc.invalidateQueries({ queryKey: getListProjectsQueryKey() }); qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() }); } })}
          className={cn("p-1.5 rounded-md hover:bg-muted active:scale-90 transition", p.starred ? "text-warn" : "text-muted-foreground")} aria-label="Star"><Star className={cn("h-4 w-4", p.starred && "fill-current")} /></button>
        <div className="ml-auto flex items-center gap-1">
          {dirty.size > 0 && <Button size="sm" variant="outline" className="h-7 text-xs" onClick={saveAll} data-testid="button-save-all"><Save className="h-3 w-3" />Save {dirty.size}</Button>}
          {!mobile && <>
            <IconBtn testId="button-toggle-left" label="Toggle explorer" active={!collapsed.left} onClick={() => toggle("left")}><PanelLeft className="h-4 w-4" /></IconBtn>
            <IconBtn testId="button-toggle-bottom" label="Toggle terminal" active={!collapsed.bottom} onClick={() => toggle("bottom")}><PanelBottom className="h-4 w-4" /></IconBtn>
            <IconBtn testId="button-toggle-right" label="Toggle inspector" active={!collapsed.right} onClick={() => toggle("right")}><PanelRight className="h-4 w-4" /></IconBtn>
          </>}
          <Tooltip><TooltipTrigger asChild><a href={`${apiBase}/api/projects/${id}/export`} download data-testid="link-export-project" className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted"><Download className="h-4 w-4" /></a></TooltipTrigger><TooltipContent>Export ZIP</TooltipContent></Tooltip>
          <Tooltip><TooltipTrigger asChild><button type="button" disabled={gitBundle.isPending} data-testid="button-export-git-bundle"
            onClick={() => {
              if (!window.confirm("A Git bundle preserves all branches and commit history. Review it for credentials or other secrets committed in the past before sharing it. Continue?")) return;
              gitBundle.mutate({ id }, {
                onSuccess: (blob) => {
                  saveBlobAsFile(blob, safeDownloadName(p.name, ".bundle"));
                  toast({ title: "Git bundle downloaded", description: "History and branches are included. Check the bundle for previously committed secrets before sharing." });
                },
                onError: (error) => toast({ title: "Git export failed", description: errMsg(error), variant: "destructive" }),
              });
            }}
            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-50"><GitBranch className="h-4 w-4" /></button></TooltipTrigger><TooltipContent>Export Git bundle</TooltipContent></Tooltip>
          <ProjectActionsMenu project={p} />
        </div>
      </header>

      {mobile ? (
        <>
          <div className="flex-1 min-h-0">
            {mview === "files" && explorer}
            {mview === "editor" && editor}
            {mview === "agent" && <AgentPanel projectId={id} onFilesChanged={() => resync(false)} />}
            {mview === "preview" && <PreviewPanel projectId={id} framework={p.framework} />}
            {mview === "visual" && <VisualEditorPanel projectId={id} onOpenSource={(path) => { open(path); setMview("editor"); }} />}
            {mview === "tasks" && <ProjectTasksPanel projectId={id} />}
            {mview === "terminal" && terminal}
            {mview === "database" && <DatabasePanel projectId={id} />}
          </div>
          <nav className="h-14 border-t grid grid-cols-8 bg-sidebar">
            {([["files", FolderTree], ["editor", FileCode2], ["agent", Bot], ["preview", MonitorPlay], ["visual", MousePointer2], ["tasks", ListTodo], ["terminal", TerminalSquare], ["database", Database]] as const).map(([v, I]) => (
              <button key={v} onClick={() => setMview(v)} data-testid={`button-mview-${v}`} className={cn("flex flex-col items-center justify-center gap-0.5 text-[10px] capitalize", mview === v ? "text-primary" : "text-muted-foreground")}><I className="h-4 w-4" />{v}</button>
            ))}
          </nav>
        </>
      ) : (
        <PanelGroup direction="horizontal" autoSaveId="nbiq-h" className="flex-1 min-h-0">
          <Panel ref={leftRef} defaultSize={17} minSize={12} maxSize={35} collapsible collapsedSize={0} onCollapse={() => setCollapsed((c) => ({ ...c, left: true }))} onExpand={() => setCollapsed((c) => ({ ...c, left: false }))}>{explorer}</Panel>
          <Handle dir="h" />
          <Panel defaultSize={50} minSize={25}>
            <PanelGroup direction="vertical" autoSaveId="nbiq-v">
              <Panel defaultSize={70} minSize={25}>{editor}</Panel>
              <Handle dir="v" />
              <Panel ref={bottomRef} defaultSize={30} minSize={10} collapsible collapsedSize={0} onCollapse={() => setCollapsed((c) => ({ ...c, bottom: true }))} onExpand={() => setCollapsed((c) => ({ ...c, bottom: false }))}>{terminal}</Panel>
            </PanelGroup>
          </Panel>
          <Handle dir="h" />
          <Panel ref={rightRef} defaultSize={33} minSize={20} maxSize={55} collapsible collapsedSize={0} onCollapse={() => setCollapsed((c) => ({ ...c, right: true }))} onExpand={() => setCollapsed((c) => ({ ...c, right: false }))}>{inspector}</Panel>
        </PanelGroup>
      )}

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete {toDelete}?</AlertDialogTitle><AlertDialogDescription>The file is removed from the project. Restore a checkpoint to recover it.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={doDelete} data-testid="button-confirm-delete-file">Delete file</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {active && <FileHistoryDialog open={historyOpen} onOpenChange={setHistoryOpen} projectId={id}
        path={active} currentContent={buffers[active] ?? ""} onRestored={resync} />}
    </div>
  );
}
