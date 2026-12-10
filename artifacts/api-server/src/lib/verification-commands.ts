import fs from "node:fs";
import path from "node:path";
import { fail, listFiles, projectDir, safeFile } from "./local-store";

export type VerificationKind = "syntax" | "node-tests" | "python-syntax" | "python-tests" | "build" | "project-tests" | "browser-tests" | "startup";
export const verificationKinds: VerificationKind[] = ["syntax", "node-tests", "python-syntax", "python-tests", "build", "project-tests", "browser-tests", "startup"];
export const syntaxOnly = (kind: VerificationKind) => kind === "syntax" || kind === "python-syntax";
export type VerificationCommand = { command: string; args: string[]; label: string };

export function npmCommand(): { command: string; args: string[] } {
  const nodeDirectory = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeDirectory, "node_modules/npm/bin/npm-cli.js"),
    path.resolve(nodeDirectory, "../lib/node_modules/npm/bin/npm-cli.js"),
    ...(process.env.PATH ?? "").split(path.delimiter).map((dir) => path.join(dir, "npm")),
  ];
  for (const candidate of candidates) {
    try {
      const real = fs.realpathSync(candidate);
      if (real.endsWith("npm-cli.js")) return { command: process.execPath, args: [real] };
      // Nix and other Unix installations may expose an executable wrapper
      // rather than a symlink to npm-cli.js. execFile/spawn can invoke its
      // shebang directly without constructing a shell command.
      if (process.platform !== "win32" && path.basename(real) === "npm" && (fs.statSync(real).mode & 0o111)) return { command: real, args: [] };
    } catch { /* Try the next standard npm location. */ }
  }
  return fail("npm is not installed with this Node.js runtime. Install Node.js with npm to run package scripts.", 422);
}
export function verificationCommands(id: string, kind: VerificationKind): VerificationCommand[] {
  if (kind === "startup") fail("Startup verification must use the owned runtime controller.");
  const files = listFiles(id);
  const python = process.platform === "win32" ? "python" : "python3";
  if (kind === "syntax" || kind === "python-syntax") {
    const targets = files.filter((file) => kind === "syntax" ? /\.(js|mjs|cjs)$/.test(file.path) : /\.py$/.test(file.path));
    if (!targets.length) fail(`No ${kind === "syntax" ? "JavaScript" : "Python"} source files can be syntax-checked.`, 422);
    if (targets.length > 100) fail("Verification supports up to 100 source files per run.", 413);
    return targets.map((file) => ({
      command: kind === "syntax" ? process.execPath : python,
      args: kind === "syntax" ? ["--check", safeFile(id, file.path)]
        : ["-I", "-c", "import ast,sys,tokenize\nwith tokenize.open(sys.argv[1]) as f: ast.parse(f.read(), filename=sys.argv[1])", safeFile(id, file.path)],
      label: "Checking " + file.path,
    }));
  }
  if (kind === "node-tests") {
    const targets = files.filter((file) => /(^|\/)([^/]+\.(test|spec)\.(js|mjs|cjs)|test-[^/]+\.(js|mjs|cjs))$/.test(file.path));
    if (!targets.length) fail("No node:test files found. Add *.test.js, *.test.mjs or *.spec.js.", 422);
    if (targets.length > 100) fail("At most 100 Node test files can run at once.", 413);
    return [{ command: process.execPath, args: ["--test", "--test-concurrency=1", "--test-timeout=15000", ...targets.map((file) => safeFile(id, file.path))], label: "Node tests" }];
  }
  if (kind === "python-tests") {
    if (!files.some((file) => /(^|\/)test[^/]*\.py$/.test(file.path))) fail("No Python unittest files found. Add test_*.py files.", 422);
    return [{ command: python, args: ["-B", "-m", "unittest", "discover", "-v"], label: "Python unittest discovery" }];
  }
  if (kind === "browser-tests") {
    const cli = path.join(projectDir(id), "node_modules/@playwright/test/cli.js");
    if (!fs.existsSync(cli)) fail("This project has no installed @playwright/test. Install it and its browser locally, then configure project-owned browser tests.", 422);
    return [{ command: process.execPath, args: [cli, "test", "--workers=1"], label: "Project Playwright browser tests" }];
  }
  const manifest = files.find((file) => file.path === "package.json");
  let scripts: Record<string, unknown> = {};
  try { scripts = JSON.parse(manifest?.content ?? "{}")?.scripts ?? {}; } catch { fail("package.json contains invalid JSON.", 422); }
  const script = kind === "build" ? "build" : "test";
  if (!scripts || typeof scripts[script] !== "string" || !String(scripts[script]).trim()) fail(`No "${script}" package script is configured.`, 422);
  const npm = npmCommand();
  return [{ command: npm.command, args: [...npm.args, "run", script, "--", ...(kind === "project-tests" && /vitest/.test(String(scripts[script])) ? ["--run"] : [])], label: `npm run ${script} (actual script exit status, not proof of feature completeness)` }];
}
