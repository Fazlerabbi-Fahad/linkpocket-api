"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readLaterRouter = void 0;
const express_1 = require("express");
const auth_1 = require("../middleware/auth");
const requireDb_1 = require("../middleware/requireDb");
const Article_1 = require("../models/Article");
const Link_1 = require("../models/Link");
const readLater_1 = require("../schemas/readLater");
exports.readLaterRouter = (0, express_1.Router)();
exports.readLaterRouter.use(requireDb_1.requireDb, auth_1.requireAuth);
/** Unread first, then by date added or reading time. Archived links are left out. */
exports.readLaterRouter.get("/", async (req, res) => {
    const userId = req.user._id;
    const { page, limit, sort, order = sort === "time" ? "asc" : "desc" } = readLater_1.queueSchema.parse(req.query);
    const direction = order === "asc" ? 1 : -1;
    const match = { userId, readLater: true, status: { $ne: "archived" } };
    const [rows, total, unreadCount] = await Promise.all([
        Link_1.Link.aggregate([
            { $match: match },
            {
                $lookup: {
                    from: Article_1.Article.collection.name,
                    localField: "_id",
                    foreignField: "linkId",
                    pipeline: [{ $project: { _id: 0, extractStatus: 1, readingTimeMinutes: 1 } }],
                    as: "article",
                },
            },
            { $set: { article: { $first: "$article" } } },
            {
                $set: {
                    readRank: { $cond: [{ $eq: ["$status", "unread"] }, 0, 1] },
                    minutes: { $ifNull: ["$article.readingTimeMinutes", 0] },
                },
            },
            // Articles with no known reading time go last in either direction.
            { $set: { unknownTime: { $cond: [{ $gt: ["$minutes", 0] }, 0, 1] } } },
            {
                $sort: sort === "time"
                    ? { readRank: 1, unknownTime: 1, minutes: direction, createdAt: -1, _id: -1 }
                    : { readRank: 1, createdAt: direction, _id: direction },
            },
            { $skip: (page - 1) * limit },
            { $limit: limit },
        ]),
        Link_1.Link.countDocuments(match),
        Link_1.Link.countDocuments({ userId, readLater: true, status: "unread" }),
    ]);
    const items = rows.map((row) => ({
        ...(0, Link_1.toPublicLink)(Link_1.Link.hydrate(row)),
        extractStatus: row.article?.extractStatus ?? null,
        readingTimeMinutes: row.article?.readingTimeMinutes ?? 0,
    }));
    res.json({ items, page, limit, total, totalPages: Math.ceil(total / limit), unreadCount });
});
