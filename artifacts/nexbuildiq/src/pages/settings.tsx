import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, Save } from "lucide-react";
import { useGetSettings, getGetSettingsQueryKey, useSaveSettings, type Settings } from "@workspace/api-client-react";
import { PageHeader } from "@/components/app-shell";
import { CopyBlock } from "@/components/copy-block";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useTheme } from "@/lib/theme";
import { apiBase, errMsg } from "@/lib/format";

const isLocalInstall = /^(127\.0\.0\.1|localhost)$/.test(window.location.hostname);
const releaseRepositoryUrl = "https://github.com/russelldthompson72-cpu/NexBuildIQ";
import { cn } from "@/lib/utils";

export default function SettingsPage() {
  const { data, isLoading } = useGetSettings({ query: { queryKey: getGetSettingsQueryKey() } });
  const save = useSaveSettings();
  const qc = useQueryClient();
  const { toast } = useToast();
  const { setTheme } = useTheme();
  const [form, setForm] = useState<Settings | null>(null);
  const inited = useRef(false);
  useEffect(() => { if (data && !inited.current) { inited.current = true; setForm(data); } }, [data]);

  const submit = () => {
    if (!form) return;
    save.mutate({ data: { ...form, contextWindow: Math.min(131072, Math.max(2048, Number(form.contextWindow) || 8192)) } }, {
      onSuccess: (s) => { qc.setQueryData(getGetSettingsQueryKey(), s); setForm(s); setTheme(s.theme); toast({ title: "Settings saved" }); },
      onError: (e) => toast({ title: "Save failed", description: errMsg(e), variant: "destructive" }),
    });
  };

  return (
    <div>
      <PageHeader eyebrow="configuration" title="Settings" desc="Stored with your local data. Take everything with you via the portable export." />
      <div className="mx-auto max-w-6xl px-5 md:px-10 py-8 grid lg:grid-cols-2 gap-10">
        <section className="space-y-6">
          {isLoading || !form ? <Skeleton className="h-80 rounded-xl" /> : (
            <div className="rounded-xl border bg-card p-6 space-y-6">
              <div className="grid gap-1.5">
                <Label htmlFor="model-routing">Model routing</Label>
                <select id="model-routing" data-testid="select-model-routing" value={form.modelRouting ?? "manual"}
                  onChange={(e) => setForm({ ...form, modelRouting: e.target.value as "manual" | "automatic" })}
                  className="h-9 rounded-md border bg-background px-3 text-sm">
                  <option value="manual">Manual · use selected model</option>
                  <option value="automatic">Automatic · choose by task and available models</option>
                </select>
                <p className="text-xs text-muted-foreground">Automatic routing uses only installed local Ollama models and current server RAM readings. It never downloads models.</p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="model">Manual model / fallback</Label>
                <Input id="model" className="font-mono" data-testid="input-model" value={form.model} maxLength={100} onChange={(e) => setForm({ ...form, model: e.target.value })} />
                <p className="text-xs text-muted-foreground">Must match a model name from <span className="font-mono">ollama list</span>. This is used when manual routing is selected.</p>
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label>Include cached documentation in AI context</Label>
                  <p className="text-xs text-muted-foreground">Off by default. Search official docs from AI Intelligence first; no project prompts are sent to documentation sites.</p>
                </div>
                <Switch checked={form.documentationResearchEnabled} onCheckedChange={(v) => setForm({ ...form, documentationResearchEnabled: v })} data-testid="switch-doc-research" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="ctx">Context window (tokens)</Label>
                <Input id="ctx" type="number" min={2048} max={131072} step={1024} className="font-mono" data-testid="input-context" value={form.contextWindow} onChange={(e) => setForm({ ...form, contextWindow: Number(e.target.value) })} />
                <p className="text-xs text-muted-foreground">The app automatically lowers a request’s context when current RAM is limited. Hardware upgrades raise the recommended limit automatically.</p>
              </div>
              <div className="grid gap-1.5">
                <Label>Theme</Label>
                <div className="flex rounded-lg border p-0.5 w-fit">
                  {(["dark", "light", "system"] as const).map((t) => (
                    <button key={t} onClick={() => setForm({ ...form, theme: t })} data-testid={`button-theme-${t}`}
                      className={cn("px-4 py-1.5 text-sm rounded-md capitalize transition-colors", form.theme === t ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>{t}</button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between">
                <div><Label>Auto-save</Label><p className="text-xs text-muted-foreground">Save editor buffers shortly after you stop typing.</p></div>
                <Switch checked={form.autoSave} onCheckedChange={(v) => setForm({ ...form, autoSave: v })} data-testid="switch-autosave" />
              </div>
              <Button onClick={submit} disabled={save.isPending} data-testid="button-save-settings">{save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save settings</Button>
            </div>
          )}
        </section>
        <section className="space-y-4">
          <div className="rounded-xl border bg-gradient-to-br from-primary/10 via-card to-violet/10 p-6">
            <h3 className="font-semibold">Platform source</h3>
            <p className="text-sm text-muted-foreground mt-1">The complete NexBuildIQ application source as a ZIP, to run on your own machine. Your projects and private data are not included; export those per project.</p>
            <Button asChild className="mt-4"><a href={`${apiBase}/api/platform/export`} download data-testid="link-platform-export"><Download className="h-4 w-4" />Download platform source</a></Button>
          </div>
          <h3 className="text-sm font-mono uppercase tracking-wider text-muted-foreground pt-2">Install or update on Windows</h3>
          {isLocalInstall ? (
            <p className="text-sm text-muted-foreground" data-testid="text-local-update">This is your local installation. To update it, run <span className="font-mono">Update NexBuildIQ.cmd</span> in <span className="font-mono">%LOCALAPPDATA%\NexBuildIQ</span>.</p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">One PowerShell command installs or updates NexBuildIQ in <span className="font-mono">%LOCALAPPDATA%\NexBuildIQ</span> from the free public GitHub repository. It verifies the download, backs up your projects, rebuilds, runs the persistence check and rolls back if anything fails. Install Node.js 24.10+ and Git first.</p>
              <Button asChild variant="outline"><a href={releaseRepositoryUrl + "#one-command-install-and-update-recommended"} target="_blank" rel="noreferrer" data-testid="link-windows-update">Copy the verified command from GitHub</a></Button>
            </>
          )}
          <h3 className="text-sm font-mono uppercase tracking-wider text-muted-foreground pt-2">Run locally (manual)</h3>
          <p className="text-sm text-muted-foreground">Extract the ZIP and open PowerShell inside the NexBuildIQ folder. Install Node.js 24+ and Git first. Setup downloads free dependencies but no AI models.</p>
          <CopyBlock id="setup" label="1 · Windows setup (PowerShell)" code={"powershell -ExecutionPolicy Bypass -File .\\setup-windows.ps1"} />
          <CopyBlock id="start" label="2 · Start locally" code={"powershell -ExecutionPolicy Bypass -File .\\start-windows.ps1"} />
          <p className="text-xs text-muted-foreground">Open http://127.0.0.1:3000. The local server serves the built UI and API together, without a hosting account.</p>
          <CopyBlock id="pull" label="3 · Optional AI — download your chosen model" code="ollama pull qwen2.5-coder:7b" />
          <CopyBlock id="ollama" label="4 · Start Ollama if it is not already running" code="ollama serve" />
          <p className="text-xs text-muted-foreground">Source ZIP excludes private projects and local history. Export individual projects separately, or stop the platform and copy the entire data folder to preserve all projects, conversations and checkpoints. Do not put credentials in source files.</p>
        </section>
      </div>
    </div>
  );
}
