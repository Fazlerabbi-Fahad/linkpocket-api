"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteArticles = exports.Article = exports.EXTRACT_STATUSES = void 0;
exports.toPublicArticle = toPublicArticle;
const mongoose_1 = require("mongoose");
exports.EXTRACT_STATUSES = ["pending", "ok", "failed"];
// Kept apart from Link so that listing links never loads article bodies.
const articleSchema = new mongoose_1.Schema({
    linkId: { type: mongoose_1.Schema.Types.ObjectId, ref: "Link", required: true, unique: true },
    userId: { type: mongoose_1.Schema.Types.ObjectId, ref: "User", required: true },
    contentHtml: { type: String, default: "" },
    textContent: { type: String, default: "" },
    wordCount: { type: Number, default: 0 },
    readingTimeMinutes: { type: Number, default: 0 },
    author: { type: String, default: "" },
    siteName: { type: String, default: "" },
    // When the stored content was last successfully extracted.
    extractedAt: { type: Date, default: null },
    extractStatus: { type: String, enum: exports.EXTRACT_STATUSES, default: "pending" },
});
articleSchema.index({ userId: 1 });
articleSchema.index({ extractStatus: 1 });
exports.Article = (0, mongoose_1.model)("Article", articleSchema);
const deleteArticles = (userId, linkIds) => exports.Article.deleteMany({ userId, linkId: { $in: linkIds } });
exports.deleteArticles = deleteArticles;
function toPublicArticle(a) {
    return {
        status: a.extractStatus,
        contentHtml: a.contentHtml,
        wordCount: a.wordCount,
        readingTimeMinutes: a.readingTimeMinutes,
        author: a.author,
        siteName: a.siteName,
        extractedAt: a.extractedAt,
    };
}
