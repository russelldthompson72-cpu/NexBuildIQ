import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import type * as TypeScript from "typescript";
import { listFiles, projectRow, sqlite } from "./local-store";
import { listProjectTasks } from "./project-tasks";

const ts = createRequire(import.meta.url)("typescript") as typeof TypeScript;
type SourceMetadata = { imports: string[]; symbols: string[]; parseErrors: string[] };
type IndexedFile = { path: string; hash: string; imports: string[]; symbols: string[]; parseErrors: string[] };
sqlite.exec(`CREATE TABLE IF NOT EXISTS project_source_index (
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,path TEXT NOT NULL,
  hash TEXT NOT NULL,metadata TEXT NOT NULL,PRIMARY KEY(projectId,path)
)`);
function analyzeSymbols(filename: string, content: string): Pick<SourceMetadata, "symbols" | "parseErrors"> {
  if (/\.(?:tsx?|jsx?|mts|cts|mjs|cjs)$/i.test(filename)) {
    const scriptKind = /\.tsx$/i.test(filename) ? ts.ScriptKind.TSX : /\.jsx$/i.test(filename) ? ts.ScriptKind.JSX :
      /\.(?:js|mjs|cjs)$/i.test(filename) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
    const source = ts.createSourceFile(filename, content, ts.ScriptTarget.Latest, true, scriptKind);
    const symbols = new Set<string>();
    const add = (kind: string, name: TypeScript.PropertyName | TypeScript.BindingName | undefined) => {
      if (!name) return;
      if (ts.isIdentifier(name) || ts.isStringLiteral(name)) symbols.add(`${kind}:${name.text}`);
      else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
        for (const element of name.elements) if (ts.isBindingElement(element) && ts.isIdentifier(element.name)) symbols.add(`${kind}:${element.name.text}`);
      }
    };
    const visit = (node: TypeScript.Node) => {
      if (ts.isFunctionDeclaration(node)) add("function", node.name);
      else if (ts.isClassDeclaration(node)) add("class", node.name);
      else if (ts.isInterfaceDeclaration(node)) add("interface", node.name);
      else if (ts.isTypeAliasDeclaration(node)) add("type", node.name);
      else if (ts.isEnumDeclaration(node)) add("enum", node.name);
      else if (ts.isVariableStatement(node)) {
        for (const declaration of node.declarationList.declarations) add("value", declaration.name);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    const parseErrors = ((source as TypeScript.SourceFile & { parseDiagnostics: readonly TypeScript.Diagnostic[] }).parseDiagnostics).slice(0, 10).map(diagnostic => {
      const position = source.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
      return `${position.line + 1}:${position.character + 1} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`;
    });
    return { symbols: [...symbols].sort().slice(0, 150), parseErrors };
  }
  if (/\.py$/i.test(filename)) {
    const symbols = [...content.matchAll(/^\s*(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/gm)].map(match => `${match[1]}:${match[2]}`);
    return { symbols: [...new Set(symbols)].slice(0, 150), parseErrors: [] };
  }
  return { symbols: [], parseErrors: [] };
}

function readMetadata(serialized: string): SourceMetadata {
  const parsed = JSON.parse(serialized) as unknown;
  if (Array.isArray(parsed)) return { imports: parsed.filter((entry): entry is string => typeof entry === "string"), symbols: [], parseErrors: [] };
  if (parsed && typeof parsed === "object") {
    const value = parsed as Partial<SourceMetadata>;
    return {
      imports: Array.isArray(value.imports) ? value.imports.filter((entry): entry is string => typeof entry === "string") : [],
      symbols: Array.isArray(value.symbols) ? value.symbols.filter((entry): entry is string => typeof entry === "string") : [],
      parseErrors: Array.isArray(value.parseErrors) ? value.parseErrors.filter((entry): entry is string => typeof entry === "string") : [],
    };
  }
  return { imports: [], symbols: [], parseErrors: [] };
}

function analyzeImports(filename: string, content: string, paths: Set<string>) {
  const references = [...content.matchAll(/(?:\bfrom\s*|\bimport\s*\(?|\brequire\s*\()\s*["']([^"'\n]{1,200})["']/g)].map((match) => match[1]!);
  const imports = references.map((reference) => {
    if (!reference.startsWith(".")) return reference;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(filename), reference));
    return [base, ...[".ts", ".tsx", ".js", ".jsx", ".mjs", ".py", "/index.ts", "/index.tsx", "/index.js"].map((extension) => base + extension)]
      .find((candidate) => paths.has(candidate)) ?? reference;
  });
  return [...new Set(imports)].slice(0, 100);
}
export function getProjectIntelligence(id: string) {
  projectRow(id);
  const files = listFiles(id);
  const paths = new Set(files.map((file) => file.path));
  const stored = new Map((sqlite.prepare("SELECT path,hash,metadata FROM project_source_index WHERE projectId=?").all(id) as { path: string; hash: string; metadata: string }[]).map((file) => [file.path, file]));
  const treeChanged = [...stored.keys()].sort().join("\n") !== [...paths].sort().join("\n");
  const indexed: IndexedFile[] = files.map((file) => {
    const hash = createHash("sha256").update(file.content).digest("hex");
    const old = stored.get(file.path);
    if (old?.hash === hash && !treeChanged) return { path: file.path, hash, ...readMetadata(old.metadata) };
    const imports = analyzeImports(file.path, file.content, paths);
    const { symbols, parseErrors } = analyzeSymbols(file.path, file.content);
    sqlite.prepare("INSERT INTO project_source_index(projectId,path,hash,metadata) VALUES(?,?,?,?) ON CONFLICT(projectId,path) DO UPDATE SET hash=excluded.hash,metadata=excluded.metadata")
      .run(id, file.path, hash, JSON.stringify({ imports, symbols, parseErrors }));
    return { path: file.path, hash, imports, symbols, parseErrors };
  });
  for (const filename of stored.keys()) if (!paths.has(filename)) sqlite.prepare("DELETE FROM project_source_index WHERE projectId=? AND path=?").run(id, filename);
  const dependencies = new Set<string>();
  const routes = new Set<string>();
  const tables = new Set<string>();
  const issues: string[] = [];
  indexed.forEach(file => file.parseErrors.forEach(error => issues.push(`${file.path}: TypeScript/JavaScript syntax at ${error}`)));
  for (const file of files) {
    if (file.path.endsWith("package.json")) {
      try {
        const value = JSON.parse(file.content);
        for (const group of [value?.dependencies, value?.devDependencies]) if (group && typeof group === "object" && !Array.isArray(group)) Object.keys(group).forEach((name) => dependencies.add(name));
      } catch { issues.push(file.path + ": invalid package manifest JSON"); }
    }
    if (file.path.endsWith("requirements.txt")) file.content.split("\n").forEach((line) => {
      const name = line.trim().match(/^([a-zA-Z0-9][a-zA-Z0-9_.-]*)/);
      if (name) dependencies.add(name[1]!);
    });
    for (const route of file.content.matchAll(/\b(?:app|router)\.(get|post|put|patch|delete)\(\s*["']([^"'\n]{1,200})["']/g)) routes.add(`${route[1]!.toUpperCase()} ${route[2]} (${file.path})`);
    for (const route of file.content.matchAll(/@\w+\.(get|post|put|patch|delete)\(\s*["']([^"'\n]{1,200})["']/g)) routes.add(`${route[1]!.toUpperCase()} ${route[2]} (${file.path})`);
    for (const table of file.content.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?([a-zA-Z_][a-zA-Z0-9_]{0,100})/gi)) tables.add(table[1]!);
  }
  for (const task of listProjectTasks(id)) if (task.problems.trim() && task.status !== "done") issues.push(`${task.title}: ${task.problems.slice(0, 300)}`);
  const currentHash = createHash("sha256").update(JSON.stringify(files)).digest("hex");
  // Verification is optional during initial indexing; this module is also used
  // by isolated store tests before the verification subsystem is initialized.
  if (sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='verification_runs'").get()) {
    const failures = sqlite.prepare("SELECT kind,output FROM verification_runs WHERE projectId=? AND sourceHash=? AND status='failed' ORDER BY startedAt DESC LIMIT 3").all(id, currentHash) as { kind: string; output: string }[];
    failures.forEach((failure) => issues.push(`${failure.kind}: ${failure.output.slice(-500)}`));
  }
  if (sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='runtime_runs'").get()) {
    const failures = sqlite.prepare("SELECT framework,output FROM runtime_runs WHERE projectId=? AND sourceHash=? AND status='failed' ORDER BY startedAt DESC LIMIT 2").all(id, currentHash) as { framework: string; output: string }[];
    failures.forEach((failure) => issues.push(`${failure.framework} startup: ${failure.output.slice(-500)}`));
  }
  if (sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='dependency_runs'").get()) {
    const failures = sqlite.prepare("SELECT kind,output FROM dependency_runs WHERE projectId=? AND status='failed' ORDER BY startedAt DESC LIMIT 2").all(id) as { kind: string; output: string }[];
    failures.forEach((failure) => issues.push(`${failure.kind} dependency installation: ${failure.output.slice(-500)}`));
  }
  const languages = [...new Set(files.map((file) => file.language))];
  return {
    summary: `${files.length} managed source files; languages: ${languages.join(", ") || "none"}. ${indexed.reduce((count, file) => count + file.symbols.length, 0)} source symbols indexed; ${routes.size} source-declared API routes; ${tables.size} source-declared tables. Declarations are not proof that a server is running.`,
    files: indexed, dependencies: [...dependencies].sort().slice(0, 150), routes: [...routes].slice(0, 100),
    databaseTables: [...tables].slice(0, 100), knownIssues: issues.slice(0, 20),
  };
}

const SEARCH_STOP_WORDS = new Set(["about", "after", "also", "and", "are", "can", "change", "could", "file", "from", "have", "into", "make", "need", "that", "their", "then", "this", "with", "would"]);
function searchTerms(value: string) {
  return [...new Set(value.toLocaleLowerCase().match(/[a-z][a-z0-9_-]{1,}/g)?.filter(term => !SEARCH_STOP_WORDS.has(term)) ?? [])].slice(0, 40);
}

export function searchProjectSources(id: string, query: string, limit = 12) {
  getProjectIntelligence(id);
  const files = listFiles(id);
  const metadata = new Map((sqlite.prepare("SELECT path,metadata FROM project_source_index WHERE projectId=?").all(id) as { path: string; metadata: string }[]).map(file => [file.path, readMetadata(file.metadata)]));
  const terms = searchTerms(query);
  if (!terms.length) return [];
  const documents = files.map(file => {
    const indexed = metadata.get(file.path) ?? { imports: [], symbols: [], parseErrors: [] };
    const contentTerms = searchTerms(`${file.content} ${indexed.symbols.join(" ")}`);
    return { file, indexed, contentTerms, uniqueTerms: new Set(contentTerms) };
  });
  const ranked = documents.map(document => {
    let score = 0;
    for (const term of terms) {
      const frequency = document.contentTerms.filter(candidate => candidate === term).length;
      const documentFrequency = documents.filter(candidate => candidate.uniqueTerms.has(term)).length;
      const inverseFrequency = Math.log(1 + (documents.length + 0.5) / (documentFrequency + 0.5));
      if (document.file.path.toLocaleLowerCase().includes(term)) score += inverseFrequency * 7;
      if (document.indexed.symbols.some(symbol => symbol.toLocaleLowerCase().includes(term))) score += inverseFrequency * 9;
      if (frequency) score += inverseFrequency * (1 + Math.min(frequency, 6) * 0.4);
      if (document.indexed.imports.some(reference => reference.toLocaleLowerCase().includes(term))) score += inverseFrequency * 2;
    }
    const normalizedQuery = terms.join(" ");
    if (normalizedQuery.length > 5 && document.file.content.toLocaleLowerCase().includes(normalizedQuery)) score += 8;
    const matchedLines = document.file.content.split("\n").map((line, index) => ({ line, index })).filter(({ line }) => terms.some(term => line.toLocaleLowerCase().includes(term))).slice(0, 5);
    const snippet = matchedLines.length
      ? matchedLines.map(({ line, index }) => `${index + 1}: ${line.trim().slice(0, 220)}`).join("\n").slice(0, 1200)
      : document.file.content.split("\n").slice(0, 5).join("\n").slice(0, 1200);
    return { path: document.file.path, score: Number(score.toFixed(3)), symbols: document.indexed.symbols.slice(0, 30), imports: document.indexed.imports, snippet };
  }).filter(result => result.score > 0).sort((left, right) => right.score - left.score || left.path.localeCompare(right.path));
  return ranked.slice(0, Math.max(1, Math.min(30, limit)));
}

export function resolveElementSource(id: string, input: { tag: string; id?: string; classes?: string; text?: string }) {
  const files = listFiles(id).filter((file) => /\.(html|jsx|tsx|vue|svelte)$/.test(file.path));
  const literalId = input.id ? new RegExp(`\\bid\\s*=\\s*["']${input.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`) : null;
  const text = input.text?.trim().slice(0, 120) ?? "";
  const classNames = input.classes?.split(/\s+/).filter((value) => value.length > 2).slice(0, 5) ?? [];
  const matches: { path: string; line: number; excerpt: string; confidence: "literal-id" | "text-match" | "heuristic"; score: number }[] = [];
  for (const file of files) file.content.split("\n").slice(0, 20_000).forEach((line, index) => {
    const exact = literalId?.test(line) ?? false;
    const textMatch = text.length >= 4 && line.includes(text);
    const classMatch = classNames.some((name) => line.includes(name));
    if (!exact && !textMatch && !classMatch) return;
    matches.push({ path: file.path, line: index + 1, excerpt: line.trim().slice(0, 240),
      confidence: exact ? "literal-id" : textMatch ? "text-match" : "heuristic",
      score: exact ? 10 : textMatch ? 5 : 1 });
  });
  return matches.sort((a, b) => b.score - a.score).slice(0, 5).map(({ score: _score, ...match }) => match);
}
