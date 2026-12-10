import { randomUUID } from "node:crypto";
import { sqlite, projectRow } from "./local-store";

sqlite.exec(`CREATE TABLE IF NOT EXISTS project_requests (
  messageId TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  proposedFiles TEXT NOT NULL DEFAULT '[]',
  proposalMessageId TEXT,
  sourceHash TEXT,
  verificationStatus TEXT NOT NULL DEFAULT 'not-run',
  verificationKind TEXT,
  verificationEvidence TEXT NOT NULL DEFAULT '',
  failureReason TEXT NOT NULL DEFAULT '',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS project_requests_project_updated ON project_requests(projectId,updatedAt DESC);
CREATE TABLE IF NOT EXISTS project_requirements (
  id TEXT PRIMARY KEY,
  messageId TEXT NOT NULL REFERENCES project_requests(messageId) ON DELETE CASCADE,
  text TEXT NOT NULL,
  files TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
)`);
const requirementColumns = new Set((sqlite.prepare("PRAGMA table_info(project_requirements)").all() as { name: string }[]).map(column => column.name));
if (!requirementColumns.has("files")) sqlite.exec("ALTER TABLE project_requirements ADD COLUMN files TEXT NOT NULL DEFAULT '[]'");
const requestColumns = new Set((sqlite.prepare("PRAGMA table_info(project_requests)").all() as { name: string }[]).map(column => column.name));
if (!requestColumns.has("failureReason")) sqlite.exec("ALTER TABLE project_requests ADD COLUMN failureReason TEXT NOT NULL DEFAULT ''");

export function extractRequirementLines(content: string) {
  const lines = content.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const bullets = lines.filter(line => /^([-*+]\s+|\d{1,3}[.)]\s+)/.test(line))
    .map(line => line.replace(/^([-*+]\s+|\d{1,3}[.)]\s+)/, "").trim())
    .filter(Boolean);
  const candidates = bullets.length >= 2 ? bullets : lines.length > 1 ? lines.filter(line => !/^#{1,6}\s/.test(line)) : [content.trim()];
  const unique = [...new Set(candidates.map(line => line.slice(0, 2000)))].filter(Boolean);
  if (unique.length > 200) throw new Error("This request contains more than 200 separate requirement lines. Split it into smaller requests so every requirement can be tracked.");
  return unique.length ? unique : [content.trim().slice(0, 2000)];
}

export function ensureProjectRequest(projectId: string, messageId: string, mode: string, content: string) {
  projectRow(projectId);
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO project_requests(messageId,projectId,mode,status,createdAt,updatedAt)
    VALUES(?,?,?,'processing',?,?)
    ON CONFLICT(messageId) DO UPDATE SET status='processing',mode=excluded.mode,proposalMessageId=NULL,sourceHash=NULL,
      proposedFiles='[]',verificationStatus='not-run',verificationKind=NULL,verificationEvidence='',failureReason='',updatedAt=excluded.updatedAt`)
    .run(messageId, projectId, mode, now, now);
  const existing = sqlite.prepare("SELECT COUNT(*) AS count FROM project_requirements WHERE messageId=?").get(messageId) as { count: number };
  if (!existing.count) {
    const insert = sqlite.prepare("INSERT INTO project_requirements(id,messageId,text,files,status,createdAt,updatedAt) VALUES(?,?,?,'[]','processing',?,?)");
    for (const text of extractRequirementLines(content)) insert.run(randomUUID(), messageId, text, now, now);
  } else {
    sqlite.prepare("UPDATE project_requirements SET status='processing',files='[]',updatedAt=? WHERE messageId=?").run(now, messageId);
  }
}

export function completeProjectRequest(projectId: string, messageId: string, proposalMessageId: string, files: string[], sourceHash: string) {
  const status = files.length ? "proposed" : "answered";
  const now = new Date().toISOString();
  sqlite.prepare(`UPDATE project_requests SET status=?,proposalMessageId=?,proposedFiles=?,sourceHash=?,updatedAt=?
    WHERE projectId=? AND messageId=?`)
    .run(status, proposalMessageId, JSON.stringify(files), files.length ? sourceHash : null, now, projectId, messageId);
  sqlite.prepare("UPDATE project_requests SET failureReason='' WHERE projectId=? AND messageId=?").run(projectId, messageId);
  sqlite.prepare("UPDATE project_requirements SET status=?,updatedAt=? WHERE messageId=?")
    .run(status, now, messageId);
  if (files.length) {
    const requirements = sqlite.prepare("SELECT id,text FROM project_requirements WHERE messageId=?").all(messageId) as { id: string; text: string }[];
    const updateFiles = sqlite.prepare("UPDATE project_requirements SET files=? WHERE id=?");
    for (const requirement of requirements) {
      const lower = requirement.text.toLowerCase();
      const matches = files.filter(file => {
        const normalized = file.toLowerCase();
        const basename = normalized.split("/").at(-1)?.replace(/\.[^.]+$/, "") ?? normalized;
        return lower.includes(normalized) || (basename.length >= 4 && lower.includes(basename));
      });
      if (requirements.length === 1 && !matches.length) matches.push(...files);
      updateFiles.run(JSON.stringify(matches), requirement.id);
    }
  }
}

export function failProjectRequest(projectId: string, messageId: string, reason = "") {
  const now = new Date().toISOString();
  sqlite.prepare("UPDATE project_requests SET status='failed',failureReason=?,updatedAt=? WHERE projectId=? AND messageId=?")
    .run(reason.slice(0, 1200), now, projectId, messageId);
  sqlite.prepare("UPDATE project_requirements SET status='failed',updatedAt=? WHERE messageId=?")
    .run(now, messageId);
}

export function markRequirementsApplied(projectId: string, proposalMessageId: string, sourceHash: string) {
  const now = new Date().toISOString();
  const request = sqlite.prepare("SELECT messageId FROM project_requests WHERE projectId=? AND proposalMessageId=?").get(projectId, proposalMessageId) as { messageId: string } | undefined;
  if (!request) return;
  sqlite.prepare("UPDATE project_requests SET status='applied',sourceHash=?,verificationStatus='not-run',verificationKind=NULL,verificationEvidence='',updatedAt=? WHERE messageId=?")
    .run(sourceHash, now, request.messageId);
  sqlite.prepare("UPDATE project_requirements SET status='applied',updatedAt=? WHERE messageId=?").run(now, request.messageId);
}

export function recordRejectedProposal(projectId: string, proposalMessageId: string) {
  const now = new Date().toISOString();
  const request = sqlite.prepare("SELECT messageId FROM project_requests WHERE projectId=? AND proposalMessageId=?").get(projectId, proposalMessageId) as { messageId: string } | undefined;
  if (!request) return;
  sqlite.prepare("UPDATE project_requests SET status='rejected',sourceHash=NULL,verificationStatus='not-run',verificationKind=NULL,verificationEvidence='',updatedAt=? WHERE messageId=?")
    .run(now, request.messageId);
  sqlite.prepare("UPDATE project_requirements SET status='rejected',updatedAt=? WHERE messageId=?").run(now, request.messageId);
}

export function updateRequirementVerification(projectId: string, sourceHash: string, kind: string, status: "running" | "passed" | "failed" | "cancelled" | "interrupted", evidence: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`UPDATE project_requests SET verificationStatus=?,verificationKind=?,verificationEvidence=?,updatedAt=?
    WHERE projectId=? AND sourceHash=? AND status='applied'`)
    .run(status, kind, evidence.slice(-1200), now, projectId, sourceHash);
}

export function getRecentProjectOutcomes(projectId: string) {
  projectRow(projectId);
  return sqlite.prepare(`SELECT m.content,r.status,r.proposedFiles,r.verificationKind,r.verificationStatus,r.verificationEvidence
    FROM project_requests r JOIN messages m ON m.id=r.messageId
    WHERE r.projectId=? AND r.status IN ('applied','rejected','failed')
    ORDER BY r.updatedAt DESC LIMIT 8`).all(projectId) as {
      content: string; status: string; proposedFiles: string; verificationKind: string | null;
      verificationStatus: string; verificationEvidence: string;
    }[];
}

export function getRelevantProjectOutcomes(projectId: string, request: string, limit = 4) {
  const outcomes = getRecentProjectOutcomes(projectId);
  const stopwords = new Set(["about", "after", "again", "also", "build", "from", "have", "into", "make", "more", "that", "their", "then", "this", "with", "your"]);
  const terms = new Set((request.toLowerCase().match(/[a-z][a-z0-9_-]{3,}/g) ?? []).filter(term => !stopwords.has(term)));
  if (!terms.size) return [];
  const ranked = outcomes.map((outcome, index) => {
    const outcomeTerms = new Set((outcome.content.toLowerCase().match(/[a-z][a-z0-9_-]{3,}/g) ?? []).filter(term => !stopwords.has(term)));
    const overlap = [...terms].filter(term => outcomeTerms.has(term)).length;
    return { outcome, index, score: overlap / Math.max(1, terms.size) };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index).slice(0, limit);
  return ranked.map(item => item.outcome);
}

export function listProjectRequirements(projectId: string) {
  projectRow(projectId);
  const rows = sqlite.prepare(`SELECT r.messageId,r.mode,r.status,r.proposedFiles,r.verificationStatus,r.verificationKind,
      r.verificationEvidence,r.failureReason,r.createdAt,m.content,a.content AS proposalContent,a.applied AS proposalApplied,a.rejected AS proposalRejected
    FROM project_requests r JOIN messages m ON m.id=r.messageId
    LEFT JOIN messages a ON a.id=r.proposalMessageId
    WHERE r.projectId=? ORDER BY r.createdAt DESC LIMIT 40`).all(projectId) as {
      messageId: string; mode: string; status: string; proposedFiles: string; verificationStatus: string;
      verificationKind: string | null; verificationEvidence: string; failureReason: string; createdAt: string; content: string;
      proposalContent: string | null; proposalApplied: number | null; proposalRejected: number | null;
    }[];
  const requirements = sqlite.prepare("SELECT id,messageId,text,files,status,createdAt,updatedAt FROM project_requirements WHERE messageId IN (SELECT messageId FROM project_requests WHERE projectId=?) ORDER BY createdAt,rowid").all(projectId) as {
    id: string; messageId: string; text: string; files: string; status: string; createdAt: string; updatedAt: string;
  }[];
  const mappedRequirements = requirements.map(({ files, ...requirement }) => ({ ...requirement, relevantFiles: JSON.parse(files) as string[] }));
  const byMessage = new Map<string, typeof mappedRequirements>();
  for (const requirement of mappedRequirements) byMessage.set(requirement.messageId, [...(byMessage.get(requirement.messageId) ?? []), requirement]);
  return rows.map(row => ({
    messageId: row.messageId,
    mode: row.mode,
    status: row.status,
    content: row.content,
    proposalContent: row.proposalContent ?? "",
    proposalApplied: !!row.proposalApplied,
    proposalRejected: !!row.proposalRejected,
    proposedFiles: JSON.parse(row.proposedFiles) as string[],
    verificationStatus: row.verificationStatus,
    verificationKind: row.verificationKind,
    verificationEvidence: row.verificationEvidence,
    failureReason: row.failureReason,
    createdAt: row.createdAt,
    requirements: byMessage.get(row.messageId) ?? [],
  }));
}
