import app from "./app";
import path from "node:path";
import { logger } from "./lib/logger";
import { dataRoot, initializeProjects, platformRoot } from "./lib/local-store";
import { shutdownVerifications } from "./lib/project-verification";
import { shutdownDevelopmentWorkflows } from "./lib/development-workflow";
import { shutdownRuntimes } from "./lib/project-runtime";
import { shutdownDependencyInstalls } from "./lib/project-dependencies";
import { activeAgents } from "./lib/agent";

const local = process.argv.includes("--local");
const rawPort = process.env["PORT"] ?? (local ? "3000" : undefined);

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

await initializeProjects();

const server = app.listen(port, local ? "127.0.0.1" : "0.0.0.0", (err?: Error) => {
  if (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EADDRINUSE") {
      logger.error({ port, pid: process.pid }, `Port ${port} is already in use by another process. Stop it or choose another PORT; NexBuildIQ did not start.`);
    } else {
      logger.error({ err }, "Error listening on port");
    }
    process.exit(1);
  }
  if (local) {
    console.log(`NexBuildIQ ready on http://127.0.0.1:${port} (PID ${process.pid})`);
    console.log(`Data directory: ${dataRoot}`);
  }

  logger.info({
    port,
    local,
    pid: process.pid,
    cwd: process.cwd(),
    platformRoot,
    dataDirectory: dataRoot,
    databaseFile: path.join(dataRoot, "nexbuildiq.sqlite"),
  }, "Server listening with resolved local storage paths");
});
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  shutdownDevelopmentWorkflows();
  shutdownRuntimes();
  shutdownDependencyInstalls();
  for (const controller of activeAgents.values()) controller.abort();
  shutdownVerifications();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
