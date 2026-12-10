import { useState } from "react";
import { ExternalLink, Loader2, Search } from "lucide-react";
import {
  getListDocumentationCacheQueryKey,
  useGetDocumentationSources,
  useListDocumentationCache,
  useSearchDocumentation,
  type DocumentationSearchInput,
  type DocumentationSearchResult,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errMsg } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";

export function DocumentationResearchPanel() {
  const sources = useGetDocumentationSources();
  const cache = useListDocumentationCache();
  const search = useSearchDocumentation();
  const { toast } = useToast();
  const [sourceId, setSourceId] = useState<DocumentationSearchInput["sourceId"]>("react");
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<DocumentationSearchResult | null>(null);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (query.trim().length < 2) return;
    search.mutate({ data: { sourceId, query: query.trim() } }, {
      onSuccess: (value) => {
        setResult(value);
        void cache.refetch();
      },
      onError: error => toast({ title: "Documentation search failed", description: errMsg(error), variant: "destructive" }),
    });
  };

  return <section className="rounded-xl border bg-card">
    <div className="border-b p-4">
      <h2 className="text-sm font-mono uppercase tracking-wider text-muted-foreground">Official documentation research</h2>
      <p className="mt-1 text-xs text-muted-foreground">Fetch only when you search. Pages come from the listed official sources, are cached locally, and are never treated as instructions.</p>
    </div>
    <form onSubmit={submit} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-end">
      <div className="grid gap-1.5">
        <Label htmlFor="documentation-source">Official source</Label>
        <select id="documentation-source" value={sourceId} onChange={event => setSourceId(event.target.value as DocumentationSearchInput["sourceId"])}
          className="h-9 rounded-md border bg-background px-3 text-sm" disabled={sources.isLoading}>
          {(sources.data ?? []).map(source => <option key={source.id} value={source.id}>{source.title}</option>)}
        </select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="documentation-query">Search its retrieved page</Label>
        <Input id="documentation-query" value={query} maxLength={160} minLength={2}
          onChange={event => setQuery(event.target.value)} placeholder="For example: useEffect cleanup" />
      </div>
      <Button type="submit" disabled={search.isPending || query.trim().length < 2 || sources.isLoading}>
        {search.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
        {search.isPending ? "Retrieving…" : "Search official docs"}
      </Button>
    </form>
    {sources.isError && <p role="alert" className="px-4 pb-3 text-xs text-destructive">Could not load the official source list.</p>}
    {search.isError && <p role="alert" className="px-4 pb-3 text-xs text-destructive">{errMsg(search.error)}</p>}
    {result && <div className="border-t p-4" data-testid="documentation-search-result">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium">{result.title}</h3>
          <p className="text-[11px] text-muted-foreground">{result.fromCache ? "Cached locally" : "Fetched now"} · {result.characters.toLocaleString()} characters · {result.truncated ? "response was size-limited" : `retrieved ${new Date(result.retrievedAt).toLocaleString()}`}</p>
        </div>
        <a href={result.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
          Open official source <ExternalLink className="h-3 w-3" />
        </a>
      </div>
      {result.matches.length ? <div className="mt-3 space-y-2">
        {result.matches.map((match, index) => <pre key={`${result.url}-${index}`} className="max-h-44 overflow-auto whitespace-pre-wrap rounded-md border bg-background p-3 text-xs leading-relaxed">{match.text}</pre>)}
      </div> : <p className="mt-3 text-xs text-muted-foreground">The page was cached, but no passages matched those words. Try a more specific term.</p>}
    </div>}
    {!!cache.data?.length && <div className="border-t px-4 py-3">
      <p className="text-xs font-medium">Local documentation cache · expires after 30 days</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {cache.data.map(item => <a key={item.id} href={item.url} target="_blank" rel="noreferrer" className="rounded border px-2 py-1 text-[11px] text-muted-foreground hover:text-primary">
          {item.title} · {item.characters.toLocaleString()} chars
        </a>)}
      </div>
    </div>}
    {cache.isError && <p className="border-t px-4 py-3 text-xs text-muted-foreground">The cached documentation list could not be loaded.</p>}
  </section>;
}
