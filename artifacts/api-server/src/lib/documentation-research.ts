import { randomUUID } from "node:crypto";
import { fail, sqlite } from "./local-store";

export const documentationSources = [
  { id: "react", title: "React", url: "https://react.dev/learn", description: "Official React learning and reference pages." },
  { id: "node", title: "Node.js", url: "https://nodejs.org/api/", description: "Official Node.js API reference." },
  { id: "vite", title: "Vite", url: "https://vite.dev/guide/", description: "Official Vite guide." },
  { id: "typescript", title: "TypeScript", url: "https://www.typescriptlang.org/docs/", description: "Official TypeScript handbook and documentation." },
  { id: "sqlite", title: "SQLite", url: "https://sqlite.org/lang.html", description: "Official SQLite language reference." },
  { id: "ollama", title: "Ollama", url: "https://docs.ollama.com/api/introduction", description: "Official Ollama API documentation." },
  { id: "python", title: "Python", url: "https://docs.python.org/3/", description: "Official Python documentation." },
  { id: "express", title: "Express", url: "https://expressjs.com/en/guide/routing.html", description: "Official Express guide." },
  { id: "mdn", title: "MDN Web Docs", url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide", description: "Mozilla's JavaScript reference and guide." },
] as const;

type SourceId = typeof documentationSources[number]["id"];
type Source = typeof documentationSources[number];
const allowedHostnames: Record<SourceId, string[]> = {
  react: ["react.dev"],
  node: ["nodejs.org"],
  vite: ["vite.dev"],
  typescript: ["www.typescriptlang.org"],
  sqlite: ["sqlite.org", "www.sqlite.org"],
  ollama: ["docs.ollama.com"],
  python: ["docs.python.org"],
  express: ["expressjs.com"],
  mdn: ["developer.mozilla.org"],
};
const CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_DOCUMENT_CHARS = 120_000;
const MAX_DOWNLOAD_BYTES = 800_000;

sqlite.exec(`CREATE TABLE IF NOT EXISTS documentation_cache (
  id TEXT PRIMARY KEY,
  sourceId TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  content TEXT NOT NULL,
  retrievedAt TEXT NOT NULL,
  truncated INTEGER NOT NULL DEFAULT 0
)`);

export function listDocumentationSources() {
  return documentationSources;
}

function sourceFor(sourceId: string): Source {
  const source = documentationSources.find(item => item.id === sourceId);
  if (!source) fail("Choose one of the listed official documentation sources.");
  return source;
}

function htmlDecode(value: string) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, number: string) => {
      const code = Number(number);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, number: string) => {
      const code = Number.parseInt(number, 16);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
}

function extractText(raw: string, contentType: string) {
  if (!contentType.toLowerCase().includes("html")) return { title: "", content: raw.slice(0, MAX_DOCUMENT_CHARS) };
  const title = htmlDecode(raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]*>/g, " ") ?? "").trim().slice(0, 240);
  const content = htmlDecode(raw
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|svg|nav|header|footer|noscript|iframe|form)[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(h[1-6]|p|li|pre|code|article|section|main|br|div)\b[^>]*>/gi, "\n")
    .replace(/<\/(h[1-6]|p|li|pre|code|article|section|main|br|div)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()).slice(0, MAX_DOCUMENT_CHARS);
  return { title, content };
}

async function readResponseBounded(response: Response) {
  if (!response.body) return { text: "", truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = MAX_DOWNLOAD_BYTES - bytes;
      if (value.byteLength > remaining) {
        if (remaining > 0) chunks.push(value.slice(0, remaining));
        bytes = MAX_DOWNLOAD_BYTES;
        truncated = true;
        await reader.cancel();
        break;
      }
      chunks.push(value);
      bytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { combined.set(chunk, offset); offset += chunk.byteLength; }
  return { text: new TextDecoder().decode(combined), truncated };
}

function queryTerms(query: string) {
  return [...new Set(query.toLowerCase().match(/[a-z0-9][a-z0-9_-]{2,}/g) ?? [])].slice(0, 20);
}

function rankMatches(content: string, query: string) {
  const terms = queryTerms(query);
  const chunks = content.split(/\n{2,}/).map(text => text.trim()).filter(Boolean);
  const windows: string[] = [];
  let buffer = "";
  for (const chunk of chunks) {
    if (buffer.length + chunk.length + 1 > 1200 && buffer) {
      windows.push(buffer);
      buffer = "";
    }
    buffer += (buffer ? "\n" : "") + chunk.slice(0, 1200);
    if (buffer.length >= 1200) { windows.push(buffer); buffer = ""; }
  }
  if (buffer) windows.push(buffer);
  return windows.map(text => ({
    text: text.slice(0, 1400),
    score: terms.reduce((score, term) => score + Math.min(5, text.toLowerCase().split(term).length - 1), 0),
  })).filter(match => match.score > 0).sort((a, b) => b.score - a.score).slice(0, 4);
}

function pruneExpired() {
  const cutoff = new Date(Date.now() - CACHE_MAX_AGE_MS).toISOString();
  sqlite.prepare("DELETE FROM documentation_cache WHERE retrievedAt < ?").run(cutoff);
}

function cacheRow(sourceId: SourceId) {
  return sqlite.prepare("SELECT * FROM documentation_cache WHERE sourceId=?").get(sourceId) as {
    id: string; sourceId: SourceId; title: string; url: string; content: string; retrievedAt: string; truncated: number;
  } | undefined;
}

export function listDocumentationCache() {
  pruneExpired();
  return (sqlite.prepare("SELECT id,sourceId,title,url,retrievedAt,length(content) AS characters,truncated FROM documentation_cache ORDER BY retrievedAt DESC").all() as {
    id: string; sourceId: SourceId; title: string; url: string; retrievedAt: string; characters: number; truncated: number;
  }[]).map(row => ({ ...row, truncated: !!row.truncated }));
}

export async function searchDocumentation(input: { sourceId: string; query: string }) {
  pruneExpired();
  const source = sourceFor(input.sourceId);
  const query = input.query.trim().slice(0, 160);
  if (query.length < 2) fail("Enter at least two characters to search the selected documentation.");
  let cached = cacheRow(source.id);
  let fromCache = !!cached;
  if (cached && Date.now() - Date.parse(cached.retrievedAt) > CACHE_MAX_AGE_MS) cached = undefined;
  if (!cached) {
    let response: Response;
    try {
      response = await fetch(source.url, {
        headers: { "Accept": "text/html, text/plain;q=0.9", "User-Agent": "NexBuildIQ local documentation reader" },
        redirect: "follow",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw Object.assign(new Error(`Could not retrieve ${source.title} documentation. Check internet access and try again.`), { status: 502 });
    }
    if (!response.ok) throw Object.assign(new Error(`${source.title} documentation returned HTTP ${response.status}.`), { status: 502 });
    const finalUrl = new URL(response.url || source.url);
    if (finalUrl.protocol !== "https:" || !allowedHostnames[source.id].includes(finalUrl.hostname)) {
      throw Object.assign(new Error("The official documentation source redirected outside its approved HTTPS domain."), { status: 502 });
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (!/text\/html|text\/plain/i.test(contentType)) throw Object.assign(new Error("The selected documentation page did not return HTML or plain text."), { status: 502 });
    const downloaded = await readResponseBounded(response);
    const extracted = extractText(downloaded.text, contentType);
    if (!extracted.content.trim()) throw Object.assign(new Error("The selected documentation page did not contain readable text."), { status: 502 });
    const retrievedAt = new Date().toISOString();
    const title = extracted.title || source.title;
    const id = randomUUID();
    sqlite.prepare(`INSERT INTO documentation_cache(id,sourceId,title,url,content,retrievedAt,truncated)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(sourceId) DO UPDATE SET id=excluded.id,title=excluded.title,
      url=excluded.url,content=excluded.content,retrievedAt=excluded.retrievedAt,truncated=excluded.truncated`)
      .run(id, source.id, title, finalUrl.toString(), extracted.content, retrievedAt, downloaded.truncated || extracted.content.length >= MAX_DOCUMENT_CHARS ? 1 : 0);
    cached = cacheRow(source.id);
    fromCache = false;
  }
  if (!cached) throw Object.assign(new Error("The documentation page could not be cached."), { status: 500 });
  return {
    sourceId: source.id,
    title: cached.title,
    url: cached.url,
    query,
    retrievedAt: cached.retrievedAt,
    fromCache,
    truncated: !!cached.truncated,
    characters: cached.content.length,
    matches: rankMatches(cached.content, query),
  };
}

export function searchCachedDocumentation(query: string, limit = 3) {
  pruneExpired();
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const rows = sqlite.prepare("SELECT sourceId,title,url,content,retrievedAt FROM documentation_cache ORDER BY retrievedAt DESC").all() as {
    sourceId: SourceId; title: string; url: string; content: string; retrievedAt: string;
  }[];
  return rows.map(row => ({
    ...row,
    matches: rankMatches(row.content, query).slice(0, 2),
    recency: Date.parse(row.retrievedAt),
  })).filter(row => row.matches.length > 0)
    .sort((a, b) => (b.matches[0]?.score ?? 0) - (a.matches[0]?.score ?? 0) || b.recency - a.recency)
    .slice(0, Math.max(0, Math.min(5, limit)))
    .map(({ sourceId, title, url, retrievedAt, matches }) => ({ sourceId, title, url, retrievedAt, matches }));
}
