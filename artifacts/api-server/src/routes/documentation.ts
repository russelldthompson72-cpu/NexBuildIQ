import { Router, type IRouter } from "express";
import * as schemas from "@workspace/api-zod";
import { listDocumentationCache, listDocumentationSources, searchDocumentation } from "../lib/documentation-research";
const router: IRouter = Router();

router.get("/documentation/sources", (_req, res) => {
  res.json(schemas.GetDocumentationSourcesResponse.parse(listDocumentationSources()));
});

router.get("/documentation/cache", (_req, res) => {
  res.json(schemas.ListDocumentationCacheResponse.parse(listDocumentationCache()));
});

router.post("/documentation/search", async (req, res): Promise<void> => {
  const input = schemas.SearchDocumentationBody.parse(req.body);
  res.json(schemas.SearchDocumentationResponse.parse(await searchDocumentation(input)));
});

export default router;
