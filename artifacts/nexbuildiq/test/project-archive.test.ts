import assert from "node:assert/strict";
import test from "node:test";
import { strToU8, zipSync } from "fflate";
import { readProjectArchiveBytes } from "../src/lib/project-archive.ts";

test("imports eligible UTF-8 source from a ZIP root folder and skips secrets and binaries", () => {
  const archive = zipSync({
    "sample/package.json": strToU8('{"name":"sample"}'),
    "sample/src/app.ts": strToU8("export const ready = true;"),
    "sample/.env": strToU8("PRIVATE=value"),
    "sample/.aws/credentials": strToU8("PRIVATE=value"),
    "sample/node_modules/pkg/index.js": strToU8("not imported"),
    "sample/assets/logo.png": new Uint8Array([0, 1, 2]),
    "sample/../../outside.txt": strToU8("not imported"),
  });

  const result = readProjectArchiveBytes(archive);

  assert.deepEqual(result.files, [
    { path: "package.json", content: '{"name":"sample"}' },
    { path: "src/app.ts", content: "export const ready = true;" },
  ]);
  assert.equal(result.skipped, 5);
});

test("enforces per-file and total import limits before returning files", () => {
  const contents: Record<string, Uint8Array> = {};
  for (let index = 0; index < 12; index++) {
    contents[`project/file-${index}.txt`] = strToU8("x".repeat(450_000));
  }
  contents["project/oversized.txt"] = strToU8("x".repeat(500_001));

  const result = readProjectArchiveBytes(zipSync(contents));

  assert.equal(result.files.length, 11);
  assert.equal(result.skipped, 2);
  assert.ok(result.files.every((file) => file.content.length === 450_000));
});

test("rejects truncated and oversized compressed archives", () => {
  const archive = zipSync({ "project/index.html": strToU8("<h1>Safe</h1>") });
  assert.throws(() => readProjectArchiveBytes(archive.slice(0, 20)), /complete ZIP archive/);
  assert.throws(() => readProjectArchiveBytes(new Uint8Array(8 * 1024 * 1024 + 1)), /8 MB or smaller/);
});
