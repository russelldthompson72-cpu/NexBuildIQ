import { useMemo, useState } from "react";
import { ChevronRight, FileText, Folder, FolderOpen, FilePlus2, Search, Trash2, X } from "lucide-react";
import type { ProjectFile } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";

type Node = { name: string; path: string; children?: Map<string, Node> };

function build(files: ProjectFile[]) {
  const root: Node = { name: "", path: "", children: new Map() };
  for (const f of files) {
    const parts = f.path.split("/");
    let cur = root;
    parts.forEach((p, i) => {
      const path = parts.slice(0, i + 1).join("/");
      if (!cur.children!.has(p)) cur.children!.set(p, i === parts.length - 1 ? { name: p, path } : { name: p, path, children: new Map() });
      cur = cur.children!.get(p)!;
    });
  }
  return root;
}

const sorted = (m: Map<string, Node>) => Array.from(m.values()).sort((a, b) => Number(!!b.children) - Number(!!a.children) || a.name.localeCompare(b.name));

export function FileExplorer({ files, active, dirty, onOpen, onCreate, onDelete }: {
  files: ProjectFile[]; active?: string; dirty: Set<string>;
  onOpen: (p: string, line?: number) => void; onCreate: (p: string) => void; onDelete: (p: string) => void;
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [newPath, setNewPath] = useState("");
  const [q, setQ] = useState("");
  const tree = useMemo(() => build(files), [files]);

  const results = useMemo(() => {
    if (!q.trim()) return null;
    const needle = q.toLowerCase();
    const out: { path: string; line?: number; text?: string }[] = [];
    for (const f of files) {
      if (f.path.toLowerCase().includes(needle)) out.push({ path: f.path });
      f.content.split("\n").forEach((l, i) => { if (out.length < 200 && l.toLowerCase().includes(needle)) out.push({ path: f.path, line: i + 1, text: l.trim().slice(0, 80) }); });
    }
    return out;
  }, [q, files]);

  const render = (n: Node, depth: number): React.ReactNode => {
    if (n.children) {
      const isClosed = closed.has(n.path);
      return (
        <div key={n.path}>
          <button className="w-full flex items-center gap-1 py-1 pr-2 text-[13px] text-muted-foreground hover:text-foreground hover:bg-muted/60 rounded transition-colors" style={{ paddingLeft: depth * 12 + 6 }}
            onClick={() => setClosed((s) => { const x = new Set(s); x.has(n.path) ? x.delete(n.path) : x.add(n.path); return x; })}>
            <ChevronRight className={cn("h-3 w-3 transition-transform", !isClosed && "rotate-90")} />
            {isClosed ? <Folder className="h-3.5 w-3.5 text-primary/70" /> : <FolderOpen className="h-3.5 w-3.5 text-primary/70" />}
            <span className="truncate">{n.name}</span>
          </button>
          {!isClosed && sorted(n.children).map((c) => render(c, depth + 1))}
        </div>
      );
    }
    return (
      <div key={n.path} className={cn("group flex items-center rounded transition-colors", active === n.path ? "bg-primary/12 text-foreground" : "text-foreground/80 hover:bg-muted/60")}>
        <button data-testid={`button-file-${n.path}`} onClick={() => onOpen(n.path)} className="flex-1 min-w-0 flex items-center gap-1.5 py-1 text-[13px] text-left" style={{ paddingLeft: depth * 12 + 22 }}>
          <FileText className={cn("h-3.5 w-3.5 shrink-0", active === n.path ? "text-primary" : "text-muted-foreground")} />
          <span className="truncate">{n.name}</span>
          {dirty.has(n.path) && <span className="h-1.5 w-1.5 rounded-full bg-violet shrink-0" />}
        </button>
        <button data-testid={`button-delete-file-${n.path}`} onClick={() => onDelete(n.path)} className="opacity-0 group-hover:opacity-100 p-1 mr-1 text-muted-foreground hover:text-destructive transition" aria-label="Delete file"><Trash2 className="h-3 w-3" /></button>
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col bg-sidebar/50">
      <div className="flex items-center justify-between px-3 h-9 border-b">
        <span className="text-[10px] font-mono uppercase tracking-[0.16em] text-muted-foreground">Explorer</span>
        <button data-testid="button-new-file" onClick={() => setCreating(true)} className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted" aria-label="New file"><FilePlus2 className="h-3.5 w-3.5" /></button>
      </div>
      <div className="p-2 border-b">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
          <input data-testid="input-file-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files and content"
            className="w-full h-7 rounded-md bg-background border pl-7 pr-6 text-xs outline-none focus:border-primary/60" />
          {q && <button onClick={() => setQ("")} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground"><X className="h-3 w-3" /></button>}
        </div>
      </div>
      {creating && (
        <form className="p-2 border-b" onSubmit={(e) => { e.preventDefault(); const p = newPath.trim().replace(/^\/+/, ""); if (p) { onCreate(p); setNewPath(""); setCreating(false); } }}>
          <input autoFocus data-testid="input-new-file" value={newPath} onChange={(e) => setNewPath(e.target.value)} onBlur={() => !newPath && setCreating(false)}
            placeholder="src/utils.js" className="w-full h-7 rounded-md bg-background border border-primary/50 px-2 text-xs font-mono outline-none" />
        </form>
      )}
      <div className="flex-1 overflow-y-auto scroll-thin p-1.5">
        {results ? (
          results.length === 0 ? <p className="p-3 text-xs text-muted-foreground">No matches.</p> :
            results.map((r, i) => (
              <button key={i} onClick={() => onOpen(r.path, r.line)} className="w-full text-left rounded px-2 py-1 hover:bg-muted/60" data-testid={`button-search-result-${i}`}>
                <div className="text-xs font-mono truncate">{r.path}{r.line && <span className="text-primary">:{r.line}</span>}</div>
                {r.text && <div className="text-[11px] text-muted-foreground truncate font-mono">{r.text}</div>}
              </button>
            ))
        ) : files.length === 0 ? <p className="p-3 text-xs text-muted-foreground">No files. Create one above.</p>
          : sorted(tree.children!).map((n) => render(n, 0))}
      </div>
    </div>
  );
}
