import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { unzipSync } from "fflate";
import { createProject, projectDir, sqlite } from "../src/lib/local-store";
import { createStaticProjectExport } from "../src/lib/static-export";

test("static export packages built assets, excludes credentials, and makes Docker files opt-in", async (t) => {
  const project = await createProject({ name: "Static package test", templateId: "blank" }, [
    { path: "index.html", content: "<!doctype html><title>source</title>" },
  ]);
  const root = projectDir(project.id);
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    sqlite.prepare("DELETE FROM projects WHERE id=?").run(project.id);
  });
  const output = path.join(root, "dist");
  fs.mkdirSync(path.join(output, "assets"), { recursive: true });
  fs.writeFileSync(path.join(output, "index.html"), "<!doctype html><title>built</title>");
  fs.writeFileSync(path.join(output, "assets", "logo.png"), Buffer.from([1, 2, 3, 4]));
  fs.writeFileSync(path.join(output, ".env.local"), "TOKEN=must-not-export");
  fs.mkdirSync(path.join(output, "secrets"), { recursive: true });
  fs.writeFileSync(path.join(output, "secrets", "api-token.json"), "{\"token\":\"private\"}");

  const plain = createStaticProjectExport(project.id, false);
  const plainFiles = unzipSync(new Uint8Array(plain.archive));
  assert.match(Buffer.from(plainFiles["site/index.html"]!).toString("utf8"), /built/);
  assert.deepEqual([...plainFiles["site/assets/logo.png"]!], [1, 2, 3, 4]);
  assert.equal(plainFiles["site/.env.local"], undefined);
  assert.equal(plainFiles["Dockerfile"], undefined);
  assert.equal(plain.skippedFiles, 2);
  assert.equal(plain.fileCount, 2);

  const docker = createStaticProjectExport(project.id, true);
  const dockerFiles = unzipSync(new Uint8Array(docker.archive));
  assert.match(Buffer.from(dockerFiles.Dockerfile!).toString("utf8"), /FROM nginx:alpine/);
  assert.equal(docker.includeDocker, true);
});

test("static export rejects projects without a root or built index.html", async (t) => {
  const project = await createProject({ name: "No static output", templateId: "blank" }, [
    { path: "README.md", content: "Source only." },
  ]);
  t.after(() => {
    fs.rmSync(projectDir(project.id), { recursive: true, force: true });
    sqlite.prepare("DELETE FROM projects WHERE id=?").run(project.id);
  });
  assert.throws(() => createStaticProjectExport(project.id), /needs a root index\.html/);
});
