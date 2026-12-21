import { PLATFORMS } from "@linkpocket/shared";
import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

const promptSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    title: { type: String, required: true, maxlength: 200 },
    body: { type: String, required: true },
    // Parsed from {{name}} placeholders in the body whenever it is saved.
    variables: { type: [String], default: [] },
    tags: { type: [String], default: [] },
    platformHint: { type: String, enum: PLATFORMS, default: "other" },
    // A project, or none.
    collectionId: { type: Schema.Types.ObjectId, ref: "Collection", default: null },
    isFavorite: { type: Boolean, default: false },
    useCount: { type: Number, default: 0 },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

promptSchema.index({ userId: 1, createdAt: -1 });
promptSchema.index({ userId: 1, collectionId: 1, createdAt: -1 });
promptSchema.index(
  { userId: 1, title: "text", tags: "text", body: "text" },
  { name: "prompt_search", weights: { title: 10, tags: 6, body: 2 } },
);

export type PromptDoc = HydratedDocument<InferSchemaType<typeof promptSchema>>;
export const Prompt = model("Prompt", promptSchema);

export function toPublicPrompt(p: PromptDoc) {
  return {
    id: p.id as string,
    title: p.title,
    body: p.body,
    variables: p.variables,
    tags: p.tags,
    platformHint: p.platformHint,
    collectionId: p.collectionId ? String(p.collectionId) : null,
    isFavorite: p.isFavorite,
    useCount: p.useCount,
    lastUsedAt: p.lastUsedAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}
