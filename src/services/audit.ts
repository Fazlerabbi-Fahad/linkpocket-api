import type { Request } from "express";
import { AuditLog, type AUDIT_ACTIONS } from "../models/AuditLog";
import type { UserDoc } from "../models/User";
import { clientIp } from "../utils/ip";

type Action = (typeof AUDIT_ACTIONS)[number];

/** Who did what to whom. Called by every role change and suspension. */
export async function audit(
  actor: UserDoc | null,
  action: Action,
  target: Pick<UserDoc, "_id" | "email">,
  details: Record<string, unknown>,
  req?: Request,
) {
  await AuditLog.create({
    actorId: actor?._id ?? null,
    actorEmail: actor?.email ?? null,
    action,
    targetId: target._id,
    targetEmail: target.email,
    details,
    ip: req ? clientIp(req) : null,
  });
}
