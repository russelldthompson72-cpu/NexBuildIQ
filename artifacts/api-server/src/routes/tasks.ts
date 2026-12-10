import { Router, type IRouter } from "express";
import * as schemas from "@workspace/api-zod";
import { createProjectTask, deleteProjectTask, listProjectTasks, updateProjectTask } from "../lib/project-tasks";

const router: IRouter = Router();
router.get("/projects/:id/tasks", (req, res) => {
  const { id } = schemas.ListProjectTasksParams.parse(req.params);
  res.json(schemas.ListProjectTasksResponse.parse(listProjectTasks(id)));
});
router.post("/projects/:id/tasks", (req, res) => {
  const { id } = schemas.CreateProjectTaskParams.parse(req.params);
  const input = schemas.CreateProjectTaskBody.parse(req.body);
  res.status(201).json(schemas.CreateProjectTaskResponse.parse(createProjectTask(id, input)));
});
router.patch("/projects/:id/tasks/:taskId", (req, res) => {
  const { id, taskId } = schemas.UpdateProjectTaskParams.parse(req.params);
  const input = schemas.UpdateProjectTaskBody.parse(req.body);
  res.json(schemas.UpdateProjectTaskResponse.parse(updateProjectTask(id, taskId, input)));
});
router.delete("/projects/:id/tasks/:taskId", (req, res) => {
  const { id, taskId } = schemas.DeleteProjectTaskParams.parse(req.params);
  res.json(schemas.DeleteProjectTaskResponse.parse(deleteProjectTask(id, taskId)));
});
export default router;
