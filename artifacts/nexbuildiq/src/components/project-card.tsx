import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Star, MoreHorizontal, Pencil, Copy, Archive, ArchiveRestore, Trash2, Download, FileCode2, GitBranch } from "lucide-react";
import {
  useUpdateProject, useDeleteProject, useDuplicateProject, getListProjectsQueryKey, getGetDashboardQueryKey, getGetProjectQueryKey,
  useExportProjectGitBundle, exportStaticProject, exportStaticProjectWithDocker,
  type Project,
} from "@workspace/api-client-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { ago, apiBase, errMsg } from "@/lib/format";
import { cn } from "@/lib/utils";
import { safeDownloadName, saveBlobAsFile } from "@/lib/download";

export function useProjectActions() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const refresh = (id?: string) => {
    qc.invalidateQueries({ queryKey: getListProjectsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
    if (id) qc.invalidateQueries({ queryKey: getGetProjectQueryKey(id) });
  };
  const onError = (e: unknown) => toast({ title: "Action failed", description: errMsg(e), variant: "destructive" });
  const update = useUpdateProject({ mutation: { onSuccess: (p) => refresh(p.id), onError } });
  const del = useDeleteProject({ mutation: { onSuccess: () => { refresh(); toast({ title: "Project deleted" }); }, onError } });
  const dup = useDuplicateProject({ mutation: { onSuccess: (p) => { refresh(); toast({ title: "Duplicated", description: p.name }); }, onError } });
  return { update, del, dup };
}

export function ProjectActionsMenu({ project, trigger }: { project: Project; trigger?: React.ReactNode }) {
  const { update, del, dup } = useProjectActions();
  const [confirm, setConfirm] = useState<null | "delete" | "archive">(null);
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(project.name);
  const [desc, setDesc] = useState(project.description);
  const gitBundle = useExportProjectGitBundle();
  const [staticExportBusy, setStaticExportBusy] = useState(false);
  const { toast } = useToast();
  const downloadStaticPackage = async (includeDocker: boolean) => {
    setStaticExportBusy(true);
    try {
      const blob = includeDocker
        ? await exportStaticProjectWithDocker(project.id)
        : await exportStaticProject(project.id);
      saveBlobAsFile(blob, safeDownloadName(project.name, "-static-site.zip"));
      toast({
        title: "Static-site package downloaded",
        description: includeDocker ? "The ZIP includes an optional Dockerfile. NexBuildIQ did not build or publish it." : "The ZIP contains static site files only; nothing was built or published.",
      });
    } catch (error) {
      toast({ title: "Static export failed", description: errMsg(error), variant: "destructive" });
    } finally {
      setStaticExportBusy(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {trigger ?? (
            <button data-testid={`button-project-menu-${project.id}`} onClick={(e) => e.stopPropagation()} className="rounded-md p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors" aria-label="Project actions">
              <MoreHorizontal className="h-4 w-4" />
            </button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onClick={() => { setName(project.name); setDesc(project.description); setEdit(true); }}><Pencil className="h-3.5 w-3.5" />Rename / describe</DropdownMenuItem>
          <DropdownMenuItem onClick={() => update.mutate({ id: project.id, data: { starred: !project.starred } })}><Star className="h-3.5 w-3.5" />{project.starred ? "Unstar" : "Star"}</DropdownMenuItem>
          <DropdownMenuItem onClick={() => dup.mutate({ id: project.id })}><Copy className="h-3.5 w-3.5" />Duplicate</DropdownMenuItem>
          <DropdownMenuItem asChild><a href={`${apiBase}/api/projects/${project.id}/export`} download data-testid={`link-export-${project.id}`}><Download className="h-3.5 w-3.5" />Export ZIP</a></DropdownMenuItem>
          <DropdownMenuItem disabled={staticExportBusy} data-testid={`button-export-static-${project.id}`}
            onClick={() => void downloadStaticPackage(false)}><Download className="h-3.5 w-3.5" />Export static site</DropdownMenuItem>
          <DropdownMenuItem disabled={staticExportBusy} data-testid={`button-export-static-docker-${project.id}`}
            onClick={() => void downloadStaticPackage(true)}><Download className="h-3.5 w-3.5" />Export static + optional Docker</DropdownMenuItem>
          <DropdownMenuItem disabled={gitBundle.isPending} data-testid={`button-export-git-bundle-${project.id}`}
            onClick={() => {
              if (!window.confirm("A Git bundle preserves all branches and commit history. Review it for credentials or other secrets committed in the past before sharing it. Continue?")) return;
              gitBundle.mutate({ id: project.id }, {
                onSuccess: (blob) => {
                  saveBlobAsFile(blob, safeDownloadName(project.name, ".bundle"));
                  toast({ title: "Git bundle downloaded", description: "History and branches are included. Check the bundle for previously committed secrets before sharing." });
                },
                onError: (error) => toast({ title: "Git export failed", description: errMsg(error), variant: "destructive" }),
              });
            }}>
            <GitBranch className="h-3.5 w-3.5" />Export Git bundle
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {project.archived
            ? <DropdownMenuItem onClick={() => update.mutate({ id: project.id, data: { archived: false } })}><ArchiveRestore className="h-3.5 w-3.5" />Restore</DropdownMenuItem>
            : <DropdownMenuItem onClick={() => setConfirm("archive")}><Archive className="h-3.5 w-3.5" />Archive</DropdownMenuItem>}
          <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setConfirm("delete")}><Trash2 className="h-3.5 w-3.5" />Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "delete" ? `Delete ${project.name}?` : `Archive ${project.name}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "delete" ? "This permanently removes every file, checkpoint, message and memory note. Export a ZIP first if you want a copy." : "Archived projects leave the dashboard but stay intact. You can restore them anytime."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction data-testid="button-confirm-action" className={cn(confirm === "delete" && "bg-destructive text-destructive-foreground hover:bg-destructive/90")}
              onClick={() => confirm === "delete" ? del.mutate({ id: project.id }) : update.mutate({ id: project.id, data: { archived: true } })}>
              {confirm === "delete" ? "Delete permanently" : "Archive"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={edit} onOpenChange={setEdit}>
        <DialogContent>
          <DialogHeader><DialogTitle>Edit project</DialogTitle></DialogHeader>
          <Input data-testid="input-rename" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          <Textarea data-testid="input-redescribe" rows={3} maxLength={1000} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Description" />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEdit(false)}>Cancel</Button>
            <Button data-testid="button-save-rename" disabled={!name.trim() || update.isPending} onClick={() => update.mutate({ id: project.id, data: { name: name.trim(), description: desc } }, { onSuccess: () => setEdit(false) })}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ProjectCard({ project, index = 0 }: { project: Project; index?: number }) {
  const { update } = useProjectActions();
  return (
    <div className="group relative rise rounded-xl border bg-card transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-[0_12px_40px_-16px_hsl(var(--primary)/0.35)]" style={{ animationDelay: `${index * 40}ms` }} data-testid={`card-project-${project.id}`}>
      <div className="absolute inset-x-0 top-0 h-px opacity-0 group-hover:opacity-100 transition-opacity" style={{ background: `linear-gradient(90deg, transparent, ${project.color}, transparent)` }} />
      <Link href={`/projects/${project.id}`} className="block p-5 pb-4">
        <div className="flex items-start gap-3">
          <div className="h-9 w-9 shrink-0 rounded-lg grid place-items-center border" style={{ background: `${project.color}1f`, borderColor: `${project.color}55` }}>
            <span className="font-mono text-sm font-semibold" style={{ color: project.color }}>{project.name.slice(0, 1).toUpperCase()}</span>
          </div>
          <div className="min-w-0 flex-1 pr-14">
            <div className="font-medium truncate" data-testid={`text-project-name-${project.id}`}>{project.name}</div>
            <div className="text-xs font-mono text-muted-foreground">{project.framework}</div>
          </div>
        </div>
        <p className="mt-3 text-sm text-muted-foreground line-clamp-2 min-h-[2.5rem]">{project.description || "No description yet."}</p>
        <div className="mt-4 flex items-center gap-3 text-[11px] font-mono text-muted-foreground">
          <span className="flex items-center gap-1"><FileCode2 className="h-3 w-3" />{project.fileCount} files</span>
          <span className="ml-auto">updated {ago(project.updatedAt)}</span>
        </div>
      </Link>
      <div className="absolute top-4 right-3 flex items-center gap-0.5">
        <button data-testid={`button-star-${project.id}`} onClick={() => update.mutate({ id: project.id, data: { starred: !project.starred } })}
          className={cn("rounded-md p-1.5 transition-all hover:bg-muted active:scale-90", project.starred ? "text-warn" : "text-muted-foreground opacity-0 group-hover:opacity-100")} aria-label="Star">
          <Star className={cn("h-4 w-4", project.starred && "fill-current")} />
        </button>
        <ProjectActionsMenu project={project} />
      </div>
    </div>
  );
}
