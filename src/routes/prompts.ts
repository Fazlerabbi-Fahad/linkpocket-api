import { parseVariables } from "@linkpocket/shared";
import { Router } from "express";
import type { Types } from "mongoose";
import { requireAuth } from "../middleware/auth";
import { requireDb } from "../middleware/requireDb";
import { requireFeature } from "../middleware/requireFeature";
import { Prompt, toPublicPrompt } from "../models/Prompt";
import { idParams } from "../schemas/common";
import { createPromptSchema, listPromptsSchema, updatePromptSchema } from "../schemas/prompt";
import { assertOwnsProject, createPrompt, usePrompt } from "../services/prompts";
import { AppError } from "../utils/errors";

export const promptsRouter = Router();
promptsRouter.use(requireDb, requireAuth, requireFeature("aiWorkspace"));

const notFound = () => new AppError(404, "Prompt not found");

async function findOwned(id: string, userId: Types.ObjectId) {
  const prompt = await Prompt.findOne({ _id: id, userId });
  if (!prompt) throw notFound();
  return prompt;
}

promptsRouter.get("/", async (req, res) => {
  const { q, tags, projectId, platform, favorite, page, limit } = listPromptsSchema.parse(req.query);
  const filter = {
    userId: req.user!._id,
    ...(q && { $text: { $search: q } }),
    ...(tags.length && { tags: { $all: tags } }),
    ...(projectId && { collectionId: projectId }),
    ...(platform && { platformHint: platform }),
    ...(favorite && { isFavorite: favorite === "true" }),
  };
  const [prompts, total] = await Promise.all([
    Prompt.find(filter, q ? { score: { $meta: "textScore" } } : {})
      .sort(q ? { score: { $meta: "textScore" }, createdAt: -1, _id: -1 } : { createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Prompt.countDocuments(filter),
  ]);
  res.json({ items: prompts.map(toPublicPrompt), page, limit, total, totalPages: Math.ceil(total / limit) });
});

// Must stay above "/:id".
promptsRouter.get("/tags", async (req, res) => {
  const items = await Prompt.aggregate<{ name: string; count: number }>([
    { $match: { userId: req.user!._id } },
    { $unwind: "$tags" },
    { $group: { _id: "$tags", count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
    { $project: { _id: 0, name: "$_id", count: 1 } },
  ]);
  res.json({ items });
});

promptsRouter.post("/", async (req, res) => {
  const prompt = await createPrompt(req.user!, createPromptSchema.parse(req.body));
  res.status(201).json({ prompt: toPublicPrompt(prompt) });
});

promptsRouter.get("/:id", async (req, res) => {
  res.json({ prompt: toPublicPrompt(await findOwned(idParams.parse(req.params).id, req.user!._id)) });
});

promptsRouter.patch("/:id", async (req, res) => {
  const userId = req.user!._id;
  const prompt = await findOwned(idParams.parse(req.params).id, userId);
  const data = updatePromptSchema.parse(req.body);
  if (data.collectionId) await assertOwnsProject(data.collectionId, userId);
  prompt.set(data);
  if (data.body !== undefined) prompt.variables = parseVariables(data.body);
  await prompt.save();
  res.json({ prompt: toPublicPrompt(prompt) });
});

promptsRouter.delete("/:id", async (req, res) => {
  const result = await Prompt.deleteOne({ _id: idParams.parse(req.params).id, userId: req.user!._id });
  if (!result.deletedCount) throw notFound();
  res.status(204).end();
});

promptsRouter.post("/:id/use", async (req, res) => {
  const prompt = await usePrompt(idParams.parse(req.params).id, req.user!._id);
  res.json({ prompt: toPublicPrompt(prompt) });
});
