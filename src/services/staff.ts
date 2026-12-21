import bcrypt from "bcrypt";
import crypto from "node:crypto";
import type { Request } from "express";
import { env } from "../config/env";
import { RANK, User, type Role, type UserDoc } from "../models/User";
import { AppError } from "../utils/errors";
import { sendPasswordSetupEmail } from "../utils/mailer";
import { hashToken } from "../utils/tokens";
import { audit } from "./audit";

export type StaffRole = "admin" | "moderator";
const SETUP_TTL_MS = 24 * 60 * 60 * 1000;

/** Only a super admin hands out "admin"; admins may hand out "moderator". */
export function assertCanGrant(actor: UserDoc, role: StaffRole) {
  if (role === "admin" && actor.role !== "superadmin") throw new AppError(403, "Only a super admin can make admins");
}

/** Nobody can touch a super admin, themselves, or anyone of equal or higher rank. */
export function assertCanManage(actor: UserDoc, target: UserDoc) {
  if (target.role === "superadmin") throw new AppError(403, "A super admin cannot be changed here");
  if (target.id === actor.id) throw new AppError(403, "You cannot change your own role");
  if (RANK[actor.role] <= RANK[target.role]) throw new AppError(403, "You cannot manage someone of the same or a higher role");
}

export async function setRole(actor: UserDoc, target: UserDoc, role: Role, req: Request) {
  const from = target.role;
  if (from === role) return;
  target.set({
    role,
    staffGrantedBy: role === "user" ? null : actor._id,
    staffGrantedAt: role === "user" ? null : new Date(),
  });
  await target.save();
  await audit(actor, "role.change", target, { from, to: role }, req);
}

/** Gives an existing account a staff role, or creates one and emails a one-time password link. */
export async function addStaff(actor: UserDoc, input: { name: string; email: string; role: StaffRole }, req: Request) {
  assertCanGrant(actor, input.role);
  const existing = await User.findOne({ email: input.email });
  if (existing) {
    assertCanManage(actor, existing);
    if (existing.role === input.role) throw new AppError(409, `This person is already a ${input.role}`);
    await setRole(actor, existing, input.role, req);
    return { user: existing, created: false, emailSent: false };
  }

  const setup = crypto.randomBytes(32).toString("hex");
  // Nobody knows this password. The account can only be used after the emailed link sets one.
  const unusable = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);
  const user = await User.create({
    name: input.name,
    email: input.email,
    passwordHash: unusable,
    emailVerified: true,
    role: input.role,
    staffGrantedBy: actor._id,
    staffGrantedAt: new Date(),
    passwordSetupHash: hashToken(setup),
    passwordSetupExpiresAt: new Date(Date.now() + SETUP_TTL_MS),
  });
  await audit(actor, "staff.create", user, { role: input.role }, req);

  let emailSent = true;
  try {
    await sendPasswordSetupEmail(user.email, `${env.CLIENT_URL}/set-password?token=${setup}`);
  } catch (err) {
    emailSent = false;
    console.error("[mail] failed to send the password setup email", err);
  }
  return { user, created: true, emailSent };
}

/** Back to a plain user. A setup link that was never used stops working. */
export async function removeStaff(actor: UserDoc, target: UserDoc, req: Request) {
  assertCanManage(actor, target);
  if (target.role === "user") throw new AppError(409, "This account is not staff");
  await setRole(actor, target, "user", req);
  await User.updateOne({ _id: target._id }, { $unset: { passwordSetupHash: 1, passwordSetupExpiresAt: 1 } });
}
