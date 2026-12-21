"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuditLog = exports.AUDIT_ACTIONS = void 0;
const mongoose_1 = require("mongoose");
exports.AUDIT_ACTIONS = ["role.change", "staff.create", "user.suspend", "user.unsuspend"];
const auditLogSchema = new mongoose_1.Schema({
    // Null when the server itself acted (super admins granted from SUPER_ADMIN_EMAILS).
    actorId: { type: mongoose_1.Schema.Types.ObjectId, ref: "User", default: null },
    actorEmail: { type: String, default: null },
    action: { type: String, enum: exports.AUDIT_ACTIONS, required: true },
    targetId: { type: mongoose_1.Schema.Types.ObjectId, ref: "User", required: true },
    targetEmail: { type: String, required: true },
    details: { type: mongoose_1.Schema.Types.Mixed, default: {} },
    ip: { type: String, default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });
auditLogSchema.index({ createdAt: -1 });
exports.AuditLog = (0, mongoose_1.model)("AuditLog", auditLogSchema);
