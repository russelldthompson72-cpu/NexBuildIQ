import assert from "node:assert/strict";
import test from "node:test";
import { consumeAgentStream } from "../src/lib/agent-stream.ts";

const encoder = new TextEncoder();
const message = {
  id: "reply", role: "assistant", content: "Ready", mode: "ask",
  changes: [], applied: false, createdAt: new Date(0).toISOString(),
};
test("stream parser handles split frames and returns the saved completion", async () => {
  const originalFetch = globalThis.fetch;
  const received: string[] = [];
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"type":"token","content":"par'));
      controller.enqueue(encoder.encode('tial"}\n\ndata: ' + JSON.stringify({ type: "complete", message }) + "\n\n"));
      controller.close();
    },
  }));
  try {
    const result = await consumeAgentStream("/test", {}, (event) => { if (event.type === "token") received.push(event.content); }, 100);
    assert.equal(result.id, message.id);
    assert.deepEqual(received, ["partial"]);
  } finally { globalThis.fetch = originalFetch; }
});
test("stalled streams time out, close the transport and stay retryable", async () => {
  const originalFetch = globalThis.fetch;
  let cancelled = false;
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(encoder.encode('data: {"type":"progress","message":"Generating"}\n\n')); },
    cancel() { cancelled = true; },
  }));
  try {
    await assert.rejects(consumeAgentStream("/test", {}, () => undefined, 20), /stopped updating.*retry/i);
    assert.equal(cancelled, true);
  } finally { globalThis.fetch = originalFetch; }
});
test("an interrupted stream cannot be reported as a completed reply", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(new ReadableStream({ start(controller) { controller.close(); } }));
  try {
    await assert.rejects(consumeAgentStream("/test", {}, () => undefined, 100), /ended before.*retry/i);
  } finally { globalThis.fetch = originalFetch; }
});
