import { useEffect, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { EditorView, keymap } from "@codemirror/view";
import { Prec, type Extension } from "@codemirror/state";
import { indentWithTab } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { python } from "@codemirror/lang-python";
import { markdown } from "@codemirror/lang-markdown";
import { sql } from "@codemirror/lang-sql";
import { oneDark } from "@codemirror/theme-one-dark";
import { inspectEditorSource, type EditorDiagnosticsResult } from "@workspace/api-client-react";
import { inspectJson, isJsonFile } from "@/lib/editor-utils";
import { cn } from "@/lib/utils";
import { errMsg } from "@/lib/format";

function isScriptFile(path: string) {
  return /\.(?:[cm]?[jt]sx?)$/i.test(path);
}

function languageFor(path: string): Extension[] {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "js": case "mjs": case "cjs": return [javascript()];
    case "jsx": return [javascript({ jsx: true })];
    case "ts": case "mts": case "cts": return [javascript({ typescript: true })];
    case "tsx": return [javascript({ jsx: true, typescript: true })];
    case "html": case "htm": case "svg": case "xml": return [html()];
    case "css": case "scss": case "less": return [css()];
    case "json": return [json()];
    case "py": return [python()];
    case "md": case "markdown": return [markdown()];
    case "sql": return [sql()];
    default: return [];
  }
}

function useDarkClass() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const o = new MutationObserver(() => setDark(document.documentElement.classList.contains("dark")));
    o.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => o.disconnect();
  }, []);
  return dark;
}

const shared = EditorView.theme({
  "&": { height: "100%", fontSize: "13px", backgroundColor: "hsl(var(--background))" },
  ".cm-scroller": { fontFamily: "var(--app-font-mono)", lineHeight: "20px" },
  ".cm-gutters": { backgroundColor: "hsl(var(--sidebar) / 0.6)", borderRight: "1px solid hsl(var(--border))", color: "hsl(var(--muted-foreground) / 0.6)" },
  ".cm-activeLineGutter": { backgroundColor: "hsl(var(--primary) / 0.08)", color: "hsl(var(--foreground))" },
  ".cm-activeLine": { backgroundColor: "hsl(var(--primary) / 0.05)" },
  "&.cm-focused .cm-cursor": { borderLeftColor: "hsl(var(--primary))" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "hsl(var(--primary) / 0.25) !important" },
  ".cm-panels": { backgroundColor: "hsl(var(--card))", color: "hsl(var(--foreground))", borderColor: "hsl(var(--border))" },
  ".cm-panels input, .cm-panels button": { fontFamily: "var(--app-font-sans)", fontSize: "12px" },
  ".cm-textfield": { backgroundColor: "hsl(var(--background))", border: "1px solid hsl(var(--input))", borderRadius: "4px" },
  ".cm-button": { backgroundImage: "none", backgroundColor: "hsl(var(--secondary))", border: "1px solid hsl(var(--border))", borderRadius: "4px", color: "hsl(var(--foreground))" },
  ".cm-searchMatch": { backgroundColor: "hsl(var(--violet) / 0.25)" },
  ".cm-searchMatch-selected": { backgroundColor: "hsl(var(--primary) / 0.4)" },
  ".cm-tooltip": { backgroundColor: "hsl(var(--popover))", border: "1px solid hsl(var(--popover-border))" },
});

export function CodeEditor({ projectId, value, onChange, onSave, path }: { projectId: string; value: string; onChange: (v: string) => void; onSave: () => void; path: string }) {
  const dark = useDarkClass();
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const jsonDiagnostic = useMemo(() => inspectJson(path, value), [path, value]);
  const [syntaxResult, setSyntaxResult] = useState<EditorDiagnosticsResult | null>(null);
  const [syntaxState, setSyntaxState] = useState<"checking" | "unavailable" | null>(null);
  const [syntaxMessage, setSyntaxMessage] = useState("");

  useEffect(() => {
    if (!isScriptFile(path)) {
      setSyntaxResult(null);
      setSyntaxState(null);
      setSyntaxMessage("");
      return;
    }
    setSyntaxResult(null);
    setSyntaxState("checking");
    setSyntaxMessage("");
    if (new TextEncoder().encode(value).length > 500_000) {
      setSyntaxState("unavailable");
      setSyntaxMessage("JavaScript/TypeScript diagnostics are paused for files over 500 KB.");
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void inspectEditorSource(projectId, { path, content: value }, { signal: controller.signal }).then((result) => {
        if (controller.signal.aborted) return;
        setSyntaxResult(result);
        setSyntaxState(null);
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setSyntaxMessage(errMsg(error));
        setSyntaxState("unavailable");
      });
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [projectId, path, value]);

  const extensions = useMemo(() => [
    ...languageFor(path),
    shared,
    Prec.highest(keymap.of([{ key: "Mod-s", preventDefault: true, run: () => { saveRef.current(); return true; } }])),
    keymap.of([indentWithTab]),
  ], [path]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-testid="editor-codemirror">
      <div className="min-h-0 flex-1">
        <CodeMirror
          key={path}
          value={value}
          height="100%"
          style={{ height: "100%" }}
          theme={dark ? oneDark : "light"}
          extensions={extensions}
          onChange={onChange}
          basicSetup={{ lineNumbers: true, foldGutter: true, bracketMatching: true, closeBrackets: true, autocompletion: true, highlightActiveLine: true, searchKeymap: true, history: true, indentOnInput: true }}
        />
      </div>
      {jsonDiagnostic && (
        <div className={cn("flex min-h-6 shrink-0 items-center border-t px-2 text-[10px] font-mono",
          jsonDiagnostic.state === "invalid" ? "border-destructive/20 bg-destructive/5 text-destructive"
            : jsonDiagnostic.state === "valid" ? "border-border bg-sidebar/40 text-ok" : "border-border bg-sidebar/40 text-muted-foreground")}
          role="status" aria-live="polite" data-testid="editor-json-diagnostic">
          {jsonDiagnostic.state === "valid" ? "JSON syntax valid"
            : jsonDiagnostic.state === "skipped" ? jsonDiagnostic.message
              : `JSON error${jsonDiagnostic.line ? ` · line ${jsonDiagnostic.line}, column ${jsonDiagnostic.column}` : ""}: ${jsonDiagnostic.message}`}
        </div>
      )}
      {isScriptFile(path) && (
        <div className={cn("flex min-h-6 shrink-0 items-center border-t px-2 text-[10px] font-mono",
          syntaxResult?.state === "invalid" ? "border-destructive/20 bg-destructive/5 text-destructive"
            : syntaxResult?.state === "valid" ? "border-border bg-sidebar/40 text-ok" : "border-border bg-sidebar/40 text-muted-foreground")}
          role="status" aria-live="polite" data-testid="editor-source-diagnostic"
          title={syntaxResult?.diagnostics.map((item) => `${item.line}:${item.column} ${item.message}`).join("\n")}>
          {syntaxState === "checking" ? "Checking syntax…"
            : syntaxState === "unavailable" ? `Syntax diagnostics unavailable: ${syntaxMessage}`
              : syntaxResult?.state === "valid" ? syntaxResult.message
                : syntaxResult?.diagnostics[0]
                  ? `${syntaxResult.diagnostics[0].line}:${syntaxResult.diagnostics[0].column} ${syntaxResult.diagnostics[0].message}${syntaxResult.diagnostics.length > 1 ? ` (+${syntaxResult.diagnostics.length - 1} more)` : ""}`
                  : ""}
        </div>
      )}
    </div>
  );
}
