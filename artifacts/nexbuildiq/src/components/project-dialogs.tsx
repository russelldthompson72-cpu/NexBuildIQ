import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { FolderUp, Files, Archive, Loader2, Play, FileCode2 } from "lucide-react";
import {
  useCreateProject, useImportProject, useListTemplates, getListTemplatesQueryKey,
  getListProjectsQueryKey, getGetDashboardQueryKey, useImportGitProject, importGitBundleProject,
  type GitRemoteBranchList,
} from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { apiBase, errMsg } from "@/lib/format";
import { cn } from "@/lib/utils";
import { readProjectArchiveBytes, safeArchivePath } from "@/lib/project-archive";
import { parseGitBundleHeader, type GitBundleBranches } from "@/lib/git-bundle";

export function CreateProjectDialog({ open, onOpenChange, initialTemplate }: { open: boolean; onOpenChange: (o: boolean) => void; initialTemplate?: string }) {
  const { data: templates } = useListTemplates({ query: { queryKey: getListTemplatesQueryKey() } });
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [tpl, setTpl] = useState(initialTemplate ?? "");
  const qc = useQueryClient();
  const [, nav] = useLocation();
  const { toast } = useToast();
  const create = useCreateProject();

  useEffect(() => { if (open) { setTpl(initialTemplate ?? templates?.[0]?.id ?? ""); setName(""); setDesc(""); } }, [open, initialTemplate, templates]);

  const submit = () => {
    if (!name.trim() || !tpl) return;
    create.mutate({ data: { name: name.trim(), templateId: tpl, description: desc.trim() || undefined } }, {
      onSuccess: (p) => {
        qc.invalidateQueries({ queryKey: getListProjectsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        onOpenChange(false);
        toast({ title: "Project created", description: p.name });
        nav(`/projects/${p.id}`);
      },
      onError: (e) => toast({ title: "Could not create project", description: errMsg(e), variant: "destructive" }),
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>Start from a functional starter. Files are written to local storage you own.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="pname">Name</Label>
            <Input id="pname" data-testid="input-project-name" value={name} maxLength={100} autoFocus onChange={(e) => setName(e.target.value)} placeholder="ledger-notes" onKeyDown={(e) => e.key === "Enter" && submit()} />
          </div>
          <div className="grid gap-1.5">
            <Label>Starter</Label>
            <div className="grid sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto scroll-thin pr-1">
              {templates?.map((t) => (
                <button key={t.id} type="button" onClick={() => setTpl(t.id)} data-testid={`button-template-${t.id}`}
                  className={cn("text-left rounded-lg border p-3 transition-all hover:border-primary/50", tpl === t.id ? "border-primary bg-primary/5 ring-1 ring-primary/40" : "bg-card")}>
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full" style={{ background: t.color }} />
                    <span className="text-sm font-medium">{t.name}</span>
                    <span className={cn("ml-auto text-[10px] font-mono uppercase tracking-wider flex items-center gap-1", t.previewable ? "text-ok" : "text-muted-foreground")}>
                      {t.previewable ? <><Play className="h-2.5 w-2.5" />preview</> : <><FileCode2 className="h-2.5 w-2.5" />edit only</>}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground line-clamp-2">{t.description}</p>
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pdesc">Description <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <Textarea id="pdesc" data-testid="input-project-description" rows={2} maxLength={1000} value={desc} onChange={(e) => setDesc(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button data-testid="button-create-project" disabled={!name.trim() || !tpl || create.isPending} onClick={submit}>
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Create project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const MAX_FILES = 200, MAX_BYTES = 5 * 1024 * 1024;

export function ImportProjectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [name, setName] = useState("");
  const [files, setFiles] = useState<{ path: string; content: string }[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [problem, setProblem] = useState("");
  const [reading, setReading] = useState(false);
  const [githubUrl, setGithubUrl] = useState("");
  const [gitUrl, setGitUrl] = useState("");
  const [gitBranches, setGitBranches] = useState<GitRemoteBranchList | null>(null);
  const [gitBranch, setGitBranch] = useState("");
  const [gitLoading, setGitLoading] = useState(false);
  const [gitProblem, setGitProblem] = useState("");
  const [gitBundleFile, setGitBundleFile] = useState<File | null>(null);
  const [gitBundleBranches, setGitBundleBranches] = useState<GitBundleBranches | null>(null);
  const [gitBundleBranch, setGitBundleBranch] = useState("");
  const [gitBundleLoading, setGitBundleLoading] = useState(false);
  const [gitBundleProblem, setGitBundleProblem] = useState("");
  const folderRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef<HTMLInputElement>(null);
  const archiveRef = useRef<HTMLInputElement>(null);
  const gitBundleRef = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const [, nav] = useLocation();
  const { toast } = useToast();
  const imp = useImportProject();
  const gitImport = useImportGitProject();

  useEffect(() => {
    if (open) {
      setFiles([]); setName(""); setSkipped(0); setProblem(""); setGithubUrl("");
      setGitUrl(""); setGitBranches(null); setGitBranch(""); setGitProblem("");
      setGitBundleFile(null); setGitBundleBranches(null); setGitBundleBranch(""); setGitBundleProblem("");
    }
  }, [open]);
  useEffect(() => { folderRef.current?.setAttribute("webkitdirectory", ""); });

  const read = async (list: FileList | null) => {
    if (!list?.length || reading) return;
    setReading(true); setProblem(""); setFiles([]);
    try {
    const arr = Array.from(list);
    let root = "";
    const first = (arr[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
    if (first && first.includes("/")) root = first.split("/")[0];
    const out: { path: string; content: string }[] = [];
    let skip = 0, total = 0;
    for (const f of arr) {
      let p = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
      if (root && p.startsWith(root + "/")) p = p.slice(root.length + 1);
      if (!safeArchivePath(p) || f.size > 500000) { skip++; continue; }
      if (out.length >= MAX_FILES) { skip++; continue; }
      if (total + f.size > MAX_BYTES) { skip++; continue; }
      total += f.size;
      let content: string;
      try { content = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer()); }
      catch { skip++; continue; }
      if (content.includes("\0")) { skip++; continue; }
      out.push({ path: p, content });
    }
    setFiles(out); setSkipped(skip); setReading(false);
    if (!name && root) setName(root);
    if (!out.length) setProblem("No eligible text files found.");
    } catch (error) { setProblem(errMsg(error)); }
    finally { setReading(false); }
  };

  const readArchive = async (file: File | undefined) => {
    if (!file) return;
    setReading(true);
    setProblem("");
    setFiles([]);
    setSkipped(0);
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error("ZIP files must be 8 MB or smaller.");
      const result = readProjectArchiveBytes(new Uint8Array(await file.arrayBuffer()));
      setFiles(result.files);
      setSkipped(result.skipped);
      setName((current) => current || file.name.replace(/\.zip$/i, ""));
    } catch (error) {
      setProblem(errMsg(error));
    } finally {
      setReading(false);
    }
  };

  const readGitHubRepository = async () => {
    const repositoryUrl = githubUrl.trim();
    if (!repositoryUrl || reading) return;
    setReading(true);
    setProblem("");
    setFiles([]);
    setSkipped(0);
    try {
      const response = await fetch(`${apiBase}/api/imports/github-archive?url=${encodeURIComponent(repositoryUrl)}`, {
        headers: { Accept: "application/zip" },
      });
      if (!response.ok) {
        const details = await response.json().catch(() => null) as { error?: string; message?: string } | null;
        throw new Error(details?.error || details?.message || `GitHub import failed (${response.status}).`);
      }
      const result = readProjectArchiveBytes(new Uint8Array(await response.arrayBuffer()));
      setFiles(result.files);
      setSkipped(result.skipped);
      const lastSegment = new URL(repositoryUrl).pathname.split("/").filter(Boolean).at(-1)?.replace(/\.git$/i, "");
      setName((current) => current || lastSegment || "");
    } catch (error) {
      setProblem(errMsg(error));
    } finally {
      setReading(false);
    }
  };

  const fetchGitBranches = async () => {
    const repositoryUrl = gitUrl.trim();
    if (!repositoryUrl || gitLoading) return;
    setGitLoading(true);
    setGitProblem("");
    setGitBranches(null);
    setGitBranch("");
    try {
      const response = await fetch(`${apiBase}/api/imports/git/branches?url=${encodeURIComponent(repositoryUrl)}`, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        const details = await response.json().catch(() => null) as { error?: string; message?: string } | null;
        throw new Error(details?.error || details?.message || `Could not read Git branches (${response.status}).`);
      }
      const branches = await response.json() as GitRemoteBranchList;
      setGitBranches(branches);
      setGitBranch(branches.defaultBranch);
      const repositoryName = repositoryUrl.split(/[/:]/).filter(Boolean).at(-1)?.replace(/\.git$/i, "");
      setName((current) => current || repositoryName || "");
    } catch (error) {
      setGitProblem(errMsg(error));
    } finally {
      setGitLoading(false);
    }
  };

  const submitGitImport = () => {
    if (!gitBranches || !gitBranch || !name.trim()) return;
    gitImport.mutate({ data: { name: name.trim(), url: gitUrl.trim(), branch: gitBranch } }, {
      onSuccess: (result) => {
        qc.invalidateQueries({ queryKey: getListProjectsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        onOpenChange(false);
        toast({ title: "Git project imported", description: result.message });
        nav(`/projects/${result.project.id}`);
      },
      onError: (error) => setGitProblem(errMsg(error)),
    });
  };

  const readGitBundle = async (file: File | undefined) => {
    if (!file) return;
    setGitBundleLoading(true);
    setGitBundleProblem("");
    setGitBundleFile(null);
    setGitBundleBranches(null);
    setGitBundleBranch("");
    try {
      if (file.size > 100 * 1024 * 1024) throw new Error("Git bundles must be 100 MB or smaller.");
      const branches = parseGitBundleHeader(await file.slice(0, 8 * 1024 * 1024).text());
      setGitBundleFile(file);
      setGitBundleBranches(branches);
      setGitBundleBranch(branches.defaultBranch);
      setName((current) => current || file.name.replace(/\.bundle$/i, ""));
    } catch (error) {
      setGitBundleProblem(errMsg(error));
    } finally {
      setGitBundleLoading(false);
    }
  };

  const submitGitBundleImport = async () => {
    if (!gitBundleFile || !gitBundleBranches || !gitBundleBranch || !name.trim() || gitBundleLoading) return;
    setGitBundleLoading(true);
    setGitBundleProblem("");
    try {
      const result = await importGitBundleProject(gitBundleFile, { name: name.trim(), branch: gitBundleBranch });
      qc.invalidateQueries({ queryKey: getListProjectsQueryKey() });
      qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
      onOpenChange(false);
      toast({ title: "Git bundle restored", description: result.message });
      nav(`/projects/${result.project.id}`);
    } catch (error) {
      setGitBundleProblem(errMsg(error));
    } finally {
      setGitBundleLoading(false);
    }
  };

  const submit = () => {
    imp.mutate({ data: { name: name.trim(), files } }, {
      onSuccess: (p) => {
        qc.invalidateQueries({ queryKey: getListProjectsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        onOpenChange(false); toast({ title: "Imported", description: `${files.length} files into ${p.name}` });
        nav(`/projects/${p.id}`);
      },
      onError: (e) => toast({ title: "Import failed", description: errMsg(e), variant: "destructive" }),
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Import project</DialogTitle>
          <DialogDescription>Choose a folder, files or ZIP. Only safe UTF-8 source files are imported; dependency folders, credentials and binaries are skipped. Limit {MAX_FILES} files / 5 MB total.</DialogDescription>
        </DialogHeader>
        <input ref={folderRef} type="file" multiple hidden onChange={(e) => read(e.target.files)} />
        <input ref={filesRef} type="file" multiple hidden onChange={(e) => read(e.target.files)} />
        <input ref={archiveRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          void readArchive(file);
        }} />
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <Button variant="outline" className="h-20 flex-col gap-1.5" disabled={reading} onClick={() => folderRef.current?.click()} data-testid="button-pick-folder"><FolderUp className="h-5 w-5 text-primary" />Choose folder</Button>
          <Button variant="outline" className="h-20 flex-col gap-1.5" disabled={reading} onClick={() => filesRef.current?.click()} data-testid="button-pick-files"><Files className="h-5 w-5 text-violet" />Choose files</Button>
          <Button variant="outline" className="h-20 flex-col gap-1.5" disabled={reading} onClick={() => archiveRef.current?.click()} data-testid="button-pick-zip"><Archive className="h-5 w-5 text-primary" />Choose ZIP</Button>
        </div>
        <div className="grid gap-1.5 rounded-lg border bg-muted/20 p-3">
          <Label htmlFor="github-repository-url">Public GitHub repository</Label>
          <div className="flex gap-2">
            <Input id="github-repository-url" data-testid="input-github-repository-url"
              value={githubUrl} maxLength={512} onChange={(event) => setGithubUrl(event.target.value)}
              placeholder="https://github.com/owner/repository" />
            <Button type="button" variant="outline" disabled={!githubUrl.trim() || reading}
              onClick={() => void readGitHubRepository()} data-testid="button-fetch-github-repository">
              {reading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Fetch"}
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">Public repositories only. No credentials are sent; the repository’s default branch is fetched and filtered with the same ZIP safety limits.</p>
        </div>
        <div className="grid gap-2 rounded-lg border bg-muted/20 p-3">
          <div>
            <Label htmlFor="git-repository-url">Git repository with history</Label>
            <p className="text-[11px] text-muted-foreground mt-1">Choose a branch and preserve commits, tags and branch history. Use an existing HTTPS credential manager or SSH key with a trusted host key in the local Windows app.</p>
          </div>
          <div className="flex gap-2">
            <Input id="git-repository-url" data-testid="input-git-repository-url" value={gitUrl} maxLength={512}
              onChange={(event) => { setGitUrl(event.target.value); setGitBranches(null); setGitBranch(""); setGitProblem(""); }}
              placeholder="https://github.com/owner/repository" />
            <Button type="button" variant="outline" disabled={!gitUrl.trim() || gitLoading || gitImport.isPending}
              onClick={() => void fetchGitBranches()} data-testid="button-fetch-git-branches">
              {gitLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Branches"}
            </Button>
          </div>
          {gitBranches && (
            <div className="grid gap-1.5">
              <Label htmlFor="git-branch">Branch to import</Label>
              <select id="git-branch" data-testid="select-git-branch" value={gitBranch}
                onChange={(event) => setGitBranch(event.target.value)}
                className="h-9 rounded-md border bg-background px-3 text-sm">
                {gitBranches.branches.map((branch) => <option key={branch.name} value={branch.name}>{branch.name}</option>)}
              </select>
              <p className="text-[11px] text-muted-foreground">{gitBranches.branches.length} branches available. Local Git credentials are used without asking for or storing a token.</p>
              <Button type="button" disabled={!name.trim() || !gitBranch || gitImport.isPending}
                onClick={submitGitImport} data-testid="button-import-git-project">
                {gitImport.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Import with history
              </Button>
            </div>
          )}
          {gitProblem && <p className="text-sm text-destructive" role="alert">{gitProblem}</p>}
        </div>
        <input ref={gitBundleRef} type="file" accept=".bundle,application/x-git-bundle" hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            void readGitBundle(file);
          }} />
        <div className="grid gap-2 rounded-lg border bg-muted/20 p-3">
          <div>
            <Label>Restore an exported Git bundle</Label>
            <p className="mt-1 text-[11px] text-muted-foreground">Restore branches, tags and history from a local .bundle file without network access. Private repository credentials are not included.</p>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" disabled={gitBundleLoading || gitImport.isPending}
              onClick={() => gitBundleRef.current?.click()} data-testid="button-pick-git-bundle">
              {gitBundleLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Archive className="h-4 w-4" />}
              Choose bundle
            </Button>
            <span className="min-w-0 truncate text-[11px] text-muted-foreground" title={gitBundleFile?.name}>
              {gitBundleFile?.name ?? "No bundle selected · 100 MB max"}
            </span>
          </div>
          {gitBundleBranches && (
            <div className="grid gap-1.5">
              <Label htmlFor="git-bundle-branch">Branch to restore</Label>
              <select id="git-bundle-branch" data-testid="select-git-bundle-branch" value={gitBundleBranch}
                onChange={(event) => setGitBundleBranch(event.target.value)}
                className="h-9 rounded-md border bg-background px-3 text-sm">
                {gitBundleBranches.branches.map((branch) => <option key={branch.name} value={branch.name}>{branch.name}</option>)}
              </select>
              <p className="text-[11px] text-muted-foreground">{gitBundleBranches.branches.length} branches available. Git validates the complete bundle before creating the project.</p>
              <Button type="button" disabled={!name.trim() || !gitBundleBranch || gitBundleLoading || gitImport.isPending}
                onClick={() => void submitGitBundleImport()} data-testid="button-restore-git-bundle">
                {gitBundleLoading && <Loader2 className="h-4 w-4 animate-spin" />} Restore with history
              </Button>
            </div>
          )}
          {gitBundleProblem && <p className="text-sm text-destructive" role="alert" data-testid="status-git-bundle-error">{gitBundleProblem}</p>}
        </div>
        {reading && <div className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Reading files</div>}
        {files.length > 0 && (
          <div className="rounded-lg border bg-sidebar">
            <div className="px-3 py-2 border-b text-xs flex justify-between"><span>{files.length} files ready</span>{skipped > 0 && <span className="text-warn">{skipped} skipped</span>}</div>
            <ul className="max-h-40 overflow-y-auto scroll-thin p-2 font-mono text-[11.5px] text-muted-foreground">{files.map((f) => <li key={f.path} className="truncate">{f.path}</li>)}</ul>
          </div>
        )}
        {problem && <p className="text-sm text-destructive">{problem}</p>}
        <div className="grid gap-1.5">
          <Label htmlFor="iname">Project name</Label>
          <Input id="iname" data-testid="input-import-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button data-testid="button-import-project" disabled={reading || !files.length || !name.trim() || imp.isPending} onClick={submit}>
            {imp.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
