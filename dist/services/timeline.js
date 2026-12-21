"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.timeline = timeline;
const Link_1 = require("../models/Link");
const Prompt_1 = require("../models/Prompt");
/** One page of a user's history, newest first, merged from links (all kinds) and prompts. */
async function timeline(userId, q, projectId) {
    const date = { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: q.to }) };
    // Entries made in the same millisecond are ordered by id, so none is skipped or repeated between pages.
    const after = q.cursor && {
        $or: [{ createdAt: { $lt: q.cursor.date } }, { createdAt: q.cursor.date, _id: { $lt: q.cursor.id } }],
    };
    const base = {
        userId,
        ...(projectId && { collectionId: projectId }),
        ...((q.from || q.to) && { createdAt: date }),
        ...after,
    };
    const newest = { createdAt: -1, _id: -1 };
    const take = q.limit + 1;
    const [links, prompts] = await Promise.all([
        q.kind === "prompt"
            ? []
            : Link_1.Link.find({ ...base, ...(q.kind && { kind: q.kind }), ...(q.platform && { "ai.platform": q.platform }) })
                .sort(newest)
                .limit(take),
        q.kind && q.kind !== "prompt"
            ? []
            : Prompt_1.Prompt.find({ ...base, ...(q.platform && { platformHint: q.platform }) })
                .sort(newest)
                .limit(take),
    ]);
    const entries = [
        ...links.map((l) => ({ id: l.id, at: l.createdAt, item: { kind: l.kind, date: l.createdAt, link: (0, Link_1.toPublicLink)(l) } })),
        ...prompts.map((p) => ({ id: p.id, at: p.createdAt, item: { kind: "prompt", date: p.createdAt, prompt: (0, Prompt_1.toPublicPrompt)(p) } })),
    ].sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1));
    const page = entries.slice(0, q.limit);
    const last = page.at(-1);
    return {
        items: page.map((e) => e.item),
        nextCursor: entries.length > q.limit && last ? `${last.at.getTime()}_${last.id}` : null,
    };
}
