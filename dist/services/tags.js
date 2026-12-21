"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.listTags = void 0;
const Link_1 = require("../models/Link");
/** A user's tags, most used first. */
const listTags = (userId) => Link_1.Link.aggregate([
    { $match: { userId } },
    { $unwind: "$tags" },
    { $group: { _id: "$tags", count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
    { $project: { _id: 0, name: "$_id", count: 1 } },
]);
exports.listTags = listTags;
