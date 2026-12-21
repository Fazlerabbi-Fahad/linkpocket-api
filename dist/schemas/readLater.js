"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.queueSchema = exports.progressSchema = void 0;
const zod_1 = require("zod");
const link_1 = require("./link");
exports.progressSchema = zod_1.z.object({ progress: zod_1.z.number().int().min(0).max(100) });
exports.queueSchema = link_1.listLinksSchema.pick({ page: true, limit: true }).extend({
    sort: zod_1.z.enum(["added", "time"]).default("added"),
    // Newest first by date, shortest first by reading time, unless asked otherwise.
    order: zod_1.z.enum(["asc", "desc"]).optional(),
});
