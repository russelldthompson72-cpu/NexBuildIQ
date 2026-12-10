import { Router, type IRouter } from "express";
import * as schemas from "@workspace/api-zod";
import {
  createProjectDatabase,
  exportProjectDatabase,
  importProjectDatabaseCsv,
  inspectProjectDatabase,
  listProjectDatabaseSnapshots,
  listProjectDatabases,
  restoreProjectDatabaseSnapshot,
  runProjectDatabaseQuery,
  updateProjectDatabaseRecord,
} from "../lib/project-database";

const router: IRouter = Router();

router.get("/projects/:id/databases", (req, res) => {
  const { id } = schemas.ListProjectDatabasesParams.parse(req.params);
  res.json(schemas.ListProjectDatabasesResponse.parse(listProjectDatabases(id)));
});

router.post("/projects/:id/databases", async (req, res): Promise<void> => {
  const { id } = schemas.CreateProjectDatabaseParams.parse(req.params);
  const { name } = schemas.CreateProjectDatabaseBody.parse(req.body);
  res.status(201).json(schemas.CreateProjectDatabaseResponse.parse(await createProjectDatabase(id, name)));
});

router.get("/projects/:id/databases/:databaseId", (req, res) => {
  const params = schemas.InspectProjectDatabaseParams.parse(req.params);
  res.json(schemas.InspectProjectDatabaseResponse.parse(inspectProjectDatabase(params.id, params.databaseId)));
});

router.post("/projects/:id/databases/:databaseId/import-csv", async (req, res): Promise<void> => {
  const params = schemas.ImportProjectDatabaseCsvParams.parse(req.params);
  const body = schemas.ImportProjectDatabaseCsvBody.parse(req.body);
  const result = await importProjectDatabaseCsv(params.id, params.databaseId, body);
  res.status(201).json(schemas.ImportProjectDatabaseCsvResponse.parse(result));
});

router.post("/projects/:id/databases/:databaseId/query", async (req, res): Promise<void> => {
  const params = schemas.RunProjectDatabaseQueryParams.parse(req.params);
  const { sql } = schemas.RunProjectDatabaseQueryBody.parse(req.body);
  res.json(schemas.RunProjectDatabaseQueryResponse.parse(await runProjectDatabaseQuery(params.id, params.databaseId, sql)));
});

router.put("/projects/:id/databases/:databaseId/records", async (req, res): Promise<void> => {
  const params = schemas.UpdateProjectDatabaseRecordParams.parse(req.params);
  const input = schemas.UpdateProjectDatabaseRecordBody.parse(req.body);
  const result = await updateProjectDatabaseRecord(params.id, params.databaseId, input);
  res.json(schemas.UpdateProjectDatabaseRecordResponse.parse(result));
});

router.get("/projects/:id/databases/:databaseId/snapshots", (req, res) => {
  const params = schemas.ListProjectDatabaseSnapshotsParams.parse(req.params);
  res.json(schemas.ListProjectDatabaseSnapshotsResponse.parse(listProjectDatabaseSnapshots(params.id, params.databaseId)));
});

router.post("/projects/:id/databases/:databaseId/restore", async (req, res): Promise<void> => {
  const params = schemas.RestoreProjectDatabaseSnapshotParams.parse(req.params);
  const { snapshotId } = schemas.RestoreProjectDatabaseSnapshotBody.parse(req.body);
  res.json(schemas.RestoreProjectDatabaseSnapshotResponse.parse(await restoreProjectDatabaseSnapshot(params.id, params.databaseId, snapshotId)));
});

router.get("/projects/:id/databases/:databaseId/export", (req, res, next) => {
  const params = schemas.ExportProjectDatabaseParams.parse(req.params);
  const output = exportProjectDatabase(params.id, params.databaseId);
  res.download(output.file, output.name, {
    headers: { "Content-Type": "application/vnd.sqlite3" },
  }, (error) => {
    if (error && !res.headersSent) next(error);
  });
});

export default router;
