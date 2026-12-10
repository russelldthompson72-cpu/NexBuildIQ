import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  importFromClonedGitRepository,
  normalizeGitRemote,
  parseRemoteGitBranches,
  createProjectGitBundle,
  hasUnsafeGitUrlRewrite,
  importGitBundleProject,
  listRemoteGitBranches,
  parseGitBundleHeadList,
} from "../src/lib/git-repository";
import {
  checkpoint,
  dataRoot,
  listFiles,
  projectDir,
  projectRow,
  sqlite,
} from "../src/lib/local-store";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

test("Git remote URL validation allows known-host HTTPS and SSH without embedded secrets", () => {
  assert.equal(normalizeGitRemote("https://github.com/owner/repository.git"), "https://github.com/owner/repository.git");
  assert.equal(normalizeGitRemote("git@gitlab.com:team/project.git"), "git@gitlab.com:team/project.git");
  assert.equal(normalizeGitRemote("ssh://git@codeberg.org/user/project"), "ssh://git@codeberg.org/user/project");

  for (const unsafe of [
    "https://token@github.com/owner/repository",
    "https://user:password@github.com/owner/repository",
    "http://github.com/owner/repository",
    "https://example.com/owner/repository",
    "file:///tmp/repository",
    "https://127.0.0.1/owner/repository",
    "https://github.com/owner/../other",
    "https://github.com/owner/repository?token=secret",
    "ssh://git@github.com:2222/owner/repository",
  ]) {
    assert.throws(() => normalizeGitRemote(unsafe));
  }
});

test("remote branch parser finds the default branch and commit IDs", () => {
  const parsed = parseRemoteGitBranches(
    "ref: refs/heads/main\tHEAD\n" +
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\tHEAD\n" +
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\trefs/heads/main\n" +
    "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\trefs/heads/feature/editor\n",
  );
  assert.equal(parsed.defaultBranch, "main");
  assert.deepEqual(parsed.branches, [
    { name: "feature/editor", commit: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" },
    { name: "main", commit: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
  ]);
});

test("Git import blocks local URL rewrites to a different host", () => {
  const remote = "https://github.com/owner/repository";
  assert.equal(hasUnsafeGitUrlRewrite(remote, "url.https://mirror.example/repository/.insteadof\nhttps://github.com/\0"), true);
  assert.equal(hasUnsafeGitUrlRewrite(remote, "url.https://github.com/.insteadof\nhttps://github.com/\0"), false);
  assert.equal(hasUnsafeGitUrlRewrite(remote, ""), false);
});

test("private Git credentials cannot be used outside the local installation", async () => {
  const originalArgs = process.argv;
  process.argv = originalArgs.filter((value) => value !== "--local");
  try {
    await assert.rejects(
      () => listRemoteGitBranches("https://github.com/owner/private-repository"),
      (error: unknown) => (error as { status?: number }).status === 403,
    );
  } finally {
    process.argv = originalArgs;
  }
});

test("Git import selects the requested branch, filters unsafe files, and preserves history and branches", async (t) => {
  const source = fs.mkdtempSync(path.join(os.tmpdir(), "nexbuildiq-git-source-"));
  const clone = fs.mkdtempSync(path.join(os.tmpdir(), "nexbuildiq-git-clone-"));
  const repo = path.join(source, "origin");
  fs.mkdirSync(repo);
  let importedId = "";
  let restoredBundleId = "";
  let bundleFile = "";
  const enabledFlag = process.argv.includes("--local");
  if (!enabledFlag) process.argv.push("--local");
  t.after(() => {
    if (!enabledFlag) process.argv = process.argv.filter((value) => value !== "--local");
    if (importedId) {
      const directory = projectDir(importedId);
      fs.rmSync(directory, { recursive: true, force: true });
      sqlite.prepare("DELETE FROM projects WHERE id=?").run(importedId);
    }
    if (restoredBundleId) {
      const directory = projectDir(restoredBundleId);
      fs.rmSync(directory, { recursive: true, force: true });
      sqlite.prepare("DELETE FROM projects WHERE id=?").run(restoredBundleId);
    }
    if (bundleFile) fs.rmSync(bundleFile, { force: true });
    fs.rmSync(source, { recursive: true, force: true });
    fs.rmSync(clone, { recursive: true, force: true });
  });

  git(repo, "init", "-b", "main");
  git(repo, "config", "user.name", "NexBuildIQ test");
  git(repo, "config", "user.email", "test@example.invalid");
  fs.writeFileSync(path.join(repo, "README.md"), "main source\n");
  fs.writeFileSync(path.join(repo, ".env"), "SHOULD_NOT_IMPORT=secret\n");
  fs.writeFileSync(path.join(repo, ".gitattributes"), "*.bin filter=untrusted\n");
  fs.writeFileSync(path.join(repo, "private.bin"), Buffer.from([0, 1, 2, 3]));
  git(repo, "add", ".");
  git(repo, "add", "-f", ".env");
  git(repo, "commit", "-m", "main commit");
  git(repo, "branch", "feature/import");
  git(repo, "checkout", "feature/import");
  fs.writeFileSync(path.join(repo, "feature.ts"), "export const imported = true;\n");
  git(repo, "add", "feature.ts");
  git(repo, "commit", "-m", "feature commit");
  git(repo, "checkout", "main");
  git(repo, "tag", "v1.0.0");
  git(repo, "clone", "--quiet", "--no-checkout", "--branch", "feature/import", repo, clone);

  const imported = await importFromClonedGitRepository({
    name: "Imported feature",
    branch: "feature/import",
    repositoryPath: clone,
  });
  importedId = imported.project.id;
  const importedPath = projectDir(importedId);
  assert.equal(git(importedPath, "branch", "--show-current"), "feature/import");
  assert.match(git(importedPath, "log", "-1", "--format=%s"), /Imported Git branch feature\/import/);
  assert.match(git(importedPath, "log", "--all", "--format=%s"), /feature commit/);
  assert.match(git(importedPath, "log", "--all", "--format=%s"), /main commit/);
  assert.match(git(importedPath, "tag", "--list"), /v1\.0\.0/);
  assert.deepEqual(git(importedPath, "branch", "--format=%(refname:short)").split("\n").sort(), ["feature/import", "main"]);

  const files = listFiles(importedId);
  assert.deepEqual(files.map((file) => file.path).sort(), ["README.md", "feature.ts"]);
  assert.equal(imported.skippedFiles, 3);
  assert.equal(fs.existsSync(path.join(importedPath, ".gitattributes")), false);

  const rogueHookDir = path.join(importedPath, ".nexbuildiq-disabled-hooks");
  const sentinel = path.join(source, "hook-ran");
  fs.mkdirSync(rogueHookDir);
  fs.writeFileSync(path.join(rogueHookDir, "pre-commit"), `#!/bin/sh\nprintf ran > "${sentinel}"\n`, { mode: 0o755 });
  await checkpoint(importedId, "Check hook isolation");
  assert.equal(fs.existsSync(sentinel), false);

  const output = await createProjectGitBundle(importedId);
  bundleFile = output.file;
  assert.equal(fs.existsSync(bundleFile), true);
  const restored = path.join(source, "restored");
  git(source, "clone", "--quiet", "--mirror", bundleFile, restored);
  assert.match(git(restored, "log", "--all", "--format=%s"), /feature commit/);
  assert.match(git(restored, "log", "--all", "--format=%s"), /main commit/);
  assert.deepEqual(git(restored, "for-each-ref", "--format=%(refname:short)", "refs/heads/").split("\n").sort(), ["feature/import", "main"]);
  assert.equal(projectRow(importedId).name, "Imported feature");

  const branches = parseGitBundleHeadList(git(source, "bundle", "list-heads", bundleFile));
  assert.deepEqual(branches.branches.map((branch) => branch.name), ["feature/import", "main"]);
  const portable = await importGitBundleProject({
    name: "Portable restored",
    branch: "main",
    bundle: fs.readFileSync(bundleFile),
  });
  restoredBundleId = portable.project.id;
  const restoredPath = projectDir(restoredBundleId);
  assert.equal(portable.branch, "main");
  assert.equal(portable.branchCount, 2);
  assert.equal(git(restoredPath, "branch", "--show-current"), "main");
  assert.deepEqual(git(restoredPath, "branch", "--format=%(refname:short)").split("\n").sort(), ["feature/import", "main"]);
  assert.match(git(restoredPath, "log", "--all", "--format=%s"), /feature commit/);
  assert.match(git(restoredPath, "tag", "--list"), /v1\.0\.0/);
  assert.deepEqual(listFiles(restoredBundleId).map((file) => file.path), ["README.md"]);
});
