import { useMemo, useState } from "react";
import { Play, FileCode2, ArrowRight, RefreshCw } from "lucide-react";
import { useListTemplates, getListTemplatesQueryKey } from "@workspace/api-client-react";
import { PageHeader } from "@/components/app-shell";
import { CreateProjectDialog } from "@/components/project-dialogs";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export default function Templates() {
  const { data, isLoading, isError, refetch } = useListTemplates({ query: { queryKey: getListTemplatesQueryKey() } });
  const [cat, setCat] = useState("All");
  const [tpl, setTpl] = useState<string | undefined>();
  const [open, setOpen] = useState(false);
  const cats = useMemo(() => ["All", ...Array.from(new Set((data ?? []).map((t) => t.category)))], [data]);
  const list = (data ?? []).filter((t) => cat === "All" || t.category === cat);

  return (
    <div>
      <PageHeader eyebrow="starters" title="Functional templates" desc="Each starter is a real, working file set. HTML/CSS/JS starters run in the live sandbox preview. React, Node and Python starters are fully editable and exportable; host runtime is not available in this build." />
      <div className="mx-auto max-w-6xl px-5 md:px-10 py-8">
        <div className="flex flex-wrap gap-1.5 mb-6">
          {cats.map((c) => (
            <button key={c} onClick={() => setCat(c)} data-testid={`button-category-${c}`}
              className={cn("px-3 py-1.5 rounded-full text-xs border transition-all", cat === c ? "bg-primary text-primary-foreground border-primary" : "text-muted-foreground hover:text-foreground hover:border-primary/40")}>{c}</button>
          ))}
        </div>
        {isLoading ? <div className="grid md:grid-cols-2 gap-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-40 rounded-xl" />)}</div>
          : isError ? <div className="text-center p-10 border rounded-xl"><p className="text-sm">Templates failed to load.</p><Button className="mt-3" size="sm" variant="outline" onClick={() => refetch()}><RefreshCw className="h-3.5 w-3.5" />Retry</Button></div>
          : (
            <div className="grid md:grid-cols-2 gap-4">
              {list.map((t, i) => (
                <button key={t.id} onClick={() => { setTpl(t.id); setOpen(true); }} data-testid={`card-template-${t.id}`}
                  className="group text-left relative overflow-hidden rounded-xl border bg-card p-6 rise transition-all hover:-translate-y-0.5 hover:border-primary/40" style={{ animationDelay: `${i * 40}ms` }}>
                  <div className="absolute -right-12 -top-12 h-40 w-40 rounded-full blur-3xl opacity-20 group-hover:opacity-40 transition-opacity" style={{ background: t.color }} />
                  <div className="relative flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider">
                    <span className="text-muted-foreground">{t.category}</span>
                    <span className="text-muted-foreground/40">/</span>
                    <span style={{ color: t.color }}>{t.framework}</span>
                    <span className={cn("ml-auto flex items-center gap-1 rounded-full border px-2 py-0.5 normal-case tracking-normal", t.previewable ? "text-ok border-ok/30" : "text-muted-foreground")}>
                      {t.previewable ? <><Play className="h-3 w-3" />Live preview</> : <><FileCode2 className="h-3 w-3" />Edit + export</>}
                    </span>
                  </div>
                  <h3 className="relative mt-4 text-xl font-semibold tracking-tight">{t.name}</h3>
                  <p className="relative mt-1.5 text-sm text-muted-foreground leading-relaxed">{t.description}</p>
                  <div className="relative mt-5 flex items-center gap-1.5 text-sm text-primary">Use starter <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" /></div>
                </button>
              ))}
            </div>
          )}
      </div>
      <CreateProjectDialog open={open} onOpenChange={setOpen} initialTemplate={tpl} />
    </div>
  );
}
