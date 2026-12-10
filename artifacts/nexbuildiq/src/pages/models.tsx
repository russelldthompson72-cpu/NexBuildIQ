import { RefreshCw, PlugZap, Unplug } from "lucide-react";
import { useGetModels, getGetModelsQueryKey, useGetSystem, getGetSystemQueryKey, useGetSettings, getGetSettingsQueryKey, useSaveSettings } from "@workspace/api-client-react";
import { PageHeader } from "@/components/app-shell";
import { CopyBlock } from "@/components/copy-block";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { bytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";

const CATEGORY_LABELS: Record<string, string> = {
  "software-architecture": "Software architecture",
  "complex-reasoning": "Complex reasoning",
  "code-generation": "Code generation",
  "frontend-design": "Frontend design",
  "backend-development": "Backend development",
  debugging: "Debugging",
  "code-review": "Code review",
  "database-development": "Database development",
  "simple-modifications": "Simple modifications",
};

export default function Models() {
  const { data, isLoading, isFetching, refetch, isError } = useGetModels({ query: { queryKey: getGetModelsQueryKey() } });
  const system = useGetSystem({ query: { queryKey: getGetSystemQueryKey(), refetchOnWindowFocus: true } });
  const settings = useGetSettings({ query: { queryKey: getGetSettingsQueryKey() } });
  const save = useSaveSettings();
  const qc = useQueryClient();
  const { toast } = useToast();
  const connected = !!data?.connected;
  const localHardware = !!system.data?.environment.startsWith("Local computer");
  const availableMemory = system.data ? Math.max(0, system.data.memoryTotal - system.data.memoryUsed) : 0;
  const setAssignment = (category: string, model: string) => {
    if (!settings.data) return;
    const modelAssignments = { ...(settings.data.modelAssignments ?? {}), [category]: model };
    save.mutate({ data: { ...settings.data, modelAssignments } }, {
      onSuccess: (value) => {
        qc.setQueryData(getGetSettingsQueryKey(), value);
        qc.invalidateQueries({ queryKey: getGetModelsQueryKey() });
        toast({ title: "Model assignment saved" });
      },
      onError: (error) => toast({ title: "Save failed", description: error instanceof Error ? error.message : "The assignment could not be saved.", variant: "destructive" }),
    });
  };
  return (
    <div>
      <PageHeader eyebrow="local inference" title="Ollama models" desc="NexBuildIQ talks to a local Ollama server. No paid APIs, no cloud keys. When Ollama is not running, AI features are unavailable and the app says so."
        actions={<Button variant="outline" onClick={() => refetch()} data-testid="button-recheck-models"><RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} />Re-check connection</Button>} />
      <div className="mx-auto max-w-6xl px-5 md:px-10 py-8 space-y-8">
        {isLoading ? <Skeleton className="h-28 rounded-xl" /> : (
          <div className={cn("rounded-xl border p-6 flex flex-col md:flex-row gap-5 md:items-center", connected ? "border-ok/30 bg-ok/5" : "border-warn/30 bg-warn/5")} data-testid="status-ollama">
            <div className={cn("h-12 w-12 rounded-xl grid place-items-center", connected ? "bg-ok/15 text-ok" : "bg-warn/15 text-warn")}>
              {connected ? <PlugZap className="h-6 w-6" /> : <Unplug className="h-6 w-6" />}
            </div>
            <div className="flex-1">
              <div className="font-semibold text-lg">{isError ? "Status check failed" : connected ? "Connected" : "Not connected"}</div>
              <div className="text-sm text-muted-foreground">{isError ? "The local API server did not respond." : data?.message}</div>
            </div>
            <div className="font-mono text-xs text-muted-foreground space-y-1">
              <div>provider <span className="text-foreground">{data?.provider ?? "ollama"}</span></div>
              <div>endpoint <span className="text-foreground">{data?.endpoint ?? "http://127.0.0.1:11434"}</span></div>
            </div>
          </div>
        )}

        <section>
          <h2 className="text-sm font-mono uppercase tracking-wider text-muted-foreground mb-3">Installed models</h2>
          {connected && data!.models.length > 0 ? (
            <div className="rounded-xl border bg-card divide-y">
              {data!.models.map((m) => (
                <div key={m.name} className="flex items-center gap-4 px-4 py-3" data-testid={`row-model-${m.name}`}>
                  <div className="min-w-0">
                    <span className="font-mono text-sm">{m.name}</span>
                    {availableMemory > 0 && m.size > 0 && (
                      <div className="mt-1 text-[10px] text-muted-foreground">
                        {m.size <= availableMemory * 0.7 ? "Model file is below 70% of currently free server RAM" : m.size <= availableMemory ? "Model file may leave limited server RAM" : "Model file exceeds currently free server RAM"}
                      </div>
                    )}
                  </div>
                  {m.capabilities?.map((capability) => <span key={capability} className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground">{capability}</span>)}
                  {m.family && <span className="hidden text-xs text-muted-foreground md:inline">{m.family}</span>}
                  {m.quantization && <span className="hidden text-xs text-muted-foreground md:inline">{m.quantization}</span>}
                  <span className="ml-auto text-xs text-muted-foreground font-mono">{m.parameterSize}</span>
                  <span className="text-xs text-muted-foreground font-mono w-20 text-right">{bytes(m.size)}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
              {connected ? "Ollama is running but has no models pulled yet. Use a pull command below." : "No models can be listed while Ollama is unreachable."}
            </div>
          )}
        </section>

        <section>
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-mono uppercase tracking-wider text-muted-foreground">Task-based model routing</h2>
              <p className="mt-1 text-xs text-muted-foreground">Recommendations use installed model metadata and the server's current free RAM. They are estimates, not benchmark results.</p>
            </div>
            {data?.activeModel && <span className="rounded border border-primary/30 px-2 py-1 text-xs">Active local model · <span className="font-mono">{data.activeModel}</span></span>}
          </div>
          {data?.recommendations?.length ? (
            <div className="rounded-xl border bg-card divide-y">
              {data.recommendations.map((item) => {
                const assigned = settings.data?.modelAssignments?.[item.category] ?? "";
                return (
                  <div key={item.category} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center" data-testid={`row-route-${item.category}`}>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">{CATEGORY_LABELS[item.category] ?? item.category}</div>
                      <div className="text-xs text-muted-foreground">{assigned ? `Saved assignment: ${assigned}` : item.reason}</div>
                    </div>
                    <select aria-label={`Model assignment for ${CATEGORY_LABELS[item.category] ?? item.category}`}
                      value={assigned} disabled={save.isPending || !settings.data}
                      onChange={(event) => setAssignment(item.category, event.target.value)}
                      className="h-8 rounded border bg-background px-2 text-xs sm:max-w-64" data-testid={`select-route-${item.category}`}>
                      <option value="">Automatic · {item.model}</option>
                      {(data.models ?? []).map((model) => <option key={model.name} value={model.name}>{model.name}</option>)}
                    </select>
                  </div>
                );
              })}
            </div>
          ) : <div className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">Connect Ollama and install at least one model to see real routing recommendations.</div>}
        </section>

        <section className="grid lg:grid-cols-2 gap-8">
          <div className="space-y-3">
            <h2 className="text-sm font-mono uppercase tracking-wider text-muted-foreground">1 · Install Ollama</h2>
            <CopyBlock id="install-linux" label="Linux" code="curl -fsSL https://ollama.com/install.sh | sh" />
            <CopyBlock id="install-mac" label="macOS (Homebrew)" code="brew install ollama" />
            <p className="text-xs text-muted-foreground">Windows: download the installer from ollama.com/download.</p>
            <h2 className="text-sm font-mono uppercase tracking-wider text-muted-foreground pt-3">2 · Start the server</h2>
            <CopyBlock id="serve" code="ollama serve" />
            <CopyBlock id="serve-host" label="Custom bind address" code="OLLAMA_HOST=127.0.0.1:11434 ollama serve" />
            <h2 className="text-sm font-mono uppercase tracking-wider text-muted-foreground pt-3">3 · Pull a coding model</h2>
            <CopyBlock id="pull" code="ollama pull qwen2.5-coder:7b" />
            <CopyBlock id="verify" label="Verify" code="curl http://127.0.0.1:11434/api/tags" />
          </div>
          <div>
            <h2 className="text-sm font-mono uppercase tracking-wider text-muted-foreground mb-3">Hardware guidance</h2>
            {system.data && (
              <div className="mb-3 rounded-xl border bg-card p-4" data-testid="status-hardware-source">
                <div className="text-xs font-medium">{localHardware ? "This computer" : "Server running NexBuildIQ"}</div>
                <p className="mt-1 text-[11px] text-muted-foreground">{localHardware
                  ? `${system.data.cpuModel} · ${system.data.cpuCores} CPU cores · ${bytes(system.data.memoryTotal)} RAM`
                  : "These readings belong to the hosted server, not your personal computer. Hardware-based model fit is shown only when NexBuildIQ runs locally."}</p>
              </div>
            )}
            <div className="space-y-3">
              <div className="rounded-xl border bg-card p-4">
                <div className="text-sm font-medium">Measured server hardware</div>
                <p className="mt-1 text-xs text-muted-foreground">{system.data
                  ? `${bytes(availableMemory)} currently free RAM · ${system.data.cpuCores} CPU cores · GPU: ${system.data.gpu}`
                  : "System readings are unavailable."}</p>
                {!localHardware && <p className="mt-2 text-xs text-warn">These values describe the hosted server, not your Windows computer.</p>}
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">RAM fit compares the installed model file with currently free server RAM. This is a rough estimate only: quantization, context length and GPU memory affect actual fit. NexBuildIQ does not download models or keep multiple requests running at once.</p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
