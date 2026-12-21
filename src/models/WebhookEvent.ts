import { Schema, model } from "mongoose";

/** Payment-provider events already handled. The id is the provider's event id, so a repeat is refused. */
const webhookEventSchema = new Schema({
  _id: { type: String, required: true },
  type: { type: String, required: true },
  claimedAt: { type: Date, required: true },
  processedAt: { type: Date, default: null },
});

export const WebhookEvent = model("WebhookEvent", webhookEventSchema);
