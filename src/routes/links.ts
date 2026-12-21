import { Router } from "express";
import type { Types } from "mongoose";
import { requireAuth } from "../middleware/auth";
import { checkLinkLimit } from "../middleware/checkLinkLimit";
import { requireDb } from "../middleware/requireDb";
import { requireFeature } from "../middleware/requireFeature";
import { Article, deleteArticles, toPublicArticle } from "../models/Article";
import { Link, savedKinds, toPublicLink, type LinkDoc } from "../models/Link";
import { idParams } from "../schemas/common";
import { progressSchema } from "../schemas/readLater";
import { searchSchema } from "../schemas/search";
import {
  bulkDeleteSchema,
  createLinkSchema,
  listLinksSchema,
  moveLinksSchema,
  statusSchema,
  updateLinkSchema,
} from "../schemas/link";
import { assertFeature } from "../services/entitlements";
import { enqueueExtraction, requestExtraction } from "../services/extraction";
import {
  assertAiAllowed,
  assertOwnsCollection,
  createLink,
  findConversation,
  forgetConversations,
  isFetchable,
  notFetchable,
  readMetadata,
} from "../services/links";
import { AppError } from "../utils/errors";

export const linksRouter = Router();
linksRouter.use(requireDb, requireAuth);

const notFound = () => new AppError(404, "Link not found");
const duplicate = () => new AppError(409, "You already saved this link");

async function findOwned(id: string, userId: Types.ObjectId): Promise<LinkDoc> {
  const link = await Link.findOne({ _id: id, userId });
  if (!link) throw notFound();
  return link;
}

linksRouter.get("/", async (req, res) => {
  const { page, limit, collectionId, status, favorite, kind, platform } = listLinksSchema.parse(req.query);
  const filter = {
    userId: req.user!._id,
    ...(kind && { kind }),
    ...(platform && { "ai.platform": platform }),
    ...(collectionId && { collectionId }),
    ...(status && { status }),
    ...(favorite && { isFavorite: favorite === "true" }),
  };
  const [links, total] = await Promise.all([
    Link.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Link.countDocuments(filter),
  ]);
  res.json({ items: links.map(toPublicLink), page, limit, total, totalPages: Math.ceil(total / limit) });
});

// Must stay above "/:id".
linksRouter.get("/search", async (req, res) => {
  const { q, tags, tagMatch, sort, page, limit, collectionId, status, favorite, kind, platform } = searchSchema.parse(req.query);
  // Listing and filtering are for everyone; only searching the text is a paid feature.
  if (q) await assertFeature(req.user!, "fullTextSearch");
  const filter = {
    userId: req.user!._id,
    ...(q && { $text: { $search: q } }),
    ...(kind && { kind }),
    ...(platform && { "ai.platform": platform }),
    ...(collectionId && { collectionId }),
    ...(status && { status }),
    ...(favorite && { isFavorite: favorite === "true" }),
    ...(tags.length && { tags: tagMatch === "all" ? { $all: tags } : { $in: tags } }),
  };
  // Without a query there is nothing to rank, so newest first.
  const byRelevance = Boolean(q) && sort === "relevance";
  const [links, total] = await Promise.all([
    Link.find(filter, byRelevance ? { score: { $meta: "textScore" } } : {})
      .sort(byRelevance ? { score: { $meta: "textScore" }, createdAt: -1, _id: -1 } : { createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Link.countDocuments(filter),
  ]);
  res.json({ items: links.map(toPublicLink), page, limit, total, totalPages: Math.ceil(total / limit) });
});

linksRouter.post("/bulk-delete", async (req, res) => {
  const { linkIds } = bulkDeleteSchema.parse(req.body);
  const result = await Link.deleteMany({ _id: { $in: linkIds }, userId: req.user!._id });
  await deleteArticles(req.user!._id, linkIds);
  await forgetConversations(req.user!._id, linkIds);
  res.json({ deleted: result.deletedCount });
});

linksRouter.post("/", checkLinkLimit, async (req, res) => {
  const input = createLinkSchema.parse(req.body);
  const { link, created } = await createLink(req.user!, input, { source: "web" });
  if (!created) throw duplicate();
  res.status(201).json({ link: toPublicLink(link) });
});

linksRouter.post("/move", async (req, res) => {
  const userId = req.user!._id;
  const { linkIds, collectionId } = moveLinksSchema.parse(req.body);
  await assertOwnsCollection(collectionId, userId);
  const result = await Link.updateMany({ _id: { $in: linkIds }, userId }, { collectionId });
  res.json({ moved: result.matchedCount });
});

linksRouter.get("/:id", async (req, res) => {
  const link = await findOwned(idParams.parse(req.params).id, req.user!._id);
  res.json({ link: toPublicLink(link) });
});

linksRouter.patch("/:id", async (req, res) => {
  const userId = req.user!._id;
  const link = await findOwned(idParams.parse(req.params).id, userId);
  const { url, ai, ...data } = updateLinkSchema.parse(req.body);

  if (ai) {
    await assertFeature(req.user!, "aiWorkspace");
    assertAiAllowed(link.kind, ai);
    if (ai.sourceConversationId) await findConversation(ai.sourceConversationId, userId);
  }
  if (data.collectionId) await assertOwnsCollection(data.collectionId, userId);
  const urlChanged = Boolean(url && url.href !== link.url);
  if (url && urlChanged) {
    if (link.kind !== "ai_output") {
      const other = { userId, normalizedUrl: url.normalized, kind: savedKinds(), _id: { $ne: link._id } };
      if (await Link.exists(other)) throw duplicate();
    }
    // A new address means new page details; fields sent in this request still win.
    if (isFetchable(link.kind, url.href)) link.set(await readMetadata(url.href));
    else if (link.kind === "link") link.set({ description: "", faviconUrl: "", previewImage: "", readLater: false });
    link.set({ url: url.href, normalizedUrl: url.normalized, readProgress: 0, lastReadAt: null });
  }
  // Marking something unread starts it again from the top.
  if (data.status === "unread" && link.status !== "unread") link.readProgress = 0;
  link.set(data);
  for (const [key, value] of Object.entries(ai ?? {})) link.set(`ai.${key}`, value ?? undefined);
  await link.save();
  if (urlChanged) {
    // The stored article belongs to the old address.
    await deleteArticles(userId, [link._id]);
    if (link.readLater) await requestExtraction(userId, link._id);
  }
  res.json({ link: toPublicLink(link) });
});

linksRouter.patch("/:id/favorite", async (req, res) => {
  // A single atomic flip, so two quick clicks cannot both read the old value.
  const link = await Link.findOneAndUpdate(
    { _id: idParams.parse(req.params).id, userId: req.user!._id },
    [{ $set: { isFavorite: { $not: "$isFavorite" } } }],
    { returnDocument: "after", updatePipeline: true },
  );
  if (!link) throw notFound();
  res.json({ link: toPublicLink(link) });
});

linksRouter.patch("/:id/status", async (req, res) => {
  const { status } = statusSchema.parse(req.body);
  const link = await Link.findOneAndUpdate(
    { _id: idParams.parse(req.params).id, userId: req.user!._id },
    { status, ...(status === "unread" && { readProgress: 0 }) },
    { returnDocument: "after" },
  );
  if (!link) throw notFound();
  res.json({ link: toPublicLink(link) });
});

linksRouter.delete("/:id", async (req, res) => {
  const { id } = idParams.parse(req.params);
  const result = await Link.deleteOne({ _id: id, userId: req.user!._id });
  if (!result.deletedCount) throw notFound();
  await deleteArticles(req.user!._id, [id]);
  await forgetConversations(req.user!._id, [id]);
  res.status(204).end();
});

linksRouter.put("/:id/read-later", requireFeature("readLater"), async (req, res) => {
  const userId = req.user!._id;
  const link = await findOwned(idParams.parse(req.params).id, userId);
  if (!isFetchable(link.kind, link.url)) throw notFetchable();
  link.readLater = true;
  await link.save();
  // A copy that was already extracted is reused.
  if (!(await Article.exists({ linkId: link._id, userId, extractStatus: "ok" }))) {
    await requestExtraction(userId, link._id);
  }
  res.json({ link: toPublicLink(link) });
});

linksRouter.delete("/:id/read-later", async (req, res) => {
  const link = await findOwned(idParams.parse(req.params).id, req.user!._id);
  // The article is kept, so adding the link again is instant.
  link.readLater = false;
  await link.save();
  res.json({ link: toPublicLink(link) });
});

linksRouter.get("/:id/reader", async (req, res) => {
  const userId = req.user!._id;
  const link = await findOwned(idParams.parse(req.params).id, userId);
  const article = await Article.findOne({ linkId: link._id, userId });
  // Covers a job lost to a restart or a full queue; a job already waiting is not duplicated.
  if (article?.extractStatus === "pending" && isFetchable(link.kind, link.url)) enqueueExtraction({ linkId: link._id, userId });
  res.json({ link: toPublicLink(link), article: article && toPublicArticle(article) });
});

/** Extracts on demand, or again. */
linksRouter.post("/:id/extract", requireFeature("readLater"), async (req, res) => {
  const userId = req.user!._id;
  const link = await findOwned(idParams.parse(req.params).id, userId);
  if (!isFetchable(link.kind, link.url)) throw notFetchable();
  const article = await requestExtraction(userId, link._id);
  res.status(202).json({ article: toPublicArticle(article) });
});

linksRouter.patch("/:id/progress", async (req, res) => {
  const { progress } = progressSchema.parse(req.body);
  const link = await Link.findOneAndUpdate(
    { _id: idParams.parse(req.params).id, userId: req.user!._id },
    [
      {
        $set: {
          readProgress: progress,
          lastReadAt: "$$NOW",
          // 95% counts as finished. An archived link stays archived.
          status:
            progress >= 95 ? { $cond: [{ $eq: ["$status", "unread"] }, "read", "$status"] } : "$status",
        },
      },
    ],
    { returnDocument: "after", updatePipeline: true },
  );
  if (!link) throw notFound();
  res.json({ link: toPublicLink(link) });
});
