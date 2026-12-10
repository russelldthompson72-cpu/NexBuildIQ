import assert from "node:assert/strict";
import { test } from "node:test";
import type fs from "node:fs";
import { detectGpu } from "../src/lib/hardware";

test("GPU detection reports actual NVIDIA telemetry without claiming Ollama offload", async () => {
  const result = await detectGpu("linux", async (file, args) => {
    assert.equal(file, "nvidia-smi");
    assert.deepEqual(args, ["--query-gpu=name,memory.total,memory.free", "--format=csv,noheader,nounits"]);
    return { stdout: "NVIDIA GeForce RTX 4060, 8192, 7000\n" };
  });
  assert.match(result, /NVIDIA GeForce RTX 4060/);
  assert.match(result, /Ollama offload is not confirmed/);
});

test("Windows GPU fallback uses a fixed inventory query and reports only detected adapters", async () => {
  const commands: string[] = [];
  const result = await detectGpu("win32", async file => {
    commands.push(file);
    if (file === "nvidia-smi") throw new Error("not installed");
    return { stdout: '"AMD Radeon RX 7800 XT"' };
  });
  assert.deepEqual(commands, ["nvidia-smi", "powershell.exe"]);
  assert.match(result, /AMD Radeon RX 7800 XT/);
  assert.match(result, /compute-driver availability is not confirmed/);
});

test("Linux fallback recognizes DRM hardware vendor IDs but does not infer inference acceleration", async () => {
  const directoryReader = (() => [{ name: "card0", isDirectory: () => true }]) as unknown as typeof import("node:fs").readdirSync;
  const textReader = ((filename: string) => filename.endsWith("/vendor") ? "0x1002" : "AMD Radeon 7900") as unknown as typeof import("node:fs").readFileSync;
  const result = await detectGpu("linux", async () => { throw new Error("nvidia-smi absent"); }, directoryReader, textReader);
  assert.match(result, /AMD Radeon 7900/);
  assert.match(result, /compute-driver availability is not confirmed/);
});
