import type { Types } from "mongoose";
import { Link } from "../models/Link";

/** A user's tags, most used first. */
export const listTags = (userId: Types.ObjectId) =>
  Link.aggregate<{ name: string; count: number }>([
    { $match: { userId } },
    { $unwind: "$tags" },
    { $group: { _id: "$tags", count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
    { $project: { _id: 0, name: "$_id", count: 1 } },
  ]);
