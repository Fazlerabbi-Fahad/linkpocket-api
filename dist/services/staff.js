"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.assertCanGrant = assertCanGrant;
exports.assertCanManage = assertCanManage;
exports.setRole = setRole;
exports.addStaff = addStaff;
exports.removeStaff = removeStaff;
const bcrypt_1 = __importDefault(require("bcrypt"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const env_1 = require("../config/env");
const User_1 = require("../models/User");
const errors_1 = require("../utils/errors");
const mailer_1 = require("../utils/mailer");
const tokens_1 = require("../utils/tokens");
const audit_1 = require("./audit");
const SETUP_TTL_MS = 24 * 60 * 60 * 1000;
/** Only a super admin hands out "admin"; admins may hand out "moderator". */
function assertCanGrant(actor, role) {
    if (role === "admin" && actor.role !== "superadmin")
        throw new errors_1.AppError(403, "Only a super admin can make admins");
}
/** Nobody can touch a super admin, themselves, or anyone of equal or higher rank. */
function assertCanManage(actor, target) {
    if (target.role === "superadmin")
        throw new errors_1.AppError(403, "A super admin cannot be changed here");
    if (target.id === actor.id)
        throw new errors_1.AppError(403, "You cannot change your own role");
    if (User_1.RANK[actor.role] <= User_1.RANK[target.role])
        throw new errors_1.AppError(403, "You cannot manage someone of the same or a higher role");
}
async function setRole(actor, target, role, req) {
    const from = target.role;
    if (from === role)
        return;
    target.set({
        role,
        staffGrantedBy: role === "user" ? null : actor._id,
        staffGrantedAt: role === "user" ? null : new Date(),
    });
    await target.save();
    await (0, audit_1.audit)(actor, "role.change", target, { from, to: role }, req);
}
/** Gives an existing account a staff role, or creates one and emails a one-time password link. */
async function addStaff(actor, input, req) {
    assertCanGrant(actor, input.role);
    const existing = await User_1.User.findOne({ email: input.email });
    if (existing) {
        assertCanManage(actor, existing);
        if (existing.role === input.role)
            throw new errors_1.AppError(409, `This person is already a ${input.role}`);
        await setRole(actor, existing, input.role, req);
        return { user: existing, created: false, emailSent: false };
    }
    const setup = node_crypto_1.default.randomBytes(32).toString("hex");
    // Nobody knows this password. The account can only be used after the emailed link sets one.
    const unusable = await bcrypt_1.default.hash(node_crypto_1.default.randomBytes(32).toString("hex"), 10);
    const user = await User_1.User.create({
        name: input.name,
        email: input.email,
        passwordHash: unusable,
        emailVerified: true,
        role: input.role,
        staffGrantedBy: actor._id,
        staffGrantedAt: new Date(),
        passwordSetupHash: (0, tokens_1.hashToken)(setup),
        passwordSetupExpiresAt: new Date(Date.now() + SETUP_TTL_MS),
    });
    await (0, audit_1.audit)(actor, "staff.create", user, { role: input.role }, req);
    let emailSent = true;
    try {
        await (0, mailer_1.sendPasswordSetupEmail)(user.email, `${env_1.env.CLIENT_URL}/set-password?token=${setup}`);
    }
    catch (err) {
        emailSent = false;
        console.error("[mail] failed to send the password setup email", err);
    }
    return { user, created: true, emailSent };
}
/** Back to a plain user. A setup link that was never used stops working. */
async function removeStaff(actor, target, req) {
    assertCanManage(actor, target);
    if (target.role === "user")
        throw new errors_1.AppError(409, "This account is not staff");
    await setRole(actor, target, "user", req);
    await User_1.User.updateOne({ _id: target._id }, { $unset: { passwordSetupHash: 1, passwordSetupExpiresAt: 1 } });
}
