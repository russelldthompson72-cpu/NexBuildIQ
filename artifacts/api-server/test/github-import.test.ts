import assert from "node:assert/strict";
import test from "node:test";
import { fetchPublicGitHubArchive } from "../src/lib/github-import";

test("downloads only a public GitHub repository's default-branch ZIP", async () => {
  const calls: string[] = [];
  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
  const archive = await fetchPublicGitHubArchive("https://github.com/example/project.git", async (input, init) => {
    const url = String(input);
    calls.push(url);
    if (url === "https://api.github.com/repos/example/project") {
      assert.equal(init?.redirect, "error");
      return Response.json({ default_branch: "feature/first-release" });
    }
    assert.equal(url, "https://codeload.github.com/example/project/zip/refs/heads/feature/first-release");
    assert.equal(init?.redirect, "manual");
    return new Response(zip);
  });

  assert.deepEqual([...archive], [...zip]);
  assert.equal(calls.length, 2);
});

test("rejects non-GitHub URLs before making a network request", async () => {
  let called = false;
  await assert.rejects(
    () => fetchPublicGitHubArchive("https://127.0.0.1/private", async () => {
      called = true;
      return new Response();
    }),
    /Only public HTTPS repositories hosted on github\.com/,
  );
  assert.equal(called, false);
});

test("rejects redirects away from GitHub and ZIPs over the download limit", async () => {
  const fetchRedirect = async (input: string | URL) => {
    if (String(input).startsWith("https://api.github.com/")) return Response.json({ default_branch: "main" });
    return new Response(null, { status: 302, headers: { location: "https://example.com/archive.zip" } });
  };
  await assert.rejects(
    () => fetchPublicGitHubArchive("https://github.com/example/project", fetchRedirect),
    /redirected the archive to an unsupported host/,
  );

  const fetchTooLarge = async (input: string | URL) => {
    if (String(input).startsWith("https://api.github.com/")) return Response.json({ default_branch: "main" });
    return new Response("too large", { headers: { "content-length": String(8 * 1024 * 1024 + 1) } });
  };
  await assert.rejects(
    () => fetchPublicGitHubArchive("https://github.com/example/project", fetchTooLarge),
    /exceeds the 8 MB download limit/,
  );
});
