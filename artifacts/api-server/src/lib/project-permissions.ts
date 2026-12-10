import { activity, fail, projectRow, sqlite } from "./local-store";

export type PermissionProfile = "manual" | "assisted" | "autonomous";
sqlite.exec(`CREATE TABLE IF NOT EXISTS project_permissions (
  projectId TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  profile TEXT NOT NULL CHECK(profile IN ('manual','assisted','autonomous'))
)`);
sqlite.exec(`CREATE TABLE IF NOT EXISTS proposal_applications (
  messageId TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  sourceHash TEXT NOT NULL
)`);
export function recordProposalApplication(messageId: string, sourceHash: string) {
  sqlite.prepare("INSERT INTO proposal_applications(messageId,sourceHash) VALUES(?,?)").run(messageId, sourceHash);
}
export function proposalApplicationHash(messageId: string) {
  return (sqlite.prepare("SELECT sourceHash FROM proposal_applications WHERE messageId=?").get(messageId) as { sourceHash: string } | undefined)?.sourceHash;
}

export function getProjectPermissions(id: string): { profile: PermissionProfile } {
  projectRow(id);
  const row = sqlite.prepare("SELECT profile FROM project_permissions WHERE projectId=?").get(id) as { profile: PermissionProfile } | undefined;
  return row ?? { profile: "manual" };
}

export function setProjectPermissions(id: string, profile: PermissionProfile, confirmed: boolean) {
  projectRow(id);
  if (!confirmed) fail("Confirm the permission change before enabling a different profile.", 403);
  if (!["manual", "assisted", "autonomous"].includes(profile)) fail("Unsupported permission profile.");
  sqlite.prepare("INSERT INTO project_permissions(projectId,profile) VALUES(?,?) ON CONFLICT(projectId) DO UPDATE SET profile=excluded.profile")
    .run(id, profile);
  activity(id, "Changed AI permissions to " + profile);
  return { profile };
}

// A conservative automatic-write allowlist. Configuration, dependency manifests,
// migrations, executable scripts, security-related files and unknown formats
// always stay as proposals regardless of the selected profile.
export function ordinaryChanges(changes: { path: string; content: string; delete?: boolean }[]) {
  return changes.length > 0 && changes.every(({ path, content, delete: deleting }) =>
    !deleting &&
    /\.(html|css|scss|js|jsx|ts|tsx|mjs|cjs|md|txt|svg)$/i.test(path) &&
    !/(^|[\/_.-])(auth|session|permission|security|payment|billing|migration|config|vite|webpack|next|setup|install|deploy|service-worker)([\/_.-]|$)/i.test(path) &&
    !/(^|\/)(scripts?|\.github|\.vscode|public\/sw)(\/|\.|$)/i.test(path) &&
    !/package(-lock)?\.json$|lock\.(yaml|json)$|\.d\.ts$/i.test(path) &&
    content.length <= 100_000);
}
