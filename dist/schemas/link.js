"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.bulkDeleteSchema = exports.listLinksSchema = exports.moveLinksSchema = exports.statusSchema = exports.updateLinkSchema = exports.createLinkSchema = exports.linkFields = void 0;
const zod_1 = require("zod");
const Link_1 = require("../models/Link");
const url_1 = require("../utils/url");
const ai_1 = require("./ai");
const common_1 = require("./common");
const tag_1 = require("./tag");
const url = zod_1.z
    .string()
    .max(2048, "URL is too long")
    .transform((value, ctx) => {
    const parsed = (0, url_1.parseWebUrl)(value);
    if (!parsed) {
        ctx.addIssue({ code: "custom", message: "Enter a valid http or https URL" });
        return zod_1.z.NEVER;
    }
    return { href: parsed.href, normalized: (0, url_1.normalizeUrl)(parsed.href) };
});
const title = zod_1.z.string().trim().max(300, "Title is too long");
const description = zod_1.z.string().trim().max(1000, "Description is too long");
const notes = zod_1.z.string().trim().max(5000, "Notes are too long");
const status = zod_1.z.enum(Link_1.LINK_STATUSES);
exports.linkFields = zod_1.z.object({
    url,
    title: title.optional(),
    notes: notes.optional(),
    tags: tag_1.tagList.optional(),
    collectionId: common_1.objectId.optional(),
    readLater: zod_1.z.boolean().optional(),
});
exports.createLinkSchema = exports.linkFields
    .extend({ url: url.optional(), kind: zod_1.z.enum(Link_1.LINK_KINDS).default("link"), ai: ai_1.aiFields.optional() })
    // An output may take its address from the conversation it came from.
    .refine((v) => v.url || (v.kind === "ai_output" && v.ai?.sourceConversationId), { message: "Enter a URL", path: ["url"] });
exports.updateLinkSchema = zod_1.z
    .object({
    url,
    title: title.min(1, "Title is required"),
    description,
    notes,
    tags: tag_1.tagList,
    collectionId: common_1.objectId,
    isFavorite: zod_1.z.boolean(),
    status,
    ai: ai_1.aiFields,
})
    .partial()
    .refine(common_1.hasSomething, "Nothing to update");
exports.statusSchema = zod_1.z.object({ status });
exports.moveLinksSchema = zod_1.z.object({
    linkIds: zod_1.z.array(common_1.objectId).min(1).max(100),
    collectionId: common_1.objectId,
});
exports.listLinksSchema = zod_1.z.object({
    page: zod_1.z.coerce.number().int().min(1).max(100_000).default(1),
    limit: zod_1.z.coerce.number().int().min(1).max(100).default(24),
    collectionId: common_1.objectId.optional(),
    status: status.optional(),
    favorite: zod_1.z.enum(["true", "false"]).optional(),
    kind: zod_1.z.enum(Link_1.LINK_KINDS).optional(),
    platform: ai_1.platform.optional(),
});
exports.bulkDeleteSchema = zod_1.z.object({ linkIds: zod_1.z.array(common_1.objectId).min(1).max(100) });
