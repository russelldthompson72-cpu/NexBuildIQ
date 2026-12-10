import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Send, Square, ChevronDown, Check, FileDiff, AlertTriangle, Loader2, Bot } from "lucide-react";
import {
  useListMessages, getListMessagesQueryKey, useCancelAgent, useApplyChanges,
  useRejectProposal,
  useGetConversationSummary, getGetConversationSummaryQueryKey,
  useGetModels, getGetModelsQueryKey, getListFilesQueryKey, getListCheckpointsQueryKey, getGetPreviewQueryKey, getGetProjectQueryKey,
  useGetProjectPermissions, getGetProjectPermissionsQueryKey, useSetProjectPermissions,
  getListProjectTasksQueryKey,
  type Message, type AgentInputMode,
} from "@workspace/api-client-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { ago, apiBase, errMsg } from "@/lib/format";
import { cn } from "@/lib/utils";
import { consumeAgentStream, type AgentStreamEvent as StreamEvent } from "@/lib/agent-stream";

const MODES: { id: AgentInputMode; hint: string }[] = [
  { id: "build", hint: "Propose file changes" }, { id: "plan", hint: "Outline steps, no code" },
  { id: "debug", hint: "Find the cause" }, { id: "ask", hint: "Answer a question" },
  { id: "optimize", hint: "Improve performance" }, { id: "design", hint: "UI and styling" },
  { id: "review", hint: "Review code read-only" },
];

function partialMessage(raw: string) {
  const match = /"message"\s*:\s*"/.exec(raw);
  if (!match) return "";
  let value = "";
  const start = match.index + match[0].length;
  for (let index = start; index < raw.length; index++) {
    const character = raw[index]!;
    if (character === '"') break;
    if (character !== "\\") {
      value += character;
      continue;
    }
    const escaped = raw[++index];
    if (!escaped) break;
    const simple: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
    if (escaped in simple) value += simple[escaped];
    else if (escaped === "u") {
      const hex = raw.slice(index + 1, index + 5);
      if (!/^[\da-f]{4}$/i.test(hex)) break;
      value += String.fromCharCode(parseInt(hex, 16));
      index += 4;
    } else break;
  }
  return value;
}

function Proposal({ m, projectId, onApplied }: { m: Message; projectId: string; onApplied: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [rejectConfirm, setRejectConfirm] = useState(false);
  const apply = useApplyChanges();
  const reject = useRejectProposal();
  const { toast } = useToast();
  const busy = apply.isPending;

  const go = () => {
    apply.mutate({ id: projectId, data: { messageId: m.id } }, {
      onSuccess: () => { toast({ title: "Changes applied", description: "A checkpoint was saved first." }); onApplied(); },
      onError: (e) => toast({ title: "Apply failed", description: errMsg(e), variant: "destructive" }),
    });
  };
  const rejectCurrent = () => {
    reject.mutate({ id: projectId, data: { messageId: m.id } }, {
      onSuccess: () => { toast({ title: "Proposal rejected", description: "No files were changed. The decision is saved in project history." }); onApplied(); },
      onError: (e) => toast({ title: "Could not reject proposal", description: errMsg(e), variant: "destructive" }),
    });
  };

  return (
    <div className="mt-3 rounded-lg border bg-background overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b bg-accent/40">
        <FileDiff className="h-3.5 w-3.5 text-violet" />
        <span className="text-xs font-medium">Proposed changes · {m.changes.length} file{m.changes.length !== 1 && "s"}</span>
        {m.applied ? <span className="ml-auto text-[11px] text-ok flex items-center gap-1"><Check className="h-3 w-3" />applied</span>
          : m.rejected ? <span className="ml-auto text-[11px] text-destructive">rejected · no files changed</span>
          : <span className="ml-auto text-[11px] text-muted-foreground">awaiting approval</span>}
      </div>
      {m.changes.map((c) => (
        <div key={c.path} className="border-b last:border-b-0">
          <button onClick={() => setOpen(open === c.path ? null : c.path)} className="w-full flex items-center gap-2 px-3 py-1.5 text-xs font-mono hover:bg-muted/50" data-testid={`button-proposal-${c.path}`}>
            <ChevronDown className={cn("h-3 w-3 transition-transform", open !== c.path && "-rotate-90")} /><span className={c.delete ? "text-destructive" : ""}>{c.delete ? "Delete " : ""}{c.path}</span>
            <span className="ml-auto text-muted-foreground">{c.delete ? "entire file · requires approval" : `${c.content.split("\n").length} proposed lines`}</span>
          </button>
          {open === c.path && <pre className="max-h-64 overflow-auto scroll-thin bg-sidebar px-3 py-2 text-[11.5px] font-mono leading-relaxed">{c.delete ? "This existing managed text file will be deleted. The approved-change checkpoint retains its prior version." : c.content}</pre>}
        </div>
      ))}
      {!m.applied && !m.rejected && (
        <div className="p-2 flex flex-wrap justify-end gap-2">
          <button data-testid={`button-reject-${m.id}`} disabled={busy || reject.isPending} onClick={() => setRejectConfirm(true)}
            className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium text-muted-foreground transition hover:border-destructive/40 hover:text-destructive disabled:opacity-50">
            Reject proposal
          </button>
          <button data-testid={`button-apply-${m.id}`} disabled={busy || reject.isPending} onClick={() => setConfirm(true)}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary text-primary-foreground px-3 py-1.5 text-xs font-medium hover:brightness-110 active:scale-[.98] transition disabled:opacity-50">
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}Review and apply
          </button>
        </div>
      )}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Apply {m.changes.length} file change{m.changes.length !== 1 && "s"}?</AlertDialogTitle>
            <AlertDialogDescription>A checkpoint of the current files is created first, so you can restore if the result is wrong. {m.changes.some((change) => change.delete) && "This proposal permanently removes the listed managed source file(s) from the working tree. The pre-change checkpoint retains them for recovery. "}Files: {m.changes.map((c) => (c.delete ? "DELETE " : "") + c.path).join(", ")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={go} data-testid="button-confirm-apply">Checkpoint and apply</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={rejectConfirm} onOpenChange={setRejectConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reject this proposal?</AlertDialogTitle>
            <AlertDialogDescription>No source files will change. NexBuildIQ will save this decision in the project request history so later local requests can avoid repeating the rejected approach. You can ask the model for a new proposal afterward.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={reject.isPending}>Keep proposal</AlertDialogCancel>
            <AlertDialogAction disabled={reject.isPending} onClick={(event) => { event.preventDefault(); setRejectConfirm(false); rejectCurrent(); }}>
              {reject.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Reject proposal
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function AgentPanel({ projectId, onFilesChanged }: { projectId: string; onFilesChanged: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const msgs = useListMessages(projectId, { query: { queryKey: getListMessagesQueryKey(projectId) } });
  const conversationSummary = useGetConversationSummary(projectId, { query: { queryKey: getGetConversationSummaryQueryKey(projectId) } });
  const models = useGetModels({ query: { queryKey: getGetModelsQueryKey() } });
  const permissions = useGetProjectPermissions(projectId);
  const changePermissions = useSetProjectPermissions();
  const [pendingProfile, setPendingProfile] = useState<"manual" | "assisted" | "autonomous" | null>(null);
  const cancel = useCancelAgent();
  const [mode, setMode] = useState<AgentInputMode>("build");
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [failedInitialId, setFailedInitialId] = useState<string | null>(null);
  const [initialError, setInitialError] = useState("");
  const [retryModel, setRetryModel] = useState("");
  const [activeRun, setActiveRun] = useState<"initial" | "send" | "retry" | null>(null);
  const [streamingText, setStreamingText] = useState("");
  const [streamProgress, setStreamProgress] = useState("");
  const streamRaw = useRef("");
  const autoRunFor = useRef<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [msgs.data?.length, streamingText, activeRun]);
  const connected = !!models.data?.connected;
  const busy = activeRun !== null;

  const resetStream = () => {
    streamRaw.current = "";
    setStreamingText("");
    setStreamProgress("Connecting to the local model…");
  };
  const onStreamEvent = (event: StreamEvent) => {
    if (event.type === "progress") setStreamProgress(event.message);
    if (event.type === "token") {
      streamRaw.current += event.content;
      setStreamingText(partialMessage(streamRaw.current));
      setStreamProgress("Generating response…");
    }
  };

  useEffect(() => {
    setInitialError("");
    setFailedInitialId(null);
    setRetryModel("");
    setError("");
    setActiveRun(null);
    setStreamingText("");
    streamRaw.current = "";
    autoRunFor.current = null;
  }, [projectId]);

  const initialMessage = msgs.data?.find((message) => message.role === "user" && message.mode.endsWith("-pending"));
  const installedModels = models.data?.models ?? [];
  const selectedRetryModel = installedModels.some((item) => item.name === retryModel)
    ? retryModel
    : (installedModels.some((item) => item.name === initialMessage?.model) ? initialMessage?.model : installedModels[0]?.name) ?? "";

  const runSavedPrompt = (messageId: string, model = initialMessage?.model || retryModel || undefined) => {
    setInitialError("");
    setActiveRun("initial");
    resetStream();
    consumeAgentStream(`${apiBase}/api/projects/${encodeURIComponent(projectId)}/agent/run-initial-stream`, { messageId, ...(model ? { model } : {}) }, onStreamEvent)
      .then((response) => {
        qc.invalidateQueries({ queryKey: getListProjectTasksQueryKey(projectId) });
        if (response.applied) applied();
        setFailedInitialId(null);
        qc.invalidateQueries({ queryKey: getListMessagesQueryKey(projectId) });
        qc.invalidateQueries({ queryKey: getGetConversationSummaryQueryKey(projectId) });
        setStreamingText("");
      })
      .catch((e: unknown) => {
        setFailedInitialId(messageId);
        setInitialError(errMsg(e));
        qc.invalidateQueries({ queryKey: getListMessagesQueryKey(projectId) });
        qc.invalidateQueries({ queryKey: getGetConversationSummaryQueryKey(projectId) });
      })
      .finally(() => setActiveRun(null));
  };

  useEffect(() => {
    if (!initialMessage || activeRun || autoRunFor.current === initialMessage.id) return;
    autoRunFor.current = initialMessage.id;
    runSavedPrompt(initialMessage.id);
  }, [initialMessage?.id, activeRun]);

  const submit = () => {
    const c = text.trim();
    if (!c || busy) return;
    setError("");
    setActiveRun("send");
    resetStream();
    consumeAgentStream(`${apiBase}/api/projects/${encodeURIComponent(projectId)}/agent/stream`, { content: c, mode, ...(retryModel ? { model: retryModel } : {}) }, onStreamEvent)
      .then((response) => {
        qc.invalidateQueries({ queryKey: getListProjectTasksQueryKey(projectId) });
        if (response.applied) applied();
        setText("");
        setStreamingText("");
        qc.invalidateQueries({ queryKey: getListMessagesQueryKey(projectId) });
        qc.invalidateQueries({ queryKey: getGetConversationSummaryQueryKey(projectId) });
      })
      .catch((e: unknown) => {
        setError(errMsg(e));
        qc.invalidateQueries({ queryKey: getListMessagesQueryKey(projectId) });
      })
      .finally(() => setActiveRun(null));
  };

  const retrySavedMessage = (messageId: string) => {
    if (busy) return;
    setError("");
    setActiveRun("retry");
    resetStream();
    consumeAgentStream(`${apiBase}/api/projects/${encodeURIComponent(projectId)}/agent/retry-stream`, { messageId, ...(retryModel ? { model: retryModel } : {}) }, onStreamEvent)
      .then((response) => {
        qc.invalidateQueries({ queryKey: getListProjectTasksQueryKey(projectId) });
        if (response.applied) applied();
        setStreamingText("");
        qc.invalidateQueries({ queryKey: getListMessagesQueryKey(projectId) });
        qc.invalidateQueries({ queryKey: getGetConversationSummaryQueryKey(projectId) });
      })
      .catch((e: unknown) => {
        setError(errMsg(e));
        qc.invalidateQueries({ queryKey: getListMessagesQueryKey(projectId) });
      })
      .finally(() => setActiveRun(null));
  };

  const applied = () => {
    qc.invalidateQueries({ queryKey: getListMessagesQueryKey(projectId) });
    qc.invalidateQueries({ queryKey: getListFilesQueryKey(projectId) });
    qc.invalidateQueries({ queryKey: getListCheckpointsQueryKey(projectId) });
    qc.invalidateQueries({ queryKey: getGetPreviewQueryKey(projectId) });
    qc.invalidateQueries({ queryKey: getGetProjectQueryKey(projectId) });
    onFilesChanged();
  };

  return (
    <div className="h-full flex flex-col">
      {!models.isLoading && !connected && (
        <div className="m-3 mb-0 rounded-lg border border-warn/30 bg-warn/5 p-3 text-xs flex gap-2">
          <AlertTriangle className="h-4 w-4 text-warn shrink-0" />
          <div><div className="font-medium text-foreground">Ollama is not connected</div><div className="text-muted-foreground mt-0.5">Messages will fail until a local model is running. <Link href="/models" className="text-primary underline-offset-2 hover:underline">Setup guide</Link></div></div>
        </div>
      )}
      {(initialMessage || failedInitialId) && (
        <div className="mx-3 mt-3 rounded-lg border border-warn/35 bg-warn/5 p-3 text-xs" data-testid="status-initial-prompt">
          <div className="flex items-center gap-2 font-medium text-foreground">
            {activeRun === "initial" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {activeRun === "initial" ? streamProgress || "Sending initial request to Ollama…" : "Initial request saved"}
            {activeRun === "initial" && <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate({ id: projectId })} aria-label="Stop initial request" data-testid="button-cancel-initial-prompt" className="ml-auto rounded border px-2 py-1 text-muted-foreground hover:text-destructive disabled:opacity-50">Stop</button>}
          </div>
          {initialError
            ? <><p className="mt-1 text-muted-foreground">The local model did not accept the run. Your prompt is still in this project; reconnect or select an available model, then retry.</p><p className="mt-1 text-destructive">{initialError}</p></>
            : initialMessage
              ? <p className="mt-1 text-muted-foreground">{activeRun === "initial" ? streamProgress : "Sending the saved request to the local model…"}</p>
              : <p className="mt-1 text-muted-foreground">{msgs.isLoading ? "Loading the saved conversation…" : "The saved prompt is syncing with this conversation."}</p>}
          {initialMessage && initialError && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {installedModels.length > 0 && (
                <select aria-label="Model for saved request" value={selectedRetryModel} onChange={(event) => setRetryModel(event.target.value)} data-testid="select-retry-model" className="h-8 max-w-full rounded-md border bg-card px-2 text-xs">
                  {installedModels.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
                </select>
              )}
              <button type="button" disabled={activeRun === "initial" || (installedModels.length > 0 && !selectedRetryModel)} onClick={() => runSavedPrompt(initialMessage.id, selectedRetryModel || undefined)} data-testid="button-retry-initial-prompt" className="inline-flex items-center rounded-md border bg-card px-2.5 py-1.5 font-medium text-foreground transition hover:bg-muted disabled:opacity-50">
                {activeRun === "initial" ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : <Send className="mr-1.5 h-3 w-3" />}Retry saved request
              </button>
            </div>
          )}
        </div>
      )}
      <div className="flex-1 overflow-y-auto scroll-thin p-3 space-y-4">
        {!!conversationSummary.data?.summary && <details className="rounded-lg border bg-card/60 px-3 py-2" data-testid="conversation-summary">
          <summary className="cursor-pointer text-[11px] font-medium text-muted-foreground">Older conversation context · {conversationSummary.data.messagesCovered} saved messages condensed</summary>
          <p className="mt-2 whitespace-pre-wrap text-[11px] leading-relaxed text-muted-foreground">{conversationSummary.data.summary}</p>
        </details>}
        {msgs.isLoading ? <div className="text-xs text-muted-foreground">Loading conversation</div>
          : !msgs.data?.length && !busy ? (
            <div className="h-full grid place-items-center text-center px-6">
              <div>
                <Bot className="h-8 w-8 mx-auto text-violet/70" />
                <p className="mt-3 text-sm font-medium">No conversation yet</p>
                <p className="text-xs text-muted-foreground mt-1 max-w-[240px]">Ask your local model. Code changes come back as proposals you review before anything is written.</p>
              </div>
            </div>
          ) : msgs.data?.map((m) => (
            <div key={m.id} className={cn("rise", m.role === "user" && "flex justify-end")} data-testid={`message-${m.id}`}>
              <div className={cn("max-w-full", m.role === "user" ? "rounded-xl rounded-br-sm bg-primary/12 border border-primary/20 px-3 py-2 max-w-[90%]" : "")}>
                <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-wider text-muted-foreground mb-1">
                  {m.role === "assistant" && <span className="text-violet">model{m.model ? ` · ${m.model}` : ""}</span>}<span>{m.mode.replace(/-(?:pending|running|failed)$/, "")}</span><span className="normal-case tracking-normal">{ago(m.createdAt)}</span>
                </div>
                <div className="text-[13px] whitespace-pre-wrap leading-relaxed">{m.content}</div>
                {!!m.attachments?.length && <div className="mt-2 flex flex-wrap gap-1.5">{m.attachments.map((attachment) => <span key={`${m.id}-${attachment.name}`} className="rounded border bg-muted/40 px-2 py-0.5 text-[10px] text-muted-foreground">{attachment.name}</span>)}</div>}
                {m.changes.length > 0 && <Proposal m={m} projectId={projectId} onApplied={applied} />}
                {m.role === "user" && m.mode.endsWith("-failed") && (
                  <button type="button" disabled={busy} onClick={() => retrySavedMessage(m.id)} data-testid={`button-retry-message-${m.id}`} className="mt-2 inline-flex items-center gap-1 rounded border bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted disabled:opacity-50">
                    {activeRun === "retry" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}Retry saved request
                  </button>
                )}
              </div>
            </div>
          ))}
        {busy && (
          <>
          {streamingText && (
            <div className="rise" data-testid="text-agent-streaming">
              <div className="mb-1 flex items-center gap-2 text-[10px] font-mono uppercase tracking-wider text-muted-foreground"><span className="text-violet">model</span><span>streaming</span></div>
              <div className="text-[13px] whitespace-pre-wrap leading-relaxed">{streamingText}<span className="ml-0.5 inline-block h-3 w-1 animate-pulse bg-violet align-middle" /></div>
            </div>
          )}
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="flex gap-1">{[0, 1, 2].map((i) => <span key={i} className="h-1.5 w-1.5 rounded-full bg-violet pulse-dot" style={{ animationDelay: `${i * 200}ms` }} />)}</span>
            {streamingText ? streamProgress : streamProgress || "Waiting for local model response"}
          </div>
          </>
        )}
        {!busy && streamingText && (
          <div className="rounded-lg border border-warn/35 bg-warn/5 p-3" data-testid="text-agent-partial">
            <div className="mb-1 text-[10px] font-mono uppercase tracking-wider text-muted-foreground">Partial output · not saved</div>
            <div className="text-[13px] whitespace-pre-wrap leading-relaxed">{streamingText}</div>
          </div>
        )}
        {error && <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive" data-testid="text-agent-error">{error}</div>}
        <div ref={end} />
      </div>
      <div className="border-t p-2.5 space-y-2">
        <div className="flex gap-2">
          <select aria-label="AI permission profile" data-testid="select-ai-permissions"
            value={permissions.data?.profile ?? "manual"} disabled={busy || permissions.isLoading || changePermissions.isPending}
            onChange={(event) => setPendingProfile(event.target.value as "manual" | "assisted" | "autonomous")}
            className="h-7 min-w-0 flex-1 rounded border bg-background px-1.5 text-[11px]">
            <option value="manual">Manual · review changes</option>
            <option value="assisted">Assisted · ordinary edits</option>
            <option value="autonomous">Autonomous · edit + syntax check</option>
          </select>
          <select aria-label="Model for messages and retries" value={retryModel} disabled={busy} onChange={(event) => setRetryModel(event.target.value)}
            className="h-7 min-w-0 flex-1 rounded border bg-background px-1.5 text-[11px]" data-testid="select-followup-model">
            <option value="">Saved/default model · auto when enabled</option>
            {installedModels.map((model) => <option key={model.name} value={model.name}>{model.name}</option>)}
          </select>
        </div>
        {permissions.isError && <p className="text-xs text-destructive">Could not load permissions: {errMsg(permissions.error)}</p>}
        <div className="flex flex-wrap gap-1">
          {MODES.map((m) => (
            <button key={m.id} title={m.hint} onClick={() => setMode(m.id)} data-testid={`button-mode-${m.id}`}
              className={cn("px-2 py-0.5 rounded-md text-[11px] font-mono transition-colors", mode === m.id ? "bg-violet/15 text-violet" : "text-muted-foreground hover:text-foreground hover:bg-muted")}>{m.id}</button>
          ))}
        </div>
        <div className="relative rounded-lg border bg-background focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/15 transition">
          <textarea data-testid="input-agent" value={text} maxLength={16000} rows={3} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(); }}
            placeholder={`${MODES.find((x) => x.id === mode)?.hint}. Ctrl+Enter to send.`}
            className="w-full resize-none bg-transparent p-2.5 pr-12 text-[13px] outline-none" />
          {busy ? (
            <button data-testid="button-cancel-agent" onClick={() => cancel.mutate({ id: projectId })} className="absolute right-2 bottom-2 rounded-md bg-destructive/15 text-destructive p-1.5 hover:bg-destructive/25 transition" aria-label="Stop"><Square className="h-3.5 w-3.5 fill-current" /></button>
          ) : (
            <button data-testid="button-send-agent" disabled={!text.trim()} onClick={submit} className="absolute right-2 bottom-2 rounded-md bg-primary text-primary-foreground p-1.5 disabled:opacity-40 hover:brightness-110 active:scale-95 transition" aria-label="Send"><Send className="h-3.5 w-3.5" /></button>
          )}
        </div>
      </div>
      <AlertDialog open={pendingProfile !== null} onOpenChange={(open) => !open && setPendingProfile(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Use {pendingProfile} permissions?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingProfile === "manual"
                ? "Every AI file proposal stays pending until you explicitly approve it."
                : "Ordinary source-file changes from your AI requests will be applied automatically after a safety checkpoint. Review and restore them in file history if needed."}
              {pendingProfile === "autonomous" && " JavaScript syntax verification also starts automatically; a syntax pass is not a functionality test."}
              {" "}Configuration, dependency, security-related and unknown file changes still require approval. Executing project code requires separate local approval. Credentials, payments and public publishing are never authorized by this setting.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction data-testid="button-confirm-permissions" disabled={changePermissions.isPending}
              onClick={() => pendingProfile && changePermissions.mutate({ id: projectId, data: { profile: pendingProfile, confirmed: true } }, {
                onSuccess: () => { setPendingProfile(null); qc.invalidateQueries({ queryKey: getGetProjectPermissionsQueryKey(projectId) }); },
                onError: (error) => toast({ title: "Could not change permissions", description: errMsg(error), variant: "destructive" }),
              })}>Confirm permission change</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
