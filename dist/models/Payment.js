"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Payment = void 0;
const mongoose_1 = require("mongoose");
/**
 * One completed payment (a Paddle transaction). Written only by the Paddle webhook;
 * the admin "Paid users" and revenue figures read it.
 */
const paymentSchema = new mongoose_1.Schema({
    userId: { type: mongoose_1.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    provider: { type: String, default: "paddle" },
    // The database itself refuses a second copy of the same transaction.
    transactionId: { type: String, required: true, unique: true },
    /** What the customer was charged, tax included, in the smallest currency unit (US cents). */
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, lowercase: true },
    /** The tax part of amount. Revenue is amount minus tax. */
    tax: { type: Number, default: 0, min: 0 },
    status: { type: String, default: "completed" },
    paidAt: { type: Date, required: true, index: true },
}, { timestamps: { createdAt: true, updatedAt: false } });
exports.Payment = (0, mongoose_1.model)("Payment", paymentSchema);
