import { useListProjectRequirements } from "@workspace/api-client-react";
import { errMsg } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  processing: "Processing",
  proposed: "Proposed",
  applied: "Applied",
  answered: "Answered",
  failed: "Failed",
};

export function RequirementTracker({ projectId }: { projectId: string }) {
  const query = useListProjectRequirements(projectId, { query: { refetchInterval: 3000 } });
  return <details className="mb-4 rounded border p-3 text-[11px]" data-testid="request-requirement-tracker">
    <summary className="cursor-pointer font-medium">
      Request requirements
      {query.data && <span className="ml-2 font-mono text-muted-foreground">{query.data.length} tracked requests</span>}
    </summary>
    {query.isError && <p role="alert" className="mt-2 text-destructive">{errMsg(query.error)}</p>}
    {query.isLoading && <p className="mt-2 text-muted-foreground">Loading saved requests…</p>}
    {!query.isLoading && !query.data?.length && <p className="mt-2 text-muted-foreground">New AI requests are recorded here with their original text and actual proposal or verification status.</p>}
    {!!query.data?.length && <div className="mt-2 space-y-2">
      {query.data.map((request) => <details key={request.messageId} className="rounded border bg-background/50 p-2">
        <summary className="cursor-pointer">
          <span className={cn("mr-2 rounded px-1.5 py-0.5", request.status === "failed" ? "bg-destructive/10 text-destructive" : request.status === "applied" ? "bg-ok/10 text-ok" : "bg-muted text-muted-foreground")}>{STATUS_LABEL[request.status] ?? request.status}</span>
          <span>{request.content.split(/\r?\n/, 1)[0]?.slice(0, 120) || "Saved AI request"}</span>
        </summary>
        <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{request.content}</p>
        <ul className="mt-2 space-y-1">
          {request.requirements.map((requirement) => <li key={requirement.id} className="flex gap-2 rounded bg-background p-1.5">
            <span className="font-mono text-muted-foreground">[{STATUS_LABEL[requirement.status] ?? requirement.status}]</span>
            <span className="min-w-0 whitespace-pre-wrap">{requirement.text}
              {!!requirement.relevantFiles.length && <span className="mt-1 block font-mono text-[10px] text-muted-foreground">Matched source: {requirement.relevantFiles.join(", ")}</span>}
            </span>
          </li>)}
        </ul>
        {!!request.proposedFiles.length && <p className="mt-2 text-muted-foreground">Proposed files: <span className="font-mono">{request.proposedFiles.join(", ")}</span></p>}
        {!!request.failureReason && <p className="mt-2 rounded bg-destructive/5 p-2 text-destructive">Recorded limitation or failure: {request.failureReason}</p>}
        {!!request.proposalContent && <div className="mt-2 rounded border p-2">
          <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">AI response · not test evidence</div>
          <p className="whitespace-pre-wrap">{request.proposalContent}</p>
        </div>}
        <p className="mt-1 text-muted-foreground">
          Verification: {request.verificationStatus}{request.verificationKind ? ` · ${request.verificationKind}` : " · no run recorded"}
        </p>
        {!!request.verificationEvidence && <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap rounded bg-background p-2 text-[10px] text-muted-foreground">{request.verificationEvidence}</pre>}
      </details>)}
    </div>}
  </details>;
}
