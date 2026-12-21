"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.tagsRouter = void 0;
const express_1 = require("express");
const auth_1 = require("../middleware/auth");
const requireDb_1 = require("../middleware/requireDb");
const Link_1 = require("../models/Link");
const tag_1 = require("../schemas/tag");
const tags_1 = require("../services/tags");
const errors_1 = require("../utils/errors");
exports.tagsRouter = (0, express_1.Router)();
exports.tagsRouter.use(requireDb_1.requireDb, auth_1.requireAuth);
const notFound = () => new errors_1.AppError(404, "Tag not found");
exports.tagsRouter.get("/", async (req, res) => {
    res.json({ items: await (0, tags_1.listTags)(req.user._id) });
});
/** Renaming onto an existing tag merges the two. */
exports.tagsRouter.patch("/", async (req, res) => {
    const userId = req.user._id;
    const { from, to } = tag_1.renameTagSchema.parse(req.body);
    const result = await Link_1.Link.updateMany({ userId, tags: from }, [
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
    ], { updatePipeline: true });
    if (!result.matchedCount)
        throw notFound();
    res.json({ updated: result.modifiedCount });
});
exports.tagsRouter.delete("/", async (req, res) => {
    const { name } = tag_1.deleteTagSchema.parse(req.query);
    const result = await Link_1.Link.updateMany({ userId: req.user._id, tags: name }, { $pull: { tags: name } });
    if (!result.matchedCount)
        throw notFound();
    res.json({ updated: result.modifiedCount });
});
exports.tagsRouter.post("/bulk", async (req, res) => {
    const userId = req.user._id;
    const { linkIds, add, remove } = tag_1.bulkTagsSchema.parse(req.body);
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
        await Link_1.Link.countDocuments(owned),
        // The size check is part of the update, so concurrent edits cannot pass the limit.
        await Link_1.Link.updateMany({ ...owned, $expr: { $lte: [{ $size: next }, tag_1.MAX_TAGS_PER_LINK] } }, [{ $set: { tags: next } }], { updatePipeline: true }),
    ];
    // "skipped" are links that would have ended up with too many tags.
    res.json({ updated: result.matchedCount, skipped: total - result.matchedCount });
});
