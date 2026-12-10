import assert from "node:assert/strict";
import { test } from "node:test";
import { formatEditorSource, inspectEditorSource } from "../src/lib/editor-engine";

test("editor reports actual JavaScript and TypeScript parser errors with source positions", () => {
  const broken = inspectEditorSource("src/app.ts", "export const value: = ;\n");
  assert.equal(broken.state, "invalid");
  assert.ok(broken.diagnostics.length > 0);
  assert.ok(broken.diagnostics[0]!.line >= 1);
  assert.ok(broken.diagnostics[0]!.column >= 1);

  const syntacticallyValid = inspectEditorSource("src/app.tsx", 'export const value: number = "not a type check";\n');
  assert.equal(syntacticallyValid.state, "valid");
  assert.match(syntacticallyValid.message, /not a type check or application test/);
});

test("editor formats JavaScript and TypeScript buffers without saving project files", () => {
  const source = "export const answer={ value:42 }\n";
  const formatted = formatEditorSource("src/app.ts", source);
  assert.equal(formatted.path, "src/app.ts");
  assert.notEqual(formatted.content, source);
  assert.equal(formatEditorSource("src/app.ts", formatted.content).content, formatted.content);
});

test("editor parser and formatter reject unsupported, unsafe, and oversized files", () => {
  assert.throws(() => inspectEditorSource("index.html", "<main></main>"), (error: unknown) => (error as { status?: number }).status === 415);
  assert.throws(() => formatEditorSource("../outside.ts", "export {}"), /Invalid project file path|This file path is restricted/);
  assert.throws(() => formatEditorSource("large.ts", "é".repeat(250_001),), (error: unknown) => (error as { status?: number }).status === 413);
});
