import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { createHash } from "node:crypto";

const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
test("built local installation serves frontend, verifies Vite/React/TypeScript, runs approved checks and persists across restarts", { timeout: 60000 }, async () => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "nexbuildiq-local-acceptance-"));
  const dataDirectory = path.join(temporary, "user-selected-data");
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let processHandle;
  let logs = "";
  const stop = async () => {
    const current = processHandle;
    processHandle = undefined;
    if (!current || current.exitCode !== null) return;
    const closed = new Promise((resolve) => current.once("exit", resolve));
    current.kill("SIGTERM");
    const timeout = setTimeout(() => current.kill("SIGKILL"), 6500);
    await closed;
    clearTimeout(timeout);
  };
  const start = async () => {
    processHandle = spawn(process.execPath, [path.join(workspace, "artifacts/api-server/dist/index.mjs"), "--local", "--data-dir", dataDirectory, "--ollama-endpoint", "http://127.0.0.1:11435"], {
      cwd: temporary, stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(port), NODE_ENV: "production" },
    });
    processHandle.stdout.on("data", (data) => { logs = (logs + data).slice(-30000); });
    processHandle.stderr.on("data", (data) => { logs = (logs + data).slice(-30000); });
    for (let retry = 0; retry < 150; retry++) {
      if (processHandle.exitCode !== null) throw new Error("Local server exited: " + logs);
      try { if ((await fetch(base + "/api/healthz")).ok) return; } catch { /* Wait for startup. */ }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("Local server did not become ready: " + logs);
  };
  const api = async (route, method = "GET", body, expected = 200) => {
    const response = await fetch(base + "/api" + route, {
      method, headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  };
  try {
    await fs.mkdir(path.join(temporary, "artifacts/nexbuildiq/dist"), { recursive: true });
    await fs.cp(path.join(workspace, "artifacts/nexbuildiq/dist/public"), path.join(temporary, "artifacts/nexbuildiq/dist/public"), { recursive: true });
    const relative = spawn(process.execPath, [path.join(workspace, "artifacts/api-server/dist/index.mjs"), "--local", "--data-dir", "relative-data"], {
      cwd: temporary, stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(port), NODE_ENV: "production" },
    });
    let relativeOutput = "";
    relative.stderr.on("data", (data) => { relativeOutput += data; });
    const relativeExit = await new Promise((resolve) => relative.once("exit", resolve));
    assert.notEqual(relativeExit, 0);
    assert.match(relativeOutput, /--data-dir must be an absolute path/);
    await assert.rejects(fs.stat(path.join(temporary, "relative-data")), "A relative data folder must not be created");
    // Start from an unrelated working directory: the install and data paths must not depend on it.
    await start();
    assert.match(logs, new RegExp("Data directory: " + dataDirectory.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(logs, /NexBuildIQ ready on http:\/\/127\.0\.0\.1:\d+ \(PID \d+\)/);
    const exported = await fetch(base + "/api/platform/export");
    assert.equal(exported.status, 200);
    const archive = unzipSync(new Uint8Array(await exported.arrayBuffer()));
    for (const required of ["setup-windows.ps1", "start-windows.ps1", "backup-windows.ps1", "restore-windows.ps1", "verify-windows.ps1", "update-windows.ps1", "VERSION.json",
      "scripts/windows-local.psm1", "scripts/validate-local-data.mjs", "scripts/find-project-data.mjs", "scripts/check-package-manager.mjs"]) {
      assert.ok(archive["NexBuildIQ/" + required], `Platform ZIP is missing ${required}`);
    }
    // Every helper a shipped PowerShell script references must also be shipped.
    for (const [name, bytes] of Object.entries(archive)) {
      if (!name.endsWith(".ps1")) continue;
      for (const match of Buffer.from(bytes).toString("utf8").matchAll(/scripts\\([\w.-]+)/g)) {
        assert.ok(archive["NexBuildIQ/scripts/" + match[1]], `${name} references scripts/${match[1]}, which is not in the ZIP`);
      }
    }
    assert.equal(Object.keys(archive).some((name) => name.includes("/data/")), false, "Private data must not be exported");
    // Every file is listed in the release manifest with its SHA-256, and README
    // carries the update command pinned to the updater's fingerprint.
    const manifest = JSON.parse(Buffer.from(archive["NexBuildIQ/release-manifest.json"]).toString("utf8"));
    const listed = Object.keys(manifest.files).sort();
    assert.deepEqual(listed, Object.keys(archive).filter((name) => name !== "NexBuildIQ/release-manifest.json").map((name) => name.slice("NexBuildIQ/".length)).sort());
    for (const name of listed) {
      assert.equal(manifest.files[name], createHash("sha256").update(archive["NexBuildIQ/" + name]).digest("hex"), name);
    }
    const readme = Buffer.from(archive["NexBuildIQ/README.md"]).toString("utf8");
    assert.ok(readme.includes(`-ne '${manifest.files["update-windows.ps1"].toUpperCase()}'`), "README update command must pin the updater hash");
    assert.ok(!readme.includes("<!-- WINDOWS-UPDATE-COMMAND -->"));
    const frontend = await fetch(base + "/");
    assert.equal(frontend.status, 200);
    assert.match(await frontend.text(), /id="root"/);
    const modelState = await api("/models");
    assert.equal(modelState.endpoint, "http://127.0.0.1:11435");
    assert.equal(modelState.connected, false, "The configured endpoint has no Ollama service; no model response is fabricated");
    const forbidden = await new Promise((resolve, reject) => {
      const request = http.get(base + "/api/healthz", { headers: { Host: "not-loopback.invalid" } }, (response) => { response.resume(); resolve(response.statusCode); });
      request.on("error", reject);
    });
    assert.equal(forbidden, 403);
    const phaseOneProject = await api("/projects", "POST", {
      name: "Phase 1 creation persistence fixture",
      templateId: "blank",
      framework: "html",
    }, 201);
    const phaseOneMarker = `phase-one-${Date.now()}`;
    await api(`/projects/${phaseOneProject.id}/files`, "PUT", {
      path: "phase1-persistence-check.txt",
      content: phaseOneMarker,
    });
    const phaseOneFiles = await api(`/projects/${phaseOneProject.id}/files`);
    assert.equal(phaseOneFiles.find((file) => file.path === "phase1-persistence-check.txt")?.content, phaseOneMarker);
    assert.equal((await fs.readdir(path.join(dataDirectory, "projects"))).includes(phaseOneProject.id), true);
    const project = await api("/projects/import", "POST", { name: "Local acceptance fixture", files: [
      { path: "index.html", content: "<!doctype html><title>Local fixture</title><h1>Local fixture</h1>" },
      { path: "addition.test.cjs", content: "const test=require('node:test');const assert=require('node:assert/strict');test('addition',()=>assert.equal(2+2,4));" },
    ] }, 201);
    const id = project.id;
    assert.equal((await fs.readdir(path.join(dataDirectory, "projects"))).includes(id), true);
    assert.equal(await fs.stat(dataDirectory).then((result) => result.isDirectory()), true);
    assert.equal((await api(`/projects/${id}/runtime`)).executionEnabled, true);
    await api(`/projects/${id}/runtime`, "POST", { approvedExecution: false }, 403);
    await api(`/projects/${id}/dependencies`, "POST", { kind: "node", approvedExecution: false }, 403);
    await api(`/projects/${id}/verification`, "POST", { kind: "node-tests" }, 403);
    const run = await api(`/projects/${id}/verification`, "POST", { kind: "node-tests", approvedExecution: true }, 202);
    let finished;
    for (let retry = 0; retry < 100; retry++) {
      const status = await api(`/projects/${id}/verification`);
      assert.equal(status.localExecutionEnabled, true);
      finished = status.runs.find((item) => item.id === run.id);
      if (finished.status !== "running") break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(finished.status, "passed", finished.output);
    assert.match(finished.output, /addition/);
    await api(`/projects/${id}/permissions`, "PUT", { profile: "assisted", confirmed: true });
    await api(`/projects/${id}/runtime`, "POST", { approvedExecution: true }, 202);
    let runtime;
    for (let retry = 0; retry < 150; retry++) {
      runtime = (await api(`/projects/${id}/runtime`)).latest;
      if (runtime.status !== "starting") break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(runtime.status, "running", runtime.output);
    const live = await fetch(runtime.previewUrl);
    assert.equal(live.status, 200);
    assert.match(await live.text(), /data-nexbuildiq-bridge/);
    const forbiddenApplicationOrigin = await fetch(base + "/api/healthz", { headers: { Origin: new URL(runtime.previewUrl).origin } });
    assert.equal(forbiddenApplicationOrigin.status, 403, "Project application origins cannot invoke platform APIs");
    await api(`/projects/${id}`, "DELETE", undefined, 409);
    // Reuse the platform's installed OSS packages in an isolated fixture: no
    // downloads, user source changes, lifecycle scripts or paid API calls.
    const vite = await api("/projects/import", "POST", { name: "Vite React TypeScript fixture", files: [
      { path: "package.json", content: '{"name":"vite-react-fixture","version":"1.0.0","type":"module","dependencies":{"vite":"*","react":"*","react-dom":"*"}}' },
      { path: "index.html", content: '<!doctype html><html><head><title>Vite fixture</title></head><body><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>' },
      { path: "main.tsx", content: 'import React from "react";import{createRoot}from"react-dom/client";const message:string="Real React TypeScript";createRoot(document.getElementById("root")!).render(<button>{message}</button>);' },
    ] }, 201);
    const fixtureModules = path.join(dataDirectory, "projects", vite.id, "node_modules");
    await fs.mkdir(fixtureModules, { recursive: true });
    for (const name of ["vite", "react", "react-dom"]) {
      const installed = await fs.realpath(path.join(workspace, "artifacts/nexbuildiq/node_modules", name));
      await fs.symlink(installed, path.join(fixtureModules, name), process.platform === "win32" ? "junction" : "dir");
    }
    await api(`/projects/${vite.id}/runtime`, "POST", { approvedExecution: true }, 202);
    let viteRun;
    for (let retry = 0; retry < 200; retry++) {
      viteRun = (await api(`/projects/${vite.id}/runtime`)).latest;
      if (viteRun.status !== "starting") break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(viteRun.status, "running", viteRun.output);
    const application = await fetch(viteRun.previewUrl);
    assert.match(await application.text(), /\/@vite\/client/);
    const transformed = await fetch(new URL("/main.tsx", viteRun.previewUrl));
    assert.equal(transformed.status, 200);
    const javascript = await transformed.text();
    assert.match(javascript, /Real React TypeScript/);
    assert.match(javascript, /createElement|jsx/);
    assert.doesNotMatch(javascript, /const message:string/);
    await stop();
    await assert.rejects(fetch(runtime.previewUrl), "Shutdown must close the application preview listener");
    await start();
    assert.equal((await api(`/projects/${id}`)).name, project.name);
    assert.equal((await api(`/projects/${id}/permissions`)).profile, "assisted");
    assert.equal((await api(`/projects/${id}/verification`)).runs.find((item) => item.id === run.id).status, "passed");
    assert.equal((await api(`/projects/${phaseOneProject.id}`)).name, "Phase 1 creation persistence fixture");
    const phaseOnePersistedFiles = await api(`/projects/${phaseOneProject.id}/files`);
    assert.equal(phaseOnePersistedFiles.find((file) => file.path === "phase1-persistence-check.txt")?.content, phaseOneMarker);
    const interrupted = (await api(`/projects/${id}/runtime`)).latest;
    assert.equal(interrupted.status, "interrupted");
    assert.equal(interrupted.previewUrl, null);
    const viteInterrupted = (await api(`/projects/${vite.id}/runtime`)).latest;
    assert.equal(viteInterrupted.status, "interrupted");
    assert.equal(viteInterrupted.previewUrl, null);
    await api(`/projects/${id}`, "DELETE");
    await api(`/projects/${phaseOneProject.id}`, "DELETE");
    await api(`/projects/${vite.id}`, "DELETE");
  } finally {
    await stop();
    await fs.rm(temporary, { recursive: true, force: true });
  }
});
