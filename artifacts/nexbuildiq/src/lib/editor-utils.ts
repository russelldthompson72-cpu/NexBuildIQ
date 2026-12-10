export type JsonDiagnostic =
  | { state: "valid" }
  | { state: "invalid"; message: string; line?: number; column?: number }
  | { state: "skipped"; message: string };

const MAX_DIAGNOSTIC_CHARACTERS = 1_000_000;

export function isJsonFile(path: string): boolean {
  return path.split("/").pop()?.toLowerCase().endsWith(".json") ?? false;
}

export function inspectJson(path: string, source: string): JsonDiagnostic | null {
  if (!isJsonFile(path)) return null;
  if (source.length > MAX_DIAGNOSTIC_CHARACTERS) {
    return { state: "skipped", message: "JSON diagnostics are paused for files over 1,000,000 characters." };
  }

  try {
    JSON.parse(source);
    return { state: "valid" };
  } catch (error) {
    const fullMessage = error instanceof Error ? error.message : "Invalid JSON.";
    const rawMessage = fullMessage.length > 180 ? `${fullMessage.slice(0, 177)}…` : fullMessage;
    const position = Number(rawMessage.match(/position\s+(\d+)/i)?.[1]);
    if (!Number.isFinite(position)) return { state: "invalid", message: rawMessage };

    const offset = Math.min(Math.max(position, 0), source.length);
    const before = source.slice(0, offset);
    const line = before.split("\n").length;
    const lastNewline = before.lastIndexOf("\n");
    const column = offset - lastNewline;
    const message = rawMessage.replace(/\s+at position \d+.*$/i, "");
    return { state: "invalid", message, line, column };
  }
}

export function formatJson(source: string): string {
  let formatted: string;
  try {
    formatted = JSON.stringify(JSON.parse(source), null, 2);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Invalid JSON.";
    throw new Error(`Cannot format invalid JSON: ${detail}`);
  }

  const lineEnding = source.includes("\r\n") ? "\r\n" : "\n";
  if (lineEnding === "\r\n") formatted = formatted.replace(/\n/g, "\r\n");
  if (source.endsWith("\n") && !formatted.endsWith(lineEnding)) formatted += lineEnding;
  return formatted;
}
