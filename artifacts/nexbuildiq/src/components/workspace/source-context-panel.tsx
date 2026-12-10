import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useGetProjectIntelligence, useSearchProjectSources, useListSourceBranches, useCreateSourceBranch, getListSourceBranchesQueryKey, getListCheckpointsQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { errMsg } from "@/lib/format";

export function SourceContextPanel({ projectId }: { projectId: string }) {
  const context = useGetProjectIntelligence(projectId, { query: { refetchInterval: 15_000 } });
  const branches = useListSourceBranches(projectId);
  const create = useCreateSourceBranch();
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [searchText, setSearchText] = useState("");
  const sourceSearch = useSearchProjectSources(projectId, searchText.trim(), { query: { enabled: searchText.trim().length >= 2 } });
  return <details className="mb-4 rounded border p-3 text-[11px]">
    <summary className="cursor-pointer font-medium">Indexed source context and named versions</summary>
    {context.isError && <p className="mt-2 text-destructive">{errMsg(context.error)}</p>}
    <p className="mt-2 text-muted-foreground">{context.data?.summary ?? "Loading indexed source context…"}</p>
    <p className="mt-1 text-muted-foreground">Only changed source files are re-indexed. Routes and tables below are declarations, not claims of a running service.</p>
    {!!context.data?.routes.length && <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap text-[10px]">{context.data.routes.join("\n")}</pre>}
    {!!context.data?.databaseTables.length && <p className="mt-2">Declared tables: {context.data.databaseTables.join(", ")}</p>}
    {!!context.data?.knownIssues.length && <ul className="mt-2 list-inside list-disc text-amber-500">{context.data.knownIssues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
    <div className="mt-3">
      <label htmlFor={`source-search-${projectId}`} className="font-medium">Search indexed symbols and source</label>
      <input id={`source-search-${projectId}`} value={searchText} onChange={(event) => setSearchText(event.target.value)} maxLength={300}
        placeholder="Function, component, or topic" className="mt-1 h-8 w-full rounded border bg-background px-2 text-xs" />
      {sourceSearch.isError && <p className="mt-1 text-destructive">{errMsg(sourceSearch.error)}</p>}
      {searchText.trim().length >= 2 && sourceSearch.isLoading && <p className="mt-1 text-muted-foreground">Searching indexed source…</p>}
      {!!sourceSearch.data?.length && <ul className="mt-2 space-y-2">
        {sourceSearch.data.map((result) => <li key={result.path} className="rounded border bg-background/60 p-2">
          <div className="break-all font-mono text-primary">{result.path}</div>
          {!!result.symbols.length && <div className="mt-1 text-muted-foreground">{result.symbols.slice(0, 6).join(" · ")}</div>}
          <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap text-[10px] text-muted-foreground">{result.snippet}</pre>
        </li>)}
      </ul>}
      {searchText.trim().length >= 2 && sourceSearch.data?.length === 0 && !sourceSearch.isLoading && <p className="mt-1 text-muted-foreground">No indexed source matched this search.</p>}
    </div>
    <details className="mt-2"><summary className="cursor-pointer">File relationships</summary>
      {context.data?.files.filter((file) => file.imports.length || file.symbols?.length).map((file) => <p key={file.path} className="mt-1 break-words font-mono text-[9px]">
        {file.path} → {file.imports.join(", ")}{file.symbols?.length ? ` · ${file.symbols.slice(0, 8).join(", ")}` : ""}
      </p>)}
    </details>
    <p className="mt-3 font-medium">Project history branches</p>
    <p className="mt-1 text-muted-foreground">These are named source versions inside this editable project, not separate implementation workspaces. Creating one does not switch files.</p>
    {branches.isError && <p className="text-destructive">{errMsg(branches.error)}</p>}
    <ul className="my-2 font-mono text-[10px]">{branches.data?.map((branch) => <li key={branch.name}>{branch.current ? "● " : "○ "}{branch.name} · {branch.hash.slice(0, 8)}</li>)}</ul>
    <form className="flex gap-2" onSubmit={(event) => {
      event.preventDefault(); setError("");
      create.mutate({ id: projectId, data: { name } }, {
        onSuccess: () => { setName(""); client.invalidateQueries({ queryKey: getListSourceBranchesQueryKey(projectId) }); client.invalidateQueries({ queryKey: getListCheckpointsQueryKey(projectId) }); },
        onError: (error) => setError(errMsg(error)),
      });
    }}>
      <input aria-label="Named project branch" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="version-name"
        className="min-w-0 flex-1 rounded border bg-background px-2 text-xs" />
      <Button type="submit" size="sm" variant="outline" disabled={!name.trim() || create.isPending}>Save named version</Button>
    </form>
    {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
  </details>;
}
