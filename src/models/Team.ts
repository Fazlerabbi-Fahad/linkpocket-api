import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

const teamSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    // Includes the owner.
    seats: { type: Number, required: true, min: 1 },
    members: { type: [{ type: Schema.Types.ObjectId, ref: "User" }], default: [] },
    // Only a hash of each emailed token is stored.
    invites: {
      type: [{ email: String, tokenHash: String, expiresAt: Date }],
      default: [],
    },
  },
  { timestamps: true },
);

teamSchema.index({ "invites.tokenHash": 1 });

export type TeamDoc = HydratedDocument<InferSchemaType<typeof teamSchema>>;
export const Team = model("Team", teamSchema);
