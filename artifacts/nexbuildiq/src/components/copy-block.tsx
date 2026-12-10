import { useState } from "react";
import { Check, Copy } from "lucide-react";

export function CopyBlock({ code, label, id }: { code: string; label?: string; id: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="group rounded-lg border bg-sidebar overflow-hidden">
      {label && <div className="px-3 py-1.5 border-b text-[10px] font-mono uppercase tracking-widest text-muted-foreground">{label}</div>}
      <div className="flex items-start gap-2 p-3">
        <pre className="flex-1 overflow-x-auto scroll-thin font-mono text-[12.5px] leading-relaxed text-foreground/90 whitespace-pre"><span className="text-primary select-none">$ </span>{code}</pre>
        <button data-testid={`button-copy-${id}`} onClick={() => { navigator.clipboard.writeText(code); setDone(true); setTimeout(() => setDone(false), 1400); }}
          className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors" aria-label="Copy">
          {done ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
      </div>
    </div>
  );
}
