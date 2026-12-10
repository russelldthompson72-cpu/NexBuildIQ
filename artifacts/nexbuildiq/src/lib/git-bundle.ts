export type GitBundleBranches = { branches: { name: string; commit: string }[]; defaultBranch: string };

const objectId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;

export function parseGitBundleHeader(headerText: string): GitBundleBranches {
  const lines = headerText.split(/\r?\n/);
  const packStart = lines.indexOf("PACK");
  if (packStart < 1 || !/^# v[23] git bundle$/.test(lines[0] ?? "")) {
    throw new Error("This file does not have a complete Git bundle header.");
  }
  const refs = new Map<string, string>();
  let headCommit = "";
  for (const line of lines.slice(1, packStart)) {
    const match = /^([a-f0-9]{40}|[a-f0-9]{64})\s+(\S+)$/.exec(line);
    if (!match || !objectId.test(match[1]!)) continue;
    if (match[2] === "HEAD") headCommit = match[1]!.toLowerCase();
    else if (match[2]!.startsWith("refs/heads/")) refs.set(match[2]!.slice("refs/heads/".length), match[1]!.toLowerCase());
  }
  const branches = [...refs].map(([name, commit]) => ({ name, commit })).sort((a, b) => a.name.localeCompare(b.name));
  if (!branches.length) throw new Error("This Git bundle contains no restorable branches.");
  if (branches.length > 5_000) throw new Error("This Git bundle contains more than 5,000 branches.");
  return {
    branches,
    defaultBranch: branches.find((branch) => branch.commit === headCommit)?.name ?? branches[0]!.name,
  };
}
