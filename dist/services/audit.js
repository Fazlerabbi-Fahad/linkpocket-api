"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.audit = audit;
const AuditLog_1 = require("../models/AuditLog");
const ip_1 = require("../utils/ip");
/** Who did what to whom. Called by every role change and suspension. */
async function audit(actor, action, target, details, req) {
    await AuditLog_1.AuditLog.create({
        actorId: actor?._id ?? null,
        actorEmail: actor?.email ?? null,
        action,
        targetId: target._id,
        targetEmail: target.email,
        details,
        ip: req ? (0, ip_1.clientIp)(req) : null,
    });
}
