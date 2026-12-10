const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024;
const GITHUB_API = "https://api.github.com";
const GITHUB_ARCHIVE = "https://codeload.github.com";
type Fetcher = (input: string | URL, init?: RequestInit) => Promise<Response>;

function reject(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

function parsePublicRepository(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return reject("Enter a public GitHub repository URL such as https://github.com/owner/repository.");
  }
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.port ||
      url.username || url.password || url.search || url.hash) {
    return reject("Only public HTTPS repositories hosted on github.com are supported.");
  }
  let parts: string[];
  try {
    parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return reject("The GitHub repository URL contains invalid encoding.");
  }
  if (parts.length === 2 && parts[1].toLowerCase().endsWith(".git")) parts[1] = parts[1].slice(0, -4);
  const [owner, repository] = parts;
  if (parts.length !== 2 || !/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/.test(owner) ||
      !/^[a-zA-Z0-9_.-]{1,100}$/.test(repository) || repository === "." || repository === "..") {
    return reject("Use a GitHub repository page URL, not a clone command, branch URL, or file URL.");
  }
  return { owner, repository };
}

async function boundedBody(response: Response): Promise<Uint8Array> {
  const announcedLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(announcedLength) && announcedLength > MAX_ARCHIVE_BYTES) {
    return reject("This GitHub project ZIP exceeds the 8 MB download limit.", 413);
  }
  if (!response.body) return reject("GitHub returned an empty project archive.", 502);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_ARCHIVE_BYTES) {
        await reader.cancel();
        return reject("This GitHub project ZIP exceeds the 8 MB download limit.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

export async function fetchPublicGitHubArchive(value: string, fetcher: Fetcher = fetch): Promise<Uint8Array> {
  const { owner, repository } = parsePublicRepository(value);
  const signal = AbortSignal.timeout(20_000);
  let metadata: Response;
  try {
    metadata = await fetcher(`${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "NexBuildIQ-local-import" },
      redirect: "error",
      signal,
    });
  } catch {
    return reject("Could not reach GitHub. Check the connection and try again.", 502);
  }
  if (metadata.status === 404) return reject("That public GitHub repository was not found.", 404);
  if (!metadata.ok) return reject("GitHub could not provide repository details. Try again later.", 502);

  let branch: unknown;
  try {
    branch = (await metadata.json() as { default_branch?: unknown }).default_branch;
  } catch {
    return reject("GitHub returned invalid repository details.", 502);
  }
  if (typeof branch !== "string" || !branch || branch.length > 255 || /[\x00-\x1f]/.test(branch)) {
    return reject("GitHub did not return a valid default branch.", 502);
  }

  const branchPath = branch.split("/").map(encodeURIComponent).join("/");
  const archiveUrl = `${GITHUB_ARCHIVE}/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/zip/refs/heads/${branchPath}`;
  let archive: Response;
  try {
    archive = await fetcher(archiveUrl, {
      headers: { "User-Agent": "NexBuildIQ-local-import" },
      redirect: "manual",
      signal,
    });
    if (archive.status >= 300 && archive.status < 400) {
      const location = archive.headers.get("location");
      if (!location) return reject("GitHub returned an invalid archive redirect.", 502);
      const redirected = new URL(location, archiveUrl);
      if (redirected.protocol !== "https:" || redirected.hostname !== "codeload.github.com" || redirected.port) {
        return reject("GitHub redirected the archive to an unsupported host.", 502);
      }
      archive = await fetcher(redirected, {
        headers: { "User-Agent": "NexBuildIQ-local-import" },
        redirect: "error",
        signal,
      });
    }
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) throw error;
    return reject("Could not download the public GitHub archive.", 502);
  }
  if (archive.status === 404) return reject("GitHub could not find an archive for the default branch.", 404);
  if (!archive.ok) return reject("GitHub could not download this project archive.", 502);
  return boundedBody(archive);
}
