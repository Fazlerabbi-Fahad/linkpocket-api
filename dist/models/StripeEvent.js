"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.StripeEvent = void 0;
const mongoose_1 = require("mongoose");
const stripeEventSchema = new mongoose_1.Schema({
    // Stripe's event id, so the database itself refuses a second copy.
    _id: { type: String, required: true },
    type: { type: String, required: true },
    claimedAt: { type: Date, required: true },
    processedAt: { type: Date, default: null },
});
exports.StripeEvent = (0, mongoose_1.model)("StripeEvent", stripeEventSchema);
