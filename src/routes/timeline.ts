import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { requireDb } from "../middleware/requireDb";
import { requireFeature } from "../middleware/requireFeature";
import { Collection, toPublicCollection } from "../models/Collection";
import { idParams } from "../schemas/common";
import { timelineSchema } from "../schemas/timeline";
import { timeline } from "../services/timeline";
import { AppError } from "../utils/errors";

const guards = [requireDb, requireAuth, requireFeature("aiWorkspace")];

/** /api/ai: the whole history. */
export const aiRouter = Router();
aiRouter.use(...guards);
aiRouter.get("/timeline", async (req, res) => {
  res.json(await timeline(req.user!._id, timelineSchema.parse(req.query)));
});

/** /api/projects: the history of one project. Projects themselves are managed as collections. */
export const projectsRouter = Router();
projectsRouter.use(...guards);
projectsRouter.get("/:id/timeline", async (req, res) => {
  const project = await Collection.findOne({ _id: idParams.parse(req.params).id, userId: req.user!._id, type: "project" });
  if (!project) throw new AppError(404, "Project not found");
  const page = await timeline(req.user!._id, timelineSchema.parse(req.query), project._id);
  res.json({ project: toPublicCollection(project), ...page });
});
