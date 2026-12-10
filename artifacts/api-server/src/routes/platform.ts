import { Router, type IRouter } from "express";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { zipSync } from "fflate";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { GetSettingsResponse, SaveSettingsBody, SaveSettingsResponse, GetModelsResponse, GetSystemResponse, GetAiMetricsResponse } from "@workspace/api-zod";
import { dataRoot, getSettings, saveSettings, platformRoot } from "../lib/local-store";
import { getModels } from "../lib/agent";
import { getAiMetrics } from "../lib/ai-metrics";
import { detectGpu } from "../lib/hardware";
import { getPerformancePolicy } from "../lib/performance-policy";

// The Windows scripts depend on these helpers; ship them together or startup,
// backup, restore and verification fail in a freshly extracted copy.
export const WINDOWS_SCRIPT_FILES = ["setup-windows.ps1", "start-windows.ps1", "backup-windows.ps1", "restore-windows.ps1", "verify-windows.ps1", "update-windows.ps1"];
export const WINDOWS_SCRIPT_HELPERS = ["scripts/windows-local.psm1", "scripts/validate-local-data.mjs", "scripts/find-project-data.mjs"];

const router: IRouter = Router();
router.get("/settings", (_req, res) => { res.json(GetSettingsResponse.parse(getSettings())); });
router.put("/settings", (req, res) => {
  res.json(SaveSettingsResponse.parse(saveSettings(SaveSettingsBody.parse(req.body))));
});
router.get("/models", async (_req, res): Promise<void> => { res.json(GetModelsResponse.parse(await getModels())); });
router.get("/ai/metrics", (_req, res) => { res.json(GetAiMetricsResponse.parse(getAiMetrics())); });
function directoryBytes(dir: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? directoryBytes(full) : fs.statSync(full).size;
  }
  return total;
}
router.get("/system", async (_req, res): Promise<void> => {
  const memoryTotal = os.totalmem();
  const memoryAvailable = os.freemem();
  const performance = getPerformancePolicy(memoryTotal, memoryAvailable, os.cpus().length);
  res.json(GetSystemResponse.parse({
    platform: os.platform(), cpuModel: os.cpus()[0]?.model ?? "Unavailable",
    cpuCores: os.cpus().length, memoryTotal, memoryUsed: memoryTotal - memoryAvailable, memoryAvailable,
    uptime: os.uptime(), nodeVersion: process.version, storageUsed: directoryBytes(dataRoot),
    gpu: await detectGpu(),
    performanceMode: performance.mode,
    recommendedContextWindow: performance.recommendedContextWindow,
    maxConcurrentRequests: performance.maxConcurrentRequests,
    recommendations: performance.recommendations,
    environment: process.argv.includes("--local") ? "Local computer running NexBuildIQ" : "Hosted development server — not your personal computer",
    executionEnabled: false,
  }));
});
router.get("/platform/export", (_req, res) => {
  const files: Record<string, Uint8Array> = {};
  const skip = new Set(["node_modules", ".git", "dist", ".replit-artifact", ".local", "data", "generated-artifacts"]);
  const topFiles = ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json", "tsconfig.json", "README.md", "DEVELOPMENT-ROADMAP.md", "PHASE-2-STATUS.md", "PHASE-3-STATUS.md", "LICENSE", ...WINDOWS_SCRIPT_FILES];
  const roots = ["artifacts/api-server", "artifacts/nexbuildiq", "lib/api-client-react", "lib/api-spec", "lib/api-zod", "lib/db"];
  function collect(relative: string) {
    const full = path.join(platformRoot, relative);
    if (!fs.existsSync(full)) return;
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(full)) {
        if (skip.has(name) || name.startsWith(".env") || name.endsWith(".tsbuildinfo")) continue;
        collect(relative + "/" + name);
      }
    } else {
      files["NexBuildIQ/" + relative] = new Uint8Array(fs.readFileSync(full));
    }
  }
  topFiles.forEach(collect);
  roots.forEach(collect);
  collect("scripts/check-package-manager.mjs");
  WINDOWS_SCRIPT_HELPERS.forEach(collect);
  files["NexBuildIQ/VERSION.json"] = new TextEncoder().encode(JSON.stringify({ commit: sourceCommit(), exportedAt: new Date().toISOString() }, null, 2) + "\n");
  files["NexBuildIQ/.gitignore"] = new TextEncoder().encode("node_modules/\ndist/\ndata/\n.env*\n*.tsbuildinfo\n");
  addReleaseMetadata(files);
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", 'attachment; filename="NexBuildIQ-source.zip"');
  res.setHeader("Cache-Control", "no-store");
  res.send(Buffer.from(zipSync(files)));
});
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
export const RELEASE_REPOSITORY = "russelldthompson72-cpu/NexBuildIQ";

export function windowsUpdateCommand(updaterHash: string, ref = "main"): string {
  return `$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.ServicePointManager]::SecurityProtocol -bor 3072; `
    + `$f="$env:TEMP\\nexbuildiq-update.ps1"; Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/${RELEASE_REPOSITORY}/${ref}/update-windows.ps1" -OutFile $f; `
    + `if ((Get-FileHash $f -Algorithm SHA256).Hash -ne '${updaterHash.toUpperCase()}') { Remove-Item $f; throw 'Download verification failed. Nothing was run.' }; `
    + `powershell -NoProfile -ExecutionPolicy Bypass -File $f`;
}

// Adds the verified update command to README and a SHA-256 manifest of every
// file, which the Windows updater checks before installing anything.
function addReleaseMetadata(files: Record<string, Uint8Array>) {
  const updater = files["NexBuildIQ/update-windows.ps1"];
  const readme = files["NexBuildIQ/README.md"];
  if (updater && readme) {
    const marker = "<!-- WINDOWS-UPDATE-COMMAND -->";
    const text = new TextDecoder().decode(readme);
    if (text.includes(marker)) {
      files["NexBuildIQ/README.md"] = new TextEncoder().encode(text.replace(marker, "```powershell\n" + windowsUpdateCommand(sha256(updater)) + "\n```"));
    }
  }
  const entries = Object.keys(files).filter((name) => name !== "NexBuildIQ/release-manifest.json").sort()
    .map((name) => [name.slice("NexBuildIQ/".length), sha256(files[name]!)] as const);
  files["NexBuildIQ/release-manifest.json"] = new TextEncoder().encode(JSON.stringify({ files: Object.fromEntries(entries) }, null, 2) + "\n");
}

function sourceCommit(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { cwd: platformRoot, encoding: "utf8", timeout: 5000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).trim() || "unknown";
  } catch { return "unknown"; }
}
export default router;
