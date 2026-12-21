"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.linksRouter = void 0;
const express_1 = require("express");
const auth_1 = require("../middleware/auth");
const checkLinkLimit_1 = require("../middleware/checkLinkLimit");
const requireDb_1 = require("../middleware/requireDb");
const requireFeature_1 = require("../middleware/requireFeature");
const Article_1 = require("../models/Article");
const Link_1 = require("../models/Link");
const common_1 = require("../schemas/common");
const readLater_1 = require("../schemas/readLater");
const search_1 = require("../schemas/search");
const link_1 = require("../schemas/link");
const entitlements_1 = require("../services/entitlements");
const extraction_1 = require("../services/extraction");
const links_1 = require("../services/links");
const errors_1 = require("../utils/errors");
exports.linksRouter = (0, express_1.Router)();
exports.linksRouter.use(requireDb_1.requireDb, auth_1.requireAuth);
const notFound = () => new errors_1.AppError(404, "Link not found");
const duplicate = () => new errors_1.AppError(409, "You already saved this link");
async function findOwned(id, userId) {
    const link = await Link_1.Link.findOne({ _id: id, userId });
    if (!link)
        throw notFound();
    return link;
}
exports.linksRouter.get("/", async (req, res) => {
    const { page, limit, collectionId, status, favorite, kind, platform } = link_1.listLinksSchema.parse(req.query);
    const filter = {
        userId: req.user._id,
        ...(kind && { kind }),
        ...(platform && { "ai.platform": platform }),
        ...(collectionId && { collectionId }),
        ...(status && { status }),
        ...(favorite && { isFavorite: favorite === "true" }),
    };
    const [links, total] = await Promise.all([
        Link_1.Link.find(filter)
            .sort({ createdAt: -1, _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit),
        Link_1.Link.countDocuments(filter),
    ]);
    res.json({ items: links.map(Link_1.toPublicLink), page, limit, total, totalPages: Math.ceil(total / limit) });
});
// Must stay above "/:id".
exports.linksRouter.get("/search", async (req, res) => {
    const { q, tags, tagMatch, sort, page, limit, collectionId, status, favorite, kind, platform } = search_1.searchSchema.parse(req.query);
    // Listing and filtering are for everyone; only searching the text is a paid feature.
    if (q)
        await (0, entitlements_1.assertFeature)(req.user, "fullTextSearch");
    const filter = {
        userId: req.user._id,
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
        Link_1.Link.find(filter, byRelevance ? { score: { $meta: "textScore" } } : {})
            .sort(byRelevance ? { score: { $meta: "textScore" }, createdAt: -1, _id: -1 } : { createdAt: -1, _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit),
        Link_1.Link.countDocuments(filter),
    ]);
    res.json({ items: links.map(Link_1.toPublicLink), page, limit, total, totalPages: Math.ceil(total / limit) });
});
exports.linksRouter.post("/bulk-delete", async (req, res) => {
    const { linkIds } = link_1.bulkDeleteSchema.parse(req.body);
    const result = await Link_1.Link.deleteMany({ _id: { $in: linkIds }, userId: req.user._id });
    await (0, Article_1.deleteArticles)(req.user._id, linkIds);
    await (0, links_1.forgetConversations)(req.user._id, linkIds);
    res.json({ deleted: result.deletedCount });
});
exports.linksRouter.post("/", checkLinkLimit_1.checkLinkLimit, async (req, res) => {
    const input = link_1.createLinkSchema.parse(req.body);
    const { link, created } = await (0, links_1.createLink)(req.user, input, { source: "web" });
    if (!created)
        throw duplicate();
    res.status(201).json({ link: (0, Link_1.toPublicLink)(link) });
});
exports.linksRouter.post("/move", async (req, res) => {
    const userId = req.user._id;
    const { linkIds, collectionId } = link_1.moveLinksSchema.parse(req.body);
    await (0, links_1.assertOwnsCollection)(collectionId, userId);
    const result = await Link_1.Link.updateMany({ _id: { $in: linkIds }, userId }, { collectionId });
    res.json({ moved: result.matchedCount });
});
exports.linksRouter.get("/:id", async (req, res) => {
    const link = await findOwned(common_1.idParams.parse(req.params).id, req.user._id);
    res.json({ link: (0, Link_1.toPublicLink)(link) });
});
exports.linksRouter.patch("/:id", async (req, res) => {
    const userId = req.user._id;
    const link = await findOwned(common_1.idParams.parse(req.params).id, userId);
    const { url, ai, ...data } = link_1.updateLinkSchema.parse(req.body);
    if (ai) {
        await (0, entitlements_1.assertFeature)(req.user, "aiWorkspace");
        (0, links_1.assertAiAllowed)(link.kind, ai);
        if (ai.sourceConversationId)
            await (0, links_1.findConversation)(ai.sourceConversationId, userId);
    }
    if (data.collectionId)
        await (0, links_1.assertOwnsCollection)(data.collectionId, userId);
    const urlChanged = Boolean(url && url.href !== link.url);
    if (url && urlChanged) {
        if (link.kind !== "ai_output") {
            const other = { userId, normalizedUrl: url.normalized, kind: (0, Link_1.savedKinds)(), _id: { $ne: link._id } };
            if (await Link_1.Link.exists(other))
                throw duplicate();
        }
        // A new address means new page details; fields sent in this request still win.
        if ((0, links_1.isFetchable)(link.kind, url.href))
            link.set(await (0, links_1.readMetadata)(url.href));
        else if (link.kind === "link")
            link.set({ description: "", faviconUrl: "", previewImage: "", readLater: false });
        link.set({ url: url.href, normalizedUrl: url.normalized, readProgress: 0, lastReadAt: null });
    }
    // Marking something unread starts it again from the top.
    if (data.status === "unread" && link.status !== "unread")
        link.readProgress = 0;
    link.set(data);
    for (const [key, value] of Object.entries(ai ?? {}))
        link.set(`ai.${key}`, value ?? undefined);
    await link.save();
    if (urlChanged) {
        // The stored article belongs to the old address.
        await (0, Article_1.deleteArticles)(userId, [link._id]);
        if (link.readLater)
            await (0, extraction_1.requestExtraction)(userId, link._id);
    }
    res.json({ link: (0, Link_1.toPublicLink)(link) });
});
exports.linksRouter.patch("/:id/favorite", async (req, res) => {
    // A single atomic flip, so two quick clicks cannot both read the old value.
    const link = await Link_1.Link.findOneAndUpdate({ _id: common_1.idParams.parse(req.params).id, userId: req.user._id }, [{ $set: { isFavorite: { $not: "$isFavorite" } } }], { returnDocument: "after", updatePipeline: true });
    if (!link)
        throw notFound();
    res.json({ link: (0, Link_1.toPublicLink)(link) });
});
exports.linksRouter.patch("/:id/status", async (req, res) => {
    const { status } = link_1.statusSchema.parse(req.body);
    const link = await Link_1.Link.findOneAndUpdate({ _id: common_1.idParams.parse(req.params).id, userId: req.user._id }, { status, ...(status === "unread" && { readProgress: 0 }) }, { returnDocument: "after" });
    if (!link)
        throw notFound();
    res.json({ link: (0, Link_1.toPublicLink)(link) });
});
exports.linksRouter.delete("/:id", async (req, res) => {
    const { id } = common_1.idParams.parse(req.params);
    const result = await Link_1.Link.deleteOne({ _id: id, userId: req.user._id });
    if (!result.deletedCount)
        throw notFound();
    await (0, Article_1.deleteArticles)(req.user._id, [id]);
    await (0, links_1.forgetConversations)(req.user._id, [id]);
    res.status(204).end();
});
exports.linksRouter.put("/:id/read-later", (0, requireFeature_1.requireFeature)("readLater"), async (req, res) => {
    const userId = req.user._id;
    const link = await findOwned(common_1.idParams.parse(req.params).id, userId);
    if (!(0, links_1.isFetchable)(link.kind, link.url))
        throw (0, links_1.notFetchable)();
    link.readLater = true;
    await link.save();
    // A copy that was already extracted is reused.
    if (!(await Article_1.Article.exists({ linkId: link._id, userId, extractStatus: "ok" }))) {
        await (0, extraction_1.requestExtraction)(userId, link._id);
    }
    res.json({ link: (0, Link_1.toPublicLink)(link) });
});
exports.linksRouter.delete("/:id/read-later", async (req, res) => {
    const link = await findOwned(common_1.idParams.parse(req.params).id, req.user._id);
    // The article is kept, so adding the link again is instant.
    link.readLater = false;
    await link.save();
    res.json({ link: (0, Link_1.toPublicLink)(link) });
});
exports.linksRouter.get("/:id/reader", async (req, res) => {
    const userId = req.user._id;
    const link = await findOwned(common_1.idParams.parse(req.params).id, userId);
    const article = await Article_1.Article.findOne({ linkId: link._id, userId });
    // Covers a job lost to a restart or a full queue; a job already waiting is not duplicated.
    if (article?.extractStatus === "pending" && (0, links_1.isFetchable)(link.kind, link.url))
        (0, extraction_1.enqueueExtraction)({ linkId: link._id, userId });
    res.json({ link: (0, Link_1.toPublicLink)(link), article: article && (0, Article_1.toPublicArticle)(article) });
});
/** Extracts on demand, or again. */
exports.linksRouter.post("/:id/extract", (0, requireFeature_1.requireFeature)("readLater"), async (req, res) => {
    const userId = req.user._id;
    const link = await findOwned(common_1.idParams.parse(req.params).id, userId);
    if (!(0, links_1.isFetchable)(link.kind, link.url))
        throw (0, links_1.notFetchable)();
    const article = await (0, extraction_1.requestExtraction)(userId, link._id);
    res.status(202).json({ article: (0, Article_1.toPublicArticle)(article) });
});
exports.linksRouter.patch("/:id/progress", async (req, res) => {
    const { progress } = readLater_1.progressSchema.parse(req.body);
    const link = await Link_1.Link.findOneAndUpdate({ _id: common_1.idParams.parse(req.params).id, userId: req.user._id }, [
        {
            $set: {
                readProgress: progress,
                lastReadAt: "$$NOW",
                // 95% counts as finished. An archived link stays archived.
                status: progress >= 95 ? { $cond: [{ $eq: ["$status", "unread"] }, "read", "$status"] } : "$status",
            },
        },
    ], { returnDocument: "after", updatePipeline: true });
    if (!link)
        throw notFound();
    res.json({ link: (0, Link_1.toPublicLink)(link) });
});
