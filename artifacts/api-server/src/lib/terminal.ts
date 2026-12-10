import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import { git, listFiles, safeFile } from "./local-store";

const executeFile = promisify(execFile);
export async function runRestrictedCommand(id: string, input: string) {
  const command = input.trim();
  const files = listFiles(id);
  if (command === "help") return { exitCode: 0, output: `NexBuildIQ restricted project console

help             List supported commands
pwd              Show the project-relative working directory
ls / tree        List actual project source files
cat <path>       Read a project source file
git status       Show real Git working tree status
git log          Show real Git checkpoint history
git diff         Show uncommitted file changes
node --version   Show the server's Node.js runtime
check            Syntax-check JavaScript files using Node.js
clear            Clear the console (handled by the editor)

This is NOT an unrestricted host shell. Arbitrary commands, package
installation, Python execution and development-server processes are
not enabled in this hosted foundation. Export a project to run it
locally using its README. HTML/CSS/JS executes in the Preview panel.` };
  if (command === "pwd") return { output: "/project", exitCode: 0 };
  if (command === "ls" || command === "tree") return { output: files.map(f => f.path).join("\n") || "(No source files)", exitCode: 0 };
  if (command.startsWith("cat ")) {
    const relative = command.slice(4).trim().replace(/^["']|["']$/g, "");
    const file = files.find(f => f.path === relative);
    if (!file) return { output: "Source file not found or restricted.", exitCode: 1 };
    return { output: file.content, exitCode: 0 };
  }
  if (command === "node --version") return { output: process.version, exitCode: 0 };
  if (command === "git status") return { output: await git(id, ["status", "--short", "--branch"]), exitCode: 0 };
  if (command === "git log") return { output: await git(id, ["log", "-20", "--format=%h  %s  (%ar)"]), exitCode: 0 };
  if (command === "git diff") return { output: await git(id, ["diff", "--no-ext-diff", "--no-textconv", "--", "."]) || "No uncommitted changes.", exitCode: 0 };
  if (command === "clear") return { output: "", exitCode: 0 };
  if (command === "check") {
    const javascript = files.filter(f => f.path.endsWith(".js") || f.path.endsWith(".mjs"));
    if (!javascript.length) return { output: "No JavaScript files to syntax-check. This does not test HTML, CSS, TypeScript, or application behavior.", exitCode: 0 };
    const messages: string[] = [];
    let failed = false;
    for (const file of javascript) {
      const filename = safeFile(id, file.path);
      if (!fs.existsSync(filename)) continue;
      try {
        await executeFile(process.execPath, ["--check", filename], { timeout: 5000, maxBuffer: 100000, windowsHide: true, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
        messages.push(file.path + ": syntax valid");
      } catch (error) {
        failed = true;
        messages.push(file.path + ": " + ((error as { stderr?: string }).stderr ?? "Syntax check failed."));
      }
    }
    messages.push("Syntax checks only; no project code was executed.");
    return { output: messages.join("\n"), exitCode: failed ? 1 : 0 };
  }
  return { output: `Command not enabled: ${command}\nType help for supported commands. No host shell was invoked.`, exitCode: 1 };
}
