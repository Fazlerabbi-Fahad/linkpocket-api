import { Router } from "express";
import type { Types } from "mongoose";
import { requireAuth } from "../middleware/auth";
import { requireDb } from "../middleware/requireDb";
import { Link } from "../models/Link";
import { bulkTagsSchema, deleteTagSchema, MAX_TAGS_PER_LINK, renameTagSchema } from "../schemas/tag";
import { listTags } from "../services/tags";
import { AppError } from "../utils/errors";

export const tagsRouter = Router();
tagsRouter.use(requireDb, requireAuth);

const notFound = () => new AppError(404, "Tag not found");

tagsRouter.get("/", async (req, res) => {
  res.json({ items: await listTags(req.user!._id) });
});

/** Renaming onto an existing tag merges the two. */
tagsRouter.patch("/", async (req, res) => {
  const userId = req.user!._id;
  const { from, to } = renameTagSchema.parse(req.body);
  const result = await Link.updateMany(
    { userId, tags: from },
    [
      {
        $set: {
          // Walks the list in order, swapping the name and skipping repeats.
          tags: {
            $reduce: {
              input: "$tags",
              initialValue: [],
              in: {
                $let: {
                  // $literal keeps a tag such as "$title" from being read as a field.
                  vars: { t: { $cond: [{ $eq: ["$$this", { $literal: from }] }, { $literal: to }, "$$this"] } },
                  in: { $cond: [{ $in: ["$$t", "$$value"] }, "$$value", { $concatArrays: ["$$value", ["$$t"]] }] },
                },
              },
            },
          },
        },
      },
    ],
    { updatePipeline: true },
  );
  if (!result.matchedCount) throw notFound();
  res.json({ updated: result.modifiedCount });
});

tagsRouter.delete("/", async (req, res) => {
  const { name } = deleteTagSchema.parse(req.query);
  const result = await Link.updateMany({ userId: req.user!._id, tags: name }, { $pull: { tags: name } });
  if (!result.matchedCount) throw notFound();
  res.json({ updated: result.modifiedCount });
});

tagsRouter.post("/bulk", async (req, res) => {
  const userId: Types.ObjectId = req.user!._id;
  const { linkIds, add, remove } = bulkTagsSchema.parse(req.body);

  const current = { $ifNull: ["$tags", []] };
  const kept = { $filter: { input: current, cond: { $not: [{ $in: ["$$this", { $literal: remove }] }] } } };
  const next = {
    $concatArrays: [
      kept,
      { $filter: { input: { $literal: add }, cond: { $not: [{ $in: ["$$this", current] }] } } },
    ],
  };

  const owned = { _id: { $in: linkIds }, userId };
  const [total, result] = [
    await Link.countDocuments(owned),
    // The size check is part of the update, so concurrent edits cannot pass the limit.
    await Link.updateMany(
      { ...owned, $expr: { $lte: [{ $size: next }, MAX_TAGS_PER_LINK] } },
      [{ $set: { tags: next } }],
      { updatePipeline: true },
    ),
  ];
  // "skipped" are links that would have ended up with too many tags.
  res.json({ updated: result.matchedCount, skipped: total - result.matchedCount });
});
