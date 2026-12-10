import { Router, type IRouter, type Response } from "express";
import fs from "node:fs";
import { zipSync, strToU8 } from "fflate";
import * as schemas from "@workspace/api-zod";
import {
  sqlite, allProjects, publicProject, projectRow, projectDir, listFiles, createProject,
  checkpoint, restoreProject, withProjectLock, writeFile, safeFile, activity, touchProject, fail, language,
} from "../lib/local-store";
import { starters } from "../lib/templates";
import { buildPreview } from "../lib/preview";
import { runRestrictedCommand } from "../lib/terminal";
import { isVerificationRunning } from "../lib/project-verification";
import { isDevelopmentWorkflowRunning } from "../lib/development-workflow";
import { isRuntimeActive } from "../lib/project-runtime";
import { isDependencyInstallActive } from "../lib/project-dependencies";
import { activeAgents, listMessages, sendToAgent, runInitialPrompt, retryAgentMessage, approveProposal, rejectProposal, runAiBenchmark, type AgentStreamCallbacks } from "../lib/agent";
import { listProjectRequirements } from "../lib/project-requirements";
import { listBenchmarks, rateBenchmark } from "../lib/ai-benchmarks";
import { getConversationSummary } from "../lib/conversation-summary";
import { createProjectGitBundle, importGitProject, removeTemporaryGitBundle } from "../lib/git-repository";
import { createStaticProjectExport } from "../lib/static-export";

const router: IRouter = Router();
function sendStreamEvent(res: Response, event: unknown) {
  if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`);
}
function streamAgentResponse(res: Response, id: string, operation: (callbacks: AgentStreamCallbacks) => Promise<unknown>) {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
  res.on("close", () => {
    if (!res.writableEnded) activeAgents.get(id)?.abort();
  });
  const callbacks: AgentStreamCallbacks = {
    onProgress: (message) => sendStreamEvent(res, { type: "progress", message }),
    onToken: (content) => sendStreamEvent(res, { type: "token", content }),
  };
  void operation(callbacks).then(
    (message) => {
      if (res.destroyed) return;
      sendStreamEvent(res, { type: "complete", message });
      res.end();
    },
    (error: unknown) => {
      if (res.destroyed) return;
      const message = error instanceof Error ? error.message : "The local model request failed. Your request is saved and ready to retry.";
      sendStreamEvent(res, { type: "error", message });
      res.end();
    },
  );
}
router.get("/dashboard", (_req, res) => {
  const projects = allProjects();
  res.json(schemas.GetDashboardResponse.parse({
    totalProjects: projects.length,
    activeProjects: projects.filter(p => !p.archived).length,
    archivedProjects: projects.filter(p => p.archived).length,
    totalFiles: projects.reduce((sum, p) => sum + p.fileCount, 0),
    recentActivity: sqlite.prepare("SELECT a.* FROM activity a JOIN projects p ON a.projectId=p.id ORDER BY a.createdAt DESC,a.rowid DESC LIMIT 20").all(),
  }));
});
router.get("/templates", (_req, res) => {
  res.json(schemas.ListTemplatesResponse.parse(starters.map(({ files: _files, ...template }) => template)));
});
router.get("/projects", (_req, res) => {
  res.json(schemas.ListProjectsResponse.parse(allProjects()));
});
router.post("/projects", async (req, res): Promise<void> => {
  const input = schemas.CreateProjectBody.parse(req.body);
  if (!input.name.trim()) fail("A project name is required.");
  res.status(201).json(schemas.CreateProjectResponse.parse(await createProject(input)));
});
router.post("/projects/import", async (req, res): Promise<void> => {
  const input = schemas.ImportProjectBody.parse(req.body);
  if (!input.name.trim()) fail("A project name is required.");
  res.status(201).json(schemas.ImportProjectResponse.parse(await createProject({ name: input.name, templateId: "blank", description: "Imported source files" }, input.files)));
});
router.post("/projects/import-git", async (req, res): Promise<void> => {
  const input = schemas.ImportGitProjectBody.parse(req.body);
  const result = await importGitProject(input);
  res.status(201).json(schemas.ImportGitProjectResponse.parse(result));
});
// Validate all project identities before any filesystem operation.
router.use("/projects/:id", (req, _res, next) => {
  const { id } = schemas.GetProjectParams.parse(req.params);
  projectRow(id);
  next();
});
router.get("/projects/:id", (req, res) => {
  const { id } = schemas.GetProjectParams.parse(req.params);
  res.json(schemas.GetProjectResponse.parse(publicProject(projectRow(id))));
});
router.patch("/projects/:id", async (req, res): Promise<void> => {
  const { id } = schemas.UpdateProjectParams.parse(req.params);
  const input = schemas.UpdateProjectBody.parse(req.body);
  const result = await withProjectLock(id, async () => {
    const old = projectRow(id);
    const name = input.name === undefined ? old.name : input.name.trim();
    if (!name) fail("A project name is required.");
    sqlite.prepare("UPDATE projects SET name=?,description=?,archived=?,starred=?,updatedAt=? WHERE id=?")
      .run(name, input.description ?? old.description, input.archived === undefined ? old.archived : Number(input.archived), input.starred === undefined ? old.starred : Number(input.starred), new Date().toISOString(), id);
    if (input.archived !== undefined && input.archived !== !!old.archived) activity(id, input.archived ? "Archived project" : "Restored project from archive");
    else if (name !== old.name) activity(id, "Renamed project");
    return publicProject(projectRow(id));
  });
  res.json(schemas.UpdateProjectResponse.parse(result));
});
router.delete("/projects/:id", async (req, res): Promise<void> => {
  const { id } = schemas.DeleteProjectParams.parse(req.params);
  await withProjectLock(id, async () => {
    if (isVerificationRunning(id)) fail("Stop the project's verification before deleting it.", 409);
    if (isDevelopmentWorkflowRunning(id)) fail("Stop the project's development workflow before deleting it.", 409);
    if (isRuntimeActive(id)) fail("Stop the project's application runtime before deleting it.", 409);
    if (isDependencyInstallActive(id)) fail("Stop the project's dependency operation before deleting it.", 409);
    activeAgents.get(id)?.abort();
    activity(id, "Deleted project");
    fs.rmSync(projectDir(id), { recursive: true, force: true });
    sqlite.prepare("DELETE FROM projects WHERE id=?").run(id);
  });
  res.json(schemas.DeleteProjectResponse.parse({ ok: true, message: "Project and its local history permanently deleted." }));
});
router.post("/projects/:id/duplicate", async (req, res): Promise<void> => {
  const { id } = schemas.DuplicateProjectParams.parse(req.params);
  const project = projectRow(id);
  const copy = await withProjectLock(id, () => createProject({ name: project.name.slice(0, 90) + " — Copy", templateId: "blank", description: project.description }, listFiles(id)));
  sqlite.prepare("UPDATE projects SET framework=?,templateId=?,color=?,memory=? WHERE id=?").run(project.framework, project.templateId, project.color, project.memory, copy.id);
  res.status(201).json(schemas.DuplicateProjectResponse.parse(publicProject(projectRow(copy.id))));
});
router.get("/projects/:id/files", (req, res) => {
  const { id } = schemas.ListFilesParams.parse(req.params);
  res.json(schemas.ListFilesResponse.parse(listFiles(id)));
});
router.put("/projects/:id/files", async (req, res): Promise<void> => {
  const { id } = schemas.SaveFileParams.parse(req.params);
  const input = schemas.SaveFileBody.parse(req.body);
  await withProjectLock(id, async () => {
    const filename = safeFile(id, input.path);
    const old = fs.existsSync(filename) && fs.statSync(filename).isFile() ? fs.readFileSync(filename, "utf8") : undefined;
    if (old === input.content) return;
    // Recovery exists before every actual source modification.
    await checkpoint(id, "Before editing " + input.path);
    writeFile(id, input.path, input.content);
    touchProject(id);
    activity(id, (old === undefined ? "Created " : "Edited ") + input.path);
  });
  res.json(schemas.SaveFileResponse.parse({ ...input, language: language(input.path) }));
});
router.delete("/projects/:id/files", async (req, res): Promise<void> => {
  const { id } = schemas.DeleteFileParams.parse(req.params);
  const input = schemas.DeleteFileBody.parse(req.body);
  await withProjectLock(id, async () => {
    const filename = safeFile(id, input.path);
    if (!fs.existsSync(filename) || !fs.statSync(filename).isFile()) fail("File not found.", 404);
    await checkpoint(id, "Before deleting " + input.path);
    fs.unlinkSync(filename);
    touchProject(id);
    activity(id, "Deleted " + input.path);
  });
  res.json(schemas.DeleteFileResponse.parse({ ok: true, message: "File deleted. Restore its previous content from History." }));
});
router.get("/projects/:id/preview", (req, res) => {
  const { id } = schemas.GetPreviewParams.parse(req.params);
  res.json(schemas.GetPreviewResponse.parse(buildPreview(id)));
});
router.get("/projects/:id/checkpoints", (req, res) => {
  const { id } = schemas.ListCheckpointsParams.parse(req.params);
  res.json(schemas.ListCheckpointsResponse.parse(sqlite.prepare("SELECT id,name,fileCount,createdAt FROM checkpoints WHERE projectId=? ORDER BY createdAt DESC,rowid DESC").all(id)));
});
router.post("/projects/:id/checkpoints", async (req, res): Promise<void> => {
  const { id } = schemas.CreateCheckpointParams.parse(req.params);
  const input = schemas.CreateCheckpointBody.parse(req.body);
  const result = await withProjectLock(id, () => checkpoint(id, input.name));
  activity(id, "Created checkpoint: " + input.name);
  res.status(201).json(schemas.CreateCheckpointResponse.parse(result));
});
router.post("/projects/:id/restore", async (req, res): Promise<void> => {
  const { id } = schemas.RestoreCheckpointParams.parse(req.params);
  const input = schemas.RestoreCheckpointBody.parse(req.body);
  await withProjectLock(id, () => restoreProject(id, input.checkpointId));
  res.json(schemas.RestoreCheckpointResponse.parse({ ok: true, message: "Project restored. Your previous state was saved as a safety checkpoint." }));
});
router.get("/projects/:id/messages", (req, res) => {
  const { id } = schemas.ListMessagesParams.parse(req.params);
  res.json(schemas.ListMessagesResponse.parse(listMessages(id)));
});
router.get("/projects/:id/conversation-summary", (req, res) => {
  const { id } = schemas.GetConversationSummaryParams.parse(req.params);
  res.json(schemas.GetConversationSummaryResponse.parse(getConversationSummary(id)));
});
router.post("/projects/:id/messages", async (req, res): Promise<void> => {
  const { id } = schemas.SendMessageParams.parse(req.params);
  const input = schemas.SendMessageBody.parse(req.body);
  const result = await sendToAgent(id, input);
  res.json(schemas.SendMessageResponse.parse(result));
});
router.post("/projects/:id/agent/stream", (req, res) => {
  const { id } = schemas.SendMessageParams.parse(req.params);
  const input = schemas.SendMessageBody.parse(req.body);
  streamAgentResponse(res, id, (callbacks) => sendToAgent(id, input, callbacks));
});
router.post("/projects/:id/agent/retry-stream", (req, res) => {
  const { id } = schemas.RunInitialPromptParams.parse(req.params);
  const input = schemas.RetryAgentMessageBody.parse(req.body);
  streamAgentResponse(res, id, (callbacks) => retryAgentMessage(id, input.messageId, input.model, callbacks));
});
router.post("/projects/:id/agent/run-initial-stream", (req, res) => {
  const { id } = schemas.RunInitialPromptParams.parse(req.params);
  const input = schemas.RunInitialPromptBody.parse(req.body);
  streamAgentResponse(res, id, (callbacks) => runInitialPrompt(id, input.messageId, input.model, callbacks));
});
router.post("/projects/:id/agent/run-initial", async (req, res): Promise<void> => {
  const { id } = schemas.RunInitialPromptParams.parse(req.params);
  const { messageId, model } = schemas.RunInitialPromptBody.parse(req.body);
  const result = await runInitialPrompt(id, messageId, model);
  res.json(schemas.RunInitialPromptResponse.parse(result));
});
router.post("/projects/:id/agent/cancel", (req, res) => {
  const { id } = schemas.CancelAgentParams.parse(req.params);
  const controller = activeAgents.get(id);
  controller?.abort();
  res.json(schemas.CancelAgentResponse.parse({ ok: true, message: controller ? "Cancellation requested. No proposal is applied automatically." : "No generation is currently running." }));
});
router.post("/projects/:id/agent/apply", async (req, res): Promise<void> => {
  const { id } = schemas.ApplyChangesParams.parse(req.params);
  const input = schemas.ApplyChangesBody.parse(req.body);
  res.json(schemas.ApplyChangesResponse.parse(await approveProposal(id, input.messageId)));
});
router.post("/projects/:id/agent/reject", async (req, res): Promise<void> => {
  const { id } = schemas.RejectProposalParams.parse(req.params);
  const input = schemas.RejectProposalBody.parse(req.body);
  res.json(schemas.RejectProposalResponse.parse(await rejectProposal(id, input.messageId)));
});
router.get("/projects/:id/memory", (req, res) => {
  const { id } = schemas.GetMemoryParams.parse(req.params);
  const project = projectRow(id);
  res.json(schemas.GetMemoryResponse.parse({ content: project.memory, enabled: !!project.memoryEnabled }));
});
router.put("/projects/:id/memory", (req, res) => {
  const { id } = schemas.SaveMemoryParams.parse(req.params);
  const input = schemas.SaveMemoryBody.parse(req.body);
  const enabled = input.enabled ?? !!projectRow(id).memoryEnabled;
  sqlite.prepare("UPDATE projects SET memory=?,memoryEnabled=? WHERE id=?").run(input.content, enabled ? 1 : 0, id);
  activity(id, input.content ? (enabled ? "Updated project memory" : "Disabled project memory") : "Reset project memory");
  res.json(schemas.SaveMemoryResponse.parse({ content: input.content, enabled }));
});
router.get("/projects/:id/requirements", (req, res) => {
  const { id } = schemas.ListProjectRequirementsParams.parse(req.params);
  res.json(schemas.ListProjectRequirementsResponse.parse(listProjectRequirements(id)));
});
router.get("/projects/:id/benchmarks", (req, res) => {
  const { id } = schemas.ListAiBenchmarksParams.parse(req.params);
  res.json(schemas.ListAiBenchmarksResponse.parse(listBenchmarks(id)));
});
router.post("/projects/:id/benchmarks", async (req, res): Promise<void> => {
  const { id } = schemas.RunAiBenchmarkParams.parse(req.params);
  const input = schemas.RunAiBenchmarkBody.parse(req.body);
  res.json(schemas.RunAiBenchmarkResponse.parse(await runAiBenchmark(id, input)));
});
router.put("/projects/:id/benchmarks/:benchmarkId/rating", (req, res) => {
  const { id, benchmarkId } = schemas.RateAiBenchmarkParams.parse(req.params);
  const { rating } = schemas.RateAiBenchmarkBody.parse(req.body);
  res.json(schemas.RateAiBenchmarkResponse.parse(rateBenchmark(id, benchmarkId, rating)));
});
router.post("/projects/:id/terminal", async (req, res): Promise<void> => {
  const { id } = schemas.RunCommandParams.parse(req.params);
  const input = schemas.RunCommandBody.parse(req.body);
  res.json(schemas.RunCommandResponse.parse(await runRestrictedCommand(id, input.command)));
});
router.get("/projects/:id/export", (req, res) => {
  const { id } = schemas.ExportProjectParams.parse(req.params);
  const project = projectRow(id);
  const content: Record<string, Uint8Array> = {};
  for (const file of listFiles(id)) content[file.path] = strToU8(file.content);
  const name = project.name.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 80) || "project";
  const archive = zipSync(content);
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", `attachment; filename="${name}.zip"`);
  res.setHeader("Cache-Control", "no-store");
  res.send(Buffer.from(archive));
});
function sendStaticExport(id: string, includeDocker: boolean, res: Response) {
  const output = createStaticProjectExport(id, includeDocker);
  res.status(200);
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", `attachment; filename="${output.name}"`);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Static-Export-Files", String(output.fileCount));
  res.setHeader("X-Static-Export-Skipped", String(output.skippedFiles));
  res.send(output.archive);
}
router.get("/projects/:id/static-export", (req, res) => {
  const { id } = schemas.ExportStaticProjectParams.parse(req.params);
  sendStaticExport(id, false, res);
});
router.get("/projects/:id/static-export-docker", (req, res) => {
  const { id } = schemas.ExportStaticProjectWithDockerParams.parse(req.params);
  sendStaticExport(id, true, res);
});
router.post("/projects/:id/git-bundle", async (req, res, next): Promise<void> => {
  const { id } = schemas.ExportProjectGitBundleParams.parse(req.params);
  const output = await createProjectGitBundle(id);
  res.download(output.file, output.name, {
    headers: {
      "Content-Type": "application/x-git-bundle",
      "Cache-Control": "no-store",
    },
  }, (error) => {
    removeTemporaryGitBundle(output.file);
    if (error && !res.headersSent) next(error);
  });
});
export default router;
