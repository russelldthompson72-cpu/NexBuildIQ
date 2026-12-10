import assert from "node:assert/strict";
import { test } from "node:test";
import { createProject } from "../src/lib/local-store";
import { getConversationSummary, refreshConversationSummary } from "../src/lib/conversation-summary";

test("conversation summary preserves older user requirements and is reused until history changes", async () => {
  const project = await createProject({ name: "conversation summary test", templateId: "blank" });
  const messages = [
    { id: "u1", role: "user" as const, mode: "build", content: "Add a search page and keep the existing navigation." },
    { id: "a1", role: "assistant" as const, mode: "build", content: "I prepared the search page proposal.", changes: [{ path: "search.html" }] },
    { id: "u2", role: "user" as const, mode: "ask", content: "Explain how the current menu works." },
    { id: "a2", role: "assistant" as const, mode: "ask", content: "The menu is implemented in index.html." },
    { id: "u3", role: "user" as const, mode: "build", content: "Add a filter control." },
    { id: "a3", role: "assistant" as const, mode: "build", content: "I prepared a filter proposal." },
    { id: "u4", role: "user" as const, mode: "ask", content: "Which files changed?" },
    { id: "a4", role: "assistant" as const, mode: "ask", content: "The project history lists every changed file." },
    { id: "u5", role: "user" as const, mode: "ask", content: "What did I originally ask for?" },
  ];
  const first = refreshConversationSummary(project.id, messages);
  assert.match(first.summary, /Add a search page/);
  assert.match(first.summary, /search\.html/);
  assert.equal(first.messagesCovered, 5);
  assert.equal(getConversationSummary(project.id).summary, first.summary);

  const unchanged = refreshConversationSummary(project.id, messages);
  assert.equal(unchanged.updatedAt, first.updatedAt);
  assert.equal(getConversationSummary(project.id).messagesCovered, 5);
});
