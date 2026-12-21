"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.authRouter = void 0;
const bcrypt_1 = __importDefault(require("bcrypt"));
const express_1 = require("express");
const auth_1 = require("../middleware/auth");
const requireDb_1 = require("../middleware/requireDb");
const User_1 = require("../models/User");
const auth_2 = require("../schemas/auth");
const audit_1 = require("../services/audit");
const loginTracking_1 = require("../services/loginTracking");
const superAdmin_1 = require("../services/superAdmin");
const errors_1 = require("../utils/errors");
const collections_1 = require("../services/collections");
const mailer_1 = require("../utils/mailer");
const tokens_1 = require("../utils/tokens");
const BCRYPT_ROUNDS = 12;
// Compared against when the email is unknown, so both login failures take as long.
const DUMMY_HASH = bcrypt_1.default.hashSync("not-a-real-password", BCRYPT_ROUNDS);
exports.authRouter = (0, express_1.Router)();
// Logout only clears the cookie, so it works even when the database is down.
exports.authRouter.post("/logout", (_req, res) => {
    (0, tokens_1.clearAuthCookie)(res);
    res.status(204).end();
});
exports.authRouter.use(requireDb_1.requireDb);
exports.authRouter.post("/register", async (req, res) => {
    const { name, email, password } = auth_2.registerSchema.parse(req.body);
    const verification = (0, tokens_1.createVerificationToken)();
    // role, plan and emailVerified are never taken from the request. The one way to get a
    // role is an address listed in SUPER_ADMIN_EMAILS in the server's own environment.
    const superAdmin = (0, superAdmin_1.isSuperAdminEmail)(email);
    const user = await User_1.User.create({
        name,
        email,
        passwordHash: await bcrypt_1.default.hash(password, BCRYPT_ROUNDS),
        verificationTokenHash: verification.tokenHash,
        verificationTokenExpiresAt: verification.expiresAt,
        ...(superAdmin && { role: "superadmin", emailVerified: true }),
    });
    if (superAdmin)
        await (0, audit_1.audit)(null, "role.change", user, { from: "user", to: "superadmin", via: "SUPER_ADMIN_EMAILS" }, req);
    await deliverVerification(user, verification.token);
    await createDefaultCollection(user);
    await (0, loginTracking_1.recordLogin)(req, user, true);
    (0, tokens_1.setAuthCookie)(res, user.id);
    res.status(201).json({ user: (0, User_1.toPublicUser)(user) });
});
exports.authRouter.post("/login", async (req, res) => {
    const { email, password } = auth_2.loginSchema.parse(req.body);
    const user = await User_1.User.findOne({ email }).select("+passwordHash");
    const matches = await bcrypt_1.default.compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !matches) {
        if (user)
            await (0, loginTracking_1.recordLogin)(req, user, false, "password");
        throw new errors_1.AppError(401, "Invalid email or password");
    }
    if (user.disabled) {
        await (0, loginTracking_1.recordLogin)(req, user, false, "suspended");
        throw new errors_1.AppError(403, "This account is suspended");
    }
    await createDefaultCollection(user);
    await (0, loginTracking_1.recordLogin)(req, user, true);
    (0, tokens_1.setAuthCookie)(res, user.id);
    res.json({ user: (0, User_1.toPublicUser)(user) });
});
exports.authRouter.get("/me", auth_1.requireAuth, (req, res) => {
    res.json({ user: (0, User_1.toPublicUser)(req.user) });
});
exports.authRouter.post("/verify-email", async (req, res) => {
    const { token } = auth_2.verifyEmailSchema.parse(req.body);
    // The hash is kept until it expires, so opening the same link twice still succeeds.
    const user = await User_1.User.findOneAndUpdate({ verificationTokenHash: (0, tokens_1.hashToken)(token), verificationTokenExpiresAt: { $gt: new Date() } }, { emailVerified: true });
    if (!user)
        throw new errors_1.AppError(400, "This verification link is invalid or has expired");
    res.json({ verified: true });
});
/** The one-time link emailed to staff created by an admin. It also verifies the email. */
exports.authRouter.post("/set-password", async (req, res) => {
    const { token, password } = auth_2.setPasswordSchema.parse(req.body);
    const user = await User_1.User.findOneAndUpdate({ passwordSetupHash: (0, tokens_1.hashToken)(token), passwordSetupExpiresAt: { $gt: new Date() } }, {
        passwordHash: await bcrypt_1.default.hash(password, BCRYPT_ROUNDS),
        emailVerified: true,
        $unset: { passwordSetupHash: 1, passwordSetupExpiresAt: 1 },
    });
    if (!user)
        throw new errors_1.AppError(400, "This link is invalid or has expired");
    res.json({ done: true });
});
exports.authRouter.post("/resend-verification", auth_1.requireAuth, async (req, res) => {
    const user = req.user;
    if (user.emailVerified)
        throw new errors_1.AppError(400, "Your email is already verified");
    const verification = (0, tokens_1.createVerificationToken)();
    await User_1.User.updateOne({ _id: user._id }, {
        verificationTokenHash: verification.tokenHash,
        verificationTokenExpiresAt: verification.expiresAt,
    });
    await deliverVerification(user, verification.token);
    res.json({ sent: true });
});
/** Signing in must not fail over this; the collections and links routes create it too. */
async function createDefaultCollection(user) {
    try {
        await (0, collections_1.ensureUnsorted)(user._id);
    }
    catch (err) {
        console.error("[auth] could not create the default collection", err);
    }
}
/** A mail failure must not undo an account that already exists; the user can resend. */
async function deliverVerification(user, token) {
    try {
        await (0, mailer_1.sendVerificationEmail)(user.email, token);
    }
    catch (err) {
        console.error("[mail] failed to send verification email", err);
    }
}
