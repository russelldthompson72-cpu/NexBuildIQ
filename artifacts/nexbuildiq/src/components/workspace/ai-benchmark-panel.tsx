import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Loader2 } from "lucide-react";
import {
  useListProjects, useGetModels, useListAiBenchmarks, useRunAiBenchmark,
  useRateAiBenchmark, getListAiBenchmarksQueryKey, getGetModelsQueryKey,
} from "@workspace/api-client-react";
import { errMsg } from "@/lib/format";

const DEFAULT_CHALLENGE = "Explain how this project is structured. Identify the files responsible for its main behavior, describe the evidence for each claim, and state what has not been verified.";

function tokenCount(value: number | null) {
  return value === null ? "Not reported by Ollama" : `${value.toLocaleString()} tokens`;
}

export function AiBenchmarkPanel() {
  const client = useQueryClient();
  const projects = useListProjects();
  const models = useGetModels({ query: { refetchInterval: 30000 } });
  const [projectId, setProjectId] = useState("");
  const [model, setModel] = useState("auto");
  const [request, setRequest] = useState(DEFAULT_CHALLENGE);
  const [selectedBenchmarkId, setSelectedBenchmarkId] = useState("");
  useEffect(() => {
    if (!projectId && projects.data?.length) setProjectId(projects.data[0].id);
  }, [projectId, projects.data]);
  const history = useListAiBenchmarks(projectId, { query: { enabled: !!projectId } });
  const run = useRunAiBenchmark({
    mutation: {
      onSuccess: async result => {
        setSelectedBenchmarkId(result.id);
        await client.invalidateQueries({ queryKey: getListAiBenchmarksQueryKey(projectId) });
      },
    },
  });
  const rate = useRateAiBenchmark({
    mutation: {
      onSuccess: async () => {
        await Promise.all([
          client.invalidateQueries({ queryKey: getListAiBenchmarksQueryKey(projectId) }),
          client.invalidateQueries({ queryKey: getGetModelsQueryKey() }),
        ]);
      },
    },
  });
  const latest = history.data?.find(item => item.id === selectedBenchmarkId) ?? history.data?.[0];

  return <section className="rounded-xl border bg-card">
    <div className="border-b p-4">
      <div className="flex items-center gap-2">
        <ArrowLeftRight className="h-4 w-4 text-primary" />
        <h2 className="text-sm font-mono uppercase tracking-wider text-muted-foreground">Controlled local comparison</h2>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Sends the same request twice to the same installed local model. Baseline gets the file tree; indexed context also gets source analysis and ranked code snippets. Both runs are real, sequential, and read-only. No automatic quality score is claimed.</p>
    </div>
    <div className="grid gap-3 p-4 md:grid-cols-2">
      <label className="space-y-1 text-xs">
        <span className="text-muted-foreground">Project</span>
        <select value={projectId} onChange={event => setProjectId(event.target.value)} className="w-full rounded-md border bg-background px-3 py-2" disabled={!projects.data?.length}>
          {projects.data?.map(project => <option value={project.id} key={project.id}>{project.name}</option>)}
          {!projects.data?.length && <option value="">No projects available</option>}
        </select>
      </label>
      <label className="space-y-1 text-xs">
        <span className="text-muted-foreground">One model for both runs</span>
        <select value={model} onChange={event => setModel(event.target.value)} className="w-full rounded-md border bg-background px-3 py-2" disabled={!models.data?.connected}>
          <option value="auto">Automatic · category from challenge</option>
          {models.data?.models.map(item => <option value={item.name} key={item.name}>{item.name}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-xs md:col-span-2">
        <span className="text-muted-foreground">Identical challenge sent to both</span>
        <textarea value={request} onChange={event => setRequest(event.target.value)} maxLength={3000} rows={3} className="w-full resize-y rounded-md border bg-background px-3 py-2" />
      </label>
      <div className="flex flex-wrap items-center gap-3 md:col-span-2">
        <button type="button" onClick={() => run.mutate({ id: projectId, data: { request, model } })}
          disabled={!projectId || !request.trim() || !models.data?.connected || run.isPending}
          className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground disabled:opacity-50">
          {run.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {run.isPending ? "Running both local responses…" : "Run comparison"}
        </button>
        <span className="text-[11px] text-muted-foreground">Measured elapsed time and Ollama-reported tokens only. No project files are changed.</span>
      </div>
      {!models.data?.connected && <p className="text-xs text-warn md:col-span-2">
        Local Ollama is not connected to this NexBuildIQ server, so no comparison can run here. A hosted Replit server cannot reach Ollama on your Windows computer; run the local NexBuildIQ app to use your installed model.
      </p>}
      {run.isError && <p role="alert" className="text-xs text-destructive md:col-span-2">{errMsg(run.error)}</p>}
    </div>
    {!!history.data?.length && <div className="flex flex-wrap gap-2 border-t px-4 pt-3">
      {history.data.map(item => <button key={item.id} type="button" onClick={() => setSelectedBenchmarkId(item.id)}
        className={`rounded border px-2 py-1 text-[10px] ${latest?.id === item.id ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground"}`}>
        {item.model} · {item.category} · {new Date(item.createdAt).toLocaleString()} · {item.qualityRating}
      </button>)}
    </div>}
    {latest && <div className="border-t p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div><span className="font-mono">{latest.model}</span><span className="ml-2 text-muted-foreground">{new Date(latest.createdAt).toLocaleString()}</span></div>
        <div className="text-muted-foreground">{latest.category} · same request · same model · sequential runs</div>
      </div>
      <p className="mt-2 whitespace-pre-wrap rounded bg-muted/40 p-2 text-xs">{latest.request}</p>
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <article className="min-w-0 rounded-lg border p-3">
          <h3 className="text-xs font-medium">Baseline · file tree only</h3>
          <p className="mt-1 text-[10px] text-muted-foreground">{latest.baselineDurationMs.toLocaleString()} ms · prompt {tokenCount(latest.baselinePromptTokens)} · output {tokenCount(latest.baselineGeneratedTokens)}</p>
          <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap text-xs">{latest.baselineResponse}</pre>
        </article>
        <article className="min-w-0 rounded-lg border border-primary/30 p-3">
          <h3 className="text-xs font-medium">Indexed context · source analysis + ranked snippets</h3>
          <p className="mt-1 text-[10px] text-muted-foreground">{latest.upgradedDurationMs.toLocaleString()} ms · prompt {tokenCount(latest.upgradedPromptTokens)} · output {tokenCount(latest.upgradedGeneratedTokens)}</p>
          <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap text-xs">{latest.upgradedResponse}</pre>
        </article>
      </div>
      {!!latest.contextFiles.length && <p className="mt-3 text-[10px] text-muted-foreground">Indexed source files supplied: <span className="font-mono">{latest.contextFiles.join(", ")}</span></p>}
      <p className="mt-2 text-[10px] text-muted-foreground">Review both responses yourself. Timing and token counts are measurements, not proof of answer accuracy or feature correctness.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
        <span className="mr-1 text-xs">Was the indexed-context answer useful?</span>
        {([
          ["useful", "Useful"],
          ["not-useful", "Not useful"],
          ["uncertain", "Unsure"],
        ] as const).map(([rating, label]) => <button key={rating} type="button" disabled={rate.isPending}
          onClick={() => rate.mutate({ id: projectId, benchmarkId: latest.id, data: { rating } })}
          className={`rounded border px-2 py-1 text-[11px] transition ${latest.qualityRating === rating ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"} disabled:opacity-50`}>
          {label}
        </button>)}
        {latest.qualityRating !== "not-rated" && <button type="button" disabled={rate.isPending}
          onClick={() => rate.mutate({ id: projectId, benchmarkId: latest.id, data: { rating: "not-rated" } })}
          className="rounded px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50">Clear rating</button>}
        <span className="text-[10px] text-muted-foreground">Your rating modestly informs future automatic routing for {latest.category}; it does not retrain the model.</span>
        {rate.isError && <span role="alert" className="w-full text-xs text-destructive">{errMsg(rate.error)}</span>}
      </div>
    </div>}
    {history.isError && <p role="alert" className="border-t p-4 text-xs text-destructive">Could not load saved comparisons: {errMsg(history.error)}</p>}
  </section>;
}
