import { Schema, model } from "mongoose";

/**
 * One completed payment (a Paddle transaction). Written only by the Paddle webhook;
 * the admin "Paid users" and revenue figures read it.
 */
const paymentSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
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
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const Payment = model("Payment", paymentSchema);
