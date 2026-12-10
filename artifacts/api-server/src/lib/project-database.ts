import { DatabaseSync, backup, constants } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { activity, fail, projectDir, projectRow, safeFile, sqlite, touchProject } from "./local-store";
import { MAX_CSV_IMPORT_BYTES, parseCsv } from "./csv";

const MAX_DATABASE_BYTES = 100 * 1024 * 1024;
const MAX_DATABASES = 10;
const MAX_RESULT_ROWS = 500;
const MAX_SNAPSHOTS = 20;
const databaseNamePattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,58}\.(db|sqlite|sqlite3)$/i;
const tableNamePattern = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;
const writeActions = new Set([
  constants.SQLITE_ALTER_TABLE,
  constants.SQLITE_CREATE_INDEX,
  constants.SQLITE_CREATE_TABLE,
  constants.SQLITE_DELETE,
  constants.SQLITE_DROP_INDEX,
  constants.SQLITE_DROP_TABLE,
  constants.SQLITE_INSERT,
  constants.SQLITE_UPDATE,
]);
const allowedActions = new Set([
  constants.SQLITE_ALTER_TABLE,
  constants.SQLITE_CREATE_INDEX,
  constants.SQLITE_CREATE_TABLE,
  constants.SQLITE_DELETE,
  constants.SQLITE_DROP_INDEX,
  constants.SQLITE_DROP_TABLE,
  constants.SQLITE_FUNCTION,
  constants.SQLITE_INSERT,
  constants.SQLITE_READ,
  constants.SQLITE_SELECT,
  constants.SQLITE_UPDATE,
]);

type DatabaseRow = { id: string; projectId: string; name: string; filePath: string; createdAt: string };
type SnapshotRow = { id: string; databaseId: string; projectId: string; name: string; createdAt: string; filePath: string };
type TableInfo = { name: string; type: string; notnull: number; pk: number; hidden: number };
type ForeignKeyInfo = {
  id: number; seq: number; table: string; from: string; to: string | null;
  on_update: string; on_delete: string;
};

function findDatabase(projectId: string, databaseId: string): DatabaseRow {
  projectRow(projectId);
  if (!/^[a-f0-9-]{36}$/i.test(databaseId)) fail("Database not found.", 404);
  const record = sqlite.prepare("SELECT * FROM project_databases WHERE id=? AND projectId=?").get(databaseId, projectId) as DatabaseRow | undefined;
  if (!record) fail("Database not found.", 404);
  return record;
}

function databaseFile(projectId: string, record: DatabaseRow): string {
  return safeFile(projectId, record.filePath);
}

function snapshotPath(projectId: string, databaseId: string, snapshotId: string): string {
  if (!/^[a-f0-9-]{36}$/i.test(databaseId) || !/^[a-f0-9-]{36}$/i.test(snapshotId)) fail("Database snapshot not found.", 404);
  return path.join(projectDir(projectId), ".nexbuildiq-db-history", databaseId, `${snapshotId}.sqlite`);
}

function databaseInfo(projectId: string, record: DatabaseRow) {
  const file = databaseFile(projectId, record);
  const available = fs.existsSync(file) && fs.statSync(file).isFile();
  return {
    id: record.id,
    name: record.name,
    path: record.filePath,
    size: available ? fs.statSync(file).size : 0,
    createdAt: record.createdAt,
    available,
  };
}

function safeSqlIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function singleStatement(sql: string): boolean {
  let quote = "";
  let lineComment = false;
  let blockComment = false;
  let ended = false;
  let hasStatement = false;
  for (let i = 0; i < sql.length; i++) {
    const current = sql[i]!;
    const next = sql[i + 1] ?? "";
    if (lineComment) {
      if (current === "\n" || current === "\r") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (current === "*" && next === "/") { blockComment = false; i++; }
      continue;
    }
    if (quote) {
      if (current === quote) {
        if (next === quote) { i++; continue; }
        quote = "";
      } else if (quote === "[" && current === "]") {
        quote = "";
      }
      continue;
    }
    if (current === "-" && next === "-") { lineComment = true; i++; continue; }
    if (current === "/" && next === "*") { blockComment = true; i++; continue; }
    if (current === "'" || current === '"' || current === "`" || current === "[") {
      if (ended) return false;
      quote = current === "[" ? "[" : current;
      hasStatement = true;
      continue;
    }
    if (current === ";") { ended = true; continue; }
    if (ended && !/\s/.test(current)) return false;
    if (!/\s/.test(current)) hasStatement = true;
  }
  return hasStatement && !quote && !blockComment;
}

function externalValue(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Uint8Array) return `base64:${Buffer.from(value).toString("base64")}`;
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  return String(value);
}

function snapshotRows(databaseId: string): SnapshotRow[] {
  return sqlite.prepare("SELECT * FROM project_database_snapshots WHERE databaseId=? ORDER BY createdAt DESC").all(databaseId) as SnapshotRow[];
}

async function createSnapshot(projectId: string, record: DatabaseRow, source: DatabaseSync, name: string) {
  const id = randomUUID();
  const filePath = snapshotPath(projectId, record.id, id);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  try {
    await backup(source, filePath);
    sqlite.prepare("INSERT INTO project_database_snapshots(id,databaseId,projectId,name,createdAt,filePath) VALUES(?,?,?,?,?,?)")
      .run(id, record.id, projectId, name.slice(0, 100), new Date().toISOString(), filePath);
    for (const old of snapshotRows(record.id).slice(MAX_SNAPSHOTS)) {
      try { fs.rmSync(snapshotPath(projectId, record.id, old.id), { force: true }); } catch { /* Preserve index cleanup if an old file is already missing. */ }
      sqlite.prepare("DELETE FROM project_database_snapshots WHERE id=?").run(old.id);
    }
    return id;
  } catch (error) {
    fs.rmSync(filePath, { force: true });
    throw error;
  }
}

export function listProjectDatabases(projectId: string) {
  projectRow(projectId);
  const rows = sqlite.prepare("SELECT * FROM project_databases WHERE projectId=? ORDER BY name").all(projectId) as DatabaseRow[];
  return rows.map((row) => databaseInfo(projectId, row));
}

export async function createProjectDatabase(projectId: string, name: string) {
  projectRow(projectId);
  if (!databaseNamePattern.test(name)) fail("Use a simple .db, .sqlite or .sqlite3 filename.");
  const existing = sqlite.prepare("SELECT count(*) AS count FROM project_databases WHERE projectId=?").get(projectId) as { count: number };
  if (existing.count >= MAX_DATABASES) fail(`A project can contain up to ${MAX_DATABASES} databases.`);
  const filePath = `data/${name}`;
  const file = safeFile(projectId, filePath);
  if (fs.existsSync(file)) fail("A file already exists at that database path.", 409);
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { enableForeignKeyConstraints: true });
    db.exec("PRAGMA journal_mode=DELETE");
    db.exec("PRAGMA application_id=1312969033"); // "NBQI": mark this as a real NexBuildIQ-owned SQLite file.
    db.close();
    db = undefined;
    sqlite.prepare("INSERT INTO project_databases(id,projectId,name,filePath,createdAt) VALUES(?,?,?,?,?)").run(id, projectId, name, filePath, createdAt);
    const record = findDatabase(projectId, id);
    db = new DatabaseSync(file, { readOnly: true });
    await createSnapshot(projectId, record, db, "Initial empty database");
    db.close();
    db = undefined;
    activity(projectId, `Created SQLite database ${name}`);
    touchProject(projectId);
    return databaseInfo(projectId, record);
  } catch (error) {
    db?.close();
    sqlite.prepare("DELETE FROM project_databases WHERE id=?").run(id);
    fs.rmSync(file, { force: true });
    fs.rmSync(path.join(projectDir(projectId), ".nexbuildiq-db-history", id), { recursive: true, force: true });
    try { fs.rmdirSync(path.dirname(file)); } catch { /* Keep other databases in the shared folder. */ }
    throw error;
  }
}

export function inspectProjectDatabase(projectId: string, databaseId: string) {
  const record = findDatabase(projectId, databaseId);
  const file = databaseFile(projectId, record);
  if (!fs.existsSync(file)) fail("The database file is missing. Restore one of its saved snapshots.", 404);
  if (fs.statSync(file).size > MAX_DATABASE_BYTES) fail("This database exceeds the 100 MB workspace limit.");
  const db = new DatabaseSync(file, { readOnly: true, timeout: 1000 });
  try {
    const names = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[];
    const tables = names.slice(0, 200).map(({ name }) => {
      const columns = db.prepare(`PRAGMA table_xinfo(${safeSqlIdentifier(name)})`).all() as TableInfo[];
      const count = db.prepare(`SELECT count(*) AS count FROM ${safeSqlIdentifier(name)}`).get() as { count: number | bigint } | undefined;
      const foreignKeys = db.prepare(`PRAGMA foreign_key_list(${safeSqlIdentifier(name)})`).all() as ForeignKeyInfo[];
      return {
        name,
        columns: columns.filter((column) => column.hidden === 0).map((column) => ({
          name: column.name,
          type: column.type,
          notNull: !!column.notnull,
          primaryKey: !!column.pk,
          primaryKeyOrder: column.pk,
        })),
        foreignKeys: foreignKeys.map((foreignKey) => ({
          column: foreignKey.from,
          referencedTable: foreignKey.table,
          referencedColumn: foreignKey.to ?? null,
          onUpdate: foreignKey.on_update,
          onDelete: foreignKey.on_delete,
        })),
        rowCount: Number(count?.count ?? 0),
      };
    });
    return { database: databaseInfo(projectId, record), tables };
  } finally {
    db.close();
  }
}

export function exportProjectDatabase(projectId: string, databaseId: string) {
  const record = findDatabase(projectId, databaseId);
  const file = databaseFile(projectId, record);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) fail("Database file not found.", 404);
  return { file, name: record.name };
}

export async function importProjectDatabaseCsv(
  projectId: string,
  databaseId: string,
  input: { tableName: string; csv: string },
) {
  const record = findDatabase(projectId, databaseId);
  const tableName = input.tableName.trim();
  if (!tableNamePattern.test(tableName) || tableName.toLowerCase().startsWith("sqlite_")) {
    fail("Use a table name beginning with a letter or underscore, followed only by letters, numbers, or underscores.", 400);
  }
  if (typeof input.csv !== "string") fail("CSV content must be text.", 400);
  const csvBytes = Buffer.byteLength(input.csv, "utf8");
  if (csvBytes > MAX_CSV_IMPORT_BYTES) {
    fail("CSV files must be 2 MB or smaller.", 413);
  }

  let records: string[][];
  try {
    records = parseCsv(input.csv);
  } catch (error) {
    fail(error instanceof Error ? error.message : "CSV could not be parsed.", 400);
  }
  const headers = records[0]!.map((header) => header.trim());
  if (!headers.length || headers.some((header) => !header || header.length > 128)) {
    fail("The CSV header must contain non-empty column names no longer than 128 characters.", 400);
  }
  const normalizedHeaders = headers.map((header) => header.toLocaleLowerCase("en-US"));
  if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
    fail("CSV column names must be unique, ignoring case.", 400);
  }
  const rows = records.slice(1);
  for (let index = 0; index < rows.length; index++) {
    if (rows[index]!.length !== headers.length) {
      fail(`CSV row ${index + 2} has ${rows[index]!.length} cells; expected ${headers.length}.`, 400);
    }
  }

  const file = databaseFile(projectId, record);
  if (!fs.existsSync(file)) fail("The database file is missing.", 404);
  const currentDatabaseBytes = fs.statSync(file).size;
  if (currentDatabaseBytes > MAX_DATABASE_BYTES) fail("This database exceeds the 100 MB workspace limit.");
  if (currentDatabaseBytes + csvBytes > MAX_DATABASE_BYTES) fail("This CSV import would exceed the 100 MB database workspace limit.", 413);
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 1000 });
  let transactionOpen = false;
  let snapshotId: string;
  try {
    const existing = db.prepare("SELECT 1 AS found FROM sqlite_schema WHERE type='table' AND name=? COLLATE NOCASE").get(tableName);
    if (existing) fail(`Table "${tableName}" already exists. CSV import creates a new table and does not overwrite existing data.`, 409);

    snapshotId = await createSnapshot(projectId, record, db, `Before CSV import: ${tableName}`);
    db.exec("BEGIN IMMEDIATE");
    transactionOpen = true;
    const quotedTable = safeSqlIdentifier(tableName);
    const quotedColumns = headers.map(safeSqlIdentifier);
    db.exec(`CREATE TABLE ${quotedTable} (${quotedColumns.map((column) => `${column} TEXT`).join(", ")})`);
    const placeholders = headers.map(() => "?").join(", ");
    const insert = db.prepare(`INSERT INTO ${quotedTable} (${quotedColumns.join(", ")}) VALUES (${placeholders})`);
    for (const row of rows) insert.run(...row);
    const { page_count: pageCount } = db.prepare("PRAGMA page_count").get() as { page_count: number | bigint };
    const { page_size: pageSize } = db.prepare("PRAGMA page_size").get() as { page_size: number | bigint };
    if (Number(pageCount) * Number(pageSize) > MAX_DATABASE_BYTES) {
      fail("This CSV import would exceed the 100 MB database workspace limit.", 413);
    }
    db.exec("COMMIT");
    transactionOpen = false;
  } catch (error) {
    if (transactionOpen) {
      try { db.exec("ROLLBACK"); } catch { /* Keep the original import failure. */ }
    }
    if ((error as { status?: number }).status) throw error;
    fail(`CSV import failed: ${(error as Error).message}`, 400);
  } finally {
    db.close();
  }

  touchProject(projectId);
  activity(projectId, `Imported ${rows.length} CSV rows into ${tableName}`);
  return { tableName, columns: headers, rowsImported: rows.length, snapshotId };
}

export async function updateProjectDatabaseRecord(
  projectId: string,
  databaseId: string,
  input: {
    table: string;
    primaryKeyColumns: string[];
    primaryKeyValues: (string | number | boolean | null)[];
    columns: string[];
    values: (string | null)[];
  },
) {
  const record = findDatabase(projectId, databaseId);
  const tableName = input.table;
  if (typeof tableName !== "string" || !tableName || tableName.length > 128 || tableName.toLowerCase().startsWith("sqlite_")) {
    fail("Choose a valid project table.", 400);
  }
  if (!Array.isArray(input.primaryKeyColumns) || !Array.isArray(input.primaryKeyValues) ||
      input.primaryKeyColumns.length < 1 || input.primaryKeyColumns.length > 10 ||
      input.primaryKeyColumns.length !== input.primaryKeyValues.length) {
    fail("A row edit must include every primary-key column and its value.", 400);
  }
  if (!Array.isArray(input.columns) || !Array.isArray(input.values) ||
      input.columns.length < 1 || input.columns.length > 100 || input.columns.length !== input.values.length ||
      new Set(input.columns).size !== input.columns.length) {
    fail("Choose one or more unique columns and matching values to edit.", 400);
  }
  if (input.values.some((value) => value !== null && (typeof value !== "string" || value.length > 10_000))) {
    fail("Database cell values must be text up to 10,000 characters or NULL.", 400);
  }
  if (input.primaryKeyValues.some((value) => value !== null &&
      typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean")) {
    fail("Primary-key values must be text, numeric, boolean or NULL.", 400);
  }

  const file = databaseFile(projectId, record);
  if (!fs.existsSync(file)) fail("The database file is missing.", 404);
  if (fs.statSync(file).size > MAX_DATABASE_BYTES) fail("This database exceeds the 100 MB workspace limit.");
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 1000 });
  let transactionOpen = false;
  try {
    const exists = db.prepare("SELECT 1 AS found FROM sqlite_schema WHERE type='table' AND name=? AND name NOT LIKE 'sqlite_%'")
      .get(tableName);
    if (!exists) fail("The selected table does not exist.", 404);
    const columns = db.prepare(`PRAGMA table_xinfo(${safeSqlIdentifier(tableName)})`).all() as TableInfo[];
    const visibleColumns = columns.filter((column) => column.hidden === 0);
    const primaryColumns = visibleColumns.filter((column) => column.pk > 0).sort((a, b) => a.pk - b.pk);
    if (!primaryColumns.length || primaryColumns.some((column) => /\bBLOB\b/i.test(column.type))) {
      fail("Inline record editing requires a non-binary primary key. Use the SQL console for this table.", 400);
    }
    if (input.primaryKeyColumns.length !== primaryColumns.length ||
        input.primaryKeyColumns.some((name, index) => name !== primaryColumns[index]!.name)) {
      fail("The row's primary key changed. Refresh the table and choose the row again.", 409);
    }
    const keyNames = new Set(primaryColumns.map((column) => column.name));
    const allowedColumns = new Set(visibleColumns.map((column) => column.name));
    if (input.columns.some((name) => !allowedColumns.has(name) || keyNames.has(name))) {
      fail("Only visible non-primary-key columns can be edited. Refresh the table and try again.", 400);
    }
    const selectedColumns = input.columns.map((name) => visibleColumns.find((column) => column.name === name)!);
    if (selectedColumns.some((column) => column.hidden !== 0)) {
      fail("Generated and hidden columns cannot be edited.", 400);
    }
    if (selectedColumns.some((column) => /\bBLOB\b/i.test(column.type))) {
      fail("Inline edits do not support binary BLOB values. Use the SQL console for that field.", 400);
    }

    const snapshotId = await createSnapshot(projectId, record, db, `Before editing ${tableName}`);
    const where = primaryColumns.map((column) => `${safeSqlIdentifier(column.name)} IS ?`).join(" AND ");
    const set = input.columns.map((name) => `${safeSqlIdentifier(name)}=?`).join(", ");
    const statement = db.prepare(`UPDATE ${safeSqlIdentifier(tableName)} SET ${set} WHERE ${where}`);
    try {
      db.exec("BEGIN IMMEDIATE");
      transactionOpen = true;
      const keyValues = input.primaryKeyValues.map((value) => typeof value === "boolean" ? Number(value) : value);
      const result = statement.run(...input.values, ...keyValues);
      if (Number(result.changes) !== 1) {
        fail(Number(result.changes) === 0 ? "The selected row no longer exists. Refresh the table." : "The primary key matched more than one row; no edit was committed.", Number(result.changes) === 0 ? 404 : 409);
      }
      const pageCount = db.prepare("PRAGMA page_count").get() as { page_count: number | bigint };
      const pageSize = db.prepare("PRAGMA page_size").get() as { page_size: number | bigint };
      if (Number(pageCount.page_count) * Number(pageSize.page_size) > MAX_DATABASE_BYTES) {
        fail("This edit would exceed the 100 MB database workspace limit.", 413);
      }
      db.exec("COMMIT");
      transactionOpen = false;
    } catch (error) {
      if (transactionOpen) {
        try { db.exec("ROLLBACK"); } catch { /* Keep the original edit failure. */ }
        transactionOpen = false;
      }
      throw error;
    }
    touchProject(projectId);
    activity(projectId, `Edited a row in SQLite table ${tableName}`);
    return { ok: true, changes: 1, snapshotId };
  } catch (error) {
    if ((error as { status?: number }).status) throw error;
    fail(`SQLite could not update that row: ${(error as Error).message}`, 400);
  } finally {
    db.close();
  }
}

export async function runProjectDatabaseQuery(projectId: string, databaseId: string, sql: string) {
  const record = findDatabase(projectId, databaseId);
  const statementText = sql.trim();
  if (!statementText || statementText.length > 10000 || statementText.includes("\0")) fail("Enter one SQL statement of up to 10,000 characters.");
  if (!singleStatement(statementText)) fail("Only one complete SQL statement is allowed at a time.");
  const file = databaseFile(projectId, record);
  if (!fs.existsSync(file)) fail("The database file is missing.", 404);
  if (fs.statSync(file).size > MAX_DATABASE_BYTES) fail("This database exceeds the 100 MB workspace limit.");
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 1000 });
  if (typeof db.setAuthorizer !== "function") {
    db.close();
    fail("Safe database editing requires Node.js 24.10 or newer. Upgrade Node.js and restart NexBuildIQ.", 503);
  }
  let write = false;
  let deniedReason = "";
  const schemaChange = /^(CREATE|ALTER|DROP)\b/i.test(
    statementText.replace(/^(?:\s|--[^\r\n]*(?:\r?\n|$)|\/\*[\s\S]*?\*\/)+/, ""),
  );
  let tableDataWrite = false;
  db.setAuthorizer((action, first, second, databaseName, triggerOrView) => {
    if (!allowedActions.has(action) || (databaseName !== null && databaseName !== "main") || triggerOrView) {
      deniedReason = "Only single-database reads, table/index changes, and row edits are supported. External databases, PRAGMA settings, triggers, views and extensions are blocked.";
      return constants.SQLITE_DENY;
    }
    if (writeActions.has(action) && [first, second].some((item) => item?.toLowerCase().startsWith("sqlite_"))) {
      const internalTable = [first, second].some((item) => item?.toLowerCase() === "sqlite_master" || item?.toLowerCase() === "sqlite_schema");
      const primaryKeyIndex = schemaChange && action === constants.SQLITE_CREATE_INDEX &&
        first?.toLowerCase().startsWith("sqlite_autoindex_") && !!second && !second.toLowerCase().startsWith("sqlite_");
      const isSequenceMaintenance = [first, second].some((item) => item?.toLowerCase() === "sqlite_sequence") && tableDataWrite;
      if (!(schemaChange && internalTable) && !primaryKeyIndex && !isSequenceMaintenance) {
        deniedReason = "SQLite's internal tables are read-only.";
        return constants.SQLITE_DENY;
      }
    }
    if (action === constants.SQLITE_FUNCTION && ["load_extension", "readfile", "writefile", "fts3_tokenizer", "randomblob", "zeroblob"].includes((second ?? first ?? "").toLowerCase())) {
      deniedReason = "This SQLite function is disabled in the workspace.";
      return constants.SQLITE_DENY;
    }
    if (writeActions.has(action)) {
      write = true;
      if (![first, second].some((item) => item?.toLowerCase().startsWith("sqlite_"))) tableDataWrite = true;
    }
    return constants.SQLITE_OK;
  });

  try {
    const statement = db.prepare(statementText);
    if (statement.sourceSQL.trim() !== statementText) fail("Only one complete SQL statement is allowed at a time.");
    const columns = statement.columns().map((column) => column.name);
    const snapshotId = write ? await createSnapshot(projectId, record, db, "Before SQL edit") : null;
    let changes = 0;
    let lastInsertRowid: string | null = null;
    const rows: Record<string, unknown>[] = [];
    let truncated = false;

    if (!columns.length) {
      if (write) {
        const result = statement.run();
        changes = Number(result.changes);
        lastInsertRowid = String(result.lastInsertRowid);
      } else {
        statement.run();
      }
    } else {
      for (const row of statement.iterate()) {
        if (rows.length >= MAX_RESULT_ROWS) { truncated = true; break; }
        rows.push(Object.fromEntries(Object.entries(row).map(([key, value]) => [key, externalValue(value)])));
      }
      if (write) {
        const result = db.prepare("SELECT changes() AS changes, last_insert_rowid() AS lastInsertRowid").get() as { changes: number; lastInsertRowid: number | bigint };
        changes = Number(result.changes);
        lastInsertRowid = String(result.lastInsertRowid);
      }
    }

    if (write) {
      touchProject(projectId);
      activity(projectId, "Updated project SQLite data");
    }
    return { columns, rows, changes, lastInsertRowid, truncated, write, snapshotId };
  } catch (error) {
    if ((error as { status?: number }).status) throw error;
    if (/sqlite_(?:master|schema|sequence)/i.test((error as Error).message)) fail("SQLite's internal tables are read-only.", 400);
    fail(deniedReason || `SQLite could not run that statement: ${(error as Error).message}`, 400);
  } finally {
    db.close();
  }
}

export function listProjectDatabaseSnapshots(projectId: string, databaseId: string) {
  findDatabase(projectId, databaseId);
  return snapshotRows(databaseId).map((snapshot) => {
    const filePath = snapshotPath(projectId, databaseId, snapshot.id);
    return {
      id: snapshot.id,
      name: snapshot.name,
      createdAt: snapshot.createdAt,
      size: fs.existsSync(filePath) ? fs.statSync(filePath).size : 0,
    };
  });
}

export async function restoreProjectDatabaseSnapshot(projectId: string, databaseId: string, snapshotId: string) {
  const record = findDatabase(projectId, databaseId);
  const snapshot = sqlite.prepare("SELECT * FROM project_database_snapshots WHERE id=? AND databaseId=? AND projectId=?").get(snapshotId, databaseId, projectId) as SnapshotRow | undefined;
  if (!snapshot) fail("Database snapshot not found.", 404);
  const selectedSnapshot = snapshotPath(projectId, databaseId, snapshotId);
  if (!fs.existsSync(selectedSnapshot)) fail("Database snapshot file is missing.", 404);
  const target = databaseFile(projectId, record);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  let safetySnapshotSaved = false;
  if (fs.existsSync(target)) {
    if (fs.statSync(target).size > MAX_DATABASE_BYTES) fail("This database exceeds the 100 MB workspace limit.");
    const current = new DatabaseSync(target, { readOnly: true, timeout: 1000 });
    try { await createSnapshot(projectId, record, current, "Before database restore"); safetySnapshotSaved = true; }
    finally { current.close(); }
  }
  const temporary = `${target}.${randomUUID()}.restore`;
  const source = new DatabaseSync(selectedSnapshot, { readOnly: true, timeout: 1000 });
  try { await backup(source, temporary); }
  finally { source.close(); }
  const fallback = `${target}.${randomUUID()}.previous`;
  try {
    if (fs.existsSync(target)) fs.renameSync(target, fallback);
    fs.renameSync(temporary, target);
    try { fs.rmSync(fallback, { force: true }); } catch { /* The live database is restored; leave a recoverable old copy. */ }
  } catch (error) {
    if (!fs.existsSync(target) && fs.existsSync(fallback)) fs.renameSync(fallback, target);
    fs.rmSync(temporary, { force: true });
    throw error;
  }
  touchProject(projectId);
  activity(projectId, "Restored a SQLite database snapshot");
  return { ok: true, message: `Restored database snapshot "${snapshot.name}".${safetySnapshotSaved ? " The previous state was saved as a safety snapshot." : ""}` };
}
