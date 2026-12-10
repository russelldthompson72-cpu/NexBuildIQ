import { Router, type IRouter } from "express";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import * as schemas from "@workspace/api-zod";
import {
  activity, checkpoint, fail, git, projectDir, safeFile, sqlite, touchProject,
  validateFilePath, withProjectLock, writeFile,
} from "../lib/local-store";

const router: IRouter = Router();
const executeFile = promisify(execFile);
const MAX_SOURCE_BYTES = 500_000;

type StoredCheckpoint = { id: string; name: string; createdAt: string; hash: string };

function storedCheckpoint(id: string, checkpointId: string): StoredCheckpoint {
  const record = sqlite.prepare(
    "SELECT id,name,createdAt,hash FROM checkpoints WHERE id=? AND projectId=?",
  ).get(checkpointId, id) as StoredCheckpoint | undefined;
  if (!record) fail("File version not found.", 404);
  return record;
}

async function readCheckpointFile(id: string, hash: string, relative: string): Promise<string> {
  try {
    const { stdout } = await executeFile("git", ["show", `${hash}:${relative}`], {
      cwd: projectDir(id),
      timeout: 10_000,
      maxBuffer: MAX_SOURCE_BYTES * 4 + 1,
      encoding: "buffer",
      windowsHide: true,
    });
    const bytes = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
    if (bytes.length > MAX_SOURCE_BYTES) fail("This saved version is larger than the supported text-file limit.", 413);
    if (bytes.includes(0)) fail("This saved version is binary and cannot be opened in the text editor.", 415);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return fail("This saved version is not valid UTF-8 text.", 415);
    }
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) throw error;
    return fail("This file is not present in that checkpoint.", 404);
  }
}

router.post("/projects/:id/file-history", async (req, res): Promise<void> => {
  const { id } = schemas.ListFileVersionsParams.parse(req.params);
  const { path } = schemas.ListFileVersionsBody.parse(req.body);
  const relative = validateFilePath(path);
  safeFile(id, relative);
  const history = await git(id, ["log", "-n", "50", "--format=%H", "--name-status", "--", relative]);
  const versions: { checkpointId: string; name: string; createdAt: string }[] = [];
  let hash = "";
  for (const rawLine of history.split("\n")) {
    const line = rawLine.trimEnd();
    if (/^[a-f0-9]{40}$/i.test(line)) {
      hash = line;
      continue;
    }
    if (!hash || !line) continue;
    const [status, ...changedPath] = line.split("\t");
    if (status.startsWith("D") || changedPath.at(-1) !== relative) continue;
    const record = sqlite.prepare(
      "SELECT id,name,createdAt,hash FROM checkpoints WHERE projectId=? AND hash=?",
    ).get(id, hash) as StoredCheckpoint | undefined;
    if (record) versions.push({ checkpointId: record.id, name: record.name, createdAt: record.createdAt });
    hash = "";
  }
  res.json(schemas.ListFileVersionsResponse.parse(versions));
});

router.post("/projects/:id/file-history/content", async (req, res): Promise<void> => {
  const { id } = schemas.GetFileVersionContentParams.parse(req.params);
  const input = schemas.GetFileVersionContentBody.parse(req.body);
  const relative = validateFilePath(input.path);
  safeFile(id, relative);
  const record = storedCheckpoint(id, input.checkpointId);
  const content = await readCheckpointFile(id, record.hash, relative);
  res.json(schemas.GetFileVersionContentResponse.parse({
    checkpointId: record.id,
    name: record.name,
    createdAt: record.createdAt,
    path: relative,
    content,
  }));
});

router.post("/projects/:id/file-history/restore", async (req, res): Promise<void> => {
  const { id } = schemas.RestoreFileVersionParams.parse(req.params);
  const input = schemas.RestoreFileVersionBody.parse(req.body);
  const relative = validateFilePath(input.path);
  const result = await withProjectLock(id, async () => {
    const record = storedCheckpoint(id, input.checkpointId);
    const content = await readCheckpointFile(id, record.hash, relative);
    const destination = safeFile(id, relative);
    if (fs.existsSync(destination) && fs.readFileSync(destination, "utf8") === content) {
      return { ok: true, message: "The current file already matches this saved version." };
    }
    await checkpoint(id, "Before restoring " + relative);
    writeFile(id, relative, content);
    touchProject(id);
    activity(id, "Restored " + relative + " from file history");
    return { ok: true, message: "File restored. A safety checkpoint was saved first." };
  });
  res.json(schemas.RestoreFileVersionResponse.parse(result));
});

export default router;
