import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, Check, ChevronRight, Database, Download, FileCode2, HardDrive, Link2, Loader2, RotateCcw,
  Table2, TerminalSquare, Upload,
} from "lucide-react";
import {
  getInspectProjectDatabaseQueryKey, getListProjectDatabasesQueryKey, getListProjectDatabaseSnapshotsQueryKey,
  useCreateProjectDatabase, useInspectProjectDatabase, useListProjectDatabases,
  useImportProjectDatabaseCsv, useListProjectDatabaseSnapshots, useRestoreProjectDatabaseSnapshot, useRunProjectDatabaseQuery,
  useUpdateProjectDatabaseRecord,
  type ProjectDatabase, type ProjectDatabaseQueryResult,
} from "@workspace/api-client-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiBase, errMsg } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";

const databaseNamePattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,58}\.(db|sqlite|sqlite3)$/;

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeStyle: "short",
  }).format(date);
}

function ValueCell({ value }: { value: unknown }) {
  if (value === null) return <span className="text-muted-foreground/60 italic">NULL</span>;
  if (typeof value === "object") return <span className="whitespace-pre-wrap">{JSON.stringify(value)}</span>;
  return <>{String(value)}</>;
}

function downloadCsv(result: ProjectDatabaseQueryResult, filename: string) {
  const escapeCell = (value: unknown) => {
    let text = value === null || value === undefined
      ? ""
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
    if (/^[\t\r\n ]*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const lines = [
    result.columns.map(escapeCell).join(","),
    ...result.rows.map((row) => result.columns.map((column) => escapeCell(row[column])).join(",")),
  ];
  const blob = new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function LoadingRows() {
  return (
    <div className="space-y-2 p-3" aria-label="Loading database data">
      {[0, 1, 2].map((row) => <div key={row} className="flex gap-2">{[0, 1, 2].map((cell) =>
        <div key={cell} className="h-5 flex-1 animate-pulse rounded-sm bg-muted/70" />)}</div>)}
    </div>
  );
}

export function DatabasePanel({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const databaseList = useListProjectDatabases(projectId, {
    query: { queryKey: getListProjectDatabasesQueryKey(projectId) },
  });
  const [selectedId, setSelectedId] = useState("");
  const [newName, setNewName] = useState("");
  const [sql, setSql] = useState("");
  const [csvText, setCsvText] = useState("");
  const [csvFileName, setCsvFileName] = useState("");
  const [csvTableName, setCsvTableName] = useState("");
  const [queryToConfirm, setQueryToConfirm] = useState<string | null>(null);
  const [snapshotToRestore, setSnapshotToRestore] = useState<{ id: string; name: string } | null>(null);
  const [result, setResult] = useState<ProjectDatabaseQueryResult | null>(null);
  const [browseTable, setBrowseTable] = useState<string | null>(null);
  const [recordToEdit, setRecordToEdit] = useState<{ table: string; row: Record<string, unknown> } | null>(null);
  const [recordValues, setRecordValues] = useState<Record<string, string | null>>({});
  const csvInputRef = useRef<HTMLInputElement>(null);
  const databases = useMemo(() => databaseList.data ?? [], [databaseList.data]);
  const selected = databases.find((database) => database.id === selectedId) ?? null;
  const activeId = selected?.id ?? "";

  useEffect(() => {
    if (!databases.length) {
      setSelectedId("");
      return;
    }
    if (!databases.some((database) => database.id === selectedId)) setSelectedId(databases[0].id);
  }, [databases, selectedId]);

  const schema = useInspectProjectDatabase(projectId, activeId, {
    query: { enabled: !!activeId, queryKey: getInspectProjectDatabaseQueryKey(projectId, activeId) },
  });
  const snapshots = useListProjectDatabaseSnapshots(projectId, activeId, {
    query: { enabled: !!activeId, queryKey: getListProjectDatabaseSnapshotsQueryKey(projectId, activeId) },
  });
  const createDatabase = useCreateProjectDatabase();
  const importCsv = useImportProjectDatabaseCsv();
  const runQuery = useRunProjectDatabaseQuery();
  const restoreSnapshot = useRestoreProjectDatabaseSnapshot();
  const updateRecord = useUpdateProjectDatabaseRecord();
  const validName = databaseNamePattern.test(newName.trim());
  const validCsvTableName = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(csvTableName.trim())
    && !csvTableName.trim().toLowerCase().startsWith("sqlite_");
  const relationships = useMemo(
    () => schema.data?.tables.flatMap((table) => table.foreignKeys.map((foreignKey) => ({
      sourceTable: table.name,
      sourceColumn: foreignKey.column,
      targetTable: foreignKey.referencedTable,
      targetColumn: foreignKey.referencedColumn,
      onUpdate: foreignKey.onUpdate,
      onDelete: foreignKey.onDelete,
    }))) ?? [],
    [schema.data],
  );
  const browsedTableSchema = schema.data?.tables.find((table) => table.name === browseTable) ?? null;
  const browsePrimaryKeys = browsedTableSchema?.columns.filter((column) => column.primaryKey)
    .sort((a, b) => a.primaryKeyOrder - b.primaryKeyOrder) ?? [];
  const canEditBrowsedRows = browsePrimaryKeys.length > 0 &&
    !browsePrimaryKeys.some((column) => /\bBLOB\b/i.test(column.type)) &&
    !!browsedTableSchema?.columns.some((column) => !column.primaryKey && !/\bBLOB\b/i.test(column.type));

  const invalidateDatabaseState = () => {
    void qc.invalidateQueries({ queryKey: getListProjectDatabasesQueryKey(projectId) });
    if (!activeId) return;
    void qc.invalidateQueries({ queryKey: getInspectProjectDatabaseQueryKey(projectId, activeId) });
    void qc.invalidateQueries({ queryKey: getListProjectDatabaseSnapshotsQueryKey(projectId, activeId) });
  };

  const chooseCsv = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast({ title: "CSV is too large", description: "Choose a CSV file that is 2 MB or smaller.", variant: "destructive" });
      if (csvInputRef.current) csvInputRef.current.value = "";
      return;
    }
    try {
      const content = await file.text();
      setCsvText(content);
      setCsvFileName(file.name);
      const suggestedName = file.name
        .replace(/\.csv$/i, "")
        .replace(/[^a-zA-Z0-9_]/g, "_")
        .replace(/^[^a-zA-Z_]/, "_")
        .slice(0, 63);
      setCsvTableName(suggestedName || "imported_data");
    } catch (error) {
      toast({ title: "Could not read CSV", description: errMsg(error), variant: "destructive" });
    }
  };

  const submitCsvImport = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeId || !csvText || !validCsvTableName || importCsv.isPending) return;
    importCsv.mutate({ id: projectId, databaseId: activeId, data: { tableName: csvTableName.trim(), csv: csvText } }, {
      onSuccess: (response) => {
        setCsvText("");
        setCsvFileName("");
        setCsvTableName("");
        setResult(null);
        if (csvInputRef.current) csvInputRef.current.value = "";
        invalidateDatabaseState();
        toast({
          title: "CSV imported",
          description: `Created ${response.tableName} with ${response.rowsImported} rows. A recovery snapshot was saved.`,
        });
      },
      onError: (error) => toast({ title: "CSV import failed", description: errMsg(error), variant: "destructive" }),
    });
  };

  const create = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newName.trim();
    if (!databaseNamePattern.test(name) || createDatabase.isPending) return;
    createDatabase.mutate({ id: projectId, data: { name } }, {
      onSuccess: (created) => {
        setNewName("");
        setSelectedId(created.id);
        setResult(null);
        void qc.invalidateQueries({ queryKey: getListProjectDatabasesQueryKey(projectId) });
        void qc.invalidateQueries({ queryKey: getInspectProjectDatabaseQueryKey(projectId, created.id) });
        void qc.invalidateQueries({ queryKey: getListProjectDatabaseSnapshotsQueryKey(projectId, created.id) });
        toast({ title: "Database created", description: created.path });
      },
      onError: (error) => toast({ title: "Could not create database", description: errMsg(error), variant: "destructive" }),
    });
  };

  const submitQuery = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const statement = sql.trim();
    if (!statement || !activeId || statement.length > 10000 || runQuery.isPending) return;
    setQueryToConfirm(statement);
  };

  const confirmQuery = () => {
    if (!queryToConfirm || !activeId) return;
    const statement = queryToConfirm;
    setQueryToConfirm(null);
    setResult(null);
    setBrowseTable(null);
    runQuery.mutate({ id: projectId, databaseId: activeId, data: { sql: statement } }, {
      onSuccess: (queryResult) => {
        setResult(queryResult);
        setSql("");
        invalidateDatabaseState();
      },
      onError: (error) => toast({ title: "SQL statement failed", description: errMsg(error), variant: "destructive" }),
    });
  };

  const browseTableData = (tableName: string) => {
    if (!activeId || runQuery.isPending) return;
    const quotedTable = `"${tableName.replaceAll('"', '""')}"`;
    setResult(null);
    setBrowseTable(tableName);
    runQuery.mutate({ id: projectId, databaseId: activeId, data: { sql: `SELECT * FROM ${quotedTable} LIMIT 100;` } }, {
      onSuccess: (queryResult) => setResult(queryResult),
      onError: (error) => {
        setBrowseTable(null);
        toast({ title: "Could not load table rows", description: errMsg(error), variant: "destructive" });
      },
    });
  };

  const beginRecordEdit = (tableName: string, row: Record<string, unknown>) => {
    setRecordToEdit({ table: tableName, row });
    const table = schema.data?.tables.find((item) => item.name === tableName);
    const keys = new Set(table?.columns.filter((column) => column.primaryKey).map((column) => column.name) ?? []);
    setRecordValues(Object.fromEntries(
      (table?.columns ?? []).filter((column) => !keys.has(column.name) && !/\bBLOB\b/i.test(column.type))
        .map((column) => [column.name, row[column.name] === null ? null : String(row[column.name] ?? "")]),
    ));
  };

  const saveRecordEdit = () => {
    if (!recordToEdit || !activeId || updateRecord.isPending) return;
    const table = schema.data?.tables.find((item) => item.name === recordToEdit.table);
    if (!table) return;
    const primaryKeyColumns = table.columns.filter((column) => column.primaryKey)
      .sort((a, b) => a.primaryKeyOrder - b.primaryKeyOrder);
    const keys = new Set(primaryKeyColumns.map((column) => column.name));
    const changed = table.columns.filter((column) => !keys.has(column.name) && !/\bBLOB\b/i.test(column.type))
      .filter((column) => {
        const previous = recordToEdit.row[column.name] === null ? null : String(recordToEdit.row[column.name] ?? "");
        return recordValues[column.name] !== previous;
      });
    if (!changed.length) {
      setRecordToEdit(null);
      return;
    }
    const primaryKeyValues = primaryKeyColumns.map((column) => recordToEdit.row[column.name] as string | number | boolean | null);
    if (primaryKeyValues.some((value) => value === undefined || (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean" && value !== null))) {
      toast({ title: "Could not identify this row", description: "Refresh the table and choose the row again.", variant: "destructive" });
      return;
    }
    const tableName = recordToEdit.table;
    updateRecord.mutate({
      id: projectId,
      databaseId: activeId,
      data: {
        table: tableName,
        primaryKeyColumns: primaryKeyColumns.map((column) => column.name),
        primaryKeyValues,
        columns: changed.map((column) => column.name),
        values: changed.map((column) => recordValues[column.name]),
      },
    }, {
      onSuccess: (response) => {
        setRecordToEdit(null);
        setResult(null);
        invalidateDatabaseState();
        toast({ title: "Record updated", description: `One row changed. A recovery snapshot was saved (${response.snapshotId.slice(0, 8)}).` });
        browseTableData(tableName);
      },
      onError: (error) => toast({ title: "Record update failed", description: errMsg(error), variant: "destructive" }),
    });
  };

  const doRestore = () => {
    if (!snapshotToRestore || !activeId || restoreSnapshot.isPending) return;
    const target = snapshotToRestore;
    restoreSnapshot.mutate({ id: projectId, databaseId: activeId, data: { snapshotId: target.id } }, {
      onSuccess: (response) => {
        setSnapshotToRestore(null);
        setResult(null);
        invalidateDatabaseState();
        toast({ title: response.ok ? "Checkpoint restored" : "Restore was not completed", description: response.message,
          variant: response.ok ? undefined : "destructive" });
      },
      onError: (error) => toast({ title: "Restore failed", description: errMsg(error), variant: "destructive" }),
    });
  };

  const displayedResult = result;

  return (
    <div className="flex h-full min-h-0 flex-col bg-card/40 text-foreground" data-testid="panel-database">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs">
        <Database className="h-3.5 w-3.5 text-primary" />
        <span className="font-medium">Project database</span>
        <span className="ml-auto rounded border border-primary/20 bg-primary/5 px-1.5 py-0.5 text-[9px] font-mono uppercase tracking-wider text-primary">local</span>
      </div>

      <section className="shrink-0 border-b p-3">
        <div className="mb-2 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-muted-foreground">SQLite files</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">Stored with this project, not in the cloud.</p>
          </div>
          <span className="font-mono text-[10px] text-muted-foreground">{databases.length} {databases.length === 1 ? "database" : "databases"}</span>
        </div>
        <form onSubmit={create} className="flex gap-1.5">
          <input
            data-testid="input-database-name"
            aria-label="New database filename"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            maxLength={64}
            placeholder="catalog.sqlite"
            className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2.5 font-mono text-[11px] outline-none placeholder:text-muted-foreground/50 focus:border-primary/60"
          />
          <button data-testid="button-create-database" disabled={!validName || createDatabase.isPending}
            className="flex h-8 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground transition disabled:cursor-not-allowed disabled:opacity-40">
            {createDatabase.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Database className="h-3 w-3" />}
            Create
          </button>
        </form>
        <p className="mt-1.5 text-[10px] text-muted-foreground">5–64 characters · .db, .sqlite or .sqlite3</p>
        {databaseList.isLoading && <LoadingRows />}
        {databaseList.isError && (
          <div className="mt-2 rounded-md border border-destructive/25 bg-destructive/5 p-2.5 text-[11px]" data-testid="status-databases-error">
            <div className="flex items-center gap-1.5 text-destructive"><AlertTriangle className="h-3.5 w-3.5" />Could not reach the local database service.</div>
            <p className="mt-1 text-muted-foreground">{errMsg(databaseList.error)}</p>
            <button onClick={() => { void databaseList.refetch(); }} className="mt-2 text-primary hover:underline">Retry connection</button>
          </div>
        )}
        {!databaseList.isLoading && !databaseList.isError && databases.length === 0 && (
          <div className="mt-2 rounded-md border border-dashed p-3 text-center" data-testid="status-databases-empty">
            <HardDrive className="mx-auto h-4 w-4 text-muted-foreground" />
            <p className="mt-1 text-[11px] font-medium">No project databases yet</p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">Create a SQLite file to inspect its schema and run SQL.</p>
          </div>
        )}
        {databases.length > 0 && (
          <div className="mt-2 space-y-1">
            {databases.map((database: ProjectDatabase) => (
              <button key={database.id} data-testid={`button-select-database-${database.id}`} onClick={() => {
                setSelectedId(database.id);
                setResult(null);
                setBrowseTable(null);
                setRecordToEdit(null);
              }}
                className={cn("flex w-full items-center gap-2 rounded-md border px-2.5 py-2 text-left transition-colors",
                  selected?.id === database.id ? "border-primary/35 bg-primary/5" : "border-transparent hover:border-border hover:bg-muted/50")}>
                <Database className={cn("h-3.5 w-3.5 shrink-0", selected?.id === database.id ? "text-primary" : "text-muted-foreground")} />
                <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{database.name}</span>
                <span className="shrink-0 text-[10px] text-muted-foreground">{formatBytes(database.size)}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {selected && (
          <>
            <section className="border-b p-3">
              <div className="mb-2 flex items-center gap-2">
                <Table2 className="h-3.5 w-3.5 text-primary" />
                <h3 className="text-[10px] font-mono uppercase tracking-[0.14em] text-muted-foreground">Schema</h3>
                {schema.isFetching && <Loader2 className="ml-auto h-3 w-3 animate-spin text-muted-foreground" />}
              </div>
              <div className="mb-2 truncate font-mono text-[10px] text-muted-foreground" title={selected.path}>{selected.path}</div>
              {schema.isLoading ? <LoadingRows /> : schema.isError ? (
                <div className="rounded-md border border-destructive/25 bg-destructive/5 p-2.5 text-[11px]" data-testid="status-schema-error">
                  <p className="text-destructive">Schema inspection unavailable.</p>
                  <p className="mt-1 text-muted-foreground">{errMsg(schema.error)}</p>
                  <button onClick={() => { void schema.refetch(); }} className="mt-2 text-primary hover:underline">Retry inspection</button>
                </div>
              ) : schema.data ? (
                <div className="space-y-2" data-testid="database-schema">
                  <div className="flex items-center justify-between rounded-md bg-muted/40 px-2 py-1.5 text-[10px]">
                    <span>{schema.data.tables.length} tables</span>
                    <span className="text-muted-foreground">Created {formatDate(schema.data.database.createdAt)}</span>
                  </div>
                  <div className="rounded-md border p-2" data-testid="database-relationships">
                    <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-medium">
                      <Link2 className="h-3 w-3 text-primary" />
                      <span>Declared relationships</span>
                      <span className="ml-auto text-muted-foreground">{relationships.length}</span>
                    </div>
                    {relationships.length ? (
                      <div className="space-y-1">
                        {relationships.map((relationship, index) => (
                          <div key={`${relationship.sourceTable}-${relationship.sourceColumn}-${index}`}
                            className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 text-[9px]">
                            <span className="truncate font-mono" title={`${relationship.sourceTable}.${relationship.sourceColumn}`}>
                              {relationship.sourceTable}.{relationship.sourceColumn}
                            </span>
                            <span className="text-muted-foreground">→</span>
                            <span className="truncate text-right font-mono" title={`${relationship.targetTable}.${relationship.targetColumn ?? "primary key"}`}>
                              {relationship.targetTable}.{relationship.targetColumn ?? "primary key"}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[9px] leading-relaxed text-muted-foreground">No foreign-key relationships are declared in this database.</p>
                    )}
                  </div>
                  {schema.data.tables.length === 0 ? (
                    <p className="rounded-md border border-dashed p-3 text-center text-[11px] text-muted-foreground">This database has no tables.</p>
                  ) : schema.data.tables.map((table) => (
                    <div key={table.name} className="overflow-hidden rounded-md border" data-testid={`table-schema-${table.name}`}>
                      <div className="flex items-center gap-1.5 border-b bg-muted/30 px-2 py-1.5">
                        <ChevronRight className="h-3 w-3 text-primary" />
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{table.name}</span>
                        <span className="text-[9px] text-muted-foreground">{table.rowCount} rows</span>
                        <button type="button" data-testid={`button-browse-table-${table.name}`}
                          disabled={runQuery.isPending}
                          onClick={() => browseTableData(table.name)}
                          className="rounded border px-1.5 py-0.5 text-[9px] text-muted-foreground transition hover:border-primary/40 hover:text-primary disabled:opacity-40">
                          {runQuery.isPending && browseTable === table.name ? "Loading…" : "Browse"}
                        </button>
                      </div>
                      {table.columns.length === 0 ? <p className="p-2 text-[10px] text-muted-foreground">No column metadata returned.</p> : (
                        <div className="divide-y divide-border/70">
                          {table.columns.map((column) => (
                            <div key={column.name} className="flex items-center gap-1.5 px-2 py-1 text-[10px]">
                              <span className="min-w-0 flex-1 truncate font-mono">{column.name}</span>
                              <span className="text-muted-foreground">{column.type || "untyped"}</span>
                              {column.primaryKey && <span className="rounded bg-primary/10 px-1 text-[8px] uppercase text-primary">pk</span>}
                              {column.notNull && <span className="text-[8px] uppercase text-muted-foreground">required</span>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : null}
              {selected.available && (
                <a href={`${apiBase}/api/projects/${projectId}/databases/${activeId}/export`} download
                  data-testid="link-export-database" className="mt-2 inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[10px] text-muted-foreground transition hover:bg-muted hover:text-foreground">
                  <Download className="h-3 w-3" />Download SQLite file
                </a>
              )}
            </section>

            <section className="border-b p-3" data-testid="database-csv-import">
              <div className="mb-1.5 flex items-center gap-2">
                <Upload className="h-3.5 w-3.5 text-primary" />
                <h3 className="text-[10px] font-mono uppercase tracking-[0.14em] text-muted-foreground">Import CSV</h3>
              </div>
              <p className="mb-2 text-[10px] leading-relaxed text-muted-foreground">
                Creates a new table with text values. Existing tables are never overwritten; a recovery snapshot is saved first.
              </p>
              <input ref={csvInputRef} type="file" accept=".csv,text/csv" className="hidden" aria-label="Choose a CSV file"
                onChange={(event) => { void chooseCsv(event.target.files?.[0]); }} />
              <form onSubmit={submitCsvImport} className="space-y-2">
                <div className="flex min-w-0 items-center gap-2">
                  <button type="button" onClick={() => csvInputRef.current?.click()} disabled={importCsv.isPending}
                    className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[10px] transition hover:bg-muted disabled:opacity-50">
                    <Upload className="h-3 w-3" />Choose CSV
                  </button>
                  <span className="truncate text-[9px] text-muted-foreground" title={csvFileName}>
                    {csvFileName || "No file selected · 2 MB max"}
                  </span>
                </div>
                <label className="block text-[9px] text-muted-foreground">
                  New table name
                  <input value={csvTableName} onChange={(event) => setCsvTableName(event.target.value)} maxLength={63}
                    aria-label="CSV destination table name" placeholder="imported_data"
                    className="mt-1 h-7 w-full rounded-md border bg-background px-2 font-mono text-[10px] text-foreground outline-none focus:border-primary/60" />
                </label>
                <button type="submit" disabled={!csvText || !validCsvTableName || importCsv.isPending}
                  className="flex h-7 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-2 text-[10px] font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-40">
                  {importCsv.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
                  {importCsv.isPending ? "Importing CSV…" : "Import to new table"}
                </button>
              </form>
              {importCsv.isPending && <p className="mt-1.5 text-[9px] text-muted-foreground" role="status">Saving a database checkpoint, then importing rows.</p>}
            </section>

            <section className="border-b p-3">
              <div className="mb-2 flex items-center gap-2">
                <TerminalSquare className="h-3.5 w-3.5 text-primary" />
                <h3 className="text-[10px] font-mono uppercase tracking-[0.14em] text-muted-foreground">SQL console</h3>
                <span className="ml-auto text-[9px] text-muted-foreground">single statement · max 10,000 chars</span>
              </div>
              <form onSubmit={submitQuery}>
                <textarea data-testid="textarea-database-sql" aria-label="SQL statement" value={sql} maxLength={10000}
                  onChange={(event) => setSql(event.target.value)} spellCheck={false}
                  placeholder={"SELECT name FROM sqlite_master WHERE type = 'table';"}
                  className="min-h-[96px] w-full resize-y rounded-md border bg-background p-2.5 font-mono text-[11px] leading-relaxed outline-none placeholder:text-muted-foreground/45 focus:border-primary/60" />
                <div className="mt-1.5 flex items-center justify-between">
                  <span className="font-mono text-[9px] text-muted-foreground">{sql.length.toLocaleString()} / 10,000</span>
                  <button data-testid="button-submit-database-sql" type="submit" disabled={!sql.trim() || runQuery.isPending}
                    className="flex h-7 items-center gap-1.5 rounded-md bg-primary px-2.5 text-[10px] font-medium text-primary-foreground disabled:opacity-40">
                    {runQuery.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileCode2 className="h-3 w-3" />}
                    {runQuery.isPending ? "Waiting for local service" : "Review statement"}
                  </button>
                </div>
              </form>
              {runQuery.isError && <p className="mt-2 rounded border border-destructive/25 bg-destructive/5 p-2 text-[10px] text-destructive" data-testid="status-query-error">{errMsg(runQuery.error)}</p>}
              {runQuery.isPending && <p className="mt-2 text-[10px] text-muted-foreground" role="status">The local SQLite service is processing this request.</p>}
            </section>

            {displayedResult && (
              <section className="border-b p-3" data-testid="database-query-result">
                <div className="mb-2 flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-primary" />
                  <h3 className="min-w-0 truncate text-[10px] font-mono uppercase tracking-[0.14em]">
                    {browseTable ? `Rows · ${browseTable}` : "Statement result"}
                  </h3>
                  {browseTable && <span className="text-[9px] text-muted-foreground">first 100</span>}
                  {displayedResult.columns.length > 0 && (
                    <button data-testid="button-export-query-csv"
                      onClick={() => downloadCsv(displayedResult, `${selected?.name.replace(/\.(?:db|sqlite3?)$/i, "") ?? "query"}-result.csv`)}
                      className="ml-auto inline-flex items-center gap-1 rounded border px-2 py-1 text-[9px] text-muted-foreground transition hover:bg-muted hover:text-foreground">
                      <Download className="h-3 w-3" />Download CSV
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                  <div className="rounded bg-muted/40 p-2"><span className="text-muted-foreground">Rows returned</span><strong className="mt-0.5 block font-mono">{displayedResult.rows.length}</strong></div>
                  <div className="rounded bg-muted/40 p-2"><span className="text-muted-foreground">Changes</span><strong className="mt-0.5 block font-mono">{displayedResult.changes}</strong></div>
                  <div className="rounded bg-muted/40 p-2"><span className="text-muted-foreground">Last insert row ID</span><strong className="mt-0.5 block font-mono">{displayedResult.lastInsertRowid}</strong></div>
                  <div className="rounded bg-muted/40 p-2"><span className="text-muted-foreground">Statement type</span><strong className="mt-0.5 block font-mono">{displayedResult.write ? "write" : "read"}</strong></div>
                </div>
                {displayedResult.snapshotId && (
                  <p className="mt-2 flex items-center gap-1.5 rounded border border-primary/20 bg-primary/5 p-2 text-[10px] text-primary" data-testid="text-query-snapshot">
                    <Check className="h-3 w-3 shrink-0" />Auto-checkpoint before write: <code className="truncate">{displayedResult.snapshotId}</code>
                  </p>
                )}
                {displayedResult.truncated && <p className="mt-2 flex items-center gap-1 text-[10px] text-warn"><AlertTriangle className="h-3 w-3" />Result rows were truncated at 500; the CSV contains only these visible rows.</p>}
                {displayedResult.columns.length > 0 ? (
                  <>
                    <div className="mt-2 max-h-64 overflow-auto rounded-md border" data-testid="table-query-results">
                      <table className="w-full border-collapse text-left font-mono text-[9px]">
                        <thead className="sticky top-0 bg-muted">
                          <tr>
                            {displayedResult.columns.map((column, index) => <th key={`${column}-${index}`} className="border-b px-2 py-1.5 font-medium text-muted-foreground">{column}</th>)}
                            {browseTable && canEditBrowsedRows && <th className="border-b px-2 py-1.5 font-medium text-muted-foreground">Edit</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {displayedResult.rows.map((row, rowIndex) => <tr key={rowIndex} className="border-b last:border-0">
                            {displayedResult.columns.map((column, columnIndex) => <td key={`${column}-${columnIndex}`} className="max-w-48 truncate px-2 py-1.5 align-top"><ValueCell value={row[column]} /></td>)}
                            {browseTable && canEditBrowsedRows && <td className="px-2 py-1.5 align-top">
                              <button type="button" data-testid={`button-edit-row-${rowIndex}`} onClick={() => beginRecordEdit(browseTable, row)}
                                className="rounded border px-1.5 py-0.5 text-[9px] text-muted-foreground transition hover:border-primary/40 hover:text-primary">
                                Edit
                              </button>
                            </td>}
                          </tr>)}
                        </tbody>
                      </table>
                      {displayedResult.rows.length === 0 && <p className="p-3 text-center text-[10px] text-muted-foreground">No rows returned.</p>}
                    </div>
                  {browseTable && !canEditBrowsedRows && <p className="mt-2 text-[9px] text-muted-foreground">Inline editing needs a non-binary primary key and at least one non-BLOB column. Use the SQL console for other tables.</p>}
                  </>
                ) : <p className="mt-2 rounded border border-dashed p-3 text-center text-[10px] text-muted-foreground">This statement returned no columns.</p>}
              </section>
            )}

            <section className="p-3">
              <div className="mb-2 flex items-center gap-2">
                <RotateCcw className="h-3.5 w-3.5 text-primary" />
                <h3 className="text-[10px] font-mono uppercase tracking-[0.14em] text-muted-foreground">Auto-checkpoints</h3>
                <span className="ml-auto text-[9px] text-muted-foreground">{snapshots.data?.length ?? 0}</span>
              </div>
              <p className="mb-2 text-[10px] leading-relaxed text-muted-foreground">A local snapshot is created before SQL writes. Restore one to return this database to that point.</p>
              {snapshots.isLoading ? <LoadingRows /> : snapshots.isError ? (
                <div className="rounded-md border border-destructive/25 bg-destructive/5 p-2.5 text-[10px]" data-testid="status-snapshots-error">
                  <p className="text-destructive">Checkpoint list unavailable.</p>
                  <p className="mt-1 text-muted-foreground">{errMsg(snapshots.error)}</p>
                  <button onClick={() => { void snapshots.refetch(); }} className="mt-2 text-primary hover:underline">Retry checkpoints</button>
                </div>
              ) : !snapshots.data?.length ? (
                <div className="rounded-md border border-dashed p-3 text-center text-[10px] text-muted-foreground" data-testid="status-snapshots-empty">
                  No auto-checkpoints have been reported for this database.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {snapshots.data.map((snapshot) => (
                    <div key={snapshot.id} className="flex items-center gap-2 rounded-md border p-2" data-testid={`row-database-snapshot-${snapshot.id}`}>
                      <HardDrive className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[10px] font-medium">{snapshot.name}</p>
                        <p className="mt-0.5 text-[9px] text-muted-foreground">{formatDate(snapshot.createdAt)} · {formatBytes(snapshot.size)}</p>
                      </div>
                      <button data-testid={`button-restore-database-snapshot-${snapshot.id}`} disabled={restoreSnapshot.isPending}
                        onClick={() => setSnapshotToRestore({ id: snapshot.id, name: snapshot.name })}
                        className="flex h-7 shrink-0 items-center gap-1 rounded border px-2 text-[9px] text-muted-foreground transition hover:border-primary/40 hover:text-primary disabled:opacity-40">
                        <RotateCcw className="h-3 w-3" />Restore
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
        {!selected && !databaseList.isLoading && !databaseList.isError && databases.length === 0 && (
          <div className="grid min-h-40 place-items-center p-5 text-center">
            <div><Database className="mx-auto h-6 w-6 text-muted-foreground/60" /><p className="mt-2 text-xs font-medium">Waiting for a local database</p><p className="mt-1 max-w-56 text-[10px] leading-relaxed text-muted-foreground">Once created, tables, checkpoints and query results will appear here.</p></div>
          </div>
        )}
      </div>

      <Dialog open={!!recordToEdit} onOpenChange={(open) => {
        if (!open && !updateRecord.isPending) setRecordToEdit(null);
      }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Edit database record</DialogTitle>
            <DialogDescription>
              Update one row using its primary key. NexBuildIQ saves a database snapshot before applying the change.
            </DialogDescription>
          </DialogHeader>
          {recordToEdit && (() => {
            const table = schema.data?.tables.find((item) => item.name === recordToEdit.table);
            const primaryKeys = table?.columns.filter((column) => column.primaryKey)
              .sort((a, b) => a.primaryKeyOrder - b.primaryKeyOrder) ?? [];
            const editable = table?.columns.filter((column) =>
              !column.primaryKey && !/\bBLOB\b/i.test(column.type),
            ) ?? [];
            return (
              <div className="space-y-3">
                <div className="rounded border bg-muted/30 p-2 text-[10px]" data-testid="database-record-key">
                  <p className="mb-1 font-medium">Primary key · read only</p>
                  <div className="space-y-1 font-mono">
                    {primaryKeys.map((column) => <div key={column.name} className="flex gap-2">
                      <span className="text-muted-foreground">{column.name}</span>
                      <span className="min-w-0 break-all"><ValueCell value={recordToEdit.row[column.name]} /></span>
                    </div>)}
                  </div>
                </div>
                {editable.map((column) => {
                  const value = recordValues[column.name] ?? null;
                  return (
                    <label key={column.name} className="block text-[10px]">
                      <span className="flex items-center gap-2">
                        <span className="font-mono font-medium">{column.name}</span>
                        <span className="text-muted-foreground">{column.type || "untyped"}</span>
                        {column.notNull && <span className="text-muted-foreground">required</span>}
                      </span>
                      <span className="mt-1 flex gap-1.5">
                        <input data-testid={`input-edit-record-${column.name}`} value={value ?? ""}
                          disabled={updateRecord.isPending || value === null}
                          onChange={(event) => setRecordValues((current) => ({ ...current, [column.name]: event.target.value }))}
                          className="h-8 min-w-0 flex-1 rounded border bg-background px-2 font-mono text-[11px] outline-none focus:border-primary/60 disabled:opacity-60" />
                        {!column.notNull && <button type="button" disabled={updateRecord.isPending}
                          onClick={() => setRecordValues((current) => ({
                            ...current,
                            [column.name]: current[column.name] === null ? "" : null,
                          }))}
                          className="rounded border px-2 text-[9px] text-muted-foreground hover:text-foreground disabled:opacity-40">
                          {value === null ? "Enter value" : "Set NULL"}
                        </button>}
                      </span>
                    </label>
                  );
                })}
                {editable.length === 0 && <p className="text-[11px] text-muted-foreground">This table has no inline-editable fields. Use the SQL console instead.</p>}
              </div>
            );
          })()}
          <DialogFooter>
            <button type="button" onClick={() => setRecordToEdit(null)} disabled={updateRecord.isPending}
              className="rounded-md border px-3 py-2 text-xs text-muted-foreground hover:bg-muted disabled:opacity-40">
              Cancel
            </button>
            <button type="button" data-testid="button-save-record" onClick={saveRecordEdit}
              disabled={!recordToEdit || updateRecord.isPending || !canEditBrowsedRows}
              className="rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground disabled:opacity-40">
              {updateRecord.isPending ? "Saving…" : "Save record"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!queryToConfirm} onOpenChange={(open) => !open && setQueryToConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Run this SQL statement?</AlertDialogTitle>
            <AlertDialogDescription>Review the statement before it is sent to the local SQLite service. Writes create an automatic checkpoint first.</AlertDialogDescription>
          </AlertDialogHeader>
          <pre className="max-h-56 overflow-auto rounded-md border bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">{queryToConfirm}</pre>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-database-query">Cancel</AlertDialogCancel>
            <AlertDialogAction data-testid="button-confirm-database-query" disabled={runQuery.isPending} onClick={(event) => {
              event.preventDefault();
              confirmQuery();
            }}>Run statement</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!snapshotToRestore} onOpenChange={(open) => !open && setSnapshotToRestore(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore database checkpoint?</AlertDialogTitle>
            <AlertDialogDescription>Restore “{snapshotToRestore?.name}” for this local database. Its current contents will be replaced.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-database-restore">Cancel</AlertDialogCancel>
            <AlertDialogAction data-testid="button-confirm-database-restore" disabled={restoreSnapshot.isPending} onClick={(event) => {
              event.preventDefault();
              doRestore();
            }}>{restoreSnapshot.isPending ? "Restoring…" : "Restore checkpoint"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
