import assert from "node:assert/strict";
import { test } from "node:test";
import { createProject, fingerprint, writeFile } from "../src/lib/local-store";

// This is the actual local-installation switch; no test-only execution bypass.
process.argv.push("--local");
const { startVerification, getVerificationRun, cancelVerification } = await import("../src/lib/project-verification");
async function waitForRun(id: string, runId: string) {
  for (let attempt = 0; attempt < 150; attempt++) {
    const result = getVerificationRun(id, runId);
    if (result.status !== "running") return result;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  cancelVerification(id);
  throw new Error("Verification did not finish");
}

test("syntax checks report a real failure and pass only after the source is repaired", async () => {
  const project = await createProject({ name: "syntax verification", templateId: "blank" });
  writeFile(project.id, "broken.js", "function broken( {");
  const failed = await waitForRun(project.id, startVerification(project.id, { kind: "syntax" }).id);
  assert.equal(failed.status, "failed");
  assert.match(failed.output, /SyntaxError/);
  writeFile(project.id, "broken.js", "function repaired() { return true; }");
  const passed = await waitForRun(project.id, startVerification(project.id, { kind: "syntax" }).id);
  assert.equal(passed.status, "passed");
  assert.equal(passed.sourceHash, fingerprint(project.id));
  assert.notEqual(failed.sourceHash, passed.sourceHash);
});

test("real Node tests require approval and retain actual failing and passing output", async () => {
  const project = await createProject({ name: "node test verification", templateId: "blank" });
  writeFile(project.id, "math.test.cjs", "const test=require('node:test'); const assert=require('node:assert/strict'); test('calculation',()=>assert.equal(2+2,5));");
  assert.throws(() => startVerification(project.id, { kind: "node-tests" }), { status: 403 });
  const failed = await waitForRun(project.id, startVerification(project.id, { kind: "node-tests", approvedExecution: true }).id);
  assert.equal(failed.status, "failed");
  assert.match(failed.output, /calculation/);
  writeFile(project.id, "math.test.cjs", "const test=require('node:test'); const assert=require('node:assert/strict'); test('calculation',()=>assert.equal(2+2,4));");
  const passed = await waitForRun(project.id, startVerification(project.id, { kind: "node-tests", approvedExecution: true }).id);
  assert.equal(passed.status, "passed");
  assert.match(passed.output, /pass 1/);
});

test("stopping verification cancels its own child and does not record a pass", async () => {
  const project = await createProject({ name: "cancel verification", templateId: "blank" });
  writeFile(project.id, "waiting.test.cjs", "const test=require('node:test');test('waiting',async()=>new Promise(()=>{}));setInterval(()=>{},1000);");
  const started = startVerification(project.id, { kind: "node-tests", approvedExecution: true });
  cancelVerification(project.id);
  const result = await waitForRun(project.id, started.id);
  assert.equal(result.status, "cancelled");
  assert.equal(result.exitCode, null);
});

test("Python syntax and unittest runs report actual failures and passes", async () => {
  const project = await createProject({ name: "python verification", templateId: "blank" });
  writeFile(project.id, "test_math.py", "import unittest\nclass MathTest(unittest.TestCase):\n def test_add(self): self.assertEqual(2+2,5)\n");
  const syntax = await waitForRun(project.id, startVerification(project.id, { kind: "python-syntax" }).id);
  assert.equal(syntax.status, "passed");
  const failed = await waitForRun(project.id, startVerification(project.id, { kind: "python-tests", approvedExecution: true }).id);
  assert.equal(failed.status, "failed");
  assert.match(failed.output, /AssertionError/);
  writeFile(project.id, "test_math.py", "import unittest\nclass MathTest(unittest.TestCase):\n def test_add(self): self.assertEqual(2+2,4)\n");
  const passed = await waitForRun(project.id, startVerification(project.id, { kind: "python-tests", approvedExecution: true }).id);
  assert.equal(passed.status, "passed");
  assert.match(passed.output, /Ran 1 test/);
});

test("package build scripts execute with real exit codes and generated output does not change source fingerprints", async () => {
  const project = await createProject({ name: "build verification", templateId: "blank" });
  writeFile(project.id, "package.json", JSON.stringify({ scripts: { build: "node build.cjs" } }));
  writeFile(project.id, "build.cjs", "const fs=require('fs');fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/out.js','generated');console.log('built actual fixture');");
  const before = fingerprint(project.id);
  const built = await waitForRun(project.id, startVerification(project.id, { kind: "build", approvedExecution: true }).id);
  assert.equal(built.status, "passed", built.output);
  assert.match(built.output, /built actual fixture/);
  assert.equal(fingerprint(project.id), before);
});
