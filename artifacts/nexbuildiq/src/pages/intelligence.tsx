import { Link } from "wouter";
import { Activity, BrainCircuit, CheckCircle2, Clock3, Cpu, Database, Gauge, HardDrive, MemoryStick, TriangleAlert } from "lucide-react";
import { useGetAiMetrics, getGetAiMetricsQueryKey, useGetModels, getGetModelsQueryKey, useGetSystem, getGetSystemQueryKey } from "@workspace/api-client-react";
import { PageHeader } from "@/components/app-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { bytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AiBenchmarkPanel } from "@/components/workspace/ai-benchmark-panel";
import { DocumentationResearchPanel } from "@/components/workspace/documentation-research-panel";

function duration(value: number | null | undefined) {
  if (value == null) return "Not measured";
  if (value < 1000) return `${value} ms`;
  return `${(value / 1000).toFixed(1)} s`;
}

function Card({ title, value, detail, icon: Icon }: { title: string; value: string | number; detail: string; icon: typeof Activity }) {
  return <div className="rounded-xl border bg-card p-4">
    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>{title}</span><Icon className="h-4 w-4" />
    </div>
    <div className="mt-2 text-2xl font-semibold tracking-tight">{value}</div>
    <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
  </div>;
}

export default function IntelligencePage() {
  const metrics = useGetAiMetrics({ query: { queryKey: getGetAiMetricsQueryKey(), refetchInterval: 15000 } });
  const models = useGetModels({ query: { queryKey: getGetModelsQueryKey(), refetchInterval: 60000 } });
  const system = useGetSystem({ query: { queryKey: getGetSystemQueryKey(), refetchInterval: 30000 } });
  const data = metrics.data;
  const ramFree = system.data ? Math.max(0, system.data.memoryTotal - system.data.memoryUsed) : null;
  const latestContext = data?.recent.find(run => run.contextPercent !== null)?.contextPercent ?? null;

  return <div>
    <PageHeader eyebrow="local AI operations" title="AI intelligence" desc="Live local-model routing, measured requests, project knowledge and actual verification outcomes. No performance figures are generated or estimated here." />
    <div className="mx-auto max-w-6xl space-y-8 px-5 py-8 md:px-10">
      {metrics.isLoading ? <Skeleton className="h-28 rounded-xl" /> : metrics.isError
        ? <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">Could not load local AI metrics. {metrics.error instanceof Error ? metrics.error.message : ""}</div>
        : <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card title="Local model requests" value={data?.totalRuns ?? 0} detail={`${data?.completedRuns ?? 0} completed · ${data?.failedRuns ?? 0} failed`} icon={BrainCircuit} />
            <Card title="Average response time" value={duration(data?.averageDurationMs)} detail="Measured from local model request to saved proposal" icon={Clock3} />
            <Card title="AI proposals applied" value={data?.appliedProposals ?? 0} detail="Counted from saved project messages" icon={CheckCircle2} />
            <Card title="Actual verification" value={`${data?.verificationPassed ?? 0} passed`} detail={`${data?.verificationFailed ?? 0} failed · from recorded runs`} icon={Activity} />
          </section>

          <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <Card title="Project files indexed" value={data?.projectKnowledge.indexedFiles ?? 0} detail={`${data?.projectKnowledge.indexedProjects ?? 0} projects with an index`} icon={Database} />
            <Card title="Source symbols" value={data?.projectKnowledge.indexedSymbols ?? 0} detail="TypeScript, JavaScript and Python declarations" icon={Cpu} />
            <Card title="Tracked project tasks" value={data?.trackedTasks.total ?? 0} detail={`${data?.trackedTasks.done ?? 0} done · ${data?.trackedTasks.open ?? 0} open · ${data?.trackedTasks.blocked ?? 0} blocked`} icon={CheckCircle2} />
            <Card title="Recent peak context" value={latestContext === null ? "Not reported" : `${latestContext}%`} detail="Ollama prompt-token usage versus the request context window" icon={Gauge} />
          </section>

          <section className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-xl border bg-card p-5">
              <h2 className="text-sm font-mono uppercase tracking-wider text-muted-foreground">Installed local models</h2>
              <p className="mt-1 text-xs text-muted-foreground">{models.data?.connected ? `${models.data.models.length} installed · routing uses this server's inventory` : "Ollama is not connected from the current server."}</p>
              {!!models.data?.activeModel && <div className="mt-3 rounded border border-primary/30 px-3 py-2 text-xs">Currently handling a request: <span className="font-mono">{models.data.activeModel}</span></div>}
              <div className="mt-3 space-y-2">
                {models.data?.models.map(model => <div key={model.name} className="flex items-center justify-between gap-3 rounded border px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs">{model.name}</div>
                    <div className="text-[10px] text-muted-foreground">{model.family || "Family not reported"} · {model.parameterSize} · {model.capabilities.join(", ") || "Capabilities not reported"}</div>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{bytes(model.size)}</span>
                </div>)}
                {models.data?.connected && !models.data.models.length && <p className="text-xs text-muted-foreground">Connected, but no models are installed.</p>}
              </div>
              <Link href="/models" className="mt-3 inline-block text-xs text-primary hover:underline">Review task routing assignments</Link>
            </div>

            <div className="rounded-xl border bg-card p-5">
              <h2 className="text-sm font-mono uppercase tracking-wider text-muted-foreground">Measured server resources</h2>
              {system.data ? <>
                <p className="mt-1 text-xs text-muted-foreground">{system.data.environment}</p>
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded border p-3"><div className="flex items-center gap-2 text-muted-foreground"><MemoryStick className="h-3.5 w-3.5" />Free RAM</div><div className="mt-1 font-mono">{ramFree === null ? "—" : bytes(ramFree)}</div></div>
                  <div className="rounded border p-3"><div className="flex items-center gap-2 text-muted-foreground"><HardDrive className="h-3.5 w-3.5" />Total RAM</div><div className="mt-1 font-mono">{bytes(system.data.memoryTotal)}</div></div>
                  <div className="rounded border p-3"><div className="text-muted-foreground">CPU cores</div><div className="mt-1 font-mono">{system.data.cpuCores}</div></div>
                  <div className="rounded border p-3"><div className="text-muted-foreground">GPU status</div><div className="mt-1">{system.data.gpu}</div></div>
                </div>
                <p className="mt-3 text-xs text-muted-foreground capitalize">{system.data.performanceMode} profile · up to {system.data.recommendedContextWindow.toLocaleString()} context tokens · one local request at a time</p>
                <p className={cn("mt-3 text-[11px]", system.data.environment.startsWith("Local computer") ? "text-muted-foreground" : "text-warn")}>
                  {system.data.environment.startsWith("Local computer") ? "These are readings from the local NexBuildIQ computer." : "Hosted-server readings are not your Windows computer's hardware."}
                </p>
              </> : <p className="mt-3 text-xs text-muted-foreground">System readings are unavailable.</p>}
            </div>
          </section>

          <AiBenchmarkPanel />
          <DocumentationResearchPanel />

          <section className="rounded-xl border bg-card">
            <div className="border-b p-4">
              <h2 className="text-sm font-mono uppercase tracking-wider text-muted-foreground">Model history</h2>
              <p className="mt-1 text-xs text-muted-foreground">Token counts and context usage appear only when Ollama reports them. Model averages use real requests with different prompts, not a controlled benchmark.</p>
            </div>
            {data?.recent.length ? <div className="divide-y">
              {data.recent.map(run => <div key={run.id} className="grid gap-2 px-4 py-3 text-xs sm:grid-cols-[1fr_auto]">
                <div className="min-w-0">
                  <Link href={`/projects/${run.projectId}`} className="font-medium hover:text-primary">{run.projectName}</Link>
                  <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-muted-foreground">
                    <span>{run.category}</span><span>·</span><span className="font-mono">{run.model}</span><span>·</span><span>{run.roles.join(" → ")}</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 text-muted-foreground sm:justify-end">
                  <span className={cn(run.status === "completed" ? "text-ok" : run.status === "failed" ? "text-destructive" : "text-warn")}>{run.status}</span>
                  <span>{duration(run.durationMs)}</span>
                  <span>{run.generatedTokens === null ? "token usage not reported" : `${run.generatedTokens} generated tokens`}</span>
                  <span>{run.contextPercent === null ? "context usage not reported" : `${run.contextPercent}% peak context`}</span>
                  <time>{new Date(run.startedAt).toLocaleString()}</time>
                </div>
              </div>)}
            </div> : <div className="p-5 text-sm text-muted-foreground">No local AI requests have been recorded yet. Start a request with an installed model to populate this history.</div>}
          </section>

          {(data?.projectKnowledge.syntaxIssues ?? 0) > 0 && <div className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn/5 p-3 text-xs">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
            <span>{data?.projectKnowledge.syntaxIssues} TypeScript/JavaScript parse diagnostic(s) were found in indexed files. Review project source context before treating these as current build failures.</span>
          </div>}
        </>}
    </div>
  </div>;
}
