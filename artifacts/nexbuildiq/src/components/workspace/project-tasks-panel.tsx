import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Circle, ListTodo, Loader2, Plus, Trash2, Network } from "lucide-react";
import {
  getListFilesQueryKey, getListProjectTasksQueryKey, useCreateProjectTask, useDeleteProjectTask,
  useListFiles, useListProjectTasks, useUpdateProjectTask, type ProjectFile, type ProjectTask,
} from "@workspace/api-client-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/format";
import { VerificationPanel } from "./verification-panel";
import { TaskDetails } from "./task-details";
import { DevelopmentWorkflowPanel } from "./development-workflow-panel";
import { SourceContextPanel } from "./source-context-panel";
import { RequirementTracker } from "./requirement-tracker";

const STATUS_LABEL: Record<ProjectTask["status"], string> = {
  todo: "To do",
  planning: "Planning",
  in_progress: "Building",
  testing: "Testing",
  repairing: "Repairing",
  done: "Done",
  blocked: "Blocked",
};

function inspectProject(files: ProjectFile[] = []) {
  const paths = new Set(files.map((file) => file.path));
  const manifest = files.find((file) => file.path === "package.json");
  const languages = new Map<string, number>();
  for (const file of files) languages.set(file.language, (languages.get(file.language) ?? 0) + 1);

  let packageJson: { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; scripts?: Record<string, string> } = {};
  let manifestWarning = "";
  if (manifest) {
    try {
      const parsed = JSON.parse(manifest.content);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Expected an object");
      packageJson = parsed;
    } catch {
      manifestWarning = "package.json could not be parsed.";
    }
  }
  const dependencyNames = Object.keys({ ...packageJson.dependencies, ...packageJson.devDependencies });
  const frameworkMap: Record<string, string> = {
    next: "Next.js", react: "React", vite: "Vite", vue: "Vue", svelte: "Svelte",
    express: "Express", fastify: "Fastify", "@remix-run/react": "Remix",
  };
  const frameworks = Object.entries(frameworkMap).filter(([name]) => dependencyNames.includes(name)).map(([, label]) => label);
  const packageManager = paths.has("pnpm-lock.yaml") ? "pnpm"
    : paths.has("yarn.lock") ? "Yarn"
    : paths.has("bun.lock") || paths.has("bun.lockb") ? "Bun"
    : paths.has("package-lock.json") ? "npm"
    : manifest ? "Not specified" : "Not detected";
  const pythonDependencies = files.find((file) => file.path === "requirements.txt")?.content
    .split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#")).map((line) => line.split(/[=<>!~\[]/, 1)[0]!.trim()) ?? [];
  const dependencies = [...new Set([...dependencyNames, ...pythonDependencies])].sort((a, b) => a.localeCompare(b));
  const directories = [...new Set(files.filter((file) => file.path.includes("/")).map((file) => file.path.split("/")[0]!))].sort();
  const configuration = ["pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod", "pom.xml", "Dockerfile"]
    .filter((name) => paths.has(name));
  const detected = frameworks.length ? frameworks.join(" + ") : [...languages.keys()].slice(0, 3).join(", ") || "No source files";
  const summary = `${detected}${manifest ? ` · ${packageManager}` : ""} · ${files.length} source file${files.length === 1 ? "" : "s"}`;
  return { summary, frameworks, packageManager, dependencies, directories, configuration, manifestWarning };
}

export function ProjectTasksPanel({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const queryKey = getListProjectTasksQueryKey(projectId);
  const tasks = useListProjectTasks(projectId, { query: { queryKey } });
  const files = useListFiles(projectId, { query: { queryKey: getListFilesQueryKey(projectId) } });
  const create = useCreateProjectTask();
  const update = useUpdateProjectTask();
  const remove = useDeleteProjectTask();
  const [title, setTitle] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ProjectTask>();
  const completed = useMemo(() => tasks.data?.filter((task) => task.status === "done").length ?? 0, [tasks.data]);
  const analysis = useMemo(() => inspectProject(files.data), [files.data]);
  const refresh = () => queryClient.invalidateQueries({ queryKey });

  const addTask = (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    create.mutate({ id: projectId, data: { title: title.trim() } }, {
      onSuccess: () => { setTitle(""); void refresh(); },
      onError: (error) => toast({ title: "Could not add task", description: errMsg(error), variant: "destructive" }),
    });
  };

  const changeStatus = (task: ProjectTask, status: ProjectTask["status"]) => {
    update.mutate({ id: projectId, taskId: task.id, data: { status } }, {
      onSuccess: () => void refresh(),
      onError: (error) => toast({ title: "Could not update task", description: errMsg(error), variant: "destructive" }),
    });
  };

  const deleteTask = () => {
    if (!deleteTarget) return;
    remove.mutate({ id: projectId, taskId: deleteTarget.id }, {
      onSuccess: () => { setDeleteTarget(undefined); void refresh(); },
      onError: (error) => toast({ title: "Could not delete task", description: errMsg(error), variant: "destructive" }),
    });
  };

  return (
    <div className="h-full min-h-0 flex flex-col">
      <div className="border-b p-3">
        <div className="flex items-center gap-2">
          <ListTodo className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-medium">Project tasks</h2>
          {tasks.data && <span className="ml-auto text-[10px] font-mono text-muted-foreground">{completed}/{tasks.data.length} done</span>}
        </div>
        {tasks.data && tasks.data.length > 0 && (
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${completed / tasks.data.length * 100}%` }} />
          </div>
        )}
      </div>
      <form onSubmit={addTask} className="flex gap-2 border-b p-3">
        <Input value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)}
          placeholder="Add a project task…" data-testid="input-project-task-title" />
        <Button type="submit" size="icon" disabled={!title.trim() || create.isPending} aria-label="Add task" data-testid="button-add-project-task">
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
        </Button>
      </form>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <VerificationPanel projectId={projectId} />
        <DevelopmentWorkflowPanel projectId={projectId} />
        <RequirementTracker projectId={projectId} />
        <SourceContextPanel projectId={projectId} />
        <section className="mb-3 rounded-md border bg-background/50 p-3" data-testid="project-intelligence-summary">
          <div className="flex items-center gap-1.5 text-[11px] font-medium"><Network className="h-3.5 w-3.5 text-primary" />Project overview</div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
            {files.isLoading ? "Analyzing source files…" : files.isError ? "Could not analyze project files." : analysis.summary}
          </p>
          {!!analysis.directories.length && <p className="mt-1 text-[10px] text-muted-foreground">Folders: {analysis.directories.slice(0, 5).join(", ")}{analysis.directories.length > 5 ? `, +${analysis.directories.length - 5} more` : ""}</p>}
          {!!analysis.dependencies.length && (
            <div className="mt-2">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Dependencies · {analysis.dependencies.length}</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {analysis.dependencies.slice(0, 8).map((dependency) => <span key={dependency} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[9px]">{dependency}</span>)}
                {analysis.dependencies.length > 8 && <span className="px-1 py-0.5 text-[9px] text-muted-foreground">+{analysis.dependencies.length - 8} more</span>}
              </div>
            </div>
          )}
          {!!analysis.configuration.length && <p className="mt-2 text-[10px] text-muted-foreground">Setup files: {analysis.configuration.join(", ")}</p>}
          {!!analysis.manifestWarning && <p className="mt-2 text-[10px] text-amber-500">{analysis.manifestWarning}</p>}
        </section>
        {tasks.isLoading && <p className="text-xs text-muted-foreground">Loading tasks…</p>}
        {tasks.isError && <p className="text-xs text-destructive">{errMsg(tasks.error)}</p>}
        {!tasks.isLoading && !tasks.isError && tasks.data?.length === 0 && (
          <div className="grid h-full place-items-center p-5 text-center">
            <div><Circle className="mx-auto h-6 w-6 text-muted-foreground/60" /><p className="mt-2 text-xs text-muted-foreground">No project tasks yet. Add a task to track the next piece of work.</p></div>
          </div>
        )}
        <ul className="space-y-2">
          {tasks.data?.map((task) => (
            <li key={task.id} className="flex items-start gap-2 rounded-md border bg-background/50 p-2.5" data-testid={`project-task-${task.id}`}>
              <button type="button" className="mt-0.5 text-muted-foreground hover:text-primary" aria-label={`Change status for ${task.title}`}
                onClick={() => changeStatus(task, task.status === "done" ? "todo" : "in_progress")}>
                {task.status === "done" ? <Check className="h-4 w-4 text-emerald-500" /> : <Circle className={`h-4 w-4 ${task.status === "in_progress" ? "text-primary" : ""}`} />}
              </button>
              <div className="min-w-0 flex-1">
                <p className={`break-words text-xs ${task.status === "done" ? "text-muted-foreground line-through" : "text-foreground"}`}>{task.title}</p>
                <select aria-label={`Status for ${task.title}`} value={task.status} onChange={(event) => changeStatus(task, event.target.value as ProjectTask["status"])}
                  className="mt-1 h-6 max-w-full rounded border bg-background px-1.5 text-[10px] text-muted-foreground">
                  {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value} disabled={value === "done" && (!task.verification.trim() || !task.evidence.trim())}>{label}</option>)}
                </select>
                {task.status !== "done" && (!task.verification.trim() || !task.evidence.trim()) && <p className="mt-1 text-[9px] text-muted-foreground">Record verification and its actual result below before completing.</p>}
                <TaskDetails task={task} tasks={tasks.data ?? []} busy={update.isPending} onSave={(data) => update.mutate({
                  id: projectId, taskId: task.id, data,
                }, { onSuccess: () => void refresh(), onError: (error) => toast({ title: "Could not save task details", description: errMsg(error), variant: "destructive" }) })} />
              </div>
              <button type="button" aria-label={`Delete task ${task.title}`} onClick={() => setDeleteTarget(task)}
                className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" data-testid={`button-delete-task-${task.id}`}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      </div>
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this project task?</AlertDialogTitle>
            <AlertDialogDescription>“{deleteTarget?.title}” will be removed from this project’s task list.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={remove.isPending} onClick={deleteTask}>
              {remove.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Delete task
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
