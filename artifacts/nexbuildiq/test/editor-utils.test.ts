import assert from "node:assert/strict";
import test from "node:test";
import { formatJson, inspectJson, isJsonFile } from "../src/lib/editor-utils.ts";

test("formats valid JSON while preserving the file's line-ending style", () => {
  assert.equal(formatJson('{"name":"NexBuildIQ","enabled":true}'), '{\n  "name": "NexBuildIQ",\n  "enabled": true\n}');
  assert.equal(formatJson('{"count":2}\r\n'), '{\r\n  "count": 2\r\n}\r\n');
  assert.equal(formatJson('{\r\n"count":2\r\n}'), '{\r\n  "count": 2\r\n}');
  assert.equal(isJsonFile("config/settings.JSON"), true);
});

test("does not format invalid JSON and reports syntax diagnostics", () => {
  assert.throws(() => formatJson('{"name":}'), /Cannot format invalid JSON/);
  const diagnostic = inspectJson("config.json", '{\n  "name": }\n');
  assert.equal(diagnostic?.state, "invalid");
  if (diagnostic?.state !== "invalid") assert.fail("Expected an invalid JSON diagnostic.");
  assert.match(diagnostic.message, /JSON|property|value|Unexpected/i);
  if (diagnostic.line !== undefined) {
    assert.ok(diagnostic.line >= 1);
    assert.ok((diagnostic.column ?? 0) >= 1);
  }
});

test("limits live JSON diagnostics and ignores non-JSON sources", () => {
  assert.deepEqual(inspectJson("package.json", '{"ok":true}'), { state: "valid" });
  assert.equal(inspectJson("src/main.ts", "const value = {"), null);
  assert.deepEqual(inspectJson("large.json", " ".repeat(1_000_001)), {
    state: "skipped",
    message: "JSON diagnostics are paused for files over 1,000,000 characters.",
  });
});
