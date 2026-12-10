import { Router, type IRouter } from "express";
import * as schemas from "@workspace/api-zod";
import { formatEditorSource, inspectEditorSource } from "../lib/editor-engine";
import { projectRow } from "../lib/local-store";

const router: IRouter = Router();

router.post("/projects/:id/editor/diagnostics", (req, res) => {
  const { id } = schemas.InspectEditorSourceParams.parse(req.params);
  const { path, content } = schemas.InspectEditorSourceBody.parse(req.body);
  projectRow(id);
  res.json(schemas.InspectEditorSourceResponse.parse(inspectEditorSource(path, content)));
});

router.post("/projects/:id/editor/format", (req, res) => {
  const { id } = schemas.FormatEditorSourceParams.parse(req.params);
  projectRow(id);
  const input = schemas.FormatEditorSourceBody.parse(req.body);
  res.json(schemas.FormatEditorSourceResponse.parse(formatEditorSource(input.path, input.content)));
});

export default router;
