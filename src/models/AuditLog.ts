import { Schema, model } from "mongoose";

export const AUDIT_ACTIONS = ["role.change", "staff.create", "user.suspend", "user.unsuspend"] as const;

const auditLogSchema = new Schema(
  {
    // Null when the server itself acted (super admins granted from SUPER_ADMIN_EMAILS).
    actorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    actorEmail: { type: String, default: null },
    action: { type: String, enum: AUDIT_ACTIONS, required: true },
    targetId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    targetEmail: { type: String, required: true },
    details: { type: Schema.Types.Mixed, default: {} },
    ip: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
auditLogSchema.index({ createdAt: -1 });

export const AuditLog = model("AuditLog", auditLogSchema);
