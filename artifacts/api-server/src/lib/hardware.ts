import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { promisify } from "node:util";

const executeFile = promisify(execFile);
type CommandRunner = (file: string, args: string[], options: { timeout: number; maxBuffer: number; windowsHide: boolean }) => Promise<{ stdout: string }>;

const GPU_QUERY_LIMITS = { timeout: 1500, maxBuffer: 16 * 1024, windowsHide: true };

function cleanNames(raw: string) {
  return raw.split(/\r?\n/).map(value => value.trim()).filter(Boolean).slice(0, 8);
}

export async function detectGpu(
  platform = os.platform(),
  run: CommandRunner = executeFile,
  readDir: typeof fs.readdirSync = fs.readdirSync,
  readText: typeof fs.readFileSync = fs.readFileSync,
) {
  try {
    const { stdout } = await run("nvidia-smi", [
      "--query-gpu=name,memory.total,memory.free",
      "--format=csv,noheader,nounits",
    ], GPU_QUERY_LIMITS);
    const devices = cleanNames(stdout);
    if (devices.length) {
      return `NVIDIA GPU detected: ${devices.join("; ")} (driver-reported VRAM; Ollama offload is not confirmed).`;
    }
  } catch { /* Try safe platform-specific hardware inventory below. */ }

  if (platform === "linux") {
    try {
      const entries = readDir("/sys/class/drm", { withFileTypes: true })
        .filter((entry) => /^card\d+$/.test(entry.name) && entry.isDirectory())
        .slice(0, 8);
      const devices = entries.map((entry) => {
        const devicePath = `/sys/class/drm/${entry.name}/device`;
        let vendor = "";
        let model = "";
        try { vendor = String(readText(`${devicePath}/vendor`, "utf8")).trim().toLowerCase(); } catch { /* Adapter may disappear during inspection. */ }
        try { model = String(readText(`${devicePath}/product_name`, "utf8")).trim(); } catch { /* Not all drivers publish a product name. */ }
        const brand = vendor === "0x10de" ? "NVIDIA" : vendor === "0x1002" ? "AMD" : vendor === "0x8086" ? "Intel" : "";
        return [brand, model].filter(Boolean).join(" ").trim();
      }).filter(Boolean);
      if (devices.length) return `GPU device detected: ${devices.join("; ")} (compute-driver availability is not confirmed).`;
    } catch { /* /sys is not present or readable on every Linux system. */ }
    return "GPU not detected by the available NVIDIA or Linux device queries; this does not rule out an unsupported adapter. CPU inference remains available.";
  }

  if (platform === "win32") {
    try {
      const { stdout } = await run("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$ErrorActionPreference='Stop'; Get-CimInstance Win32_VideoController | Where-Object { $_.Name -and $_.Name -notmatch 'Microsoft Basic Display' } | Select-Object -ExpandProperty Name | ConvertTo-Json -Compress",
      ], GPU_QUERY_LIMITS);
      const decoded = JSON.parse(stdout.trim()) as string | string[];
      const devices = cleanNames(Array.isArray(decoded) ? decoded.join("\n") : decoded);
      if (devices.length) return `GPU device detected: ${devices.join("; ")} (compute-driver availability is not confirmed).`;
    } catch { /* WMI and PowerShell availability varies by Windows configuration. */ }
    return "GPU not detected by the available Windows hardware queries; CPU inference remains available.";
  }

  if (platform === "darwin") {
    try {
      const { stdout } = await run("system_profiler", ["SPDisplaysDataType", "-json"], GPU_QUERY_LIMITS);
      const decoded = JSON.parse(stdout) as { SPDisplaysDataType?: { _name?: string }[] };
      const devices = (decoded.SPDisplaysDataType ?? []).map(item => item._name).filter((value): value is string => !!value);
      if (devices.length) return `GPU device detected: ${cleanNames(devices.join("\n")).join("; ")} (compute-driver availability is not confirmed).`;
    } catch { /* system_profiler is unavailable in restricted macOS installs. */ }
    return "GPU not detected by the available macOS hardware query; CPU inference remains available.";
  }

  return "GPU detection is unavailable on this platform; CPU inference remains available.";
}
