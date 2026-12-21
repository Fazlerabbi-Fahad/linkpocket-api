import { Schema, model, type HydratedDocument, type InferSchemaType, type Types } from "mongoose";

export const EXTRACT_STATUSES = ["pending", "ok", "failed"] as const;

// Kept apart from Link so that listing links never loads article bodies.
const articleSchema = new Schema({
  linkId: { type: Schema.Types.ObjectId, ref: "Link", required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  contentHtml: { type: String, default: "" },
  textContent: { type: String, default: "" },
  wordCount: { type: Number, default: 0 },
  readingTimeMinutes: { type: Number, default: 0 },
  author: { type: String, default: "" },
  siteName: { type: String, default: "" },
  // When the stored content was last successfully extracted.
  extractedAt: { type: Date, default: null },
  extractStatus: { type: String, enum: EXTRACT_STATUSES, default: "pending" },
});

articleSchema.index({ userId: 1 });
articleSchema.index({ extractStatus: 1 });

export type ArticleDoc = HydratedDocument<InferSchemaType<typeof articleSchema>>;
export const Article = model("Article", articleSchema);

export const deleteArticles = (userId: Types.ObjectId, linkIds: (string | Types.ObjectId)[]) =>
  Article.deleteMany({ userId, linkId: { $in: linkIds } });

export function toPublicArticle(a: ArticleDoc) {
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
