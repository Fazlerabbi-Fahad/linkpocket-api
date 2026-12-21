"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.listPromptsSchema = exports.updatePromptSchema = exports.createPromptSchema = void 0;
const zod_1 = require("zod");
const ai_1 = require("./ai");
const common_1 = require("./common");
const search_1 = require("./search");
const tag_1 = require("./tag");
const fields = {
    title: zod_1.z.string().trim().min(1, "Title is required").max(200, "Title is too long"),
    body: ai_1.longText.refine((v) => v.trim().length > 0, "Write the prompt"),
    tags: tag_1.tagList,
    platformHint: ai_1.platform,
    collectionId: common_1.objectId.nullable(),
    isFavorite: zod_1.z.boolean(),
};
exports.createPromptSchema = zod_1.z.object(fields).partial().extend({ title: fields.title, body: fields.body });
exports.updatePromptSchema = zod_1.z.object(fields).partial().refine(common_1.hasSomething, "Nothing to update");
exports.listPromptsSchema = zod_1.z.object({
    q: zod_1.z.string().max(search_1.MAX_QUERY_LENGTH).transform(search_1.toSearchTerms).default(""),
    tags: zod_1.z
        .string()
        .max(1000)
        .transform((value) => value.split(",").filter((part) => part.trim()))
        .pipe(tag_1.tagList)
        .default([]),
    projectId: common_1.objectId.optional(),
    platform: ai_1.platform.optional(),
    favorite: zod_1.z.enum(["true", "false"]).optional(),
    page: zod_1.z.coerce.number().int().min(1).max(100_000).default(1),
    limit: zod_1.z.coerce.number().int().min(1).max(100).default(24),
});
