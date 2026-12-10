import { Archive, ArchiveRestore, RefreshCw } from "lucide-react";
import { useListProjects, getListProjectsQueryKey } from "@workspace/api-client-react";
import { PageHeader } from "@/components/app-shell";
import { ProjectActionsMenu, useProjectActions } from "@/components/project-card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ago } from "@/lib/format";

export default function Archived() {
  const { data, isLoading, isError, refetch } = useListProjects({ query: { queryKey: getListProjectsQueryKey() } });
  const { update } = useProjectActions();
  const list = (data ?? []).filter((p) => p.archived);
  return (
    <div>
      <PageHeader eyebrow="storage" title="Archived projects" desc="Out of sight, fully intact. Restore to bring a project back to the dashboard, or delete permanently." />
      <div className="mx-auto max-w-6xl px-5 md:px-10 py-8">
        {isLoading ? <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>
          : isError ? <div className="text-center p-10 border rounded-xl"><Button size="sm" variant="outline" onClick={() => refetch()}><RefreshCw className="h-3.5 w-3.5" />Retry</Button></div>
          : list.length === 0 ? (
            <div className="rounded-xl border border-dashed p-12 text-center">
              <Archive className="h-8 w-8 mx-auto text-muted-foreground" />
              <p className="mt-3 font-medium">Archive is empty</p>
              <p className="text-sm text-muted-foreground">Archived projects will appear here.</p>
            </div>
          ) : (
            <div className="rounded-xl border bg-card divide-y">
              {list.map((p, i) => (
                <div key={p.id} className="flex items-center gap-4 p-4 rise" style={{ animationDelay: `${i * 30}ms` }} data-testid={`row-archived-${p.id}`}>
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium truncate">{p.name}</div>
                    <div className="text-xs font-mono text-muted-foreground">{p.framework} · {p.fileCount} files · updated {ago(p.updatedAt)}</div>
                  </div>
                  <Button size="sm" variant="outline" data-testid={`button-restore-${p.id}`} onClick={() => update.mutate({ id: p.id, data: { archived: false } })}><ArchiveRestore className="h-3.5 w-3.5" />Restore</Button>
                  <ProjectActionsMenu project={p} />
                </div>
              ))}
            </div>
          )}
      </div>
    </div>
  );
}
