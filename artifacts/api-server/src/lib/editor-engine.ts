import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type * as TypeScript from "typescript";
import { fail, validateFilePath } from "./local-store";

const ts = createRequire(import.meta.url)("typescript") as typeof TypeScript;
const SOURCE_LIMIT_BYTES = 500_000;
const SUPPORTED_SOURCE = /\.(?:[cm]?[jt]sx?)$/i;

type EditorDiagnostic = { line: number; column: number; message: string };

export function validateEditorSource(relativePath: string, content: string) {
  validateFilePath(relativePath);
  if (!SUPPORTED_SOURCE.test(relativePath)) {
    fail("Editor syntax diagnostics and formatting currently support JavaScript and TypeScript files.", 415);
  }
  if (content.includes("\0") || Buffer.byteLength(content, "utf8") > SOURCE_LIMIT_BYTES) {
    fail("Editor source must be UTF-8 text no larger than 500 KB.", 413);
  }
}

function scriptKind(relativePath: string) {
  const extension = path.extname(relativePath).toLowerCase();
  if (extension === ".tsx") return ts.ScriptKind.TSX;
  if (extension === ".jsx") return ts.ScriptKind.JSX;
  if ([".ts", ".mts", ".cts"].includes(extension)) return ts.ScriptKind.TS;
  return ts.ScriptKind.JS;
}

export function inspectEditorSource(relativePath: string, content: string) {
  validateEditorSource(relativePath, content);
  const filename = path.join(os.tmpdir(), `.nexbuildiq-editor-${randomUUID()}`, ...relativePath.split("/"));
  const result = ts.transpileModule(content, {
    fileName: filename,
    reportDiagnostics: true,
    compilerOptions: {
      allowJs: true,
      checkJs: false,
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      sourceMap: false,
    },
  });
  const diagnostics: EditorDiagnostic[] = (result.diagnostics ?? [])
    .filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)
    .slice(0, 50)
    .map((diagnostic) => {
      const position = diagnostic.file && diagnostic.start !== undefined
        ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
        : { line: 0, character: 0 };
      return {
        line: position.line + 1,
        column: position.character + 1,
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " ").slice(0, 500),
      };
    });
  return {
    state: diagnostics.length ? "invalid" as const : "valid" as const,
    diagnostics,
    message: diagnostics.length
      ? `${diagnostics.length} JavaScript/TypeScript syntax error${diagnostics.length === 1 ? "" : "s"} detected.`
      : "No JavaScript/TypeScript syntax errors detected. This is not a type check or application test.",
  };
}

export function formatEditorSource(relativePath: string, content: string) {
  validateEditorSource(relativePath, content);
  const filename = path.join(os.tmpdir(), `.nexbuildiq-editor-${randomUUID()}`, ...relativePath.split("/"));
  const virtualDirectory = path.dirname(filename);
  const settings = ts.getDefaultFormatCodeSettings();
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  settings.newLineCharacter = newline;
  const host: TypeScript.LanguageServiceHost = {
    getCompilationSettings: () => ({
      allowJs: true,
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      noLib: true,
      noResolve: true,
    }),
    getScriptFileNames: () => [filename],
    getScriptVersion: () => "0",
    getScriptSnapshot: (name) => {
      if (path.resolve(name) === path.resolve(filename)) return ts.ScriptSnapshot.fromString(content);
      const source = ts.sys.readFile(name);
      return source === undefined ? undefined : ts.ScriptSnapshot.fromString(source);
    },
    getCurrentDirectory: () => virtualDirectory,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
    getNewLine: () => newline,
  };
  const languageService = ts.createLanguageService(host);
  try {
    const edits = languageService.getFormattingEditsForDocument(filename, settings)
      .sort((a, b) => b.span.start - a.span.start);
    let formatted = content;
    for (const edit of edits) {
      formatted = formatted.slice(0, edit.span.start) + edit.newText + formatted.slice(edit.span.start + edit.span.length);
    }
    return { path: relativePath, content: formatted };
  } finally {
    languageService.dispose();
  }
}
