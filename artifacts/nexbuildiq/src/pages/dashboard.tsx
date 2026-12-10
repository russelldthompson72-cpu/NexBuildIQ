import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Plus, Upload, Search, Star, FolderGit2, RefreshCw, Boxes } from "lucide-react";
import { useGetDashboard, getGetDashboardQueryKey, useListProjects, getListProjectsQueryKey } from "@workspace/api-client-react";
import { PageHeader } from "@/components/app-shell";
import { ProjectCard } from "@/components/project-card";
import { CreateProjectDialog, ImportProjectDialog } from "@/components/project-dialogs";
import { PromptBuilder } from "@/components/prompt-builder";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ago } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function Dashboard() {
  const dash = useGetDashboard({ query: { queryKey: getGetDashboardQueryKey() } });
  const projects = useListProjects({ query: { queryKey: getListProjectsQueryKey() } });
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "starred">("all");

  const list = useMemo(() => (projects.data ?? [])
    .filter((p) => !p.archived)
    .filter((p) => filter === "all" || p.starred)
    .filter((p) => !q || `${p.name} ${p.framework} ${p.description}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(b.starred) - Number(a.starred) || b.updatedAt.localeCompare(a.updatedAt)), [projects.data, q, filter]);

  const d = dash.data;
  const stats = [
    { label: "Active projects", value: d?.activeProjects },
    { label: "Total files", value: d?.totalFiles },
    { label: "Archived", value: d?.archivedProjects },
    { label: "All projects", value: d?.totalProjects },
  ];

  return (
    <div>
      <PageHeader eyebrow="workspace / projects" title={<>Your code. <span className="brand-text">Your machine.</span></>}
        desc="Every project here lives in local storage you control. Edit, checkpoint, export. AI suggestions are proposals until you approve them."
        actions={<>
          <Button variant="outline" onClick={() => setImportOpen(true)} data-testid="button-open-import"><Upload className="h-4 w-4" />Import</Button>
          <Button onClick={() => setCreateOpen(true)} data-testid="button-open-create"><Plus className="h-4 w-4" />New project</Button>
        </>} />

      <PromptBuilder />
      <div className="mx-auto max-w-6xl px-5 md:px-10 pb-8 space-y-10">
        <div className="grid grid-cols-2 md:grid-cols-4 rounded-xl border bg-card divide-x divide-y md:divide-y-0 overflow-hidden">
          {stats.map((s, i) => (
            <div key={s.label} className="p-5 rise" style={{ animationDelay: `${i * 50}ms` }}>
              <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">{s.label}</div>
              {dash.isLoading ? <Skeleton className="h-8 w-14 mt-2" /> : <div className="mt-1.5 text-3xl font-semibold tracking-tight tabular-nums" data-testid={`stat-${i}`}>{s.value ?? "—"}</div>}
            </div>
          ))}
        </div>

        <div className="grid lg:grid-cols-[1fr_300px] gap-8">
          <section>
            <div className="flex flex-wrap items-center gap-3 mb-4">
              <div className="flex rounded-lg border p-0.5 bg-card">
                {(["all", "starred"] as const).map((f) => (
                  <button key={f} onClick={() => setFilter(f)} data-testid={`button-filter-${f}`}
                    className={cn("px-3 py-1 text-xs rounded-md capitalize transition-colors flex items-center gap-1.5", filter === f ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground")}>
                    {f === "starred" && <Star className="h-3 w-3" />}{f}
                  </button>
                ))}
              </div>
              <div className="relative flex-1 min-w-[180px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter projects" data-testid="input-search-projects"
                  className="w-full h-8 rounded-lg border bg-card pl-9 pr-3 text-sm outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/15 transition" />
              </div>
            </div>

            {projects.isLoading ? (
              <div className="grid sm:grid-cols-2 gap-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-44 rounded-xl" />)}</div>
            ) : projects.isError ? (
              <div className="rounded-xl border border-destructive/40 p-8 text-center">
                <p className="text-sm">Could not reach the local API server.</p>
                <Button variant="outline" size="sm" className="mt-3" onClick={() => projects.refetch()}><RefreshCw className="h-3.5 w-3.5" />Retry</Button>
              </div>
            ) : list.length === 0 ? (
              <div className="rounded-xl border border-dashed p-10 text-center">
                <FolderGit2 className="h-8 w-8 mx-auto text-muted-foreground" />
                <p className="mt-3 font-medium">{q || filter === "starred" ? "Nothing matches" : "No projects yet"}</p>
                <p className="text-sm text-muted-foreground mt-1">Start from a working template or import a folder from disk.</p>
                <div className="mt-4 flex justify-center gap-2">
                  <Button size="sm" variant="outline" asChild><Link href="/templates"><Boxes className="h-3.5 w-3.5" />Browse templates</Link></Button>
                  <Button size="sm" onClick={() => setCreateOpen(true)}><Plus className="h-3.5 w-3.5" />New project</Button>
                </div>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-4">{list.map((p, i) => <ProjectCard key={p.id} project={p} index={i} />)}</div>
            )}
          </section>

          <aside>
            <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-3">Recent activity</div>
            <div className="rounded-xl border bg-card">
              {dash.isLoading ? <div className="p-4 space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}</div>
                : !d?.recentActivity.length ? <p className="p-5 text-sm text-muted-foreground">Activity appears as you create, edit and checkpoint.</p>
                : (
                  <ol className="relative p-4 space-y-4 max-h-[520px] overflow-y-auto scroll-thin">
                    {d.recentActivity.map((a) => (
                      <li key={a.id} className="relative pl-5" data-testid={`row-activity-${a.id}`}>
                        <span className="absolute left-0 top-1.5 h-2 w-2 rounded-full bg-primary/70 ring-4 ring-primary/10" />
                        <Link href={`/projects/${a.projectId}`} className="text-sm font-medium hover:text-primary transition-colors">{a.projectName}</Link>
                        <div className="text-xs text-muted-foreground">{a.action}</div>
                        <div className="text-[10px] font-mono text-muted-foreground/70 mt-0.5">{ago(a.createdAt)}</div>
                      </li>
                    ))}
                  </ol>
                )}
            </div>
          </aside>
        </div>
      </div>
      <CreateProjectDialog open={createOpen} onOpenChange={setCreateOpen} />
      <ImportProjectDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}
