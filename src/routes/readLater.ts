import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { requireDb } from "../middleware/requireDb";
import { Article } from "../models/Article";
import { Link, toPublicLink, type LinkDoc } from "../models/Link";
import { queueSchema } from "../schemas/readLater";

export const readLaterRouter = Router();
readLaterRouter.use(requireDb, requireAuth);

type QueueRow = Record<string, unknown> & {
  _id: unknown;
  article?: { extractStatus: "pending" | "ok" | "failed"; readingTimeMinutes: number };
};

/** Unread first, then by date added or reading time. Archived links are left out. */
readLaterRouter.get("/", async (req, res) => {
  const userId = req.user!._id;
  const { page, limit, sort, order = sort === "time" ? "asc" : "desc" } = queueSchema.parse(req.query);
  const direction = order === "asc" ? 1 : -1;
  const match = { userId, readLater: true, status: { $ne: "archived" as const } };

  const [rows, total, unreadCount] = await Promise.all([
    Link.aggregate<QueueRow>([
      { $match: match },
      {
        $lookup: {
          from: Article.collection.name,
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
        $sort:
          sort === "time"
            ? { readRank: 1, unknownTime: 1, minutes: direction, createdAt: -1, _id: -1 }
            : { readRank: 1, createdAt: direction, _id: direction },
      },
      { $skip: (page - 1) * limit },
      { $limit: limit },
    ]),
    Link.countDocuments(match),
    Link.countDocuments({ userId, readLater: true, status: "unread" }),
  ]);

  const items = rows.map((row) => ({
    ...toPublicLink(Link.hydrate(row) as LinkDoc),
    extractStatus: row.article?.extractStatus ?? null,
    readingTimeMinutes: row.article?.readingTimeMinutes ?? 0,
  }));
  res.json({ items, page, limit, total, totalPages: Math.ceil(total / limit), unreadCount });
});
