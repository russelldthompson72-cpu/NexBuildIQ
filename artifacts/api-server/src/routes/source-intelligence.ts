import { Router, type IRouter } from "express";
import * as schemas from "@workspace/api-zod";
import { getProjectIntelligence, resolveElementSource, searchProjectSources } from "../lib/project-intelligence";
import { checkpoint, fail, git, withProjectLock } from "../lib/local-store";
const router: IRouter = Router();
router.get("/projects/:id/intelligence/search/:q", (req, res) => {
  const { id, q } = schemas.SearchProjectSourcesParams.parse(req.params);
  res.json(schemas.SearchProjectSourcesResponse.parse(searchProjectSources(id, q)));
});
router.get("/projects/:id/intelligence", (req, res) => {
  const { id } = schemas.GetProjectIntelligenceParams.parse(req.params);
  res.json(schemas.GetProjectIntelligenceResponse.parse(getProjectIntelligence(id)));
});
router.post("/projects/:id/element-source", (req, res) => {
  const { id } = schemas.ResolveElementSourceParams.parse(req.params);
  res.json(schemas.ResolveElementSourceResponse.parse(resolveElementSource(id, schemas.ResolveElementSourceBody.parse(req.body))));
});
router.get("/projects/:id/branches", async (req, res): Promise<void> => {
  const { id } = schemas.ListSourceBranchesParams.parse(req.params);
  const result = await git(id, ["for-each-ref", "--format=%(refname:short)%09%(objectname)%09%(HEAD)", "refs/heads/"]);
  res.json(schemas.ListSourceBranchesResponse.parse(result.split("\n").filter(Boolean).map((line) => {
    const [name, hash, current] = line.split("\t");
    return { name, hash, current: current?.trim() === "*" };
  })));
});
router.post("/projects/:id/branches", async (req, res): Promise<void> => {
  const { id } = schemas.CreateSourceBranchParams.parse(req.params);
  const { name } = schemas.CreateSourceBranchBody.parse(req.body);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9/_-]{0,79}$/.test(name) || name.includes("//") || name.endsWith("/")) fail("Use a branch name with letters, numbers, dashes, underscores and single slashes.");
  await withProjectLock(id, async () => {
    await git(id, ["check-ref-format", "--branch", name]);
    const existing = await git(id, ["branch", "--list", name]);
    if (existing.trim()) fail("A branch with that name already exists.", 409);
    await checkpoint(id, "Before named branch " + name);
    // This command operates only inside the user's managed project repository.
    // It never creates a work branch for the NexBuildIQ implementation itself.
    await git(id, ["branch", name]);
  });
  res.status(201).json(schemas.CreateSourceBranchResponse.parse({ ok: true, message: "Named branch saved at the current checkpoint. The working source was not switched." }));
});
export default router;
