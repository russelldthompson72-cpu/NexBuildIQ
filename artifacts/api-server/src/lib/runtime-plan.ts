import fs from "node:fs";
import path from "node:path";
import { fail, listFiles, projectDir, safeFile } from "./local-store";
import { runtimeSupport } from "./runtime-support";
import { npmCommand } from "./verification-commands";

export function runtimePlan(id: string, port: number, entry?: string) {
  const files = listFiles(id);
  const support = runtimeSupport();
  const python = process.platform === "win32" ? "python" : "python3";
  const root = projectDir(id);
  const result = (framework: string, command: string, args: string[]) => ({ framework, command, args, nodeGuard: support.nodeGuard });
  if (entry) {
    const file = files.find((file) => file.path === entry);
    if (!file) fail("The selected entry must be an existing managed source file.", 422);
    if (/\.(js|mjs|cjs|ts)$/.test(entry)) return result("Node.js", process.execPath, [safeFile(id, entry)]);
    if (/\.py$/.test(entry)) return result("Python", python, ["-u", support.pythonLauncher, "file", safeFile(id, entry)]);
    fail("An explicit entry must be JavaScript, Node-compatible TypeScript, or Python.", 422);
  }
  const manifest = files.find((file) => file.path === "package.json");
  if (manifest) {
    let pkg;
    try { pkg = JSON.parse(manifest.content); } catch { return fail("package.json is not valid JSON.", 422); }
    const dependencies = { ...pkg.dependencies, ...pkg.devDependencies };
    if (dependencies.vite) {
      const cli = path.join(root, "node_modules/vite/bin/vite.js");
      if (!fs.existsSync(cli)) fail("Vite is not installed in this project. Approve local dependency installation first.", 422);
      return result("Vite / React / TypeScript", process.execPath, [cli, "--host", "127.0.0.1", "--port", String(port), "--strictPort"]);
    }
    if (dependencies.next) {
      const cli = path.join(root, "node_modules/next/dist/bin/next");
      if (!fs.existsSync(cli)) fail("Next.js is not installed in this project. Approve local dependency installation first.", 422);
      return result("Next.js", process.execPath, [cli, "dev", "--hostname", "127.0.0.1", "--port", String(port)]);
    }
    const script = typeof pkg.scripts?.dev === "string" ? "dev" : typeof pkg.scripts?.start === "string" ? "start" : undefined;
    if (script) {
      const npm = npmCommand();
      return result("Node package script", npm.command, [...npm.args, "run", script]);
    }
  }
  const pythonFile = ["app.py", "main.py", "server.py"].map((name) => files.find((file) => file.path === name)).find(Boolean);
  if (pythonFile) {
    const name = pythonFile.path.slice(0, -3);
    if (/\bFastAPI\s*\(/.test(pythonFile.content)) return result("FastAPI", python, ["-u", support.pythonLauncher, "module", "uvicorn", `${name}:app`, "--host", "127.0.0.1", "--port", String(port)]);
    if (/\bFlask\s*\(/.test(pythonFile.content)) return result("Flask", python, ["-u", support.pythonLauncher, "module", "flask", "--app", `${name}:app`, "run", "--host", "127.0.0.1", "--port", String(port), "--no-reload"]);
    return result("Python", python, ["-u", support.pythonLauncher, "file", safeFile(id, pythonFile.path)]);
  }
  // An obvious backend entry must not silently fall back to index.html when
  // syntax damage removes its listen() expression. That would hide the error
  // and falsely verify only a static page instead of the requested application.
  const nodeFile = ["server.js", "server.mjs", "server.cjs", "server.ts"].find((name) => files.some((file) => file.path === name))
    ?? ["index.js", "index.mjs", "app.js"].find((name) => files.some((file) => file.path === name && /(?:createServer|\.listen\s*\()/.test(file.content)));
  if (nodeFile) return result("Node.js", process.execPath, [safeFile(id, nodeFile)]);
  if (files.some((file) => file.path === "index.html")) return result("HTML / CSS / JavaScript", process.execPath, [support.staticServer]);
  return fail("No runnable entry was detected. Use package.json dev/start, a supported Python app, root index.html, or select a server entry. A process must listen on PORT.", 422);
}
