import express, { type Express, type ErrorRequestHandler } from "express";
import path from "node:path";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { platformRoot } from "./lib/local-store";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Cache-Control", "no-store");
  next();
});
// No cross-origin access; local mode also rejects DNS rebinding hosts.
app.use((req, res, next) => {
  const local = process.argv.includes("--local");
  const host = req.get("host") ?? "";
  if (local && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
    res.status(403).json({ error: "Local NexBuildIQ only accepts loopback hosts." }); return;
  }
  const origin = req.get("origin");
  const allowedHosts = local ? [host] : [host, req.get("x-forwarded-host")].filter(Boolean);
  if (origin) {
    try {
      if (!allowedHosts.includes(new URL(origin).host)) {
        res.status(403).json({ error: "Cross-origin access is not allowed." }); return;
      }
    } catch { res.status(403).json({ error: "Invalid request origin." }); return; }
  }
  next();
});
app.use(express.json({ limit: "6mb" }));
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);
app.use("/api", (_req, res) => { res.status(404).json({ error: "API route not found." }); });

if (process.argv.includes("--local")) {
  const frontend = path.join(platformRoot, "artifacts/nexbuildiq/dist/public");
  app.use(express.static(frontend));
  app.get("/{*splat}", (_req, res) => { res.sendFile(path.join(frontend, "index.html")); });
}
const handleError: ErrorRequestHandler = (error, req, res, _next) => {
  const isValidation = error?.name === "ZodError";
  const status = isValidation ? 400 : Number(error?.status) || 500;
  if (status >= 500) req.log.error({ error: error instanceof Error ? error.message : "Request failed" }, "Request failed");
  res.status(status).json({ error: isValidation ? "Invalid request: " + String(error.message) : status >= 500 && !error?.status ? "An internal operation failed. Check the server logs." : error.message });
};
app.use(handleError);

export default app;
