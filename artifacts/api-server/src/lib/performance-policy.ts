const GIB = 1024 ** 3;

export type PerformanceMode = "low" | "balanced" | "high" | "maximum";

export type PerformancePolicy = {
  mode: PerformanceMode;
  recommendedContextWindow: number;
  maxConcurrentRequests: 1;
  keepAlive: string;
  recommendations: string[];
};

/**
 * Resource-based defaults are recalculated from the machine running NexBuildIQ.
 * These are conservative workload limits, not guarantees that a model will fit:
 * quantization, GPU offload, context and other applications change actual use.
 */
export function getPerformancePolicy(totalMemory: number, availableMemory: number, _cpuCores = 1): PerformancePolicy {
  const total = Number.isFinite(totalMemory) && totalMemory > 0 ? totalMemory : 8 * GIB;
  const available = Number.isFinite(availableMemory) && availableMemory >= 0 ? availableMemory : 0;
  const mode: PerformanceMode = total <= 12 * GIB || available < 3 * GIB
    ? "low"
    : total <= 24 * GIB || available < 6 * GIB
      ? "balanced"
      : total <= 48 * GIB || available < 12 * GIB
        ? "high"
        : "maximum";
  const recommendedContextWindow = mode === "low"
    ? available < 2 * GIB ? 2048 : 4096
    : mode === "balanced"
      ? available < 4 * GIB ? 4096 : 8192
      : mode === "high"
        ? available < 8 * GIB ? 8192 : 16384
        : available < 12 * GIB ? 16384 : 32768;
  const keepAlive = mode === "low" ? "30s" : mode === "balanced" ? "2m" : mode === "high" ? "5m" : "10m";
  const recommendations = mode === "low"
    ? [
      available < 2 * GIB
        ? "Available RAM is critically low. Close memory-heavy apps before starting a local model."
        : `Low-memory profile is active: context is capped at ${recommendedContextWindow.toLocaleString()} tokens and one local model request runs at a time.`,
      "For simpler tasks, automatic routing prefers smaller installed models. Manual model choices remain available but may exceed available memory.",
      "Ollama is asked to unload the model after 30 seconds of inactivity; large prompts or models may still need more RAM.",
    ]
    : mode === "balanced"
      ? [
        `Balanced profile is active: context is capped at ${recommendedContextWindow.toLocaleString()} tokens and local model requests run one at a time.`,
        "Automatic routing uses installed model sizes and current available RAM; estimates do not guarantee fit.",
      ]
      : mode === "high"
        ? [
          `High profile is active: context is capped at ${recommendedContextWindow.toLocaleString()} tokens and recalculated from current available RAM.`,
          "Model file size is only an estimate of inference memory; context, quantization and GPU offload affect actual use.",
        ]
        : [
          `Maximum profile is active: context is capped at ${recommendedContextWindow.toLocaleString()} tokens and recalculated from current available RAM.`,
          "NexBuildIQ keeps local inference serial to avoid competing for memory; Ollama unloads models after inactivity.",
        ];
  return { mode, recommendedContextWindow, maxConcurrentRequests: 1, keepAlive, recommendations };
}
