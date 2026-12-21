"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.exportRouter = void 0;
const express_1 = require("express");
const node_stream_1 = require("node:stream");
const promises_1 = require("node:stream/promises");
const zod_1 = require("zod");
const auth_1 = require("../middleware/auth");
const requireDb_1 = require("../middleware/requireDb");
const export_1 = require("../services/export");
exports.exportRouter = (0, express_1.Router)();
exports.exportRouter.use(requireDb_1.requireDb, auth_1.requireAuth);
const query = zod_1.z.object({ format: zod_1.z.enum(["html", "csv", "json"]) });
exports.exportRouter.get("/", async (req, res) => {
    const { format } = query.parse(req.query);
    const { type, write } = export_1.EXPORT_FORMATS[format];
    res.set({
        "Content-Type": type,
        "Content-Disposition": `attachment; filename="linkpocket-${new Date().toISOString().slice(0, 10)}.${format}"`,
        "Cache-Control": "private, no-store",
    });
    // Streamed, so a large library is never held in memory at once.
    await (0, promises_1.pipeline)(node_stream_1.Readable.from(write(req.user._id)), res);
});
