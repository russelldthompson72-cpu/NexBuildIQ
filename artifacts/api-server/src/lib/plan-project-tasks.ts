import { CreateProjectTaskBody } from "@workspace/api-zod";
import { fail, sqlite } from "./local-store";
import { createProjectTask, listProjectTasks, updateProjectTask } from "./project-tasks";

// Plans create pending work, never fabricated completed work. Dependencies in
// model output reference task titles, then become validated project-owned IDs.
export function savePlannedTasks(id: string, value: unknown) {
  if (value === undefined) return 0;
  if (!Array.isArray(value) || value.length > 10) fail("An AI plan may contain at most ten structured tasks.");
  const plan = value.map((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("Invalid structured task.");
    const { title, objective, requiredFiles, verification, dependencies = [] } = raw as Record<string, unknown>;
    if (!Array.isArray(dependencies) || dependencies.length > 10 || dependencies.some((dep) => typeof dep !== "string" || dep.length > 200)) {
      fail("Invalid task dependency titles.");
    }
    return { input: CreateProjectTaskBody.parse({ title, objective, requiredFiles, verification }), dependsOn: dependencies as string[] };
  });
  const existing = listProjectTasks(id);
  const names = new Set([...existing.map((task) => task.title.toLowerCase()), ...plan.map((task) => task.input.title.trim().toLowerCase())]);
  for (const task of plan) for (const dep of task.dependsOn) {
    if (!names.has(dep.trim().toLowerCase())) fail("A structured plan references an unknown dependency.");
  }
  sqlite.exec("BEGIN");
  try {
    const ids = new Map(existing.map((task) => [task.title.toLowerCase(), task.id]));
    const created: { id: string; dependsOn: string[] }[] = [];
    for (const task of plan) {
      const key = task.input.title.trim().toLowerCase();
      if (ids.has(key)) continue;
      const record = createProjectTask(id, task.input);
      ids.set(key, record.id);
      created.push({ id: record.id, dependsOn: task.dependsOn });
    }
    for (const task of created) {
      updateProjectTask(id, task.id, { dependencies: task.dependsOn.map((dep) => ids.get(dep.trim().toLowerCase())!) });
    }
    sqlite.exec("COMMIT");
    return created.length;
  } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
}
