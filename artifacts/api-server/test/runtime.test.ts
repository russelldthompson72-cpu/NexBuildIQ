import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { afterEach, test } from "node:test";
import { createProject, fingerprint, writeFile, projectDir, saveSettings } from "../src/lib/local-store";

process.argv.push("--local");
const { startRuntime, stopRuntime, getRuntimeState, shutdownRuntimes } = await import("../src/lib/project-runtime");
const { dependencyPlan, installDependencies, getDependencyState, cancelDependencyInstall } = await import("../src/lib/project-dependencies");
const { startVerification, getVerificationRun } = await import("../src/lib/project-verification");
afterEach(() => shutdownRuntimes());
async function settle(id: string) {
  for (let retry = 0; retry < 250; retry++) {
    const run = getRuntimeState(id).latest!;
    if (run.status !== "starting") return run;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error("Runtime did not settle: " + getRuntimeState(id).latest?.output);
}
test("approved static applications have a real separate-origin server, preserve doctype and reject remote origins", async () => {
  const project = await createProject({ name: "real static runtime", templateId: "blank" });
  writeFile(project.id, "index.html", '<!doctype html><html><head><title>Actual fixture</title></head><body><h1>Actual fixture</h1></body></html>');
  await assert.rejects(startRuntime(project.id, { approvedExecution: false }), { status: 403 });
  await startRuntime(project.id, { approvedExecution: true });
  const run = await settle(project.id);
  assert.equal(run.status, "running", run.output);
  assert.ok(run.previewUrl?.startsWith("http://127.0.0.1:"));
  const response = await fetch(run.previewUrl!);
  const html = await response.text();
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /Actual fixture/);
  assert.match(html, /data-nexbuildiq-bridge/);
  assert.match(html, /XMLHttpRequest/);
  const bridgeScript = html.match(/<script data-nexbuildiq-bridge>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(bridgeScript, "the runtime diagnostics bridge must be injected");
  assert.doesNotThrow(() => new vm.Script(bridgeScript), "the injected diagnostics bridge must be valid JavaScript");
  assert.equal((await fetch(run.previewUrl!, { headers: { Origin: "https://not-allowed.invalid" } })).status, 403);
  assert.equal((await fetch(new URL("/package.json", run.previewUrl!))).status, 404);
  await stopRuntime(project.id);
  assert.equal(getRuntimeState(project.id).latest?.status, "stopped");
  assert.equal(getRuntimeState(project.id).latest?.previewUrl, null);
  await assert.rejects(fetch(run.previewUrl!));
});
test("an actual Node and SQLite application creates, reads, updates and retains data across restarts", async () => {
  const project = await createProject({ name: "real fullstack runtime", templateId: "blank" });
  writeFile(project.id, "server.cjs", `
const http=require('node:http');const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync('fixture.sqlite');db.exec('CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY,name TEXT)');
http.createServer(async(req,res)=>{
 if(req.url==='/api/items'&&req.method==='POST'){let body='';for await(const chunk of req)body+=chunk;db.prepare('INSERT INTO items(name) VALUES(?)').run(JSON.parse(body).name);}
 if(req.url==='/api/items/1'&&req.method==='PUT'){let body='';for await(const chunk of req)body+=chunk;db.prepare('UPDATE items SET name=? WHERE id=1').run(JSON.parse(body).name);}
 if(req.url.startsWith('/api/')){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:db.prepare('SELECT * FROM items').all(),platformSecretPresent:'SESSION_SECRET' in process.env}));return;}
 res.setHeader('Content-Type','text/html');res.end('<!doctype html><h1>SQLite application</h1>');
}).listen(53427,'0.0.0.0');`);
  const hash = fingerprint(project.id);
  await startRuntime(project.id, { approvedExecution: true });
  let run = await settle(project.id);
  assert.equal(run.status, "running", run.output);
  let url = new URL("/api/items", run.previewUrl!);
  const created = await (await fetch(url, { method: "POST", body: JSON.stringify({ name: "first" }), headers: { "content-type": "application/json" } })).json();
  assert.equal(created.items[0].name, "first");
  assert.equal(created.platformSecretPresent, false);
  const updated = await (await fetch(new URL("/api/items/1", run.previewUrl!), { method: "PUT", body: JSON.stringify({ name: "updated" }), headers: { "content-type": "application/json" } })).json();
  assert.equal(updated.items[0].name, "updated");
  assert.equal(fingerprint(project.id), hash, "Runtime database writes are not source edits");
  await stopRuntime(project.id);
  await startRuntime(project.id, { approvedExecution: true });
  run = await settle(project.id);
  assert.equal(run.status, "running", run.output);
  url = new URL("/api/items", run.previewUrl!);
  assert.equal((await (await fetch(url)).json()).items[0].name, "updated");
});
test("actual startup crashes retain diagnostics and never expose a pretend running preview", async () => {
  const project = await createProject({ name: "broken runtime", templateId: "blank" });
  writeFile(project.id, "server.js", "function broken( {");
  await startRuntime(project.id, { approvedExecution: true, entry: "server.js" });
  const failed = await settle(project.id);
  assert.equal(failed.status, "failed");
  assert.equal(failed.previewUrl, null);
  assert.match(failed.output, /SyntaxError/);
  assert.notEqual(failed.exitCode, 0);
  writeFile(project.id, "server.js", "require('node:http').createServer((q,s)=>s.end('repaired')).listen(Number(process.env.PORT));");
  await startRuntime(project.id, { approvedExecution: true, entry: "server.js" });
  const repaired = await settle(project.id);
  assert.equal(repaired.status, "running", repaired.output);
  assert.equal(await (await fetch(repaired.previewUrl!)).text(), "repaired");
});
test("missing framework dependencies fail truthfully without installing or charging for services", async () => {
  const project = await createProject({ name: "missing Vite", templateId: "blank" });
  writeFile(project.id, "package.json", '{"dependencies":{"vite":"^7.0.0"}}');
  await startRuntime(project.id, { approvedExecution: true });
  const run = await settle(project.id);
  assert.equal(run.status, "failed");
  assert.equal(run.previewUrl, null);
  assert.match(run.output, /Vite is not installed/);
});
test("real Python servers run through loopback launch control", async () => {
  const project = await createProject({ name: "real Python runtime", templateId: "blank" });
  writeFile(project.id, "app.py", `from http.server import BaseHTTPRequestHandler,HTTPServer\nclass Handler(BaseHTTPRequestHandler):\n def do_GET(self):\n  self.send_response(200);self.end_headers();self.wfile.write(b'actual Python server')\nHTTPServer(('0.0.0.0',53428),Handler).serve_forever()\n`);
  await startRuntime(project.id, { approvedExecution: true });
  const run = await settle(project.id);
  assert.equal(run.status, "running", run.output);
  assert.equal(await (await fetch(run.previewUrl!)).text(), "actual Python server");
});
test("runtime limits and per-project stop do not terminate another project's application", async () => {
  const first = await createProject({ name: "runtime one", templateId: "blank" });
  const second = await createProject({ name: "runtime two", templateId: "blank" });
  writeFile(first.id, "index.html", "<!doctype html><h1>one</h1>");
  writeFile(second.id, "index.html", "<!doctype html><h1>two</h1>");
  await startRuntime(first.id, { approvedExecution: true });
  assert.equal((await settle(first.id)).status, "running");
  await startRuntime(second.id, { approvedExecution: true });
  const secondRun = await settle(second.id);
  assert.equal(secondRun.status, "running");
  await stopRuntime(first.id);
  assert.match(await (await fetch(secondRun.previewUrl!)).text(), /two/);
  await stopRuntime(second.id);
});
test("the local runtime enforces the maximum concurrent process count regardless of request values", async () => {
  const projects = await Promise.all(["one", "two", "three", "four"].map((name) => createProject({ name: "runtime concurrency " + name, templateId: "blank" })));
  for (const project of projects) writeFile(project.id, "index.html", `<!doctype html><h1>${project.id}</h1>`);
  await startRuntime(projects[0]!.id, { approvedExecution: true });
  await startRuntime(projects[1]!.id, { approvedExecution: true });
  await startRuntime(projects[2]!.id, { approvedExecution: true });
  await Promise.all(projects.slice(0, 3).map((project) => settle(project.id)));
  await assert.rejects(startRuntime(projects[3]!.id, { approvedExecution: true }), { status: 409 });
  for (const project of projects.slice(0, 3)) await stopRuntime(project.id);
});
test("cancellation during launch preparation cannot leave a late-started process", async () => {
  const project = await createProject({ name: "cancel startup", templateId: "blank" });
  writeFile(project.id, "index.html", "<!doctype html><h1>cancelled</h1>");
  await startRuntime(project.id, { approvedExecution: true });
  await stopRuntime(project.id);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(getRuntimeState(project.id).latest?.status, "stopped");
  assert.equal(getRuntimeState(project.id).latest?.previewUrl, null);
});

async function dependencyResult(id: string) {
  for (let retry = 0; retry < 300; retry++) {
    const run = getDependencyState(id).runs[0];
    if (run?.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  cancelDependencyInstall(id);
  throw new Error("Dependency operation did not settle");
}
test("approved npm installation executes the real CLI but never package lifecycle scripts", async () => {
  const project = await createProject({ name: "approved npm", templateId: "blank" });
  writeFile(project.id, "package.json", JSON.stringify({ name: "empty-trusted-fixture", version: "1.0.0", scripts: { install: "node -e \"require('node:fs').writeFileSync('must-not-run.txt','bad')\"" } }));
  await assert.rejects(installDependencies(project.id, { kind: "node", approvedExecution: false }), { status: 403 });
  await installDependencies(project.id, { kind: "node", approvedExecution: true });
  const result = await dependencyResult(project.id);
  assert.equal(result.status, "passed", result.output);
  assert.equal(result.exitCode, 0);
  assert.equal(fs.existsSync(projectDir(project.id) + "/must-not-run.txt"), false);
  assert.match(result.output, /lifecycle scripts disabled/);
});
test("dependency tools reject URL/path/flag installers and cancel before execution safely", async () => {
  const project = await createProject({ name: "dependency safety", templateId: "blank" });
  writeFile(project.id, "package.json", '{"dependencies":{"example":"https://untrusted.invalid/package.tgz"}}');
  assert.throws(() => dependencyPlan(project.id, "node"), /public registry/);
  writeFile(project.id, "requirements.txt", "--index-url https://untrusted.invalid");
  assert.throws(() => dependencyPlan(project.id, "python"), /public package/);
  writeFile(project.id, "requirements.txt", "Flask>=3.0,<4.0");
  const python = dependencyPlan(project.id, "python");
  assert.ok(python.args.includes("--isolated"));
  assert.ok(python.args.includes("--keyring-provider=disabled"));
  assert.ok(python.args.some((value) => value.endsWith(".nexbuildiq-python")));
  writeFile(project.id, "package.json", '{"name":"cancel-fixture","version":"1.0.0"}');
  await installDependencies(project.id, { kind: "node", approvedExecution: true });
  cancelDependencyInstall(project.id);
  assert.equal((await dependencyResult(project.id)).status, "cancelled");
});
test("startup verification records actual HTTP readiness without inventing a process exit code", async () => {
  const project = await createProject({ name: "startup verification", templateId: "blank" });
  writeFile(project.id, "index.html", "<!doctype html><h1>Startup verification</h1>");
  const started = startVerification(project.id, { kind: "startup", approvedExecution: true });
  for (let retry = 0; retry < 200 && getVerificationRun(project.id, started.id).status === "running"; retry++) await new Promise((resolve) => setTimeout(resolve, 40));
  const result = getVerificationRun(project.id, started.id);
  assert.equal(result.status, "passed", result.output);
  assert.equal(result.exitCode, null);
  assert.equal(getRuntimeState(project.id).latest?.status, "running");
  assert.match(result.output, /NOT exited/);
});
test("bounded AI repair uses an actual startup error then verifies the repaired server is running", async () => {
  const originalFetch = globalThis.fetch;
  const { setProjectPermissions } = await import("../src/lib/project-permissions");
  const { startDevelopmentWorkflow, listDevelopmentWorkflows } = await import("../src/lib/development-workflow");
  const project = await createProject({ name: "startup AI repair fixture", templateId: "auto" });
  writeFile(project.id, "package.json", '{"name":"bounded-dependency-fixture","version":"1.0.0"}');
  setProjectPermissions(project.id, "assisted", true);
  saveSettings({ model: "qwen2.5-coder:7b", contextWindow: 8192, theme: "dark", autoSave: true });
  let calls = 0;
  let repairPrompt = "";
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/api/tags")) return Response.json({ models: [{ name: "qwen2.5-coder:7b", size: 1, details: { parameter_size: "7B" } }] });
    if (url.endsWith("/api/show")) return Response.json({ capabilities: ["completion"] });
    if (url.endsWith("/api/chat")) {
      calls++;
      if (calls > 1) repairPrompt = String(init?.body);
      const content = JSON.stringify({ message: "Fixture proposal", changes: [{ path: "server.js", content: calls === 1 ? "function broken( {" : "require('node:http').createServer((q,s)=>s.end('verified repaired server')).listen(Number(process.env.PORT));" }] });
      return new Response(JSON.stringify({ message: { content }, done: true }) + "\n", { headers: { "content-type": "application/x-ndjson" } });
    }
    return originalFetch(input, init);
  };
  try {
    await startDevelopmentWorkflow(project.id, { request: "Create a working HTTP server", verificationKind: "startup", confirmed: true, approvedExecution: true, installDependencies: true, maxRepairs: 1 });
    let result;
    for (let retry = 0; retry < 400; retry++) {
      result = listDevelopmentWorkflows(project.id)[0];
      if (["passed", "failed", "awaiting_approval"].includes(result.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    assert.equal(result?.status, "passed", result?.output);
    assert.equal(result?.attempts, 1);
    assert.equal(calls, 2);
    assert.match(repairPrompt, /SyntaxError/);
    assert.equal(getDependencyState(project.id).runs.length, 2);
    assert.ok(getDependencyState(project.id).runs.every((run) => run.status === "passed"));
    const live = getRuntimeState(project.id).latest!;
    assert.equal(live.status, "running", live.output);
    assert.equal(await (await originalFetch(live.previewUrl!)).text(), "verified repaired server");
  } finally { globalThis.fetch = originalFetch; }
});
