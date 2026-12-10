import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const packageDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tempDir = await mkdtemp(path.join(os.tmpdir(), "nexbuildiq-agent-tests-"));
const agentBundlePath = path.join(tempDir, "agent.test.mjs");
const databaseBundlePath = path.join(tempDir, "database.test.mjs");
const githubImportBundlePath = path.join(tempDir, "github-import.test.mjs");
const verificationBundlePath = path.join(tempDir, "verification.test.mjs");
const runtimeBundlePath = path.join(tempDir, "runtime.test.mjs");
const modelRoutingBundlePath = path.join(tempDir, "model-routing.test.mjs");
const hardwareBundlePath = path.join(tempDir, "hardware.test.mjs");
const documentationBundlePath = path.join(tempDir, "documentation.test.mjs");
const conversationSummaryBundlePath = path.join(tempDir, "conversation-summary.test.mjs");
const performancePolicyBundlePath = path.join(tempDir, "performance-policy.test.mjs");
const gitRepositoryBundlePath = path.join(tempDir, "git-repository.test.mjs");
const editorEngineBundlePath = path.join(tempDir, "editor-engine.test.mjs");
const modelProviderBundlePath = path.join(tempDir, "model-provider.test.mjs");
const staticExportBundlePath = path.join(tempDir, "static-export.test.mjs");

try {
  await build({
    entryPoints: {
      "agent.test": path.join(packageDir, "test/agent.test.ts"),
      "database.test": path.join(packageDir, "test/database.test.ts"),
      "github-import.test": path.join(packageDir, "test/github-import.test.ts"),
      "verification.test": path.join(packageDir, "test/verification.test.ts"),
      "runtime.test": path.join(packageDir, "test/runtime.test.ts"),
      "model-routing.test": path.join(packageDir, "test/model-routing.test.ts"),
      "hardware.test": path.join(packageDir, "test/hardware.test.ts"),
      "documentation.test": path.join(packageDir, "test/documentation.test.ts"),
      "conversation-summary.test": path.join(packageDir, "test/conversation-summary.test.ts"),
      "performance-policy.test": path.join(packageDir, "test/performance-policy.test.ts"),
      "git-repository.test": path.join(packageDir, "test/git-repository.test.ts"),
      "editor-engine.test": path.join(packageDir, "test/editor-engine.test.ts"),
      "model-provider.test": path.join(packageDir, "test/model-provider.test.ts"),
      "static-export.test": path.join(packageDir, "test/static-export.test.ts"),
    },
    outdir: tempDir,
    bundle: true,
    platform: "node",
    format: "esm",
    outExtension: { ".js": ".mjs" },
    external: ["node:*", "typescript"],
    sourcemap: "inline",
  });

  const result = spawnSync(process.execPath, ["--test", "--test-concurrency=1", agentBundlePath, databaseBundlePath, githubImportBundlePath, verificationBundlePath, runtimeBundlePath, modelRoutingBundlePath, hardwareBundlePath, documentationBundlePath, conversationSummaryBundlePath, performancePolicyBundlePath, gitRepositoryBundlePath, editorEngineBundlePath, modelProviderBundlePath, staticExportBundlePath], {
    cwd: tempDir,
    stdio: "inherit",
    env: { ...process.env, NODE_OPTIONS: "", NODE_PATH: path.resolve(packageDir, "../../node_modules") },
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(tempDir, { recursive: true, force: true });
}
