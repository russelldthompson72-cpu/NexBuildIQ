import { Router, type IRouter } from "express";
import healthRouter from "./health";
import projectsRouter from "./projects";
import platformRouter from "./platform";
import databasesRouter from "./databases";
import importsRouter from "./imports";
import fileHistoryRouter from "./file-history";
import tasksRouter from "./tasks";
import developmentRouter from "./development";
import sourceIntelligenceRouter from "./source-intelligence";
import runtimeRouter from "./runtime";
import documentationRouter from "./documentation";
import editorRouter from "./editor";

const router: IRouter = Router();

router.use(healthRouter);
router.use(projectsRouter);
router.use(platformRouter);
router.use(databasesRouter);
router.use(importsRouter);
router.use(fileHistoryRouter);
router.use(tasksRouter);
router.use(developmentRouter);
router.use(sourceIntelligenceRouter);
router.use(runtimeRouter);
router.use(documentationRouter);
router.use(editorRouter);

export default router;
