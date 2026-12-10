import { randomUUID } from "node:crypto";
import { activity, fail, projectRow, sqlite, validateFilePath } from "./local-store";

export type TaskStatus = "todo" | "planning" | "in_progress" | "testing" | "repairing" | "done" | "blocked";
type TaskRow = { id: string; projectId: string; title: string; status: TaskStatus; createdAt: string; updatedAt: string };
type TaskDetails = { objective: string; requiredFiles: string[]; dependencies: string[]; verification: string; problems: string; evidence: string };
export type ProjectTask = TaskRow & TaskDetails;
type TaskInput = Partial<TaskDetails> & { title?: string; status?: TaskStatus };
sqlite.exec(`CREATE TABLE IF NOT EXISTS project_task_details (
  taskId TEXT PRIMARY KEY REFERENCES project_tasks(id) ON DELETE CASCADE,
  stage TEXT NOT NULL, objective TEXT NOT NULL DEFAULT '', requiredFiles TEXT NOT NULL DEFAULT '[]',
  dependencies TEXT NOT NULL DEFAULT '[]', verification TEXT NOT NULL DEFAULT '',
  problems TEXT NOT NULL DEFAULT '', evidence TEXT NOT NULL DEFAULT ''
)`);
const statuses: TaskStatus[] = ["todo", "planning", "in_progress", "testing", "repairing", "done", "blocked"];

export function listProjectTasks(id: string): ProjectTask[] {
  projectRow(id);
  const rows = sqlite.prepare(`SELECT t.*,d.stage,d.objective,d.requiredFiles,d.dependencies,d.verification,d.problems,d.evidence
    FROM project_tasks t LEFT JOIN project_task_details d ON d.taskId=t.id
    WHERE t.projectId=? ORDER BY t.createdAt,t.rowid`).all(id) as (TaskRow & {
      stage?: TaskStatus; objective?: string; requiredFiles?: string; dependencies?: string; verification?: string; problems?: string; evidence?: string;
    })[];
  return rows.map(({ stage, requiredFiles, dependencies, ...row }) => ({
    ...row, status: stage ?? row.status, objective: row.objective ?? "",
    requiredFiles: JSON.parse(requiredFiles ?? "[]") as string[],
    dependencies: JSON.parse(dependencies ?? "[]") as string[],
    verification: row.verification ?? "", problems: row.problems ?? "", evidence: row.evidence ?? "",
  }));
}
function saveDetails(task: ProjectTask) {
  sqlite.prepare(`INSERT INTO project_task_details(taskId,stage,objective,requiredFiles,dependencies,verification,problems,evidence)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(taskId) DO UPDATE SET stage=excluded.stage,objective=excluded.objective,
    requiredFiles=excluded.requiredFiles,dependencies=excluded.dependencies,verification=excluded.verification,
    problems=excluded.problems,evidence=excluded.evidence`)
    .run(task.id, task.status, task.objective, JSON.stringify(task.requiredFiles), JSON.stringify(task.dependencies), task.verification, task.problems, task.evidence);
}
function validateTask(task: ProjectTask, tasks: ProjectTask[]) {
  if (!task.title.trim() || task.title.length > 200) fail("A task needs a title of 1–200 characters.");
  if (!statuses.includes(task.status)) fail("Invalid task status.");
  for (const key of ["objective", "verification", "problems", "evidence"] as const) {
    if (task[key].length > 2000) fail("Task details must be 2,000 characters or fewer.");
  }
  if (task.requiredFiles.length > 40 || task.dependencies.length > 40) fail("Tasks support up to 40 files and dependencies.");
  task.requiredFiles = [...new Set(task.requiredFiles.map(validateFilePath))];
  task.dependencies = [...new Set(task.dependencies)];
  for (const dep of task.dependencies) if (!tasks.some((other) => other.id === dep)) fail("Dependencies must belong to this project.");
  const byId = new Map([...tasks.filter((other) => other.id !== task.id), task].map((other) => [other.id, other]));
  const checked = new Set<string>();
  const visit = (id: string, chain: Set<string>) => {
    if (chain.has(id)) fail("Task dependencies cannot contain a cycle.");
    if (checked.has(id)) return;
    const next = new Set(chain).add(id);
    for (const dep of byId.get(id)?.dependencies ?? []) visit(dep, next);
    checked.add(id);
  };
  visit(task.id, new Set());
  if (!["todo", "planning", "blocked"].includes(task.status) && task.dependencies.some((dep) => byId.get(dep)?.status !== "done")) {
    fail("Complete the dependencies before building, testing or completing this task.", 409);
  }
  if (task.status === "done" && (!task.verification.trim() || !task.evidence.trim())) {
    fail("Record the relevant verification requirement and actual result before marking a task completed.", 409);
  }
}
function baseStatus(status: TaskStatus) { return status === "done" ? "done" : status === "todo" ? "todo" : "in_progress"; }

export function createProjectTask(id: string, input: TaskInput) {
  const tasks = listProjectTasks(id);
  const now = new Date().toISOString();
  const task: ProjectTask = {
    id: randomUUID(), projectId: id, title: input.title?.trim() ?? "", status: "todo",
    createdAt: now, updatedAt: now, objective: input.objective ?? "",
    requiredFiles: input.requiredFiles ?? [], dependencies: input.dependencies ?? [],
    verification: input.verification ?? "", problems: "", evidence: "",
  };
  validateTask(task, tasks);
  sqlite.prepare("INSERT INTO project_tasks(id,projectId,title,status,createdAt,updatedAt) VALUES(?,?,?,?,?,?)")
    .run(task.id, id, task.title, "todo", now, now);
  saveDetails(task);
  activity(id, "Added project task: " + task.title);
  return task;
}
export function updateProjectTask(id: string, taskId: string, input: TaskInput) {
  const tasks = listProjectTasks(id);
  const old = tasks.find((task) => task.id === taskId);
  if (!old) fail("Project task not found.", 404);
  if (!Object.keys(input).length) fail("Provide task details to update.");
  const task = { ...old, ...input, title: input.title?.trim() ?? old.title, updatedAt: new Date().toISOString() };
  validateTask(task, tasks);
  sqlite.prepare("UPDATE project_tasks SET title=?,status=?,updatedAt=? WHERE id=? AND projectId=?")
    .run(task.title, baseStatus(task.status), task.updatedAt, taskId, id);
  saveDetails(task);
  if (old.status === "done" && task.status !== "done") {
    const reopened = new Set([task.id]);
    for (let pass = 0; pass < tasks.length; pass++) for (const dependent of tasks) {
      if (!reopened.has(dependent.id) && dependent.dependencies.some((dep) => reopened.has(dep))) {
        dependent.status = "blocked";
        dependent.problems = "A prerequisite was reopened; verify the dependency before continuing.";
        saveDetails(dependent);
        sqlite.prepare("UPDATE project_tasks SET status='in_progress',updatedAt=? WHERE id=?").run(task.updatedAt, dependent.id);
        reopened.add(dependent.id);
      }
    }
  }
  activity(id, "Updated project task: " + task.title);
  return task;
}
export function deleteProjectTask(id: string, taskId: string) {
  const tasks = listProjectTasks(id);
  const task = tasks.find((task) => task.id === taskId);
  if (!task) fail("Project task not found.", 404);
  if (tasks.some((other) => other.dependencies.includes(taskId))) fail("Remove this task from dependent tasks before deleting it.", 409);
  sqlite.prepare("DELETE FROM project_tasks WHERE id=? AND projectId=?").run(taskId, id);
  activity(id, "Removed project task: " + task.title);
  return { ok: true, message: "Project task deleted." };
}
