import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import {
  activity, checkpoint, createProject, dataRoot, fail, git, platformRoot,
  projectDir, projectRow, sqlite, touchProject, validateFilePath, withProjectLock,
} from "./local-store";

const executeFile = promisify(execFile);
const ALLOWED_HOSTS = new Set(["github.com", "gitlab.com", "bitbucket.org", "codeberg.org"]);
const MAX_REMOTE_URL_LENGTH = 512;
const MAX_TREE_ENTRIES = 5_000;
const MAX_REMOTE_BRANCHES = 5_000;
const MAX_BUNDLE_BYTES = 100 * 1024 * 1024;
const MAX_IMPORT_FILES = 200;
const MAX_FILE_BYTES = 500_000;
const MAX_TOTAL_BYTES = 5 * 1024 * 1024;
const MAX_TREE_OUTPUT_BYTES = 8 * 1024 * 1024;
const IMPORT_EXCLUSIONS = [
  /(^|\/)\.env(?:\..*)?$/i,
  /secret|credential|token/i,
  /\.(?:pem|key|p12|pfx)$/i,
  /(^|\/)\.DS_Store$/i,
];
const HEX_HASH = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;

export type GitRemoteBranch = { name: string; commit: string };
export type GitRemoteBranches = { branches: GitRemoteBranch[]; defaultBranch: string };

function localGitEnvironment(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "Never",
    GIT_LFS_SKIP_SMUDGE: "1",
    GIT_SSH_COMMAND: "ssh -F none -o BatchMode=yes -o StrictHostKeyChecking=yes -o ProxyCommand=none -o PermitLocalCommand=no",
  };
}

function requireLocalGitAccess() {
  if (!process.argv.includes("--local")) {
    fail("Git credentials are available only to the loopback local installation. The hosted preview cannot access your computer's Git credentials.", 403);
  }
}

function validRepositoryPath(repositoryPath: string): boolean {
  const clean = repositoryPath.replace(/\/+$/, "").replace(/\.git$/i, "");
  const segments = clean.split("/").filter(Boolean);
  return segments.length >= 2 && segments.length <= 9 &&
    segments.every((segment) => /^[A-Za-z0-9_.-]{1,100}$/.test(segment) && segment !== "." && segment !== "..");
}

export function normalizeGitRemote(value: string): string {
  if (typeof value !== "string" || value.length > MAX_REMOTE_URL_LENGTH || /[\u0000-\u0020\u007f]/.test(value)) {
    fail("Enter a valid HTTPS or SSH Git URL from GitHub, GitLab, Bitbucket or Codeberg.", 400);
  }
  const input = value.trim();
  const scp = /^git@([a-z0-9.-]+):(.+)$/i.exec(input);
  if (scp) {
    const host = scp[1]!.toLowerCase();
    if (!ALLOWED_HOSTS.has(host) || !validRepositoryPath(scp[2]!)) {
      fail("Use a repository URL from GitHub, GitLab, Bitbucket or Codeberg.", 400);
    }
    return `git@${host}:${scp[2]!.replace(/\/+$/, "")}`;
  }

  let url: URL;
  try { url = new URL(input); } catch { return fail("Enter a valid HTTPS or SSH Git URL.", 400); }
  const host = url.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host) || url.port || url.search || url.hash ||
      (url.protocol !== "https:" && url.protocol !== "ssh:")) {
    fail("Git import supports HTTPS or SSH on GitHub, GitLab, Bitbucket and Codeberg only.", 400);
  }
  if (url.protocol === "https:" && (url.username || url.password)) {
    fail("Do not put a username, password or token in the repository URL. Use your local Git credential manager.", 400);
  }
  if (url.protocol === "ssh:" && (url.username !== "git" || url.password)) {
    fail("Use an SSH repository URL for the git account, without embedded credentials.", 400);
  }
  if (!validRepositoryPath(url.pathname)) {
    fail("Enter a repository URL, not a branch, file or web page URL.", 400);
  }
  const repositoryPath = url.pathname.replace(/\/+$/, "");
  return url.protocol === "https:"
    ? `https://${host}${repositoryPath}`
    : `ssh://git@${host}${repositoryPath}`;
}

function remoteIdentity(value: string) {
  const scp = /^git@([a-z0-9.-]+):/i.exec(value);
  if (scp) return { protocol: "ssh:", host: scp[1]!.toLowerCase() };
  const url = new URL(value);
  return { protocol: url.protocol, host: url.hostname.toLowerCase() };
}

export function hasUnsafeGitUrlRewrite(remote: string, configOutput: string): boolean {
  const original = remoteIdentity(remote);
  for (const entry of configOutput.split("\0").filter(Boolean)) {
    const separator = entry.indexOf("\n");
    if (separator < 0) continue;
    const key = entry.slice(0, separator);
    const prefix = entry.slice(separator + 1);
    if (!key.startsWith("url.") || !key.endsWith(".insteadof") || !prefix || !remote.startsWith(prefix)) continue;
    const base = key.slice(4, -".insteadof".length);
    try {
      const rewritten = normalizeGitRemote(base + remote.slice(prefix.length));
      const identity = remoteIdentity(rewritten);
      if (identity.protocol !== original.protocol || identity.host !== original.host) return true;
    } catch {
      return true;
    }
  }
  return false;
}

async function rejectUnsafeGitUrlRewrite(remote: string) {
  let output = "";
  try {
    const result = await executeFile("git", ["config", "--null", "--get-regexp", "^url\\..*\\.insteadof$"], {
      cwd: platformRoot,
      env: localGitEnvironment(),
      timeout: 10_000,
      maxBuffer: 256 * 1024,
      windowsHide: true,
    });
    output = result.stdout;
  } catch (error) {
    if ((error as { code?: number }).code !== 1) gitAccessError(error);
  }
  if (hasUnsafeGitUrlRewrite(remote, output)) {
    fail("A local Git URL rewrite would send this repository to a different host. Remove that rewrite or use a direct repository URL.", 400);
  }
}

export function parseRemoteGitBranches(output: string): GitRemoteBranches {
  const branches = new Map<string, string>();
  let defaultBranch = "";
  for (const line of output.split(/\r?\n/)) {
    if (!line) continue;
    const symref = /^ref: refs\/heads\/(.+)\tHEAD$/.exec(line);
    if (symref) {
      defaultBranch = symref[1]!;
      continue;
    }
    const ref = /^([a-f0-9]{40}|[a-f0-9]{64})\trefs\/heads\/(.+)$/i.exec(line);
    if (ref) branches.set(ref[2]!, ref[1]!.toLowerCase());
  }
  const result = [...branches].map(([name, commit]) => ({ name, commit })).sort((a, b) => a.name.localeCompare(b.name));
  if (!result.length) fail("This repository has no visible branches, or the local Git credentials could not access it.", 404);
  if (result.length > MAX_REMOTE_BRANCHES) fail(`This repository has more than ${MAX_REMOTE_BRANCHES} branches.`, 413);
  if (!result.some((branch) => branch.name === defaultBranch)) defaultBranch = result[0]!.name;
  return { branches: result, defaultBranch };
}

export function parseGitBundleHeadList(output: string): GitRemoteBranches {
  const branches = new Map<string, string>();
  let headCommit = "";
  for (const line of output.split(/\r?\n/)) {
    const match = /^([a-f0-9]{40}|[a-f0-9]{64})\s+(\S+)$/.exec(line.trim());
    if (!match) continue;
    const commit = match[1]!.toLowerCase();
    const ref = match[2]!;
    if (ref === "HEAD") headCommit = commit;
    else if (ref.startsWith("refs/heads/")) branches.set(ref.slice("refs/heads/".length), commit);
  }
  const result = [...branches].map(([name, commit]) => ({ name, commit })).sort((a, b) => a.name.localeCompare(b.name));
  if (!result.length) fail("This Git bundle has no branches that NexBuildIQ can restore.", 400);
  if (result.length > MAX_REMOTE_BRANCHES) fail(`This Git bundle has more than ${MAX_REMOTE_BRANCHES} branches.`, 413);
  const defaultBranch = result.find((branch) => branch.commit === headCommit)?.name ?? result[0]!.name;
  return { branches: result, defaultBranch };
}

async function runGitText(
  args: string[],
  cwd: string,
  timeout = 30_000,
  maxBuffer = 2 * 1024 * 1024,
): Promise<string> {
  const { stdout } = await executeFile("git", args, {
    cwd,
    env: localGitEnvironment(),
    timeout,
    maxBuffer,
    windowsHide: true,
  });
  return stdout.trim();
}

async function runGitBuffer(
  args: string[],
  cwd: string,
  maxBuffer: number,
  timeout = 30_000,
): Promise<Buffer> {
  const result = await executeFile("git", args, {
    cwd,
    encoding: "buffer",
    env: localGitEnvironment(),
    timeout,
    maxBuffer,
    windowsHide: true,
  });
  return Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout);
}

function gitAccessError(error: unknown): never {
  if ((error as { code?: string })?.code === "ENOENT") {
    fail("Git was not found. Install Git for Windows, then restart NexBuildIQ.", 503);
  }
  if ((error as { killed?: boolean })?.killed) {
    fail("The Git operation timed out. Check the network and try again.", 504);
  }
  fail("Git could not access this repository. Check the URL and confirm a local Git credential manager or SSH key already has access. NexBuildIQ does not ask for or store a token.", 403);
}

export async function listRemoteGitBranches(value: string): Promise<GitRemoteBranches> {
  requireLocalGitAccess();
  const remote = normalizeGitRemote(value);
  await rejectUnsafeGitUrlRewrite(remote);
  try {
    const output = await runGitText(
      ["-c", "protocol.file.allow=never", "-c", "protocol.ext.allow=never", "-c", `core.hooksPath=${path.join(dataRoot, ".nexbuildiq-disabled-hooks")}`,
        "ls-remote", "--symref", remote, "HEAD", "refs/heads/*"],
      platformRoot,
      45_000,
      2 * 1024 * 1024,
    );
    return parseRemoteGitBranches(output);
  } catch (error) {
    if ((error as { status?: number }).status) throw error;
    gitAccessError(error);
  }
}

type ProjectSourceFile = { path: string; content: string };

async function readSelectedBranchFiles(repositoryPath: string, commit: string) {
  const tree = await runGitBuffer(
    ["ls-tree", "-r", "-z", "--full-tree", commit],
    repositoryPath,
    MAX_TREE_OUTPUT_BYTES,
    60_000,
  );
  const entries = tree.toString("utf8").split("\0").filter(Boolean);
  if (entries.length > MAX_TREE_ENTRIES) fail(`This repository branch has more than ${MAX_TREE_ENTRIES} files.`, 413);
  const files: ProjectSourceFile[] = [];
  let skipped = 0;
  let totalBytes = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });

  for (const entry of entries) {
    const separator = entry.indexOf("\t");
    if (separator < 0) { skipped++; continue; }
    const [mode, type, hash] = entry.slice(0, separator).split(" ");
    const relative = entry.slice(separator + 1);
    if (type !== "blob" || (mode !== "100644" && mode !== "100755")) { skipped++; continue; }
    if (relative.includes("\uFFFD") || relative.toLowerCase().endsWith("/.gitattributes") ||
        relative.toLowerCase() === ".gitattributes" || IMPORT_EXCLUSIONS.some((pattern) => pattern.test(relative))) {
      skipped++;
      continue;
    }
    try { validateFilePath(relative); } catch { skipped++; continue; }
    if (files.length >= MAX_IMPORT_FILES) { skipped++; continue; }

    let bytes: Buffer;
    try {
      bytes = await runGitBuffer(["cat-file", "blob", hash!], repositoryPath, MAX_FILE_BYTES + 1);
    } catch {
      skipped++;
      continue;
    }
    if (bytes.length > MAX_FILE_BYTES || totalBytes + bytes.length > MAX_TOTAL_BYTES || bytes.includes(0)) {
      skipped++;
      continue;
    }
    try {
      const content = decoder.decode(bytes);
      files.push({ path: relative, content });
      totalBytes += bytes.length;
    } catch {
      skipped++;
    }
  }

  if (!files.length) fail("The selected branch has no eligible UTF-8 text source files.", 400);
  return { files, skipped };
}

async function makeLocalBranches(projectId: string) {
  const remoteRefs = await git(projectId, ["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin/"]);
  const localRefs = await git(projectId, ["for-each-ref", "--format=%(refname:short)", "refs/heads/"]);
  const localBranches = new Set(localRefs.split("\n").map((value) => value.trim()).filter(Boolean));
  for (const ref of remoteRefs.split("\n").map((value) => value.trim()).filter(Boolean)) {
    if (ref === "origin/HEAD" || !ref.startsWith("origin/")) continue;
    const branchName = ref.slice("origin/".length);
    const branchRef = `refs/heads/${branchName}`;
    try { await git(projectId, ["check-ref-format", branchRef]); } catch { continue; }
    if (localBranches.has(branchName)) continue;
    try {
      const commit = await git(projectId, ["rev-parse", "--verify", `${ref}^{commit}`]);
      if (!HEX_HASH.test(commit)) continue;
      await git(projectId, ["update-ref", branchRef, commit]);
      localBranches.add(branchName);
    } catch { /* Preserve other valid branches if one ref cannot be restored. */ }
  }
  return localBranches.size;
}

function removeImportedProject(projectId: string) {
  try { fs.rmSync(projectDir(projectId), { recursive: true, force: true }); } catch { /* Continue metadata cleanup. */ }
  sqlite.prepare("DELETE FROM activity WHERE projectId=?").run(projectId);
  sqlite.prepare("DELETE FROM projects WHERE id=?").run(projectId);
}

export async function importFromClonedGitRepository(input: {
  name: string;
  branch: string;
  repositoryPath: string;
}) {
  const repository = path.resolve(input.repositoryPath);
  const gitDirectory = path.join(repository, ".git");
  if (!fs.existsSync(gitDirectory) || !fs.lstatSync(gitDirectory).isDirectory()) {
    fail("The downloaded Git repository is incomplete.", 400);
  }
  const branch = input.branch;
  if (!branch || branch.length > 250) fail("Choose a valid repository branch.", 400);

  let commit: string;
  try {
    commit = await runGitText(["rev-parse", "--verify", `refs/heads/${branch}^{commit}`], repository);
    if (!HEX_HASH.test(commit)) fail("The selected branch did not resolve to a valid Git commit.", 400);
  } catch (error) {
    if ((error as { status?: number }).status) throw error;
    fail("The selected branch is not available in the downloaded Git repository.", 400);
  }

  const { files, skipped } = await readSelectedBranchFiles(repository, commit);
  const created = await createProject(
    { name: input.name, templateId: "blank", description: `Imported Git branch ${branch}` },
    files,
  );
  const projectPath = projectDir(created.id);
  const targetGit = path.join(projectPath, ".git");
  const backupGit = path.join(projectPath, `.nexbuildiq-original-git-${randomUUID()}`);
  let branchCount = 0;

  try {
    await withProjectLock(created.id, async () => {
      fs.renameSync(targetGit, backupGit);
      try {
        fs.cpSync(gitDirectory, targetGit, { recursive: true, force: false, errorOnExist: true });
      } catch (error) {
        fs.rmSync(targetGit, { recursive: true, force: true });
        fs.renameSync(backupGit, targetGit);
        throw error;
      }
      fs.rmSync(backupGit, { recursive: true, force: true });

      sqlite.prepare("DELETE FROM checkpoints WHERE projectId=?").run(created.id);
      await git(created.id, ["reset", "--mixed", "--quiet", commit]);
      branchCount = await makeLocalBranches(created.id);
      await checkpoint(created.id, `Imported Git branch ${branch}`);
      touchProject(created.id);
      activity(created.id, `Imported Git history from branch ${branch}`);
    });
  } catch (error) {
    removeImportedProject(created.id);
    throw error;
  }

  return {
    project: created,
    branch,
    branchCount,
    skippedFiles: skipped,
    message: `Imported ${files.length} text files and preserved Git history for ${branchCount} branches.`,
  };
}

export async function importGitProject(input: { name: string; url: string; branch: string }) {
  requireLocalGitAccess();
  const remote = normalizeGitRemote(input.url);
  if (!input.name.trim() || input.name.length > 100) fail("Enter a project name between 1 and 100 characters.", 400);
  const discovered = await listRemoteGitBranches(remote);
  if (!discovered.branches.some((entry) => entry.name === input.branch)) {
    fail("Choose a branch listed for this repository, then retry the import.", 400);
  }

  const temporaryRoot = fs.mkdtempSync(path.join(dataRoot, ".nexbuildiq-git-import-"));
  const clonedRepository = path.join(temporaryRoot, "repository");
  try {
    await runGitText(
      ["-c", "protocol.file.allow=never", "-c", "protocol.ext.allow=never", "-c", `core.hooksPath=${path.join(dataRoot, ".nexbuildiq-disabled-hooks")}`,
        "clone", "--quiet", "--no-checkout", "--branch=" + input.branch, remote, clonedRepository],
      platformRoot,
      10 * 60_000,
      2 * 1024 * 1024,
    );
    const imported = await importFromClonedGitRepository({
      name: input.name.trim(),
      branch: input.branch,
      repositoryPath: clonedRepository,
    });
    if (imported.branchCount !== discovered.branches.length) {
      removeImportedProject(imported.project.id);
      fail("Git did not preserve every advertised branch. The project import was rolled back.", 500);
    }
    return imported;
  } catch (error) {
    if ((error as { status?: number }).status) throw error;
    gitAccessError(error);
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
}

export async function importGitBundleProject(input: { name: string; branch: string; bundle: Buffer }) {
  requireLocalGitAccess();
  if (!input.name.trim() || input.name.length > 100) fail("Enter a project name between 1 and 100 characters.", 400);
  if (!input.bundle.length || input.bundle.length > MAX_BUNDLE_BYTES) fail("Choose a non-empty Git bundle that is 100 MB or smaller.", 413);
  if (!input.branch || input.branch.length > 250) fail("Choose a valid branch from the Git bundle.", 400);

  const temporaryRoot = fs.mkdtempSync(path.join(dataRoot, ".nexbuildiq-git-bundle-import-"));
  const bundlePath = path.join(temporaryRoot, "upload.bundle");
  const verificationRepository = path.join(temporaryRoot, "verification.git");
  const clonedRepository = path.join(temporaryRoot, "repository");
  let stage = "validation";
  try {
    fs.writeFileSync(bundlePath, input.bundle, { flag: "wx" });
    await runGitText(["init", "--quiet", "--bare", "--template=", verificationRepository], temporaryRoot);
    await runGitText(["bundle", "verify", bundlePath], verificationRepository, 10 * 60_000, 8 * 1024 * 1024);
    stage = "branch discovery";
    const discovered = parseGitBundleHeadList(
      await runGitText(["bundle", "list-heads", bundlePath], temporaryRoot, 60_000, 2 * 1024 * 1024),
    );
    if (!discovered.branches.some((entry) => entry.name === input.branch)) {
      fail("Choose a branch included in this Git bundle, then retry the import.", 400);
    }
    stage = "restore";
    await runGitText(
      ["-c", "protocol.file.allow=always", "-c", "protocol.ext.allow=never",
        "-c", `core.hooksPath=${path.join(dataRoot, ".nexbuildiq-disabled-hooks")}`,
        "clone", "--quiet", "--no-checkout", "--branch=" + input.branch, bundlePath, clonedRepository],
      temporaryRoot,
      10 * 60_000,
      8 * 1024 * 1024,
    );
    const imported = await importFromClonedGitRepository({
      name: input.name.trim(),
      branch: input.branch,
      repositoryPath: clonedRepository,
    });
    stage = "branch verification";
    if (imported.branchCount !== discovered.branches.length) {
      removeImportedProject(imported.project.id);
      fail("Git did not preserve every bundled branch. The project import was rolled back.", 500);
    }
    return imported;
  } catch (error) {
    if ((error as { status?: number }).status) throw error;
    fail(`Git bundle ${stage} failed. The file may be incomplete or incompatible with the installed Git version.`, 400);
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
}

function projectDownloadName(name: string, suffix: string) {
  const stem = name.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "project";
  return `${stem}${suffix}`;
}

export async function createProjectGitBundle(projectId: string) {
  requireLocalGitAccess();
  const filename = projectDownloadName(projectRow(projectId).name, ".bundle");
  const output = path.join(dataRoot, `${randomUUID()}.bundle`);
  try {
    await withProjectLock(projectId, async () => {
      await checkpoint(projectId, "Before Git history export");
      await runGitText(["bundle", "create", output, "--all"], projectDir(projectId), 10 * 60_000, 8 * 1024 * 1024);
      await runGitText(["bundle", "verify", output], projectDir(projectId), 10 * 60_000, 8 * 1024 * 1024);
    });
    return { file: output, name: filename };
  } catch (error) {
    fs.rmSync(output, { force: true });
    if ((error as { status?: number }).status) throw error;
    fail("Could not create a complete Git history bundle. Check the project repository and available disk space.", 500);
  }
}

export function removeTemporaryGitBundle(file: string) {
  if (!path.resolve(file).startsWith(path.resolve(dataRoot) + path.sep)) return;
  fs.rmSync(file, { force: true });
}
