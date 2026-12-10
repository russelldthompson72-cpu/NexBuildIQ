import { RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { useGetSystem, getGetSystemQueryKey } from "@workspace/api-client-react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { bytes, duration } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function SystemPage() {
  const { data: s, isLoading, isError, refetch, isFetching } = useGetSystem({ query: { queryKey: getGetSystemQueryKey(), refetchInterval: 30000 } });
  const memPct = s ? (s.memoryUsed / s.memoryTotal) * 100 : 0;
  const rows: [string, string][] = s ? [
    ["Platform", s.platform], ["CPU", s.cpuModel], ["Cores", String(s.cpuCores)], ["GPU", s.gpu || "Not detected"],
    ["Performance mode", s.performanceMode], ["Recommended context", `${s.recommendedContextWindow.toLocaleString()} tokens`],
    ["Concurrent local requests", `${s.maxConcurrentRequests} at a time`],
    ["Node.js", s.nodeVersion], ["Environment", s.environment], ["Server uptime", duration(s.uptime)], ["Project storage", bytes(s.storageUsed)],
  ] : [];
  return (
    <div>
      <PageHeader eyebrow="host" title="System resources" desc="Read directly from the server process. Refreshes every 30 seconds."
        actions={<Button variant="outline" onClick={() => refetch()} data-testid="button-refresh-system"><RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} />Refresh</Button>} />
      <div className="mx-auto max-w-6xl px-5 md:px-10 py-8 space-y-6">
        {isLoading ? <Skeleton className="h-64 rounded-xl" /> : isError || !s ? (
          <div className="rounded-xl border p-10 text-center text-sm">System info unavailable. <Button size="sm" variant="link" onClick={() => refetch()}>Retry</Button></div>
        ) : (<>
          <div className="rounded-xl border bg-card p-6">
            <div className="flex items-baseline justify-between">
              <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">Memory</div>
              <div className="font-mono text-sm tabular-nums" data-testid="text-memory">{bytes(s.memoryUsed)} used · {bytes(s.memoryAvailable)} available / {bytes(s.memoryTotal)} · {memPct.toFixed(1)}%</div>
            </div>
            <div className="mt-3 h-2 rounded-full bg-muted overflow-hidden">
              <div className="h-full rounded-full bg-gradient-to-r from-primary to-violet origin-left transition-transform duration-700" style={{ transform: `scaleX(${memPct / 100})` }} />
            </div>
          </div>
          <section className="rounded-xl border bg-card p-5" data-testid="performance-guidance">
            <div className="font-medium text-sm capitalize">{s.performanceMode} performance profile</div>
            <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
              {s.recommendations.map((recommendation) => <li key={recommendation}>· {recommendation}</li>)}
            </ul>
          </section>
          <div className={cn("rounded-xl border p-5 flex gap-4", s.executionEnabled ? "border-ok/30" : "border-warn/30 bg-warn/5")} data-testid="status-execution">
            {s.executionEnabled ? <ShieldCheck className="h-5 w-5 text-ok shrink-0" /> : <ShieldAlert className="h-5 w-5 text-warn shrink-0" />}
            <div>
              <div className="font-medium text-sm">{s.executionEnabled ? "Host process execution enabled" : "Host process execution disabled"}</div>
              <p className="text-xs text-muted-foreground mt-1">{s.executionEnabled ? "Project processes may run on this machine." : "React, Node and Python projects can be edited and exported, but are not run on the host in this build. HTML/CSS/JS previews run in a browser sandbox. The terminal accepts a restricted built-in command set only."}</p>
            </div>
          </div>
          <div className="rounded-xl border bg-card divide-y">
            {rows.map(([k, v]) => (
              <div key={k} className="flex gap-4 px-5 py-3 text-sm">
                <span className="w-36 shrink-0 text-muted-foreground">{k}</span>
                <span className="font-mono text-[13px] break-all">{v}</span>
              </div>
            ))}
          </div>
        </>)}
      </div>
    </div>
  );
}
