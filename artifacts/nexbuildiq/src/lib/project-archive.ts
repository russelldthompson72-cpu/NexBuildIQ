import { unzipSync, type UnzipFileInfo } from "fflate";

const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 5000;
const MAX_FILES = 200;
const MAX_FILE_BYTES = 500_000;
const MAX_TOTAL_BYTES = 5 * 1024 * 1024;
const BLOCKED_SEGMENTS = new Set([
  ".git", "node_modules", ".ssh", ".aws", ".agents", ".local",
  ".nexbuildiq-db-history", ".npmrc", ".pypirc", "id_rsa", "id_ed25519",
]);

const EXCLUDE = [
  /(^|\/)node_modules\//i,
  /(^|\/)\.git\//i,
  /(^|\/)\.env(?:\..*)?$/i,
  /secret/i,
  /\.(?:pem|key|p12)$/i,
  /(^|\/)dist\//i,
  /(^|\/)\.DS_Store$/i,
];
const BINARY = /\.(?:png|jpe?g|gif|webp|ico|pdf|zip|gz|woff2?|ttf|otf|mp4|mp3|wasm|exe|dll|so)$/i;

function archiveEntryCount(data: Uint8Array): number {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const start = Math.max(0, data.byteLength - 65_557);
  let eocd = -1;
  for (let offset = data.byteLength - 22; offset >= start; offset--) {
    if (view.getUint32(offset, true) !== 0x06054b50) continue;
    const commentLength = view.getUint16(offset + 20, true);
    if (offset + 22 + commentLength === data.byteLength) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error("This file is not a complete ZIP archive.");
  const disk = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  const diskEntries = view.getUint16(eocd + 8, true);
  const totalEntries = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (disk !== 0 || centralDisk !== 0 || diskEntries !== totalEntries || totalEntries === 0xffff ||
      centralSize === 0xffffffff || centralOffset === 0xffffffff || centralOffset + centralSize > eocd) {
    throw new Error("Multi-part, ZIP64, or malformed archives are not supported.");
  }
  if (totalEntries > MAX_ARCHIVE_ENTRIES) {
    throw new Error(`The archive has too many entries. The limit is ${MAX_ARCHIVE_ENTRIES}.`);
  }
  return totalEntries;
}

export function safeArchivePath(value: string): string | null {
  if (!value || value.startsWith("/") || value.includes("\\") || /[\x00-\x1f<>:"|?*]/.test(value) ||
      /^[a-z]:/i.test(value)) return null;
  const path = value.replace(/\/+$/, "");
  if (!path || path.length > 200) return null;
  const segments = path.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === ".." ||
      BLOCKED_SEGMENTS.has(segment.toLowerCase()) || segment.toLowerCase().startsWith(".env") ||
      /[. ]$/.test(segment) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment))) return null;
  if (EXCLUDE.some((pattern) => pattern.test(path)) || BINARY.test(path)) return null;
  return path;
}

export function readProjectArchiveBytes(data: Uint8Array): { files: { path: string; content: string }[]; skipped: number } {
  if (data.byteLength > MAX_ARCHIVE_BYTES) {
    throw new Error(`ZIP files must be ${MAX_ARCHIVE_BYTES / (1024 * 1024)} MB or smaller.`);
  }
  archiveEntryCount(data);

  let skipped = 0;
  let eligibleFiles = 0;
  let eligibleBytes = 0;
  const selected = new Set<string>();
  const seenPaths = new Set<string>();
  const archive = unzipSync(data, {
    filter: (entry: UnzipFileInfo) => {
      if (entry.name.endsWith("/")) return false;
      const path = safeArchivePath(entry.name);
      if (!path) {
        skipped++;
        return false;
      }
      if (seenPaths.has(path)) throw new Error(`The archive contains duplicate file paths: ${path}`);
      seenPaths.add(path);
      if (entry.compression !== 0 && entry.compression !== 8) {
        skipped++;
        return false;
      }
      if (entry.originalSize > MAX_FILE_BYTES || eligibleFiles >= MAX_FILES ||
          eligibleBytes + entry.originalSize > MAX_TOTAL_BYTES) {
        skipped++;
        return false;
      }
      eligibleFiles++;
      eligibleBytes += entry.originalSize;
      selected.add(entry.name);
      return true;
    },
  });

  const decoded: { path: string; content: string }[] = [];
  let actualBytes = 0;
  for (const [archivePath, bytes] of Object.entries(archive)) {
    if (!selected.has(archivePath)) continue;
    try {
      if (bytes.byteLength > MAX_FILE_BYTES || actualBytes + bytes.byteLength > MAX_TOTAL_BYTES) {
        skipped++;
        continue;
      }
      const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (content.includes("\0")) {
        skipped++;
        continue;
      }
      const path = safeArchivePath(archivePath);
      if (!path) {
        skipped++;
        continue;
      }
      actualBytes += bytes.byteLength;
      decoded.push({ path, content });
    } catch {
      skipped++;
    }
  }

  if (!decoded.length) {
    throw new Error("No eligible UTF-8 source files were found in the ZIP.");
  }

  const firstSegment = decoded[0].path.split("/")[0];
  const hasSingleRoot = decoded.every(({ path }) => path.startsWith(`${firstSegment}/`));
  const files = decoded.map(({ path, content }) => ({
    path: hasSingleRoot ? path.slice(firstSegment.length + 1) : path,
    content,
  }));
  return { files, skipped };
}
