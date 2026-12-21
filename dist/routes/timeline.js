"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.projectsRouter = exports.aiRouter = void 0;
const express_1 = require("express");
const auth_1 = require("../middleware/auth");
const requireDb_1 = require("../middleware/requireDb");
const requireFeature_1 = require("../middleware/requireFeature");
const Collection_1 = require("../models/Collection");
const common_1 = require("../schemas/common");
const timeline_1 = require("../schemas/timeline");
const timeline_2 = require("../services/timeline");
const errors_1 = require("../utils/errors");
const guards = [requireDb_1.requireDb, auth_1.requireAuth, (0, requireFeature_1.requireFeature)("aiWorkspace")];
/** /api/ai: the whole history. */
exports.aiRouter = (0, express_1.Router)();
exports.aiRouter.use(...guards);
exports.aiRouter.get("/timeline", async (req, res) => {
    res.json(await (0, timeline_2.timeline)(req.user._id, timeline_1.timelineSchema.parse(req.query)));
});
/** /api/projects: the history of one project. Projects themselves are managed as collections. */
exports.projectsRouter = (0, express_1.Router)();
exports.projectsRouter.use(...guards);
exports.projectsRouter.get("/:id/timeline", async (req, res) => {
    const project = await Collection_1.Collection.findOne({ _id: common_1.idParams.parse(req.params).id, userId: req.user._id, type: "project" });
    if (!project)
        throw new errors_1.AppError(404, "Project not found");
    const page = await (0, timeline_2.timeline)(req.user._id, timeline_1.timelineSchema.parse(req.query), project._id);
    res.json({ project: (0, Collection_1.toPublicCollection)(project), ...page });
});
