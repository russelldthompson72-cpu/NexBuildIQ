import fs from "node:fs";
import path from "node:path";
import { zipSync, strToU8 } from "fflate";
import { fail, projectDir, projectRow, validateFilePath } from "./local-store";

const MAX_SITE_FILES = 1_000;
const MAX_SITE_BYTES = 100 * 1024 * 1024;
const SECRET_PATH = /(^|\/)(?:\.env(?:\..*)?|[^/]*(?:secret|credential|token|private[-_]?key)[^/]*)(?:\/|$)|\.(?:pem|key|p12|pfx)$/i;
const OUTPUT_DIRECTORIES = ["dist", "build", "out"];

function findSiteRoot(root: string): string {
  for (const output of OUTPUT_DIRECTORIES) {
    const candidate = path.join(root, output);
    try {
      const stat = fs.lstatSync(candidate);
      if (stat.isDirectory() && !stat.isSymbolicLink() && fs.lstatSync(path.join(candidate, "index.html")).isFile()) return candidate;
    } catch { /* Try the next configured output, then a root-level static site. */ }
  }
  try {
    if (fs.lstatSync(path.join(root, "index.html")).isFile()) return root;
  } catch { /* Report an actionable error below. */ }
  fail("Static export needs a root index.html or a built dist, build, or out folder containing index.html.", 400);
}

function collectSiteFiles(siteRoot: string) {
  const files: Record<string, Uint8Array> = {};
  let bytesTotal = 0;
  let skipped = 0;
  function walk(directory: string, prefix = "") {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink() || SECRET_PATH.test(relative)) { skipped++; continue; }
      try { validateFilePath(relative); } catch { skipped++; continue; }
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolute, relative);
        continue;
      }
      if (!entry.isFile()) { skipped++; continue; }
      const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink() || stat.size > MAX_SITE_BYTES || bytesTotal + stat.size > MAX_SITE_BYTES) {
        skipped++;
        continue;
      }
      if (Object.keys(files).length >= MAX_SITE_FILES) { skipped++; continue; }
      const content = fs.readFileSync(absolute);
      files[`site/${relative}`] = content;
      bytesTotal += content.length;
    }
  }
  walk(siteRoot);
  if (!files["site/index.html"]) fail("The static site index.html was excluded or could not be read safely.", 400);
  return { files, skipped, bytes: bytesTotal };
}

export function createStaticProjectExport(projectId: string, includeDocker = false) {
  const project = projectRow(projectId);
  const root = projectDir(projectId);
  const rootStat = fs.lstatSync(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) fail("The project folder is not a safe local directory.", 400);
  const siteRoot = findSiteRoot(root);
  const site = collectSiteFiles(siteRoot);
  const output: Record<string, Uint8Array> = {
    ...site.files,
    "STATIC-EXPORT-README.txt": strToU8([
      "NexBuildIQ static-site export",
      "",
      "The site files are in ./site. Review them before publishing; files that looked like credentials were excluded, but generated JavaScript can still contain sensitive values.",
      "Serve ./site with any static web server. NexBuildIQ does not build, run, upload, or publish this package.",
      includeDocker
        ? "Optional Dockerfile: with Docker already installed, run `docker build -t nexbuildiq-site .` and `docker run --rm -p 8080:80 nexbuildiq-site`. These commands were not run by NexBuildIQ."
        : "No Docker files are included.",
      "",
    ].join("\n")),
  };
  if (includeDocker) {
    output.Dockerfile = strToU8([
      "FROM nginx:alpine",
      "COPY site/ /usr/share/nginx/html/",
      "EXPOSE 80",
      "",
    ].join("\n"));
    output[".dockerignore"] = strToU8([
      "*",
      "!site",
      "!site/**",
      "!Dockerfile",
      "!.dockerignore",
      "!STATIC-EXPORT-README.txt",
      "",
    ].join("\n"));
  }
  const archive = zipSync(output, { level: 6 });
  const name = project.name.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "project";
  return { archive: Buffer.from(archive), name: `${name}-static-site.zip`, includeDocker, fileCount: Object.keys(site.files).length, skippedFiles: site.skipped, bytes: site.bytes };
}
