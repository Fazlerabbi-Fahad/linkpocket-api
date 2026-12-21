"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.User = exports.THEMES = exports.PLANS = exports.isStaff = exports.RANK = exports.STAFF_ROLES = exports.ROLES = void 0;
exports.toPublicUser = toPublicUser;
const mongoose_1 = require("mongoose");
exports.ROLES = ["user", "moderator", "admin", "superadmin"];
exports.STAFF_ROLES = ["moderator", "admin", "superadmin"];
/** Higher outranks lower; nobody can act on someone of equal or higher rank. */
exports.RANK = { user: 0, moderator: 1, admin: 2, superadmin: 3 };
const isStaff = (user) => exports.STAFF_ROLES.includes(user.role);
exports.isStaff = isStaff;
exports.PLANS = ["free", "pro", "team"];
exports.THEMES = ["light", "dark", "system"];
const userSchema = new mongoose_1.Schema({
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    role: { type: String, enum: exports.ROLES, default: "user", required: true, index: true },
    // Last known country (ISO code from the login IP) and last successful login.
    country: { type: String, default: null, index: true },
    lastLoginAt: { type: Date, default: null },
    // Who gave this account staff access, and when.
    staffGrantedBy: { type: mongoose_1.Schema.Types.ObjectId, ref: "User", default: null },
    staffGrantedAt: { type: Date, default: null },
    plan: { type: String, enum: exports.PLANS, default: "free", required: true },
    emailVerified: { type: Boolean, default: false, required: true },
    // Suspended: set and cleared from the admin dashboard.
    disabled: { type: Boolean, default: false, required: true },
    // "plan" and "planGraceEndsAt" are written only by the Paddle webhook.
    planGraceEndsAt: { type: Date, default: null },
    // Null until the user picks one, so a theme chosen on this device is not overridden by a default.
    preferences: {
        theme: { type: String, enum: exports.THEMES, default: null },
    },
    // The team this user is a member of (owners are recorded on the Team).
    teamId: { type: mongoose_1.Schema.Types.ObjectId, ref: "Team" },
    // Only a hash of the emailed token is stored.
    verificationTokenHash: { type: String, select: false, index: true, sparse: true },
    verificationTokenExpiresAt: { type: Date, select: false },
    // One-time "set your password" link for staff created by an admin. Only the hash is stored.
    passwordSetupHash: { type: String, select: false, index: true, sparse: true },
    passwordSetupExpiresAt: { type: Date, select: false },
}, { timestamps: true });
userSchema.index({ createdAt: -1 });
exports.User = (0, mongoose_1.model)("User", userSchema);
/** The only user shape that is ever sent to the client. */
function toPublicUser(user) {
    return {
        id: user.id,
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
