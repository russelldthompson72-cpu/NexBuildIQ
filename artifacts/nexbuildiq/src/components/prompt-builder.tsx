import { useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useCreateProject, useGetModels, getGetModelsQueryKey, useGetSettings, getGetSettingsQueryKey, getGetDashboardQueryKey, getListProjectsQueryKey, type ProjectInput } from "@workspace/api-client-react";
import { ArrowUp, ChevronDown, FileText, ImagePlus, Loader2, Paperclip, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errMsg } from "@/lib/format";

type Mode = "agent" | "plan" | "debug" | "ask" | "design" | "optimize" | "review";
type TextAttachment = { name: string; content: string };
type ImageAttachment = { name: string; mediaType: "image/png" | "image/jpeg" | "image/webp"; data: string };

const PROMPT_LIMIT = 16000;
const TEXT_TYPES = /\.(txt|md|markdown|json|csv|ts|tsx|js|jsx|css|html|htm|py|yaml|yml|xml|log|sh|sql|toml|env\.example)$/i;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
const MODE_OPTIONS: { value: Mode; label: string }[] = [
  { value: "agent", label: "Agent" }, { value: "plan", label: "Plan" }, { value: "debug", label: "Debug" },
  { value: "ask", label: "Ask" }, { value: "design", label: "Design" }, { value: "optimize", label: "Optimize" },
  { value: "review", label: "Review" },
];
const FRAMEWORK_OPTIONS = [
  { value: "auto", label: "Automatic" }, { value: "html", label: "HTML" }, { value: "react", label: "React" },
  { value: "api", label: "Node API" }, { value: "python", label: "Python" },
] as const;

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function PromptBuilder() {
  const models = useGetModels({ query: { queryKey: getGetModelsQueryKey() } });
  const settings = useGetSettings({ query: { queryKey: getGetSettingsQueryKey() } });
  const create = useCreateProject();
  const qc = useQueryClient();
  const [, navigate] = useLocation();
  const textInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const [prompt, setPrompt] = useState("");
  const [projectName, setProjectName] = useState("");
  const [mode, setMode] = useState<Mode>("agent");
  const [framework, setFramework] = useState<ProjectInput["framework"]>("auto");
  const [model, setModel] = useState("");
  const [contextWindow, setContextWindow] = useState<number | null>(null);
  const [temperature, setTemperature] = useState(0.2);
  const [textFiles, setTextFiles] = useState<TextAttachment[]>([]);
  const [images, setImages] = useState<ImageAttachment[]>([]);
  const [advanced, setAdvanced] = useState(false);
  const [notice, setNotice] = useState("");

  const textContext = useMemo(() => textFiles.map((file) => `\n\n--- Attached text: ${file.name} ---\n${file.content}`).join(""), [textFiles]);
  const remaining = Math.max(0, PROMPT_LIMIT - textContext.length);
  const effectivePrompt = `${prompt.trim()}${textContext}`;
  const connected = !!models.data?.connected;
  const providerIsOllama = (models.data?.provider ?? "").toLowerCase().includes("ollama");
  const installedModels = useMemo(() => models.data?.models ?? [], [models.data?.models]);
  const modelValue = model || (settings.data?.modelRouting === "automatic" ? "auto" : settings.data?.model) || installedModels[0]?.name || "";
  const contextValue = contextWindow ?? settings.data?.contextWindow ?? 8192;
  const selectedModel = installedModels.find((item) => item.name === modelValue);
  const canAttachImages = connected && providerIsOllama && (modelValue === "auto"
    ? installedModels.some((item) => item.capabilities.some((capability) => capability.toLowerCase().includes("vision")))
    : !!selectedModel?.capabilities.some((capability) => capability.toLowerCase().includes("vision")));

  const addTextFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setNotice("");
    let budget = Math.max(0, PROMPT_LIMIT - prompt.trim().length - textContext.length);
    const next = [...textFiles];
    for (const file of Array.from(files)) {
      if (!TEXT_TYPES.test(file.name)) { setNotice(`${file.name} is not a supported text file.`); continue; }
      if (file.size > 64_000) { setNotice(`${file.name} is larger than the 64 KB per-file limit.`); continue; }
      if (budget <= 0) { setNotice("The combined prompt and text attachments are limited to 16,000 characters."); break; }
      const heading = `\n\n--- Attached text: ${file.name} ---\n`;
      const contentBudget = Math.max(0, budget - heading.length);
      if (contentBudget === 0) { setNotice("No prompt space remains for another text attachment."); break; }
      const raw = await file.text();
      const content = raw.slice(0, contentBudget);
      next.push({ name: file.name.slice(0, 120), content });
      budget -= heading.length + content.length;
      if (content.length < raw.length) setNotice("Some attachment text was shortened to keep the request within 16,000 characters.");
    }
    setTextFiles(next);
    if (textInput.current) textInput.current.value = "";
  };

  const addImages = async (files: FileList | null) => {
    if (!files?.length) return;
    setNotice("");
    if (!canAttachImages) {
      setNotice("Image attachments require a connected Ollama model with reported vision capability.");
      return;
    }
    const next = [...images];
    for (const file of Array.from(files)) {
      if (!IMAGE_TYPES.includes(file.type as (typeof IMAGE_TYPES)[number])) { setNotice(`${file.name} must be PNG, JPEG, or WebP.`); continue; }
      if (next.length >= 4) { setNotice("Up to four images can be attached."); break; }
      if (file.size > 1_875_000) { setNotice(`${file.name} is too large. Choose an image under 1.8 MB.`); continue; }
      const data = await readAsBase64(file);
      if (data.length > 2_500_000) { setNotice(`${file.name} exceeds the image payload limit.`); continue; }
      if (next.reduce((total, image) => total + image.data.length, 0) + data.length > 3_500_000) { setNotice("Attached images must total under 2.5 MB before encoding."); continue; }
      next.push({ name: file.name.slice(0, 120), mediaType: file.type as ImageAttachment["mediaType"], data });
    }
    setImages(next);
    if (imageInput.current) imageInput.current.value = "";
  };

  const removeText = (name: string) => setTextFiles((files) => files.filter((file) => file.name !== name));
  const removeImage = (name: string) => setImages((files) => files.filter((file) => file.name !== name));

  const submit = () => {
    if (!effectivePrompt.trim() || create.isPending || effectivePrompt.length > PROMPT_LIMIT || (images.length > 0 && !canAttachImages)) return;
    setNotice("");
    const firstLine = prompt.trim().split("\n")[0].replace(/[^a-zA-Z0-9 -]/g, "").trim().slice(0, 48);
    const name = (projectName.trim() || firstLine || "new-project").replace(/\s+/g, "-").toLowerCase().slice(0, 100);
    const data: ProjectInput = {
      name,
      templateId: "auto",
      initialPrompt: effectivePrompt,
      framework: framework ?? "auto",
      agentMode: mode === "agent" ? "build" : mode,
      contextWindow: contextValue,
      temperature,
      ...(modelValue ? { model: modelValue } : {}),
      ...(images.length && canAttachImages ? { attachments: images } : {}),
    };
    create.mutate({ data }, {
      onSuccess: (project) => {
        qc.invalidateQueries({ queryKey: getListProjectsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        navigate(`/projects/${project.id}`);
      },
      onError: (error) => setNotice(`Project could not be created: ${errMsg(error)}`),
    });
  };

  return (
    <section className="relative mx-auto max-w-5xl px-5 md:px-10 pt-5 pb-9">
      <div className="pointer-events-none absolute inset-x-12 top-9 h-44 rounded-full bg-primary/[0.055] blur-3xl" />
      <div className="relative mx-auto max-w-3xl text-center">
        <div className="inline-flex items-center gap-2 rounded-full border bg-card/80 px-3 py-1 text-[10px] font-mono uppercase tracking-[0.18em] text-muted-foreground">
          <Sparkles className="h-3 w-3 text-primary" /> local-first creation
        </div>
        <h2 className="mt-4 text-3xl font-semibold tracking-tight md:text-[2.65rem]" data-testid="text-prompt-heading">What do you want to build?</h2>
        <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground">
          Describe the idea in your own words. NexBuildIQ turns it into a project on your machine, with every AI change held for your review.
        </p>

        <div className="mt-7 overflow-hidden rounded-2xl border bg-card text-left shadow-lg shadow-foreground/[0.035] transition focus-within:border-primary/45 focus-within:ring-2 focus-within:ring-primary/10">
          <textarea
            data-testid="input-creation-prompt"
            value={prompt}
            maxLength={remaining}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") submit(); }}
            placeholder="A focused app idea, a workflow to improve, or a page you want to see..."
            rows={5}
            className="min-h-[148px] w-full resize-y bg-transparent px-5 pt-5 text-[15px] leading-relaxed outline-none placeholder:text-muted-foreground/60"
          />
          {(textFiles.length > 0 || images.length > 0) && (
            <div className="flex flex-wrap gap-2 px-4 pb-3">
              {textFiles.map((file) => <span key={file.name} className="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-muted/55 px-2 py-1 text-[11px]"><FileText className="h-3 w-3 shrink-0 text-primary" /><span className="max-w-40 truncate">{file.name}</span><button onClick={() => removeText(file.name)} aria-label={`Remove ${file.name}`} data-testid={`button-remove-text-${file.name}`}><X className="h-3 w-3" /></button></span>)}
              {images.map((image) => <span key={image.name} className="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-muted/55 px-2 py-1 text-[11px]"><ImagePlus className="h-3 w-3 shrink-0 text-violet" /><span className="max-w-40 truncate">{image.name}</span><button onClick={() => removeImage(image.name)} aria-label={`Remove ${image.name}`} data-testid={`button-remove-image-${image.name}`}><X className="h-3 w-3" /></button></span>)}
            </div>
          )}
          <div className="flex flex-col gap-3 border-t bg-sidebar/35 px-3 py-3 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <input ref={textInput} type="file" hidden multiple accept=".txt,.md,.markdown,.json,.csv,.ts,.tsx,.js,.jsx,.css,.html,.htm,.py,.yaml,.yml,.xml,.log,.sh,.sql,.toml,.env.example" onChange={(event) => void addTextFiles(event.target.files)} />
              <input ref={imageInput} type="file" hidden multiple accept="image/png,image/jpeg,image/webp" disabled={!canAttachImages} onChange={(event) => void addImages(event.target.files)} />
              <button type="button" onClick={() => textInput.current?.click()} data-testid="button-attach-text" className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground"><Paperclip className="h-3.5 w-3.5" />Text files</button>
              <button type="button" disabled={!canAttachImages} title={canAttachImages ? "Attach a PNG, JPEG, or WebP image" : "Requires an Ollama model with vision capability"} onClick={() => imageInput.current?.click()} data-testid="button-attach-image" className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"><ImagePlus className="h-3.5 w-3.5" />Images</button>
              <span className="hidden h-4 w-px bg-border sm:block" />
              <select value={mode} onChange={(event) => setMode(event.target.value as Mode)} aria-label="Development mode" data-testid="select-agent-mode" className="h-8 max-w-[120px] rounded-md border bg-card px-2 text-xs outline-none focus:border-primary/50">
                {MODE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}{option.value === "agent" ? " · build" : ""}</option>)}
              </select>
              <select value={framework} onChange={(event) => setFramework(event.target.value as ProjectInput["framework"])} aria-label="Framework" data-testid="select-framework" className="h-8 max-w-[128px] rounded-md border bg-card px-2 text-xs outline-none focus:border-primary/50">
                {FRAMEWORK_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </div>
              <Button onClick={submit} disabled={!effectivePrompt.trim() || effectivePrompt.length > PROMPT_LIMIT || (images.length > 0 && !canAttachImages) || (contextValue < 2048 || contextValue > 131072) || create.isPending} data-testid="button-build-project" className="h-9 gap-2 sm:ml-auto">
              {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}Build
            </Button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-left">
          <div className="flex items-center gap-2">
            <Label htmlFor="project-name" className="sr-only">Project name</Label>
            <Input id="project-name" value={projectName} onChange={(event) => setProjectName(event.target.value)} maxLength={100} placeholder="Project name (optional)" data-testid="input-creation-name" className="h-8 w-48 bg-card/70 text-xs" />
            <select value={modelValue} onChange={(event) => setModel(event.target.value)} aria-label="Installed model" data-testid="select-installed-model" className="h-8 max-w-[210px] rounded-md border bg-card/70 px-2 text-xs outline-none focus:border-primary/50">
              <option value="auto">Automatic · by task</option>
              {!installedModels.length && <option value={modelValue}>{modelValue || (models.isLoading ? "Loading models…" : "No installed model")}</option>}
              {settings.data?.model && !installedModels.some((item) => item.name === settings.data?.model) && <option value={settings.data.model}>{settings.data.model} · configured</option>}
              {installedModels.map((item) => <option key={item.name} value={item.name}>{item.name}{item.capabilities.some((capability) => capability.toLowerCase().includes("vision")) ? " · vision" : ""}</option>)}
            </select>
          </div>
          <button type="button" onClick={() => setAdvanced((value) => !value)} aria-expanded={advanced} data-testid="button-advanced-options" className="inline-flex items-center gap-1.5 px-1 text-xs text-muted-foreground transition hover:text-foreground">
            Advanced options <ChevronDown className={`h-3.5 w-3.5 transition-transform ${advanced ? "rotate-180" : ""}`} />
          </button>
        </div>
        {advanced && (
          <div className="mt-3 grid gap-4 rounded-xl border bg-card/70 px-4 py-3 text-left sm:grid-cols-2">
            <div>
              <Label htmlFor="prompt-context" className="text-xs font-medium">Context window</Label>
              <p className="mt-0.5 text-[11px] text-muted-foreground">More context uses more model memory.</p>
              <input id="prompt-context" type="number" min={2048} max={131072} step={1024} value={contextValue} onChange={(event) => setContextWindow(Math.min(131072, Math.max(2048, Number(event.target.value) || 2048)))} data-testid="input-build-context" className="mt-2 h-8 w-36 rounded-md border bg-card px-2.5 font-mono text-xs outline-none focus:border-primary/50" />
              <span className="ml-2 text-xs text-muted-foreground">tokens</span>
            </div>
            <div>
              <Label htmlFor="prompt-temperature" className="text-xs font-medium">Creativity</Label>
              <p className="mt-0.5 text-[11px] text-muted-foreground">Lower values favor more consistent code.</p>
              <div className="mt-2 flex items-center gap-2">
                <input id="prompt-temperature" type="range" min={0} max={1} step={0.1} value={temperature} onChange={(event) => setTemperature(Number(event.target.value))} data-testid="input-build-temperature" className="w-full accent-primary" />
                <span className="w-8 font-mono text-xs">{temperature.toFixed(1)}</span>
              </div>
            </div>
          </div>
        )}
        {notice && <p role="status" data-testid="status-prompt-builder" className="mt-3 text-left text-xs text-destructive">{notice}</p>}
        {images.length > 0 && !canAttachImages && <p role="status" data-testid="status-image-model-required" className="mt-3 text-left text-xs text-warn">Choose a connected Ollama model with vision capability or remove the attached images.</p>}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 text-[10px] text-muted-foreground">
          <span>{connected ? `Connected · ${models.data?.provider || "local model"}` : models.isLoading ? "Checking local model…" : "Model offline · request will stay saved for retry"}</span>
          <span>{Math.max(0, PROMPT_LIMIT - effectivePrompt.length).toLocaleString()} characters left{settings.data?.contextWindow ? ` · ${settings.data.contextWindow.toLocaleString()} token context` : ""}</span>
        </div>
      </div>
    </section>
  );
}
