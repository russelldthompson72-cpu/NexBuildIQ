import type { ProjectTask, ProjectTaskUpdate } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";

export function TaskDetails({ task, tasks, busy, onSave }: {
  task: ProjectTask; tasks: ProjectTask[]; busy: boolean; onSave: (input: ProjectTaskUpdate) => void;
}) {
  return (
    <details className="mt-2 text-[10px]">
      <summary className="cursor-pointer text-primary">Objective, dependencies and verification</summary>
      <form key={String(task.updatedAt)} className="mt-2 space-y-2" onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        onSave({
          objective: String(data.get("objective") ?? ""),
          requiredFiles: String(data.get("requiredFiles") ?? "").split(",").map((value) => value.trim()).filter(Boolean),
          dependencies: data.getAll("dependencies").map(String),
          verification: String(data.get("verification") ?? ""),
          problems: String(data.get("problems") ?? ""),
          evidence: String(data.get("evidence") ?? ""),
        });
      }}>
        <label className="block">Objective<textarea name="objective" aria-label={`Objective for ${task.title}`} defaultValue={task.objective} maxLength={2000} rows={2} className="mt-1 w-full rounded border bg-background p-1" /></label>
        <label className="block">Required files, comma-separated<input name="requiredFiles" aria-label={`Files for ${task.title}`} defaultValue={task.requiredFiles.join(", ")} className="mt-1 w-full rounded border bg-background p-1" /></label>
        <fieldset className="space-y-1">
          <legend>Depends on</legend>
          {tasks.filter((other) => other.id !== task.id).map((other) => (
            <label key={other.id} className="flex items-center gap-1"><input type="checkbox" name="dependencies" value={other.id} defaultChecked={task.dependencies.includes(other.id)} />{other.title}</label>
          ))}
          {tasks.length === 1 && <p className="text-muted-foreground">No other tasks yet.</p>}
        </fieldset>
        <label className="block">Verification requirement<textarea name="verification" aria-label={`Verification for ${task.title}`} defaultValue={task.verification} maxLength={2000} rows={2} className="mt-1 w-full rounded border bg-background p-1" /></label>
        <label className="block">Known problems<textarea name="problems" aria-label={`Problems for ${task.title}`} defaultValue={task.problems} maxLength={2000} rows={2} className="mt-1 w-full rounded border bg-background p-1" /></label>
        <label className="block">Actual verification result<textarea name="evidence" aria-label={`Evidence for ${task.title}`} defaultValue={task.evidence} maxLength={2000} rows={2} placeholder="Record what you tested and the observed result before marking complete." className="mt-1 w-full rounded border bg-background p-1" /></label>
        <p className="text-muted-foreground">These are your recorded checks, not a claim that the AI independently tested the feature.</p>
        <Button type="submit" size="sm" variant="outline" disabled={busy}>Save task details</Button>
      </form>
    </details>
  );
}
