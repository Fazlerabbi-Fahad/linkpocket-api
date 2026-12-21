import { Schema, model, type InferSchemaType, type HydratedDocument } from "mongoose";

export const ROLES = ["user", "moderator", "admin", "superadmin"] as const;
export type Role = (typeof ROLES)[number];
export const STAFF_ROLES: readonly Role[] = ["moderator", "admin", "superadmin"];
/** Higher outranks lower; nobody can act on someone of equal or higher rank. */
export const RANK: Record<Role, number> = { user: 0, moderator: 1, admin: 2, superadmin: 3 };
export const isStaff = (user: { role: Role }) => STAFF_ROLES.includes(user.role);
export const PLANS = ["free", "pro", "team"] as const;
export const THEMES = ["light", "dark", "system"] as const;

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    role: { type: String, enum: ROLES, default: "user", required: true, index: true },
    // Last known country (ISO code from the login IP) and last successful login.
    country: { type: String, default: null, index: true },
    lastLoginAt: { type: Date, default: null },
    // Who gave this account staff access, and when.
    staffGrantedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    staffGrantedAt: { type: Date, default: null },
    plan: { type: String, enum: PLANS, default: "free", required: true },
    emailVerified: { type: Boolean, default: false, required: true },
    // Suspended: set and cleared from the admin dashboard.
    disabled: { type: Boolean, default: false, required: true },
    // "plan" and "planGraceEndsAt" are written only by the Paddle webhook.
    planGraceEndsAt: { type: Date, default: null },
    // Null until the user picks one, so a theme chosen on this device is not overridden by a default.
    preferences: {
      theme: { type: String, enum: THEMES, default: null },
    },
    // The team this user is a member of (owners are recorded on the Team).
    teamId: { type: Schema.Types.ObjectId, ref: "Team" },
    // Only a hash of the emailed token is stored.
    verificationTokenHash: { type: String, select: false, index: true, sparse: true },
    verificationTokenExpiresAt: { type: Date, select: false },
    // One-time "set your password" link for staff created by an admin. Only the hash is stored.
    passwordSetupHash: { type: String, select: false, index: true, sparse: true },
    passwordSetupExpiresAt: { type: Date, select: false },
  },
  { timestamps: true },
);
userSchema.index({ createdAt: -1 });

export type UserDoc = HydratedDocument<InferSchemaType<typeof userSchema>>;
export const User = model("User", userSchema);

/** The only user shape that is ever sent to the client. */
export function toPublicUser(user: UserDoc) {
  return {
    id: user.id as string,
    email: user.email,
    name: user.name,
    role: user.role,
    plan: user.plan,
    emailVerified: user.emailVerified,
    preferences: { theme: user.preferences?.theme ?? null },
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
