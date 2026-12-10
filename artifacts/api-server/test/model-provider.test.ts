import assert from "node:assert/strict";
import { test } from "node:test";
import { createOllamaProvider } from "../src/lib/model-provider";

async function withFetch<T>(handler: typeof fetch, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try { return await run(); }
  finally { globalThis.fetch = original; }
}

function streamResponse(lines: unknown[]) {
  const body = new TextEncoder().encode(lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (let index = 0; index < body.length; index += 11) controller.enqueue(body.slice(index, index + 11));
      controller.close();
    },
  }), {
    headers: { "Content-Type": "application/x-ndjson" },
  });
}

test("provider adapter normalizes installed models and optional model capabilities", async () => {
  const provider = createOllamaProvider();
  await withFetch(async (input) => {
    const url = String(input);
    if (url.endsWith("/api/tags")) {
      return Response.json({ models: [{ name: "coder:7b", size: 1000, details: { parameter_size: "7B", family: "qwen", quantization_level: "Q4" } }] });
    }
    return Response.json({ capabilities: ["completion", "tools"] });
  }, async () => {
    assert.deepEqual(await provider.listModels(), [{
      name: "coder:7b", size: 1000, parameterSize: "7B", family: "qwen", quantization: "Q4",
    }]);
    assert.deepEqual(await provider.getCapabilities("coder:7b"), ["completion", "tools"]);
  });
});

test("provider adapter returns normalized complete responses and usage", async () => {
  const provider = createOllamaProvider();
  await withFetch(async () => Response.json({
    message: { content: "done", tool_calls: [{ function: { name: "search_project", arguments: { query: "source" } } }] },
    prompt_eval_count: 12,
    eval_count: 5,
  }), async () => {
    const result = await provider.complete({
      model: "coder:7b",
      messages: [{ role: "user", content: "inspect" }],
      options: { contextWindow: 4096, temperature: 0.2 },
    });
    assert.equal(result.content, "done");
    assert.equal(result.promptTokens, 12);
    assert.equal(result.generatedTokens, 5);
    assert.equal(result.toolCalls[0]?.function?.name, "search_project");
  });
});

test("provider adapter streams normalized chunks, tool calls, completion and token usage", async () => {
  const provider = createOllamaProvider();
  await withFetch(async () => streamResponse([
    { message: { content: "answer " } },
    { message: { tool_calls: [{ index: 0, function: { name: "read_project_file", arguments: "{\"path\":" } }] } },
    { message: { tool_calls: [{ index: 0, function: { arguments: "\"README.md\"}" } }] }, prompt_eval_count: 10 },
    { message: { content: "complete" }, done: true, eval_count: 4 },
  ]), async () => {
    const chunks = [];
    for await (const chunk of provider.stream({
      model: "coder:7b",
      messages: [{ role: "user", content: "inspect" }],
      tools: [{ name: "read_project_file", description: "read", parameters: { type: "object" } }],
      options: { contextWindow: 4096, temperature: 0.2 },
    })) chunks.push(chunk);
    assert.equal(chunks[0]?.content, "answer ");
    assert.equal(chunks[1]?.toolCalls?.[0]?.index, 0);
    assert.deepEqual(chunks[2]?.toolCalls?.[0]?.function?.arguments, "\"README.md\"}");
    assert.equal(chunks[2]?.promptTokens, 10);
    assert.equal(chunks[3]?.done, true);
    assert.equal(chunks[3]?.generatedTokens, 4);
  });
});

test("provider retries unsupported tool APIs with JSON mode and no tool schema", async () => {
  const provider = createOllamaProvider();
  const requests: { body: Record<string, unknown>; contentType: string }[] = [];
  await withFetch(async (_input, init) => {
    requests.push({
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      contentType: new Headers(init?.headers).get("content-type") ?? "",
    });
    if (requests.length === 1) return new Response("tool calls are unsupported", { status: 400 });
    return streamResponse([{ message: { content: "{\"message\":\"ok\",\"changes\":[]}" } }, { done: true }]);
  }, async () => {
    const chunks = [];
    for await (const chunk of provider.stream({
      model: "coder:7b",
      messages: [{ role: "user", content: "make change" }],
      tools: [{ name: "read_project_file", description: "read", parameters: { type: "object" } }],
      options: { contextWindow: 4096, temperature: 0.2 },
    })) chunks.push(chunk);
    assert.equal(chunks[0]?.content, "{\"message\":\"ok\",\"changes\":[]}");
  });
  assert.equal(requests.length, 2);
  assert.ok(Array.isArray(requests[0]!.body.tools));
  assert.equal(requests[1]!.body.tools, undefined);
  assert.equal(requests[1]!.body.format, "json");
});

test("provider rejects truncated model streams instead of marking them complete", async () => {
  const provider = createOllamaProvider();
  await withFetch(async () => streamResponse([{ message: { content: "partial" } }]), async () => {
    await assert.rejects(async () => {
      for await (const _chunk of provider.stream({
        model: "coder:7b",
        messages: [{ role: "user", content: "continue" }],
        options: { contextWindow: 4096, temperature: 0.2 },
      })) { /* Consume the stream to verify the terminal state. */ }
    }, /ended the response before it completed/);
  });
});
