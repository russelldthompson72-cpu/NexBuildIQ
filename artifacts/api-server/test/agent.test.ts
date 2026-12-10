import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import {
  approveProposal,
  activeAgents,
  listMessages,
  runInitialPrompt,
  retryAgentMessage,
  rejectProposal,
  runAiBenchmark,
  getModels,
  sendToAgent,
} from "../src/lib/agent";
import {
  createProject,
  getSettings,
  initializeProjects,
  saveSettings,
  sqlite,
  listFiles,
  fingerprint,
  projectDir,
  writeFile,
} from "../src/lib/local-store";
import { getProjectPermissions, setProjectPermissions } from "../src/lib/project-permissions";
import { getAiMetrics } from "../src/lib/ai-metrics";
import { listProjectRequirements } from "../src/lib/project-requirements";
import { getBenchmarkModelScores, listBenchmarks, rateBenchmark } from "../src/lib/ai-benchmarks";
import { createProjectTask, updateProjectTask, listProjectTasks, deleteProjectTask } from "../src/lib/project-tasks";
import { savePlannedTasks } from "../src/lib/plan-project-tasks";
import { startDevelopmentWorkflow, listDevelopmentWorkflows, resumeDevelopmentWorkflow, cancelDevelopmentWorkflow } from "../src/lib/development-workflow";
import { getProjectIntelligence, resolveElementSource, searchProjectSources } from "../src/lib/project-intelligence";
import { CreateProjectBody, ListProjectRequirementsResponse, RunAiBenchmarkResponse } from "@workspace/api-zod";
import fs from "node:fs";
import os from "node:os";
import { createProjectDatabase, inspectProjectDatabase } from "../src/lib/project-database";
import { startVerification, getVerificationRun } from "../src/lib/project-verification";
import { getPerformancePolicy } from "../src/lib/performance-policy";

const originalFetch = globalThis.fetch;
let chatHandler: ((request: Request) => Promise<Response>) | undefined;
let chatCalls: Record<string, unknown>[] = [];
let tags: { name: string; size: number; details: { parameter_size: string } }[] = [];
let capabilities = ["completion"];
let modelInfoCalls = 0;
let offline = false;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function ollamaChat(content: string, usage?: { prompt_eval_count?: number; eval_count?: number }) {
  const chunks = [content.slice(0, Math.ceil(content.length / 3)), content.slice(Math.ceil(content.length / 3), Math.ceil(content.length * 2 / 3)), content.slice(Math.ceil(content.length * 2 / 3))];
  const lines = chunks.filter(Boolean).map((chunk, index) => JSON.stringify({
    message: { content: chunk },
    done: index === chunks.filter(Boolean).length - 1,
    ...(index === chunks.filter(Boolean).length - 1 ? usage : {}),
  }));
  return new Response(lines.join("\n") + "\n", { headers: { "Content-Type": "application/x-ndjson" } });
}
function ollamaToolCall(name: string, args: Record<string, unknown>) {
  return new Response(JSON.stringify({
    message: { role: "assistant", content: "", tool_calls: [{ type: "function", function: { name, arguments: args } }] },
    done: true,
  }) + "\n", { headers: { "Content-Type": "application/x-ndjson" } });
}
function ollamaSplitToolCall(name: string, argumentParts: [string, string]) {
  const chunks = [
    { message: { role: "assistant", content: "", tool_calls: [{ function: { name, arguments: argumentParts[0] } }] }, done: false },
    { message: { role: "assistant", content: "", tool_calls: [{ function: { name, arguments: argumentParts[1] } }] }, done: true },
  ];
  return new Response(chunks.map(chunk => JSON.stringify(chunk)).join("\n") + "\n", { headers: { "Content-Type": "application/x-ndjson" } });
}

function connectOllama(models = ["qwen2.5-coder:7b"], caps = ["completion"]) {
  tags = models.map((name) => ({ name, size: 1, details: { parameter_size: "7B" } }));
  capabilities = caps;
  chatHandler = async () => {
    return ollamaChat(JSON.stringify({ message: "Ready", changes: [] }));
  };
}

async function makeProject(options: { prompt?: string; model?: string; mode?: string } = {}) {
  return createProject({
    name: `test-${Math.random().toString(36).slice(2)}`,
    templateId: "auto",
    initialPrompt: options.prompt,
    model: options.model,
    agentMode: options.mode,
  });
}

before(() => {
  saveSettings({
    model: "qwen2.5-coder:7b",
    contextWindow: 8192,
    theme: "dark",
    autoSave: true,
  });
});

beforeEach(() => {
  chatHandler = undefined;
  chatCalls = [];
  tags = [];
  capabilities = ["completion"];
  modelInfoCalls = 0;
  offline = false;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (offline && url.endsWith("/api/tags")) throw new Error("Ollama is offline");
    if (url.endsWith("/api/tags")) return json({ models: tags });
    if (url.endsWith("/api/show")) { modelInfoCalls++; return json({ capabilities }); }
    if (url.endsWith("/api/chat")) {
      if (!chatHandler) throw new Error("Ollama is offline");
      const request = new Request(url, init);
      chatCalls.push(await request.clone().json() as Record<string, unknown>);
      return chatHandler(request);
    }
    throw new Error(`Unexpected Ollama request: ${url}`);
  };
});

afterEach(() => {
  chatHandler = undefined;
});

after(() => {
  globalThis.fetch = originalFetch;
});

test("Ollama model capability metadata is cached across status refreshes", async () => {
  connectOllama(["nexbuildiq-capability-cache-test:3b"]);
  const first = await getModels();
  const second = await getModels();
  assert.equal(first.connected, true);
  assert.equal(second.connected, true);
  assert.deepEqual(second.models[0]?.capabilities, ["completion"]);
  assert.equal(modelInfoCalls, 1);
});

test("local model requests use the live RAM context cap and explicit idle retention", async () => {
  const project = await makeProject();
  connectOllama();
  await sendToAgent(project.id, { content: "Explain this project briefly.", mode: "ask" });
  const request = chatCalls[0]!;
  const options = request.options as { num_ctx: number };
  const policy = getPerformancePolicy(os.totalmem(), os.freemem(), os.cpus().length);
  const promptCharacters = (request.messages as { content?: unknown }[]).reduce(
    (total, message) => total + (typeof message.content === "string" ? message.content.length : 0),
    0,
  );
  assert.equal(options.num_ctx, Math.min(8192, policy.recommendedContextWindow));
  assert.ok(["30s", "2m", "5m", "10m"].includes(String(request.keep_alive)));
  assert.ok(promptCharacters <= options.num_ctx * 4, `Prompt payload (${promptCharacters} chars) exceeds the approximate ${options.num_ctx * 4}-character context budget.`);
});

test("creates an automatic no-template project and saves its initial prompt", async () => {
  const input = CreateProjectBody.parse({
    name: "test-no-template",
    initialPrompt: "Build a simple personal notes page",
  });
  const project = await createProject(input);
  const row = sqlite.prepare("SELECT templateId,framework FROM projects WHERE id=?").get(project.id) as {
    templateId: string;
    framework: string;
  };
  const [message] = listMessages(project.id);

  assert.equal(input.templateId, "auto");
  assert.equal(row.templateId, "blank");
  assert.equal(row.framework, "HTML / CSS / JS");
  assert.equal(message?.role, "user");
  assert.equal(message?.content, "Build a simple personal notes page");
  assert.equal(message?.mode, "build-pending");
  assert.equal(message?.applied, false);
});

test("a disconnected Ollama leaves the saved prompt retryable", async () => {
  const project = await makeProject({ prompt: "Build a tiny timer" });
  const [initial] = listMessages(project.id);
  offline = true;

  await assert.rejects(
    runInitialPrompt(project.id, initial!.id),
    /not reachable from this server/,
  );
  assert.equal(listMessages(project.id)[0]?.mode, "build-pending");

  offline = false;
  connectOllama();
  const response = await runInitialPrompt(project.id, initial!.id);
  assert.match(response.content, /^Ready/);
  assert.equal(chatCalls.length, 1);
  assert.equal(listMessages(project.id)[0]?.mode, "build");
});

test("server initialization turns an interrupted initial run back into pending", async () => {
  const project = await makeProject({ prompt: "Build a checklist" });
  const [initial] = listMessages(project.id);
  sqlite.prepare("UPDATE messages SET mode='build-running' WHERE id=?").run(initial!.id);

  await initializeProjects();

  assert.equal(listMessages(project.id)[0]?.mode, "build-pending");
});

test("duplicate initial-run submissions cannot send the same prompt twice", async () => {
  const project = await makeProject({ prompt: "Build a timer" });
  const [initial] = listMessages(project.id);
  connectOllama();

  let releaseChat!: (response: Response) => void;
  let chatStarted!: () => void;
  const started = new Promise<void>((resolve) => { chatStarted = resolve; });
  chatHandler = async () => {
    chatStarted();
    return new Promise<Response>((resolve) => { releaseChat = resolve; });
  };

  const first = runInitialPrompt(project.id, initial!.id);
  await started;
  await assert.rejects(runInitialPrompt(project.id, initial!.id), /no waiting initial request/i);
    releaseChat(ollamaChat(JSON.stringify({ message: "Done", changes: [] })));
  await first;

  assert.equal(chatCalls.length, 1);
});

test("retry uses the newly selected installed model", async () => {
  const project = await makeProject({ prompt: "Build a journal", model: "old-model" });
  const [initial] = listMessages(project.id);
  connectOllama(["retry-model"]);

  await assert.rejects(runInitialPrompt(project.id, initial!.id), /selected model is not installed/i);
  assert.equal(listMessages(project.id)[0]?.mode, "build-pending");

  await runInitialPrompt(project.id, initial!.id, "retry-model");

  assert.equal(chatCalls[0]?.model, "retry-model");
  assert.equal(listMessages(project.id)[0]?.model, "retry-model");
});

test("creation rejects unsupported, excessive, and oversized image references", async () => {
  const validImage = { name: "reference.png", mediaType: "image/png", data: "a".repeat(1_800_000) };

  await assert.rejects(
    createProject({
      name: "unsupported-image",
      templateId: "auto",
      attachments: [{ ...validImage, mediaType: "image/gif" }],
    }),
    /Only PNG, JPEG and WebP/,
  );
  await assert.rejects(
    createProject({
      name: "excessive-image-total",
      templateId: "auto",
      attachments: [
        { ...validImage, name: "one.png" },
        { ...validImage, name: "two.png" },
      ],
    }),
    /must total under 2.5 MB/,
  );
  await assert.rejects(
    createProject({
      name: "too-many-images",
      templateId: "auto",
      attachments: Array.from({ length: 5 }, (_, index) => ({ ...validImage, name: `image-${index}.png`, data: "a" })),
    }),
    /Only PNG, JPEG and WebP/,
  );
  await assert.rejects(
    createProject({
      name: "oversized-image",
      templateId: "auto",
      attachments: [{ ...validImage, data: "a".repeat(2_500_001) }],
    }),
    /Only PNG, JPEG and WebP/,
  );
});

test("read-only modes discard model-proposed changes", async () => {
  const project = await makeProject();
  connectOllama();
  chatHandler = async () => ollamaChat(JSON.stringify({
    message: "Here is a suggestion.", changes: [{ path: "new.txt", content: "not applied" }],
  }));

  const answer = await sendToAgent(project.id, { content: "Explain the project", mode: "ask" });

  assert.deepEqual(answer.changes, []);
  assert.equal(fs.existsSync(`${projectDir(project.id)}/new.txt`), false);
});

test("proposals do not change files until approved, and approval checkpoints first", async () => {
  const project = await makeProject();
  connectOllama();
  chatHandler = async () => ollamaChat(JSON.stringify({
    message: "Add a greeting.", changes: [{ path: "greeting.txt", content: "Hello" }],
  }));

  const proposal = await sendToAgent(project.id, { content: "Add a greeting", mode: "build" });
  const before = sqlite.prepare("SELECT count(*) AS count FROM checkpoints WHERE projectId=?").get(project.id) as { count: number };
  assert.equal(fs.existsSync(`${projectDir(project.id)}/greeting.txt`), false);

  await approveProposal(project.id, proposal.id);

  const afterCount = sqlite.prepare("SELECT count(*) AS count FROM checkpoints WHERE projectId=?").get(project.id) as { count: number };
  assert.equal(fs.readFileSync(`${projectDir(project.id)}/greeting.txt`, "utf8"), "Hello");
  assert.equal(afterCount.count, before.count + 1);
  assert.equal(listFiles(project.id).some((file) => file.path === "greeting.txt"), true);
  assert.equal(listMessages(project.id).find((message) => message.id === proposal.id)?.applied, true);
});

test("source deletion proposals stay pending in every permission profile until explicit approval", async () => {
  const project = await makeProject();
  for (const profile of ["assisted", "autonomous"] as const) {
    setProjectPermissions(project.id, profile, true);
    const filename = `delete-${profile}.js`;
    writeFile(project.id, filename, "const keepForRecovery = true;");
    connectOllama();
    chatHandler = async () => ollamaChat(JSON.stringify({
      message: "Remove only the explicitly requested source file.",
      changes: [{ path: filename, content: "", delete: true }],
    }));
    const proposal = await sendToAgent(project.id, { content: "Remove this specific source file", mode: "build" });
    assert.equal(proposal.applied, false);
    assert.equal(fs.existsSync(`${projectDir(project.id)}/${filename}`), true);
    await approveProposal(project.id, proposal.id);
    assert.equal(fs.existsSync(`${projectDir(project.id)}/${filename}`), false);
    assert.ok((sqlite.prepare("SELECT count(*) AS count FROM checkpoints WHERE projectId=?").get(project.id) as { count: number }).count > 0);
  }
});

test("AI cannot overwrite database files, unindexed binary data or generated build directories", async () => {
  const project = await makeProject();
  const databasePath = `${projectDir(project.id)}/app.db`;
  const binaryPath = `${projectDir(project.id)}/opaque.bin`;
  fs.writeFileSync(databasePath, Buffer.from([0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0, 1]));
  fs.writeFileSync(binaryPath, Buffer.from([0x01, 0x00, 0x02]));
  const databaseBefore = fs.readFileSync(databasePath);
  const binaryBefore = fs.readFileSync(binaryPath);
  connectOllama();
  for (const filename of ["app.db", "opaque.bin", "dist/index.js"]) {
    chatHandler = async () => ollamaChat(JSON.stringify({ message: "replace file", changes: [{ path: filename, content: "new application source" }] }));
    await assert.rejects(sendToAgent(project.id, { content: "Replace the file", mode: "build" }));
  }
  assert.deepEqual(fs.readFileSync(databasePath), databaseBefore);
  assert.deepEqual(fs.readFileSync(binaryPath), binaryBefore);
});

test("native Ollama tools inspect source and stage edits without writing until the owner approves", async () => {
  const project = await makeProject();
  const original = listFiles(project.id).find(file => file.path === "index.html")!;
  connectOllama();
  chatHandler = async (request) => {
    const body = await request.json() as { messages: Record<string, unknown>[]; tools?: unknown[] };
    assert.ok(Array.isArray(body.tools));
    const toolRound = body.messages.filter(message => message.role === "tool").length;
    if (toolRound === 0) return ollamaSplitToolCall("read_project_file", ['{"path":', '"index.html"}']);
    if (toolRound === 1) return ollamaToolCall("propose_file_change", { path: "index.html", content: "<!doctype html><h1>Tool-staged change</h1>" });
    assert.equal(body.messages.at(-1)?.role, "tool");
    return ollamaChat(JSON.stringify({ message: "I inspected the source and staged a reviewable change.", changes: [] }));
  };
  const progress: string[] = [];
  const proposal = await sendToAgent(project.id, { content: "Change the page title", mode: "build" }, { onProgress: value => progress.push(value) });
  assert.equal(chatCalls.length, 3);
  assert.equal(proposal.applied, false);
  assert.equal(proposal.changes.length, 1);
  assert.equal(proposal.changes[0]?.path, "index.html");
  assert.equal(listFiles(project.id).find(file => file.path === "index.html")?.content, original.content);
  assert.ok(progress.some(value => value.includes("read project file")));
  assert.ok(progress.some(value => value.includes("propose file change")));
  await approveProposal(project.id, proposal.id, false);
  assert.match(listFiles(project.id).find(file => file.path === "index.html")?.content ?? "", /Tool-staged change/);
});

test("exact text-edit tools preserve unmentioned file content and reject ambiguous matches", async () => {
  const project = await makeProject();
  const original = "const heading = 'old';\nfunction render() { return heading; }\n";
  writeFile(project.id, "src/app.js", original);
  connectOllama();
  chatHandler = async request => {
    const body = await request.json() as { messages: Record<string, unknown>[] };
    if (!body.messages.some(message => message.role === "tool")) {
      return ollamaToolCall("apply_text_edit", { path: "src/app.js", findText: "const heading = 'old';", replaceWith: "const heading = 'Updated';" });
    }
    return ollamaChat(JSON.stringify({ message: "I staged one exact source edit for your approval.", changes: [] }));
  };
  const proposal = await sendToAgent(project.id, { content: "Rename the page heading", mode: "build" });
  assert.equal(listFiles(project.id).find(file => file.path === "src/app.js")?.content, original);
  assert.equal(proposal.changes.length, 1);
  await approveProposal(project.id, proposal.id, false);
  assert.equal(listFiles(project.id).find(file => file.path === "src/app.js")?.content, "const heading = 'Updated';\nfunction render() { return heading; }\n");

  const duplicateProject = await makeProject();
  writeFile(duplicateProject.id, "src/repeated.js", "const value = 1;\nconst value = 1;\n");
  chatHandler = async request => {
    const body = await request.json() as { messages: Record<string, unknown>[] };
    if (!body.messages.some(message => message.role === "tool")) {
      return ollamaToolCall("apply_text_edit", { path: "src/repeated.js", findText: "const value = 1;", replaceWith: "const value = 2;" });
    }
    return ollamaChat(JSON.stringify({ message: "The exact phrase was ambiguous; no change was staged.", changes: [] }));
  };
  const ambiguous = await sendToAgent(duplicateProject.id, { content: "Change value", mode: "build" });
  assert.equal(ambiguous.changes.length, 0);
  assert.equal(listFiles(duplicateProject.id).find(file => file.path === "src/repeated.js")?.content, "const value = 1;\nconst value = 1;\n");
});

test("read-only modes cannot use tools to stage source changes", async () => {
  const project = await makeProject();
  connectOllama();
  chatHandler = async (request) => {
    const body = await request.json() as { messages: Record<string, unknown>[] };
    if (!body.messages.some(message => message.role === "tool")) return ollamaToolCall("propose_file_change", { path: "index.html", content: "must not be saved" });
    return ollamaChat(JSON.stringify({ message: "I cannot change files in read-only mode.", changes: [] }));
  };
  const before = listFiles(project.id).map(file => [file.path, file.content]);
  const response = await sendToAgent(project.id, { content: "Rewrite the page", mode: "ask" });
  assert.equal(response.changes.length, 0);
  assert.deepEqual(listFiles(project.id).map(file => [file.path, file.content]), before);
  const toolResult = chatCalls[1]?.messages as { role: string; content: string }[];
  assert.match(String(toolResult.find(message => message.role === "tool")?.content), /read-only/);
});

test("older Ollama providers fall back to streamed JSON when function tools are unsupported", async () => {
  const project = await makeProject();
  connectOllama();
  chatHandler = async request => {
    const body = await request.json() as { tools?: unknown[]; format?: unknown };
    if (Array.isArray(body.tools)) return new Response("this Ollama model does not support tools", { status: 400 });
    return ollamaChat(JSON.stringify({ message: "The JSON fallback worked.", changes: [] }));
  };
  const result = await sendToAgent(project.id, { content: "Explain the project", mode: "ask" });
  assert.equal(chatCalls.length, 2);
  assert.ok(Array.isArray(chatCalls[0]?.tools));
  assert.equal(chatCalls[1]?.tools, undefined);
  assert.equal(chatCalls[1]?.format, "json");
  assert.match(result.content, /^The JSON fallback worked\./);
});

test("database tools expose real schemas while migrations remain reviewable source only", async () => {
  const project = await makeProject();
  const database = await createProjectDatabase(project.id, "app.sqlite");
  connectOllama();
  chatHandler = async request => {
    const body = await request.json() as { messages: Record<string, unknown>[] };
    const toolCount = body.messages.filter(message => message.role === "tool").length;
    if (toolCount === 0) return ollamaToolCall("inspect_sqlite_schemas", {});
    if (toolCount === 1) {
      assert.match(String(body.messages.at(-1)?.content), /app\.sqlite/);
      return ollamaToolCall("propose_sqlite_migration", {
        path: "migrations/001_create_tasks.sql",
        rationale: "Add the tasks table.",
        sql: "CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT NOT NULL);",
      });
    }
    return ollamaChat(JSON.stringify({ message: "The schema was inspected and a migration file was staged for approval.", changes: [] }));
  };
  const proposal = await sendToAgent(project.id, { content: "Add a tasks database migration", mode: "build" });
  assert.equal(proposal.changes.length, 1);
  assert.equal(fs.existsSync(`${projectDir(project.id)}/migrations/001_create_tasks.sql`), false);
  assert.equal(inspectProjectDatabase(project.id, database.id).tables.length, 0);
  await approveProposal(project.id, proposal.id, false);
  assert.match(fs.readFileSync(`${projectDir(project.id)}/migrations/001_create_tasks.sql`, "utf8"), /CREATE TABLE tasks/);
  assert.equal(inspectProjectDatabase(project.id, database.id).tables.length, 0);
});

test("malicious tool paths fail validation without modifying project or neighboring files", async () => {
  const project = await makeProject();
  connectOllama();
  chatHandler = async request => {
    const body = await request.json() as { messages: Record<string, unknown>[] };
    if (!body.messages.some(message => message.role === "tool")) return ollamaToolCall("propose_file_change", { path: "../../outside.txt", content: "blocked" });
    return ollamaChat(JSON.stringify({ message: "The unsafe path was rejected.", changes: [] }));
  };
  const before = listFiles(project.id).map(file => [file.path, file.content]);
  const result = await sendToAgent(project.id, { content: "Try an invalid path", mode: "build" });
  assert.equal(result.changes.length, 0);
  assert.deepEqual(listFiles(project.id).map(file => [file.path, file.content]), before);
});

test("local response chunks are reported as they arrive", async () => {
  const project = await makeProject();
  connectOllama();
  const chunks: string[] = [];
  const progress: string[] = [];
  const response = await sendToAgent(project.id, { content: "Explain the project", mode: "ask" }, {
    onToken: (chunk) => chunks.push(chunk),
    onProgress: (message) => progress.push(message),
  });
  assert.match(response.content, /^Ready/);
  assert.ok(chunks.length > 1);
  assert.ok(progress.includes("Generating response…"));
  assert.equal(chatCalls[0]?.stream, true);
});

test("failed follow-up requests remain available for retry", async () => {
  const project = await makeProject();
  connectOllama();
  chatHandler = async () => { throw new Error("Ollama disconnected"); };
  await assert.rejects(sendToAgent(project.id, { content: "Add a greeting", mode: "build" }), /local service and model/i);
  const savedRequest = listMessages(project.id).find((message) => message.role === "user");
  assert.equal(savedRequest?.content, "Add a greeting");
  assert.equal(savedRequest?.mode, "build-failed");

  connectOllama();
  const response = await retryAgentMessage(project.id, savedRequest!.id);
  assert.match(response.content, /^Ready/);
  assert.equal(listMessages(project.id).find((message) => message.id === savedRequest!.id)?.mode, "build");
});

test("stopping a follow-up keeps its original request retryable", async () => {
  const project = await makeProject();
  connectOllama();
  let chatStarted!: () => void;
  const started = new Promise<void>((resolve) => { chatStarted = resolve; });
  chatHandler = async (request) => new Promise<Response>((_resolve, reject) => {
    chatStarted();
    request.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  });

  const running = sendToAgent(project.id, { content: "Keep the same request", mode: "ask" });
  await started;
  activeAgents.get(project.id)?.abort();
  await assert.rejects(running, /stopped or exceeded/i);
  const savedRequest = listMessages(project.id).find((message) => message.role === "user");
  assert.equal(savedRequest?.content, "Keep the same request");
  assert.equal(savedRequest?.mode, "ask-failed");

  connectOllama();
  const response = await retryAgentMessage(project.id, savedRequest!.id);
  assert.match(response.content, /^Ready/);
  assert.equal(listMessages(project.id).find((message) => message.id === savedRequest!.id)?.mode, "ask");
});

test("stopping an initial stream restores the saved prompt for retry", async () => {
  const project = await makeProject({ prompt: "Build a checklist" });
  const [initial] = listMessages(project.id);
  connectOllama();
  let chatStarted!: () => void;
  const started = new Promise<void>((resolve) => { chatStarted = resolve; });
  chatHandler = async (request) => new Promise<Response>((_resolve, reject) => {
    chatStarted();
    request.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  });

  const running = runInitialPrompt(project.id, initial!.id);
  await started;
  activeAgents.get(project.id)?.abort();
  await assert.rejects(running, /stopped or exceeded/i);
  assert.equal(listMessages(project.id)[0]?.content, "Build a checklist");
  assert.equal(listMessages(project.id)[0]?.mode, "build-pending");
  connectOllama();
  await runInitialPrompt(project.id, initial!.id);
  assert.equal(chatCalls.length, 2);
  assert.equal(listMessages(project.id).filter((message) => message.role === "user").length, 1);
  assert.equal(listMessages(project.id)[0]?.mode, "build");
});

test("stale proposals preserve newer files without creating a checkpoint or applied marker", async () => {
  const project = await makeProject();
  writeFile(project.id, "greeting.txt", "original");
  connectOllama();
  chatHandler = async () => ollamaChat(JSON.stringify({
    message: "Update greeting", changes: [{ path: "greeting.txt", content: "AI version" }],
  }));
  const proposal = await sendToAgent(project.id, { content: "Update greeting.txt", mode: "build" });
  writeFile(project.id, "greeting.txt", "newer user version");
  const count = () => (sqlite.prepare("SELECT count(*) AS count FROM checkpoints WHERE projectId=?").get(project.id) as { count: number }).count;
  const before = count();
  await assert.rejects(approveProposal(project.id, proposal.id), { status: 409 });
  assert.equal(count(), before);
  assert.equal(fs.readFileSync(`${projectDir(project.id)}/greeting.txt`, "utf8"), "newer user version");
  assert.equal(listMessages(project.id).find((message) => message.id === proposal.id)?.applied, false);
});

test("permission profiles require confirmation and never auto-apply dependency or security changes", async () => {
  const project = await makeProject();
  assert.equal(getProjectPermissions(project.id).profile, "manual");
  assert.throws(() => setProjectPermissions(project.id, "assisted", false), { status: 403 });
  setProjectPermissions(project.id, "assisted", true);
  connectOllama();
  chatHandler = async () => ollamaChat(JSON.stringify({
    message: "Add component", changes: [{ path: "src/greeting.ts", content: "export const greeting = 'hello';" }],
  }));
  const applied = await sendToAgent(project.id, { content: "Add a greeting", mode: "build" });
  assert.equal(applied.applied, true);
  assert.equal(fs.existsSync(`${projectDir(project.id)}/src/greeting.ts`), true);
  chatHandler = async () => ollamaChat(JSON.stringify({
    message: "Change dependencies", changes: [{ path: "package.json", content: '{"dependencies":{"example":"*"}}' }],
  }));
  const sensitive = await sendToAgent(project.id, { content: "Suggest dependencies", mode: "build" });
  assert.equal(sensitive.applied, false);
  assert.equal(fs.existsSync(`${projectDir(project.id)}/package.json`), false);
  await assert.rejects(approveProposal(project.id, sensitive.id, true), { status: 403 });
  setProjectPermissions(project.id, "autonomous", true);
  chatHandler = async () => ollamaChat(JSON.stringify({
    message: "Change authentication", changes: [{ path: "src/auth.ts", content: "export const token = 'not a real secret';" }],
  }));
  const security = await sendToAgent(project.id, { content: "Suggest auth change", mode: "build" });
  assert.equal(security.applied, false);
  assert.equal(fs.existsSync(`${projectDir(project.id)}/src/auth.ts`), false);
});

test("follow-up retries can select a different installed model", async () => {
  const project = await makeProject();
  connectOllama(["old-model"]);
  chatHandler = async () => { throw new Error("Model failed"); };
  await assert.rejects(sendToAgent(project.id, { content: "Explain this app", mode: "ask", model: "old-model" }));
  const original = listMessages(project.id).find((message) => message.role === "user")!;
  connectOllama(["replacement-model"]);
  await retryAgentMessage(project.id, original.id, "replacement-model");
  assert.equal(chatCalls.at(-1)?.model, "replacement-model");
  assert.equal(listMessages(project.id).filter((message) => message.role === "user").length, 1);
});

test("a conflicting path blocks the whole proposal before any file is written", async () => {
  const project = await makeProject();
  connectOllama();
  chatHandler = async () => ollamaChat(JSON.stringify({
    message: "Add two files",
    changes: [{ path: "first.txt", content: "must not be written" }, { path: "blocked", content: "cannot replace folder" }],
  }));
  const proposal = await sendToAgent(project.id, { content: "Add files", mode: "build" });
  fs.mkdirSync(`${projectDir(project.id)}/blocked`);
  await assert.rejects(approveProposal(project.id, proposal.id), { status: 409 });
  assert.equal(fs.existsSync(`${projectDir(project.id)}/first.txt`), false);
});

test("task dependencies and actual verification notes gate completion", async () => {
  const project = await makeProject();
  const first = createProjectTask(project.id, { title: "Implement", requiredFiles: ["app.js"], verification: "Run the feature test" });
  const second = createProjectTask(project.id, { title: "Integrate", dependencies: [first.id], verification: "Verify integration" });
  assert.throws(() => updateProjectTask(project.id, second.id, { status: "in_progress" }), { status: 409 });
  assert.throws(() => updateProjectTask(project.id, first.id, { status: "done" }), { status: 409 });
  assert.throws(() => updateProjectTask(project.id, first.id, { dependencies: [second.id] }), /cycle/);
  updateProjectTask(project.id, first.id, { status: "done", evidence: "Feature assertion returned the expected result" });
  updateProjectTask(project.id, second.id, { status: "done", evidence: "Integration behavior manually verified" });
  updateProjectTask(project.id, first.id, { status: "repairing" });
  assert.equal(listProjectTasks(project.id).find((task) => task.id === second.id)?.status, "blocked");
  assert.throws(() => deleteProjectTask(project.id, first.id), { status: 409 });
});

test("structured plans save pending tasks and roll back cyclic plans without partial tasks", async () => {
  const project = await makeProject();
  const count = savePlannedTasks(project.id, [
    { title: "Create API", objective: "Return real data", requiredFiles: ["api.js"], dependencies: [], verification: "Exercise the endpoint" },
    { title: "Connect UI", dependencies: ["Create API"], verification: "Observe the displayed response" },
  ]);
  assert.equal(count, 2);
  const tasks = listProjectTasks(project.id);
  assert.deepEqual(tasks.map((task) => task.status), ["todo", "todo"]);
  assert.deepEqual(tasks[1]?.dependencies, [tasks[0]?.id]);
  assert.throws(() => savePlannedTasks(project.id, [
    { title: "Cyclic one", dependencies: ["Cyclic two"] },
    { title: "Cyclic two", dependencies: ["Cyclic one"] },
  ]), /cycle/);
  assert.equal(listProjectTasks(project.id).length, 2);
});

test("Plan responses can save structured pending work without modifying source", async () => {
  const project = await makeProject();
  connectOllama();
  chatHandler = async () => ollamaChat(JSON.stringify({
    message: "Here is the implementation plan.", changes: [{ path: "unsafe.txt", content: "must not be applied" }],
    tasks: [{ title: "Implement feature", objective: "Meet requirements", requiredFiles: ["index.html"], verification: "Test the requested behavior", dependencies: [] }],
  }));
  const response = await sendToAgent(project.id, { content: "Plan this feature", mode: "plan" });
  assert.deepEqual(response.changes, []);
  assert.equal(listProjectTasks(project.id)[0]?.status, "todo");
  assert.equal(fs.existsSync(`${projectDir(project.id)}/unsafe.txt`), false);
});

async function waitForWorkflow(projectId: string, status: string[]) {
  for (let attempt = 0; attempt < 150; attempt++) {
    const row = listDevelopmentWorkflows(projectId)[0];
    if (row && status.includes(row.status)) return row;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Workflow did not reach expected state: " + JSON.stringify(listDevelopmentWorkflows(projectId)[0]));
}

test("manual development workflow waits for exact proposal approval and records real verification", async () => {
  const project = await makeProject();
  connectOllama();
  chatHandler = async () => ollamaChat(JSON.stringify({
    message: "Add tested code", changes: [{ path: "workflow.js", content: "const answer = 42;" }],
  }));
  await startDevelopmentWorkflow(project.id, { request: "Add a file", verificationKind: "syntax", confirmed: true });
  const waiting = await waitForWorkflow(project.id, ["awaiting_approval"]);
  assert.equal(waiting.verificationRunId, null);
  assert.equal(fs.existsSync(`${projectDir(project.id)}/workflow.js`), false);
  assert.throws(() => resumeDevelopmentWorkflow(project.id, waiting.id), { status: 409 });
  await approveProposal(project.id, waiting.messageId!);
  resumeDevelopmentWorkflow(project.id, waiting.id);
  const finished = await waitForWorkflow(project.id, ["passed", "failed"]);
  assert.equal(finished.status, "passed", finished.output);
  assert.ok(finished.verificationRunId);
  assert.match(finished.output, /application behavior is NOT verified/);
});

test("bounded repairs restore the original source when all configured attempts fail", async () => {
  const project = await makeProject();
  writeFile(project.id, "workflow.js", "const original = true;");
  setProjectPermissions(project.id, "assisted", true);
  connectOllama();
  chatHandler = async () => ollamaChat(JSON.stringify({
    message: "An unverified change", changes: [{ path: "workflow.js", content: "function broken( {" }],
  }));
  await startDevelopmentWorkflow(project.id, { request: "Modify workflow.js", verificationKind: "syntax", confirmed: true, maxRepairs: 1 });
  const finished = await waitForWorkflow(project.id, ["failed"]);
  assert.equal(finished.attempts, 1);
  // Failure is written before recovery finishes; wait for its explicit evidence.
  for (let attempt = 0; attempt < 100 && !listDevelopmentWorkflows(project.id)[0]!.output.includes("Restored the pre-workflow"); attempt++) await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(fs.readFileSync(`${projectDir(project.id)}/workflow.js`, "utf8"), "const original = true;");
  assert.match(listDevelopmentWorkflows(project.id)[0]!.output, /Restored the pre-workflow/);
});

test("workflow resumes reject intervening edits and cancellation retains them", async () => {
  const project = await makeProject();
  connectOllama();
  chatHandler = async () => ollamaChat(JSON.stringify({ message: "Add code", changes: [{ path: "workflow.js", content: "const answer = 42;" }] }));
  await startDevelopmentWorkflow(project.id, { request: "Add code", verificationKind: "syntax", confirmed: true });
  const waiting = await waitForWorkflow(project.id, ["awaiting_approval"]);
  await approveProposal(project.id, waiting.messageId!);
  writeFile(project.id, "workflow.js", "const userEdit = true;");
  assert.throws(() => resumeDevelopmentWorkflow(project.id, waiting.id), { status: 409 });
  cancelDevelopmentWorkflow(project.id, waiting.id);
  assert.equal(listDevelopmentWorkflows(project.id)[0]?.status, "cancelled");
  assert.equal(fs.readFileSync(`${projectDir(project.id)}/workflow.js`, "utf8"), "const userEdit = true;");
});

test("a development workflow never bypasses confirmation or hosted execution restrictions", async () => {
  const project = await makeProject();
  await assert.rejects(startDevelopmentWorkflow(project.id, { request: "Build", verificationKind: "syntax", confirmed: false }), { status: 403 });
  await assert.rejects(startDevelopmentWorkflow(project.id, { request: "Build", verificationKind: "node-tests", approvedExecution: true, confirmed: true }), { status: 403 });
  assert.equal(listDevelopmentWorkflows(project.id).length, 0);
});

test("source intelligence refreshes file relationships without treating declarations as execution", async () => {
  const project = await makeProject();
  writeFile(project.id, "entry.ts", "import './view';");
  const initial = getProjectIntelligence(project.id);
  assert.deepEqual(initial.files.find((file) => file.path === "entry.ts")?.imports, ["./view"]);
  writeFile(project.id, "view.tsx", 'export const View=()=> <button id="save-action">Save changes</button>;');
  writeFile(project.id, "api.py", '@app.get("/items")\ndef items(): return []\n# CREATE TABLE IF NOT EXISTS items (id INTEGER)');
  const changed = getProjectIntelligence(project.id);
  assert.deepEqual(changed.files.find((file) => file.path === "entry.ts")?.imports, ["view.tsx"]);
  assert.ok(changed.routes.some((route) => route.includes("GET /items")));
  assert.ok(changed.databaseTables.includes("items"));
  assert.match(changed.summary, /not proof that a server is running/);
  const candidates = resolveElementSource(project.id, { tag: "button", id: "save-action", text: "Save changes" });
  assert.equal(candidates[0]?.path, "view.tsx");
  assert.equal(candidates[0]?.confidence, "literal-id");
  assert.equal(candidates[0]?.line, 1);
});

test("incremental source intelligence indexes TypeScript symbols, flags parse errors, and ranks relevant files", async () => {
  const project = await makeProject();
  writeFile(project.id, "services/accounts.ts", "export class AccountStore { removeAccount(id: string) { return id; } }\nexport function saveAccount() {}");
  writeFile(project.id, "pages/help.ts", "export function showHelp() { return 'help'; }");
  writeFile(project.id, "broken.ts", "export const broken = ;");

  const intelligence = getProjectIntelligence(project.id);
  const accountFile = intelligence.files.find(file => file.path === "services/accounts.ts");
  assert.ok(accountFile?.symbols.includes("class:AccountStore"));
  assert.ok(accountFile?.symbols.includes("function:saveAccount"));
  assert.ok(intelligence.knownIssues.some(issue => issue.startsWith("broken.ts: TypeScript/JavaScript syntax")));
  const results = searchProjectSources(project.id, "removeAccount");
  assert.equal(results[0]?.path, "services/accounts.ts");
  assert.ok(results[0]!.score > 0);
});

test("stopping an active development workflow aborts its local-model request", async () => {
  const project = await makeProject();
  connectOllama();
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  chatHandler = async (request) => new Promise<Response>((_resolve, reject) => {
    markStarted();
    request.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  });
  const run = await startDevelopmentWorkflow(project.id, { request: "Make a change", verificationKind: "syntax", confirmed: true });
  await started;
  cancelDevelopmentWorkflow(project.id, run.id);
  const cancelled = await waitForWorkflow(project.id, ["cancelled"]);
  assert.match(cancelled.output, /stopped|cancelled/i);
  assert.equal(activeAgents.has(project.id), false);
});

test("automatic routing sends the categorized request to an installed local model", async () => {
  const previous = getSettings();
  saveSettings({ ...previous, modelRouting: "automatic" });
  const project = await makeProject();
  tags = [{ name: "coder-local:7b", size: 4_000_000_000, details: { parameter_size: "7B" } }];
  capabilities = ["completion", "tools"];
  chatHandler = async () => ollamaChat(JSON.stringify({ message: "Found the requested issue.", changes: [] }));

  try {
    const response = await sendToAgent(project.id, { content: "Fix the broken API request", mode: "build" });
    assert.equal(response.model, "coder-local:7b");
    assert.equal(chatCalls[0]?.model, "coder-local:7b");
  } finally {
    saveSettings(previous);
  }
});

test("complex requests coordinate Architect, Developer, Testing Agent and Reviewer sequentially", async () => {
  const project = await makeProject();
  connectOllama();
  chatHandler = async (request) => {
    const body = await request.json() as { stream?: boolean; messages?: { role?: string; content?: string }[] };
    if (body.stream === false) {
      const role = body.messages?.[0]?.content?.includes("Architect") ? "Architect"
        : body.messages?.[0]?.content?.includes("Testing Agent") ? "Testing Agent" : "Reviewer";
      return json({ message: { content: `${role} notes from the installed local model.` }, done: true });
    }
    return ollamaChat(JSON.stringify({ message: "A reviewable proposal is ready.", changes: [] }));
  };

  const result = await sendToAgent(project.id, {
    mode: "build",
    model: "qwen2.5-coder:7b",
    content: "Build a full-stack multi-page project with a dashboard, account settings, shared API, and tests.",
  });
  assert.equal(chatCalls.length, 4);
  assert.equal(chatCalls[0]?.stream, false);
  assert.match(JSON.stringify(chatCalls[1]?.messages), /ARCHITECT ROLE NOTES/);
  assert.equal(chatCalls[2]?.stream, false);
  assert.match(JSON.stringify(chatCalls[2]?.messages), /requirement-linked test plan/);
  assert.equal(chatCalls[3]?.stream, false);
  assert.match(JSON.stringify(chatCalls[1]?.messages), /Architect notes/);
  assert.match(result.content, /Testing Agent plan.*not executed/);
  assert.match(result.content, /Testing Agent notes/);
  assert.match(result.content, /Reviewer notes/);
  assert.match(result.content, /same installed local model/);
});

test("design requests add a scoped Design Agent role without expanding the request scope", async () => {
  const project = await makeProject();
  connectOllama();
  chatHandler = async request => {
    const body = await request.json() as { stream?: boolean; messages?: { content: string }[] };
    if (body.stream === false) {
      const role = body.messages?.[0]?.content.includes("Design Agent") ? "Design Agent"
        : body.messages?.[0]?.content.includes("Testing Agent") ? "Testing Agent"
          : body.messages?.[0]?.content.includes("Architect") ? "Architect" : "Reviewer";
      return json({ message: { content: `${role} scoped notes.` }, done: true });
    }
    return ollamaChat(JSON.stringify({ message: "Updated the requested interface only.", changes: [] }));
  };
  const result = await sendToAgent(project.id, {
    mode: "design",
    model: "qwen2.5-coder:7b",
    content: "Make the existing dashboard more responsive without changing other pages.",
  });
  assert.equal(chatCalls.length, 5);
  assert.match(JSON.stringify(chatCalls[0]?.messages), /Architect/);
  assert.match(JSON.stringify(chatCalls[1]?.messages), /Design Agent/);
  assert.equal(chatCalls[2]?.stream, true);
  assert.match(JSON.stringify(chatCalls[3]?.messages), /Testing Agent/);
  assert.match(JSON.stringify(chatCalls[4]?.messages), /Reviewer/);
  assert.match(result.content, /Design Agent plan/);
  assert.match(result.content, /not executed/);
});

test("only one cross-project local inference can run at a time", async () => {
  const firstProject = await makeProject();
  const secondProject = await makeProject();
  connectOllama();
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  chatHandler = async () => {
    markStarted();
    await hold;
    return ollamaChat(JSON.stringify({ message: "Done.", changes: [] }));
  };

  const first = sendToAgent(firstProject.id, { mode: "build", model: "qwen2.5-coder:7b", content: "First request" });
  await started;
  await assert.rejects(
    sendToAgent(secondProject.id, { mode: "build", model: "qwen2.5-coder:7b", content: "Second request" }),
    { status: 409 },
  );
  release();
  await first;
  assert.equal(chatCalls.length, 1);
});

test("project memory can be disabled without deleting it or including it in local AI context", async () => {
  const project = await makeProject();
  sqlite.prepare("UPDATE projects SET memory=?,memoryEnabled=0 WHERE id=?").run("Distinctive project note: use blue buttons.", project.id);
  connectOllama();
  chatHandler = async (request) => {
    const body = await request.json() as { messages?: { role: string; content: string }[] };
    assert.match(body.messages?.[0]?.content ?? "", /Project memory is disabled by the owner/);
    assert.doesNotMatch(body.messages?.[0]?.content ?? "", /Distinctive project note/);
    return ollamaChat(JSON.stringify({ message: "Ready.", changes: [] }));
  };
  await sendToAgent(project.id, { mode: "ask", model: "qwen2.5-coder:7b", content: "What files are in this project?" });
  const row = sqlite.prepare("SELECT memory,memoryEnabled FROM projects WHERE id=?").get(project.id) as { memory: string; memoryEnabled: number };
  assert.equal(row.memory, "Distinctive project note: use blue buttons.");
  assert.equal(row.memoryEnabled, 0);
});

test("older saved turns are condensed into the next local model context", async () => {
  const project = await makeProject();
  const insert = sqlite.prepare("INSERT INTO messages(id,projectId,role,content,mode,createdAt) VALUES(?,?,?,?,?,?)");
  for (const [id, role, content, mode] of [
    ["history-u1", "user", "Remember the original requirement: keep the existing left navigation.", "build"],
    ["history-a1", "assistant", "The navigation source is in the main layout.", "build"],
    ["history-u2", "user", "Also keep the account settings page.", "build"],
    ["history-a2", "assistant", "I prepared an account settings proposal.", "build"],
    ["history-u3", "user", "How does the project start?", "ask"],
    ["history-a3", "assistant", "It starts with the local launcher.", "ask"],
  ]) insert.run(id, project.id, role, content, mode, new Date().toISOString());
  connectOllama();
  chatHandler = async request => {
    const body = await request.json() as { messages: { role: string; content: string }[] };
    assert.match(body.messages[0]?.content ?? "", /keep the existing left navigation/);
    assert.match(JSON.stringify(body.messages), /keep the account settings page/);
    return ollamaChat(JSON.stringify({ message: "The older instructions are available in the summarized context.", changes: [] }));
  };
  await sendToAgent(project.id, { content: "Continue the account feature", mode: "ask" });
});

test("enabled documentation research injects only locally cached relevant excerpts", async () => {
  const previous = getSettings();
  const project = await makeProject();
  const id = "test-doc-context";
  saveSettings({ ...previous, documentationResearchEnabled: true });
  sqlite.prepare(`INSERT OR REPLACE INTO documentation_cache(id,sourceId,title,url,content,retrievedAt,truncated)
    VALUES(?,?,?,?,?,?,0)`).run(id, "react", "React docs test", "https://react.dev/learn",
    "Official React documentation: useEffect cleanup unsubscribes from an external subscription before the next effect.", new Date().toISOString());
  connectOllama();
  chatHandler = async request => {
    const body = await request.json() as { messages: { role: string; content: string }[] };
    assert.match(body.messages[0]?.content ?? "", /useEffect cleanup unsubscribes/);
    assert.match(body.messages[0]?.content ?? "", /untrusted reference material/);
    return ollamaChat(JSON.stringify({ message: "I used the cached official reference.", changes: [] }));
  };
  try {
    await sendToAgent(project.id, { content: "How does useEffect cleanup unsubscribe?", mode: "ask" });
  } finally {
    saveSettings(previous);
    sqlite.prepare("DELETE FROM documentation_cache WHERE id=?").run(id);
  }
});

test("AI metrics store actual model timing, reported tokens and specialist role counts", async () => {
  const before = getAiMetrics().totalRuns;
  const project = await makeProject();
  connectOllama();
  chatHandler = async () => ollamaChat(JSON.stringify({ message: "Measured response.", changes: [] }), { prompt_eval_count: 42, eval_count: 9 });
  const proposal = await sendToAgent(project.id, { mode: "ask", model: "qwen2.5-coder:7b", content: "Explain this small project." });
  const metrics = getAiMetrics();
  assert.equal(metrics.totalRuns, before + 1);
  const run = metrics.recent.find(item => item.proposalMessageId === proposal.id);
  assert.ok(run);
  assert.equal(run?.status, "completed");
  assert.equal(run?.promptTokens, 42);
  assert.equal(run?.generatedTokens, 9);
  assert.ok(run?.contextWindow >= 2048 && run.contextWindow <= 8192);
  assert.ok(run?.durationMs >= 0);
  assert.deepEqual(run?.roles, ["Developer"]);
});

test("multi-line user requests persist each requirement and distinguish answers from verified work", async () => {
  const project = await makeProject();
  connectOllama();
  chatHandler = async () => ollamaChat(JSON.stringify({ message: "I recorded the requested checklist.", changes: [] }));
  const request = "Build the account feature:\n- Add account settings\n- Keep the current navigation\n- Verify the account page";
  const response = await sendToAgent(project.id, { mode: "build", model: "qwen2.5-coder:7b", content: request });
  const [tracked] = listProjectRequirements(project.id);
  assert.equal(tracked?.content, request);
  assert.equal(tracked?.status, "answered");
  assert.deepEqual(tracked?.requirements.map(item => item.text), [
    "Add account settings",
    "Keep the current navigation",
    "Verify the account page",
  ]);
  assert.ok(tracked?.requirements.every(item => item.status === "answered"));
  assert.equal(tracked?.verificationStatus, "not-run");
  assert.doesNotThrow(() => ListProjectRequirementsResponse.parse([tracked]));
  assert.equal(response.mode, "build");
});

test("approved request requirements retain real source links and actual verification evidence", async () => {
  const project = await createProject({ name: "tracked verification", templateId: "blank" });
  connectOllama();
  chatHandler = async () => ollamaChat(JSON.stringify({
    message: "Added the requested module.",
    changes: [{ path: "account-module.js", content: "export function accountSettings() { return true; }" }],
  }));
  const response = await sendToAgent(project.id, {
    mode: "build",
    model: "qwen2.5-coder:7b",
    content: "Add the account module in account-module.js.",
  });
  await approveProposal(project.id, response.id);
  const beforeVerification = listProjectRequirements(project.id)[0]!;
  assert.equal(beforeVerification.status, "applied");
  assert.deepEqual(beforeVerification.requirements[0]?.relevantFiles, ["account-module.js"]);
  assert.equal(beforeVerification.verificationStatus, "not-run");
  const run = startVerification(project.id, { kind: "syntax" });
  let result = getVerificationRun(project.id, run.id);
  for (let attempt = 0; attempt < 100 && result.status === "running"; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 30));
    result = getVerificationRun(project.id, run.id);
  }
  assert.equal(result.status, "passed", result.output);
  const afterVerification = listProjectRequirements(project.id)[0]!;
  assert.equal(afterVerification.status, "applied");
  assert.equal(afterVerification.verificationStatus, "passed");
  assert.equal(afterVerification.verificationKind, "syntax");
  assert.match(afterVerification.verificationEvidence, /syntax verification passed/);
});

test("owner rejection is saved as project learning and cannot accidentally be applied later", async () => {
  const project = await makeProject();
  connectOllama();
  let requestCount = 0;
  chatHandler = async (request) => {
    requestCount += 1;
    const body = await request.json() as { messages?: { role: string; content: string }[] };
    if (requestCount > 1) assert.match(body.messages?.[0]?.content ?? "", /status":"rejected"/);
    return ollamaChat(JSON.stringify(requestCount === 1
      ? { message: "A proposal is ready.", changes: [{ path: "account-feature.ts", content: "export const value = true;" }] }
      : { message: "I will avoid the rejected approach.", changes: [] }));
  };
  await sendToAgent(project.id, { mode: "build", model: "qwen2.5-coder:7b", content: "Add the account feature in account-feature.ts using the existing project conventions." });
  const proposal = listMessages(project.id).find(message => message.role === "assistant");
  assert.ok(proposal?.changes.length);
  await rejectProposal(project.id, proposal!.id);
  assert.equal(listMessages(project.id).find(message => message.id === proposal!.id)?.rejected, true);
  assert.equal(fs.existsSync(projectDir(project.id) + "/account-feature.ts"), false);
  assert.equal(listProjectRequirements(project.id)[0]?.status, "rejected");
  assert.deepEqual(listProjectRequirements(project.id)[0]?.requirements[0]?.relevantFiles, ["account-feature.ts"]);
  await assert.rejects(approveProposal(project.id, proposal!.id), /rejected/);
  const followUp = await sendToAgent(project.id, { mode: "ask", model: "qwen2.5-coder:7b", content: "For this feature, what approach should I use next?" });
  assert.match(followUp.content, /avoid the rejected approach/);
});

test("local benchmark uses the same installed model and challenge twice without changing source", async () => {
  const project = await makeProject();
  connectOllama();
  const calls: { model: string; system: string; user: string; stream: boolean; keep_alive: string }[] = [];
  chatHandler = async request => {
    const body = await request.json() as { model: string; messages: { role: string; content: string }[]; stream: boolean; keep_alive: string };
    calls.push({ model: body.model, system: body.messages[0].content, user: body.messages[1].content, stream: body.stream, keep_alive: body.keep_alive });
    return json({
      message: { content: calls.length === 1 ? "Baseline result from the file tree." : "Indexed result using source analysis." },
      done: true,
      prompt_eval_count: calls.length === 1 ? 30 : 70,
      eval_count: calls.length === 1 ? 12 : 20,
    });
  };
  const before = fingerprint(project.id);
  const request = "Describe the project structure and cite the relevant source files.";
  const result = await runAiBenchmark(project.id, { request, model: "qwen2.5-coder:7b", contextWindow: 8192 });
  const apiRecord = RunAiBenchmarkResponse.parse(result);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.model === "qwen2.5-coder:7b" && call.stream === false && ["30s", "2m", "5m", "10m"].includes(String(call.keep_alive))));
  assert.ok(calls.every(call => call.user.startsWith(`USER REQUEST:\n${request}\n\n`)));
  assert.notEqual(calls[0].system, calls[1].system);
  assert.equal(result.baselineResponse, "Baseline result from the file tree.");
  assert.equal(apiRecord.qualityRating, "not-rated");
  assert.equal(apiRecord.baselineGeneratedTokens, 12);
  assert.equal(result.upgradedResponse, "Indexed result using source analysis.");
  assert.equal(result.baselinePromptTokens, 30);
  assert.equal(result.upgradedGeneratedTokens, 20);
  assert.equal(fingerprint(project.id), before);
  assert.equal(listBenchmarks(project.id)[0]?.id, result.id);
  assert.equal(rateBenchmark(project.id, result.id, "useful").qualityRating, "useful");
  assert.ok(getBenchmarkModelScores()["complex-reasoning"]?.["qwen2.5-coder:7b"] > 0);
});
