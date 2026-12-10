import express, { Router, type IRouter } from "express";
import * as schemas from "@workspace/api-zod";
import { fetchPublicGitHubArchive } from "../lib/github-import";
import { importGitBundleProject, listRemoteGitBranches } from "../lib/git-repository";

const router: IRouter = Router();

router.get("/imports/github-archive", async (req, res): Promise<void> => {
  const { url } = schemas.DownloadGitHubRepositoryArchiveQueryParams.parse(req.query);
  const archive = await fetchPublicGitHubArchive(url);
  res.status(200);
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Cache-Control", "no-store");
  res.send(Buffer.from(archive));
});
router.get("/imports/git/branches", async (req, res): Promise<void> => {
  const { url } = schemas.ListGitRemoteBranchesQueryParams.parse(req.query);
  res.json(schemas.ListGitRemoteBranchesResponse.parse(await listRemoteGitBranches(url)));
});
router.post("/projects/import-git-bundle", express.raw({ type: "application/x-git-bundle", limit: "100mb" }), async (req, res): Promise<void> => {
  const { name, branch } = schemas.ImportGitBundleProjectQueryParams.parse(req.query);
  if (!Buffer.isBuffer(req.body)) {
    res.status(415).json({ message: "Upload a .bundle file using the application/x-git-bundle content type." });
    return;
  }
  const imported = await importGitBundleProject({ name, branch, bundle: req.body });
  res.status(201).json(schemas.ImportGitBundleProjectResponse.parse(imported));
});

export default router;
