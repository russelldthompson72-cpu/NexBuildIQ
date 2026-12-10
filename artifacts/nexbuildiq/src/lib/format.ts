import { formatDistanceToNowStrict } from "date-fns";

export function ago(iso: string) {
  try { return formatDistanceToNowStrict(new Date(iso), { addSuffix: true }); } catch { return iso; }
}

export function bytes(n: number) {
  if (!n || n < 0) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
}

export function duration(sec: number) {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return [d ? `${d}d` : "", h ? `${h}h` : "", `${m}m`].filter(Boolean).join(" ");
}

export function errMsg(e: unknown): string {
  if (!e) return "Unknown error";
  const any = e as { data?: { error?: string; message?: string }; message?: string };
  return any.data?.error || any.data?.message || any.message || String(e);
}

export const apiBase = import.meta.env.BASE_URL.replace(/\/$/, "");

export const RUNTIME_NOTE: Record<string, string> = {
  html: "Live preview runs in a sandboxed iframe.",
};

export function isPreviewable(framework: string) {
  const f = framework.toLowerCase();
  return f.includes("html") || f.includes("vanilla") || f === "static";
}
