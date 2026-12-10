import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyTask, routeModel, type RoutableModel } from "../src/lib/model-routing";

const models: RoutableModel[] = [
  { name: "coder-small:3b", size: 2_000_000_000, parameterSize: "3B", family: "qwen", capabilities: ["completion", "tools"] },
  { name: "coder-large:14b", size: 9_000_000_000, parameterSize: "14B", family: "qwen", capabilities: ["completion", "tools"] },
  { name: "vision-model:7b", size: 5_000_000_000, parameterSize: "7B", family: "llama", capabilities: ["completion", "vision"] },
];

test("task classifier routes explicit modes and technical requests to the expected specialist", () => {
  assert.equal(classifyTask("debug", "Anything"), "debugging");
  assert.equal(classifyTask("review", "Check this"), "code-review");
  assert.equal(classifyTask("build", "Fix the broken API endpoint"), "debugging");
  assert.equal(classifyTask("build", "Add a SQL migration for the user table"), "database-development");
  assert.equal(classifyTask("build", "Build a responsive CSS layout"), "frontend-design");
  assert.equal(classifyTask("build", "Explain how this project is structured"), "complex-reasoning");
  assert.equal(classifyTask("plan", "Plan the release"), "software-architecture");
});

test("model routing honors an installed category assignment", () => {
  const route = routeModel({
    category: "database-development",
    models,
    freeMemory: 16_000_000_000,
    settings: { model: "coder-large:14b", modelAssignments: { "database-development": "coder-small:3b" } },
  });
  assert.equal(route?.model, "coder-small:3b");
  assert.match(route?.reason ?? "", /Saved task assignment/);
});

test("automatic routing selects only installed models and exposes missing assignments", () => {
  const route = routeModel({
    category: "code-generation",
    models,
    freeMemory: 16_000_000_000,
    settings: { model: "missing-model", modelAssignments: { "code-generation": "not-installed" } },
  });
  assert.ok(models.some(model => model.name === route?.model));
  assert.match(route?.reason ?? "", /not installed/);
});

test("simple changes favor a smaller installed coding model", () => {
  const route = routeModel({ category: "simple-modifications", models, freeMemory: 16_000_000_000 });
  assert.equal(route?.model, "coder-small:3b");
});

test("manual model choice wins over automatic category ranking", () => {
  const route = routeModel({ category: "code-generation", models, requestedModel: "vision-model:7b" });
  assert.equal(route?.model, "vision-model:7b");
  assert.match(route?.reason ?? "", /Manually selected/);
});

test("oversized models are penalized using actual current free RAM", () => {
  const route = routeModel({ category: "complex-reasoning", models, freeMemory: 3_000_000_000 });
  assert.notEqual(route?.model, "coder-large:14b");
  assert.match(route?.reason ?? "", /free-RAM estimate|current free RAM/);
});

test("owner-rated benchmark results modestly influence automatic routing", () => {
  const comparableModels: RoutableModel[] = [
    { name: "model-a", size: 4_000_000_000, parameterSize: "7B", capabilities: ["completion"] },
    { name: "model-b", size: 4_000_000_000, parameterSize: "7B", capabilities: ["completion"] },
  ];
  const route = routeModel({
    category: "code-generation",
    models: comparableModels,
    freeMemory: 16_000_000_000,
    qualityScores: { "model-b": 8 },
  });
  assert.equal(route?.model, "model-b");
  assert.match(route?.reason ?? "", /owner-rated benchmark adjustment/);
});
