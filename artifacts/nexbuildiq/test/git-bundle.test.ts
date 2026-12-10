import assert from "node:assert/strict";
import { test } from "node:test";
import { parseGitBundleHeader } from "../src/lib/git-bundle.ts";

const mainCommit = "a".repeat(40);
const featureCommit = "b".repeat(40);

test("Git bundle header parser lists all local branches and follows HEAD for the default", () => {
  const result = parseGitBundleHeader([
    "# v2 git bundle",
    `${featureCommit} refs/heads/feature/editor`,
    `${mainCommit} refs/heads/main`,
    `${mainCommit} HEAD`,
    "PACK",
  ].join("\n"));
  assert.deepEqual(result.branches.map((branch) => branch.name), ["feature/editor", "main"]);
  assert.equal(result.defaultBranch, "main");
});

test("Git bundle header parser rejects incomplete bundles and bundles without branches", () => {
  assert.throws(() => parseGitBundleHeader("# v2 git bundle\n"));
  assert.throws(() => parseGitBundleHeader(`# v3 git bundle\n${mainCommit} HEAD\nPACK`), /no restorable branches/);
});
