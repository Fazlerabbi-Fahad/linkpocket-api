"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebhookEvent = void 0;
const mongoose_1 = require("mongoose");
/** Payment-provider events already handled. The id is the provider's event id, so a repeat is refused. */
const webhookEventSchema = new mongoose_1.Schema({
    _id: { type: String, required: true },
    type: { type: String, required: true },
    claimedAt: { type: Date, required: true },
    processedAt: { type: Date, default: null },
});
exports.WebhookEvent = (0, mongoose_1.model)("WebhookEvent", webhookEventSchema);
