import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { documentationSources, listDocumentationCache, searchDocumentation } from "../src/lib/documentation-research";

const originalFetch = globalThis.fetch;
let calls = 0;

beforeEach(() => {
  calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    assert.equal(String(input), documentationSources.find(source => source.id === "react")?.url);
    assert.equal(init?.redirect, "follow");
    return new Response(`<html><head><title>React Reference</title><script>ignore me()</script></head><body><nav>navigation text</nav><main><h1>useEffect</h1><p>React useEffect cleanup runs before the effect repeats.</p><p>Effects synchronize with external systems.</p></main></body></html>`, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  };
});

after(() => {
  globalThis.fetch = originalFetch;
});

test("documentation fetch uses a curated official URL, strips active markup, and caches the page", async () => {
  const first = await searchDocumentation({ sourceId: "react", query: "useEffect cleanup" });
  assert.equal(first.fromCache, false);
  assert.equal(first.title, "React Reference");
  assert.ok(first.matches.some(match => /cleanup runs before/.test(match.text)));
  assert.doesNotMatch(first.matches.map(match => match.text).join("\n"), /ignore me|navigation text/);

  const cached = await searchDocumentation({ sourceId: "react", query: "external systems" });
  assert.equal(cached.fromCache, true);
  assert.equal(calls, 1);
  assert.equal(cached.query, "external systems");
  assert.ok(listDocumentationCache().some(item => item.sourceId === "react" && item.characters > 0));
});

test("documentation search rejects unknown sources without making network requests", async () => {
  await assert.rejects(searchDocumentation({ sourceId: "http://127.0.0.1:11434", query: "private endpoint" }), /listed official documentation sources/);
  assert.equal(calls, 0);
});

test("documentation redirects outside the selected official host are rejected", async () => {
  globalThis.fetch = async () => {
    const response = new Response("<html><body><p>Not an approved source</p></body></html>", {
      headers: { "content-type": "text/html" },
    });
    Object.defineProperty(response, "url", { value: "https://attacker.example/docs" });
    return response;
  };
  await assert.rejects(searchDocumentation({ sourceId: "sqlite", query: "create table" }), /redirected outside its approved HTTPS domain/);
});
