"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.promptsRouter = void 0;
const shared_1 = require("@linkpocket/shared");
const express_1 = require("express");
const auth_1 = require("../middleware/auth");
const requireDb_1 = require("../middleware/requireDb");
const requireFeature_1 = require("../middleware/requireFeature");
const Prompt_1 = require("../models/Prompt");
const common_1 = require("../schemas/common");
const prompt_1 = require("../schemas/prompt");
const prompts_1 = require("../services/prompts");
const errors_1 = require("../utils/errors");
exports.promptsRouter = (0, express_1.Router)();
exports.promptsRouter.use(requireDb_1.requireDb, auth_1.requireAuth, (0, requireFeature_1.requireFeature)("aiWorkspace"));
const notFound = () => new errors_1.AppError(404, "Prompt not found");
async function findOwned(id, userId) {
    const prompt = await Prompt_1.Prompt.findOne({ _id: id, userId });
    if (!prompt)
        throw notFound();
    return prompt;
}
exports.promptsRouter.get("/", async (req, res) => {
    const { q, tags, projectId, platform, favorite, page, limit } = prompt_1.listPromptsSchema.parse(req.query);
    const filter = {
        userId: req.user._id,
        ...(q && { $text: { $search: q } }),
        ...(tags.length && { tags: { $all: tags } }),
        ...(projectId && { collectionId: projectId }),
        ...(platform && { platformHint: platform }),
        ...(favorite && { isFavorite: favorite === "true" }),
    };
    const [prompts, total] = await Promise.all([
        Prompt_1.Prompt.find(filter, q ? { score: { $meta: "textScore" } } : {})
            .sort(q ? { score: { $meta: "textScore" }, createdAt: -1, _id: -1 } : { createdAt: -1, _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit),
        Prompt_1.Prompt.countDocuments(filter),
    ]);
    res.json({ items: prompts.map(Prompt_1.toPublicPrompt), page, limit, total, totalPages: Math.ceil(total / limit) });
});
// Must stay above "/:id".
exports.promptsRouter.get("/tags", async (req, res) => {
    const items = await Prompt_1.Prompt.aggregate([
        { $match: { userId: req.user._id } },
        { $unwind: "$tags" },
        { $group: { _id: "$tags", count: { $sum: 1 } } },
        { $sort: { count: -1, _id: 1 } },
        { $project: { _id: 0, name: "$_id", count: 1 } },
    ]);
    res.json({ items });
});
exports.promptsRouter.post("/", async (req, res) => {
    const prompt = await (0, prompts_1.createPrompt)(req.user, prompt_1.createPromptSchema.parse(req.body));
    res.status(201).json({ prompt: (0, Prompt_1.toPublicPrompt)(prompt) });
});
exports.promptsRouter.get("/:id", async (req, res) => {
    res.json({ prompt: (0, Prompt_1.toPublicPrompt)(await findOwned(common_1.idParams.parse(req.params).id, req.user._id)) });
});
exports.promptsRouter.patch("/:id", async (req, res) => {
    const userId = req.user._id;
    const prompt = await findOwned(common_1.idParams.parse(req.params).id, userId);
    const data = prompt_1.updatePromptSchema.parse(req.body);
    if (data.collectionId)
        await (0, prompts_1.assertOwnsProject)(data.collectionId, userId);
    prompt.set(data);
    if (data.body !== undefined)
        prompt.variables = (0, shared_1.parseVariables)(data.body);
    await prompt.save();
    res.json({ prompt: (0, Prompt_1.toPublicPrompt)(prompt) });
});
exports.promptsRouter.delete("/:id", async (req, res) => {
    const result = await Prompt_1.Prompt.deleteOne({ _id: common_1.idParams.parse(req.params).id, userId: req.user._id });
    if (!result.deletedCount)
        throw notFound();
    res.status(204).end();
});
exports.promptsRouter.post("/:id/use", async (req, res) => {
    const prompt = await (0, prompts_1.usePrompt)(common_1.idParams.parse(req.params).id, req.user._id);
    res.json({ prompt: (0, Prompt_1.toPublicPrompt)(prompt) });
});
