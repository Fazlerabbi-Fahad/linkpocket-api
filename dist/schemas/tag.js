"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.bulkTagsSchema = exports.deleteTagSchema = exports.renameTagSchema = exports.tagList = exports.tag = exports.MAX_TAGS_PER_LINK = exports.MAX_TAG_LENGTH = void 0;
const zod_1 = require("zod");
const common_1 = require("./common");
exports.MAX_TAG_LENGTH = 30;
exports.MAX_TAGS_PER_LINK = 20;
/** The one stored form of a tag: lowercase, trimmed, single spaces. Commas separate tags in URLs. */
exports.tag = zod_1.z
    .string()
    .max(200, "Tag is too long")
    .transform((value) => value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase())
    .pipe(zod_1.z
    .string()
    .min(1, "Tags cannot be empty")
    .max(exports.MAX_TAG_LENGTH, `Tags can be up to ${exports.MAX_TAG_LENGTH} characters`)
    .refine((value) => !value.includes(","), "Tags cannot contain commas"));
/** Duplicates are dropped before the count is checked. */
exports.tagList = zod_1.z
    .array(exports.tag)
    .max(100, "Too many tags")
    .transform((tags) => [...new Set(tags)])
    .refine((tags) => tags.length <= exports.MAX_TAGS_PER_LINK, `A link can have up to ${exports.MAX_TAGS_PER_LINK} tags`);
exports.renameTagSchema = zod_1.z
    .object({ from: exports.tag, to: exports.tag })
    .refine(({ from, to }) => from !== to, "The new name is the same");
exports.deleteTagSchema = zod_1.z.object({ name: exports.tag });
exports.bulkTagsSchema = zod_1.z
    .object({
    linkIds: zod_1.z.array(common_1.objectId).min(1).max(100),
    add: exports.tagList.default([]),
    remove: exports.tagList.default([]),
})
    .refine(({ add, remove }) => add.length + remove.length > 0, "Give tags to add or remove")
    .refine(({ add, remove }) => !add.some((t) => remove.includes(t)), "A tag cannot be both added and removed");
