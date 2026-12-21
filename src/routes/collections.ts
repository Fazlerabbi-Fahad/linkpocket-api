import { Router } from "express";
import type { Types } from "mongoose";
import { PLANS } from "../config/plans";
import { requireAuth } from "../middleware/auth";
import { requireDb } from "../middleware/requireDb";
import { Collection, toPublicCollection, type CollectionDoc } from "../models/Collection";
import { Link } from "../models/Link";
import { Prompt } from "../models/Prompt";
import { createCollectionSchema, updateCollectionSchema } from "../schemas/collection";
import { idParams } from "../schemas/common";
import { ensureUnsorted } from "../services/collections";
import { assertFeature, planFor, planLimit } from "../services/entitlements";
import { AppError } from "../utils/errors";

export const collectionsRouter = Router();
collectionsRouter.use(requireDb, requireAuth);

/** Every lookup includes userId, so other users' collections look like they don't exist. */
async function findOwned(id: string, userId: Types.ObjectId): Promise<CollectionDoc> {
  const collection = await Collection.findOne({ _id: id, userId });
  if (!collection) throw new AppError(404, "Collection not found");
  return collection;
}

async function assertValidParent(parentId: string, userId: Types.ObjectId, childId?: string) {
  if (parentId === childId) throw new AppError(400, "A collection cannot contain itself");
  const parent = await findOwned(parentId, userId);
  if (parent.isDefault) throw new AppError(400, "Unsorted cannot contain collections");
  if (parent.parentId) throw new AppError(400, "Collections can only be nested one level");
  if (childId && (await Collection.exists({ userId, parentId: childId }))) {
    throw new AppError(400, "This collection has sub-collections, so it cannot be nested");
  }
}

const countLinks = (userId: Types.ObjectId, collectionId: Types.ObjectId) =>
  Link.countDocuments({ userId, collectionId });

collectionsRouter.get("/", async (req, res) => {
  const userId = req.user!._id;
  await ensureUnsorted(userId);
  const [collections, counts] = await Promise.all([
    Collection.find({ userId }).sort({ isDefault: -1, position: 1, createdAt: 1 }),
    Link.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { userId } },
      { $group: { _id: "$collectionId", count: { $sum: 1 } } },
    ]),
  ]);
  const byId = new Map(counts.map((c) => [String(c._id), c.count]));
  res.json({ items: collections.map((c) => toPublicCollection(c, byId.get(c.id) ?? 0)) });
});

collectionsRouter.post("/", async (req, res) => {
  const userId = req.user!._id;
  const data = createCollectionSchema.parse(req.body);
  if (data.type === "project") await assertFeature(req.user!, "aiWorkspace");
  if (data.parentId) await assertValidParent(data.parentId, userId);
  const position = data.position ?? (await Collection.countDocuments({ userId }));
  const plan = PLANS[await planFor(req.user!)];
  const full = () => planLimit(`Your ${plan.name} plan is limited to ${plan.collectionCap} collections.`);
  const count = () => Collection.countDocuments({ userId, isDefault: false });
  if ((await count()) >= plan.collectionCap) throw full();
  const collection = await Collection.create({ ...data, position, userId });
  // Requests made at the same time can all pass the first check.
  if ((await count()) > plan.collectionCap) {
    await collection.deleteOne();
    throw full();
  }
  res.status(201).json({ collection: toPublicCollection(collection) });
});

collectionsRouter.get("/:id", async (req, res) => {
  const userId = req.user!._id;
  const collection = await findOwned(idParams.parse(req.params).id, userId);
  res.json({ collection: toPublicCollection(collection, await countLinks(userId, collection._id)) });
});

collectionsRouter.patch("/:id", async (req, res) => {
  const userId = req.user!._id;
  const collection = await findOwned(idParams.parse(req.params).id, userId);
  const data = updateCollectionSchema.parse(req.body);

  if (collection.isDefault) {
    if ((data.name && data.name !== collection.name) || data.parentId || data.type === "project") {
      throw new AppError(400, "Unsorted cannot be renamed, nested or made a project");
    }
  }
  if (data.parentId) await assertValidParent(data.parentId, userId, collection.id);

  if (data.type === "project" && collection.type !== "project") await assertFeature(req.user!, "aiWorkspace");
  collection.set(data);
  await collection.save();
  // Prompts can only be filed in a project.
  if (data.type === "folder") await Prompt.updateMany({ userId, collectionId: collection._id }, { collectionId: null });
  res.json({ collection: toPublicCollection(collection, await countLinks(userId, collection._id)) });
});

collectionsRouter.delete("/:id", async (req, res) => {
  const userId = req.user!._id;
  const collection = await findOwned(idParams.parse(req.params).id, userId);
  if (collection.isDefault) throw new AppError(400, "Unsorted cannot be deleted");

  // Links are moved before the delete, so a failure part-way never orphans them.
  const unsorted = await ensureUnsorted(userId);
  const moved = await Link.updateMany({ userId, collectionId: collection._id }, { collectionId: unsorted._id });
  // Sub-collections keep their links and become top-level.
  await Collection.updateMany({ userId, parentId: collection._id }, { parentId: null });
  await Prompt.updateMany({ userId, collectionId: collection._id }, { collectionId: null });
  await collection.deleteOne();
  res.json({ movedLinks: moved.modifiedCount });
});
