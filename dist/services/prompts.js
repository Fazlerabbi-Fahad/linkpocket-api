"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.assertOwnsProject = assertOwnsProject;
exports.usePrompt = usePrompt;
exports.createPrompt = createPrompt;
const shared_1 = require("@linkpocket/shared");
const plans_1 = require("../config/plans");
const Collection_1 = require("../models/Collection");
const Prompt_1 = require("../models/Prompt");
const errors_1 = require("../utils/errors");
const entitlements_1 = require("./entitlements");
async function assertOwnsProject(id, userId) {
    if (!(await Collection_1.Collection.exists({ _id: id, userId, type: "project" })))
        throw new errors_1.AppError(404, "Project not found");
}
/** Records a use. Using a prompt is not an edit, so updatedAt is left alone. */
async function usePrompt(id, userId) {
    const prompt = await Prompt_1.Prompt.findOneAndUpdate({ _id: id, userId }, { $inc: { useCount: 1 }, lastUsedAt: new Date() }, { returnDocument: "after", timestamps: false });
    if (!prompt)
        throw new errors_1.AppError(404, "Prompt not found");
    return prompt;
}
async function createPrompt(user, data) {
    if (data.collectionId)
        await assertOwnsProject(data.collectionId, user._id);
    const plan = plans_1.PLANS[await (0, entitlements_1.planFor)(user)];
    const full = () => (0, entitlements_1.planLimit)(`Your ${plan.name} plan is limited to ${plan.promptCap} prompts.`);
    const count = () => Prompt_1.Prompt.countDocuments({ userId: user._id });
    if ((await count()) >= plan.promptCap)
        throw full();
    const prompt = await Prompt_1.Prompt.create({ ...data, variables: (0, shared_1.parseVariables)(data.body), userId: user._id });
    // Requests made at the same time can all pass the first check.
    if ((await count()) > plan.promptCap) {
        await prompt.deleteOne();
        throw full();
    }
    return prompt;
}
