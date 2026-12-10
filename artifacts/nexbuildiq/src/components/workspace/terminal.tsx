import { useEffect, useRef, useState } from "react";
import { useRunCommand } from "@workspace/api-client-react";
import { errMsg } from "@/lib/format";
import { cn } from "@/lib/utils";

type Line = { kind: "in" | "out" | "err" | "info"; text: string };

export function Terminal({ projectId }: { projectId: string }) {
  const [lines, setLines] = useState<Line[]>([{ kind: "info", text: "Restricted shell. Built-ins: help, ls, tree, cat <path>, pwd, git status, git log, git diff, node --version, check <file.js>, clear. No arbitrary shell or package installs." }]);
  const [cmd, setCmd] = useState("");
  const [hist, setHist] = useState<string[]>([]);
  const [hi, setHi] = useState(-1);
  const run = useRunCommand();
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [lines]);

  const exec = () => {
    const c = cmd.trim();
    if (!c) return;
    setHist((h) => [c, ...h].slice(0, 50)); setHi(-1); setCmd("");
    if (c === "clear") { setLines([]); return; }
    setLines((l) => [...l, { kind: "in", text: c }]);
    run.mutate({ id: projectId, data: { command: c } }, {
      onSuccess: (r) => setLines((l) => [...l, { kind: r.exitCode === 0 ? "out" : "err", text: r.output || (r.exitCode === 0 ? "" : `exit ${r.exitCode}`) }]),
      onError: (e) => setLines((l) => [...l, { kind: "err", text: errMsg(e) }]),
    });
  };

  return (
    <div className="h-full flex flex-col bg-sidebar font-mono text-[12.5px]" onClick={() => input.current?.focus()}>
      <div className="flex-1 overflow-y-auto scroll-thin p-3 space-y-0.5">
        {lines.map((l, i) => (
          <pre key={i} className={cn("whitespace-pre-wrap break-words", l.kind === "in" && "text-foreground", l.kind === "out" && "text-foreground/75", l.kind === "err" && "text-destructive", l.kind === "info" && "text-muted-foreground")}>
            {l.kind === "in" && <span className="text-primary">~/project $ </span>}{l.text}
          </pre>
        ))}
        <div className="flex items-center" ref={end}>
          <span className="text-primary shrink-0">~/project $&nbsp;</span>
          <input ref={input} data-testid="input-terminal" value={cmd} disabled={run.isPending} onChange={(e) => setCmd(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") exec();
              if (e.key === "ArrowUp") { e.preventDefault(); const n = Math.min(hist.length - 1, hi + 1); if (hist[n]) { setHi(n); setCmd(hist[n]); } }
              if (e.key === "ArrowDown") { e.preventDefault(); const n = hi - 1; setHi(n); setCmd(n >= 0 ? hist[n] : ""); }
            }}
            className="flex-1 bg-transparent outline-none caret-primary" spellCheck={false} autoComplete="off" />
        </div>
      </div>
    </div>
  );
}
