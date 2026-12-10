import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import {
  createProjectDatabase,
  importProjectDatabaseCsv,
  inspectProjectDatabase,
  listProjectDatabaseSnapshots,
  listProjectDatabases,
  restoreProjectDatabaseSnapshot,
  runProjectDatabaseQuery,
  updateProjectDatabaseRecord,
} from "../src/lib/project-database";
import { createProject, projectDir, sqlite } from "../src/lib/local-store";

const projects = new Set<string>();

after(() => {
  for (const id of projects) {
    fs.rmSync(projectDir(id), { recursive: true, force: true });
    sqlite.prepare("DELETE FROM projects WHERE id=?").run(id);
  }
});

async function createDatabase() {
  const project = await createProject({ name: `sqlite-test-${Date.now()}`, templateId: "blank" });
  projects.add(project.id);
  const database = await createProjectDatabase(project.id, "app.sqlite");
  return { project, database };
}

test("creates a real SQLite database, inspects tables, and runs read and write statements", async () => {
  const { project, database } = await createDatabase();
  assert.equal(database.available, true);
  assert.ok(database.size > 0, "new databases must have a valid SQLite header");
  assert.match(database.path, /^data\/app\.sqlite$/);
  assert.equal(listProjectDatabases(project.id).length, 1);
  assert.equal(inspectProjectDatabase(project.id, database.id).tables.length, 0);

  const createTable = await runProjectDatabaseQuery(
    project.id,
    database.id,
    "CREATE TABLE records (id INTEGER PRIMARY KEY, value TEXT NOT NULL);",
  );
  assert.equal(createTable.write, true);
  assert.ok(createTable.snapshotId);
  const schema = inspectProjectDatabase(project.id, database.id);
  assert.equal(schema.tables[0]?.name, "records");
  assert.deepEqual(schema.tables[0]?.columns.map((column) => column.name), ["id", "value"]);

  const insert = await runProjectDatabaseQuery(project.id, database.id, "INSERT INTO records (value) VALUES ('alpha');");
  assert.equal(insert.changes, 1);
  assert.ok(insert.snapshotId);

  const query = await runProjectDatabaseQuery(project.id, database.id, "SELECT id, value FROM records WHERE value = 'alpha';");
  assert.deepEqual(query.rows, [{ id: 1, value: "alpha" }]);
  assert.equal(query.write, false);
  assert.equal(query.snapshotId, null);

  const snapshotBeforeUpdate = (await runProjectDatabaseQuery(
    project.id,
    database.id,
    "UPDATE records SET value = 'beta' WHERE id = 1;",
  )).snapshotId;
  assert.ok(snapshotBeforeUpdate);
  const changed = await runProjectDatabaseQuery(project.id, database.id, "SELECT value FROM records;");
  assert.equal(changed.rows[0]?.value, "beta");

  const restore = await restoreProjectDatabaseSnapshot(project.id, database.id, snapshotBeforeUpdate);
  assert.equal(restore.ok, true);
  const restored = await runProjectDatabaseQuery(project.id, database.id, "SELECT value FROM records;");
  assert.equal(restored.rows[0]?.value, "alpha");
  assert.ok((await listProjectDatabaseSnapshots(project.id, database.id)).length >= 5);
});

test("blocks multiple statements, external databases, unsafe pragmas, and SQLite internals", async () => {
  const { project, database } = await createDatabase();
  await runProjectDatabaseQuery(project.id, database.id, "CREATE TABLE records (value TEXT);");
  await assert.rejects(
    runProjectDatabaseQuery(project.id, database.id, "SELECT 1; DELETE FROM records;"),
    /Only one complete SQL statement/,
  );
  await assert.rejects(
    runProjectDatabaseQuery(project.id, database.id, "ATTACH DATABASE '/tmp/outside.sqlite' AS outside;"),
    /External databases/,
  );
  await assert.rejects(
    runProjectDatabaseQuery(project.id, database.id, "PRAGMA journal_mode=WAL;"),
    /PRAGMA settings/,
  );
  await assert.rejects(
    runProjectDatabaseQuery(project.id, database.id, "UPDATE sqlite_master SET name = 'damaged';"),
    /internal tables are read-only/,
  );
  const literal = await runProjectDatabaseQuery(project.id, database.id, "SELECT 'semi;colon' AS value;");
  assert.equal(literal.rows[0]?.value, "semi;colon");
});

test("creates automatic checkpoints before database writes and enforces safe SQLite filenames", async () => {
  const { project, database } = await createDatabase();
  await assert.rejects(createProjectDatabase(project.id, "../outside.sqlite"), /simple \.db/);
  await assert.rejects(createProjectDatabase(project.id, "app.sqlite"), /already exists/);
  const before = await listProjectDatabaseSnapshots(project.id, database.id);
  await runProjectDatabaseQuery(project.id, database.id, "CREATE TABLE notes (body TEXT);");
  const afterWrite = await listProjectDatabaseSnapshots(project.id, database.id);
  assert.equal(afterWrite.length, before.length + 1);
  assert.ok(afterWrite[0]?.size > 0);
});

test("imports quoted CSV values into a new text table with a pre-import snapshot", async () => {
  const { project, database } = await createDatabase();
  const csv = '\uFEFFName,"Notes, internal"\r\nAlice,"hello, world"\r\nBob,"He said ""yes"""\r\nCara,"line one\nline two"\r\nMallory,"\'; DROP TABLE contacts; --"\r\n';

  const imported = await importProjectDatabaseCsv(project.id, database.id, { tableName: "contacts", csv });
  assert.deepEqual(imported.columns, ["Name", "Notes, internal"]);
  assert.equal(imported.tableName, "contacts");
  assert.equal(imported.rowsImported, 4);
  assert.ok(imported.snapshotId);
  assert.ok((await listProjectDatabaseSnapshots(project.id, database.id)).some((snapshot) => snapshot.id === imported.snapshotId));

  const schema = inspectProjectDatabase(project.id, database.id);
  const table = schema.tables.find((entry) => entry.name === "contacts");
  assert.deepEqual(table?.columns.map((column) => [column.name, column.type]), [
    ["Name", "TEXT"],
    ["Notes, internal", "TEXT"],
  ]);
  assert.deepEqual(table?.foreignKeys, []);

  const values = await runProjectDatabaseQuery(
    project.id,
    database.id,
    'SELECT "Name", "Notes, internal" AS note FROM contacts ORDER BY rowid;',
  );
  assert.deepEqual(values.rows, [
    { Name: "Alice", note: "hello, world" },
    { Name: "Bob", note: 'He said "yes"' },
    { Name: "Cara", note: "line one\nline two" },
    { Name: "Mallory", note: "'; DROP TABLE contacts; --" },
  ]);
  await assert.rejects(
    importProjectDatabaseCsv(project.id, database.id, { tableName: "contacts", csv: "Name\nShould not replace rows\n" }),
    /already exists/,
  );
  const afterCollision = await runProjectDatabaseQuery(project.id, database.id, "SELECT count(*) AS count FROM contacts;");
  assert.equal(afterCollision.rows[0]?.count, 4);
  const restored = await restoreProjectDatabaseSnapshot(project.id, database.id, imported.snapshotId);
  assert.equal(restored.ok, true);
  assert.equal(inspectProjectDatabase(project.id, database.id).tables.length, 0);
});

test("rejects malformed CSV and unsafe target names without creating partial tables", async () => {
  const { project, database } = await createDatabase();
  await assert.rejects(
    importProjectDatabaseCsv(project.id, database.id, { tableName: "bad; DROP TABLE x", csv: "name\nvalue\n" }),
    /table name/,
  );
  await assert.rejects(
    importProjectDatabaseCsv(project.id, database.id, { tableName: "duplicate_headers", csv: "Name,name\nA,B\n" }),
    /unique/,
  );
  await assert.rejects(
    importProjectDatabaseCsv(project.id, database.id, { tableName: "uneven_rows", csv: "Name,Value\nA\n" }),
    /expected 2/,
  );
  await assert.rejects(
    importProjectDatabaseCsv(project.id, database.id, { tableName: "broken_quotes", csv: 'Name\n"unfinished\n' }),
    /unclosed quoted cell/,
  );
  await assert.rejects(
    importProjectDatabaseCsv(project.id, database.id, { tableName: "control_chars", csv: "Name\n\u0001\n" }),
    /control characters/,
  );
  await assert.rejects(
    importProjectDatabaseCsv(project.id, database.id, { tableName: "oversized_csv", csv: `Name\n${"é".repeat(1_048_577)}\n` }),
    /2 MB or smaller/,
  );
  assert.equal(inspectProjectDatabase(project.id, database.id).tables.length, 0);
});

test("reports declared foreign-key relationships in the database schema", async () => {
  const { project, database } = await createDatabase();
  await runProjectDatabaseQuery(project.id, database.id, "CREATE TABLE parent_records (id INTEGER PRIMARY KEY);");
  await runProjectDatabaseQuery(
    project.id,
    database.id,
    "CREATE TABLE child_records (parent_id INTEGER REFERENCES parent_records(id) ON DELETE CASCADE);",
  );
  const schema = inspectProjectDatabase(project.id, database.id);
  assert.deepEqual(schema.tables.find((table) => table.name === "child_records")?.foreignKeys, [{
    column: "parent_id",
    referencedTable: "parent_records",
    referencedColumn: "id",
    onUpdate: "NO ACTION",
    onDelete: "CASCADE",
  }]);
});

test("edits primary-keyed database rows with bound values and a pre-edit recovery snapshot", async () => {
  const { project, database } = await createDatabase();
  await runProjectDatabaseQuery(project.id, database.id, "CREATE TABLE records (account_id TEXT, item_id INTEGER, value TEXT, PRIMARY KEY (item_id, account_id));");
  await runProjectDatabaseQuery(project.id, database.id, "INSERT INTO records VALUES ('account-a', 7, 'before');");
  const keyOrder = inspectProjectDatabase(project.id, database.id).tables[0]?.columns
    .filter((column) => column.primaryKey).sort((a, b) => a.primaryKeyOrder - b.primaryKeyOrder).map((column) => column.name);
  assert.deepEqual(keyOrder, ["item_id", "account_id"]);

  const changed = await updateProjectDatabaseRecord(project.id, database.id, {
    table: "records",
    primaryKeyColumns: ["item_id", "account_id"],
    primaryKeyValues: [7, "account-a"],
    columns: ["value"],
    values: ["after'); DELETE FROM records; --"],
  });
  assert.equal(changed.ok, true);
  assert.equal(changed.changes, 1);
  assert.ok((await listProjectDatabaseSnapshots(project.id, database.id)).some((snapshot) => snapshot.id === changed.snapshotId));
  assert.deepEqual(
    (await runProjectDatabaseQuery(project.id, database.id, "SELECT account_id, item_id, value FROM records;")).rows,
    [{ account_id: "account-a", item_id: 7, value: "after'); DELETE FROM records; --" }],
  );

  await assert.rejects(updateProjectDatabaseRecord(project.id, database.id, {
    table: "records",
    primaryKeyColumns: ["item_id", "account_id"],
    primaryKeyValues: [7, "account-a"],
    columns: ["value); DELETE FROM records; --"],
    values: ["unsafe"],
  }), /Only visible non-primary-key columns/);
  await runProjectDatabaseQuery(project.id, database.id, "CREATE TABLE no_key (value TEXT);");
  await assert.rejects(updateProjectDatabaseRecord(project.id, database.id, {
    table: "no_key",
    primaryKeyColumns: ["rowid"],
    primaryKeyValues: [1],
    columns: ["value"],
    values: ["cannot edit"],
  }), /requires a non-binary primary key/);
});
