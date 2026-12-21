import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

/** A token stops working after this long without being used. */
export const EXTENSION_TOKEN_IDLE_MS = 180 * 24 * 60 * 60 * 1000;

const extensionTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    // SHA-256 of the token. The token itself is never stored.
    tokenHash: { type: String, required: true, unique: true },
    name: { type: String, required: true, maxlength: 60 },
    lastUsedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export type ExtensionTokenDoc = HydratedDocument<InferSchemaType<typeof extensionTokenSchema>>;
export const ExtensionToken = model("ExtensionToken", extensionTokenSchema);
