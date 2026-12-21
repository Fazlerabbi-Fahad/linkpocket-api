"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.searchSchema = exports.MAX_QUERY_LENGTH = void 0;
exports.toSearchTerms = toSearchTerms;
const zod_1 = require("zod");
const link_1 = require("./link");
const tag_1 = require("./tag");
exports.MAX_QUERY_LENGTH = 200;
/**
 * Turns user input into plain search words. In MongoDB's $search, quotes mean "phrase"
 * and a leading hyphen means "exclude"; both are removed so they are taken literally.
 */
function toSearchTerms(input) {
    return input
        .replace(/["\\\u0000-\u001f]/g, " ")
        .split(/\s+/)
        .map((word) => word.replace(/^-+/, ""))
        .filter(Boolean)
        .join(" ");
}
exports.searchSchema = link_1.listLinksSchema.extend({
    q: zod_1.z
        .string()
        .max(exports.MAX_QUERY_LENGTH, `Search is limited to ${exports.MAX_QUERY_LENGTH} characters`)
        .transform(toSearchTerms)
        .default(""),
    // Comma separated, e.g. tags=react,testing
    tags: zod_1.z
        .string()
        .max(1000)
        .transform((value) => value.split(",").filter((part) => part.trim()))
        .pipe(tag_1.tagList)
        .default([]),
    tagMatch: zod_1.z.enum(["any", "all"]).default("any"),
    sort: zod_1.z.enum(["relevance", "date"]).default("relevance"),
});
