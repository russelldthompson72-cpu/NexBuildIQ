import assert from "node:assert/strict";
import { test } from "node:test";
import { getPerformancePolicy } from "../src/lib/performance-policy";

const GiB = 1024 ** 3;

test("8 GB computers receive conservative context, single-request and unload settings", () => {
  const policy = getPerformancePolicy(8 * GiB, 5 * GiB, 8);
  assert.equal(policy.mode, "low");
  assert.equal(policy.recommendedContextWindow, 4096);
  assert.equal(policy.maxConcurrentRequests, 1);
  assert.equal(policy.keepAlive, "30s");
  assert.ok(policy.recommendations.some((recommendation) => /smaller installed models/.test(recommendation)));
});

test("low available RAM lowers workload recommendations even on larger hardware", () => {
  const policy = getPerformancePolicy(32 * GiB, 1 * GiB, 16);
  assert.equal(policy.mode, "low");
  assert.equal(policy.recommendedContextWindow, 2048);
  assert.ok(policy.recommendations.some((recommendation) => /critically low/.test(recommendation)));
});

test("higher-memory profiles unlock larger contexts without increasing Ollama concurrency", () => {
  const balanced = getPerformancePolicy(16 * GiB, 12 * GiB, 8);
  const high = getPerformancePolicy(32 * GiB, 24 * GiB, 16);
  const maximum = getPerformancePolicy(64 * GiB, 48 * GiB, 32);
  assert.equal(balanced.mode, "balanced");
  assert.equal(balanced.recommendedContextWindow, 8192);
  assert.equal(high.mode, "high");
  assert.equal(high.recommendedContextWindow, 16384);
  assert.equal(maximum.mode, "maximum");
  assert.equal(maximum.recommendedContextWindow, 32768);
  assert.ok([balanced, high, maximum].every((policy) => policy.maxConcurrentRequests === 1));
});

test("missing resource readings fall back to a conservative local profile", () => {
  const policy = getPerformancePolicy(Number.NaN, Number.NaN);
  assert.equal(policy.mode, "low");
  assert.equal(policy.recommendedContextWindow, 2048);
});
