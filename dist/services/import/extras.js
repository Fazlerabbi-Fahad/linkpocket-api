"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.projectDetails = projectDetails;
exports.importPrompts = importPrompts;
const shared_1 = require("@linkpocket/shared");
const zod_1 = require("zod");
const plans_1 = require("../../config/plans");
const Collection_1 = require("../../models/Collection");
const Prompt_1 = require("../../models/Prompt");
const prompt_1 = require("../../schemas/prompt");
const entitlements_1 = require("../entitlements");
const parse_1 = require("./parse");
const folderOf = (path) => path.split(/\s+\/\s+/).map((p) => p.trim().slice(0, 60).trim()).filter(Boolean).slice(0, 2);
const project = zod_1.z.object({
    path: zod_1.z.string().max(200),
    type: zod_1.z.literal("project"),
    description: zod_1.z.string().max(300).catch(""),
    projectStatus: zod_1.z.enum(Collection_1.PROJECT_STATUSES).catch("active"),
});
/** Which collections in a backup were projects, keyed by lowercased path. */
function projectDetails(collections) {
    const found = new Map();
    for (const item of collections) {
        const parsed = project.safeParse(item);
        if (!parsed.success)
            continue;
        const { path, ...details } = parsed.data;
        const folder = folderOf(path);
        if (folder.length)
            found.set(folder.join("\n").toLowerCase(), { folder, ...details });
    }
    return found;
}
const prompt = prompt_1.createPromptSchema.omit({ collectionId: true }).extend({
    project: zod_1.z.string().max(200).catch(""),
    useCount: zod_1.z.number().int().min(0).catch(0),
    lastUsedAt: zod_1.z.coerce.date().nullable().catch(null),
});
const note = (row, reason) => ({ row, url: "", reason });
/** Adds the prompts that are new, up to the plan's cap. */
async function importPrompts(user, raw, resolve) {
    const userId = user._id;
    const key = (p) => JSON.stringify([p.title, p.body]);
    const known = new Set((await Prompt_1.Prompt.find({ userId }).select("title body").lean()).map(key));
    let room = plans_1.PLANS[await (0, entitlements_1.planFor)(user)].promptCap - known.size;
    const errors = [];
    let imported = 0;
    let over = 0;
    for (const [index, item] of raw.entries()) {
        if (index % 100 === 99)
            await (0, parse_1.yieldToServer)();
        const parsed = prompt.safeParse(item);
        if (!parsed.success) {
            if (errors.length < 20)
                errors.push(note(index + 1, `Prompt skipped: ${parsed.error.issues[0].message}`));
            continue;
        }
        const { project: path, ...data } = parsed.data;
        if (known.has(key(data)))
            continue;
        if (room <= 0) {
            over++;
            continue;
        }
        const folder = folderOf(path);
        const target = folder.length ? await resolve(folder) : null;
        const isProject = target && (await Collection_1.Collection.exists({ _id: target, userId, type: "project" }));
        await Prompt_1.Prompt.create({ ...data, variables: (0, shared_1.parseVariables)(data.body), collectionId: isProject ? target : null, userId });
        known.add(key(data));
        room--;
        imported++;
    }
    if (over)
        errors.push(note(0, `Prompt limit reached: ${over} prompts were not imported.`));
    return { imported, errors };
}
