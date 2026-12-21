"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.accountRouter = void 0;
const express_1 = require("express");
const auth_1 = require("../middleware/auth");
const requireDb_1 = require("../middleware/requireDb");
const ExtensionToken_1 = require("../models/ExtensionToken");
const User_1 = require("../models/User");
const common_1 = require("../schemas/common");
const preferences_1 = require("../schemas/preferences");
const errors_1 = require("../utils/errors");
/** The web app's side of connected extensions: session cookie only. */
exports.accountRouter = (0, express_1.Router)();
exports.accountRouter.use(requireDb_1.requireDb, auth_1.requireAuth);
const active = () => ({ revokedAt: null, expiresAt: { $gt: new Date() } });
exports.accountRouter.get("/extensions", async (req, res) => {
    const tokens = await ExtensionToken_1.ExtensionToken.find({ userId: req.user._id, ...active() }).sort({ createdAt: -1 });
    res.json({
        items: tokens.map((t) => ({
            id: t.id,
            name: t.name,
            createdAt: t.createdAt,
            lastUsedAt: t.lastUsedAt,
            expiresAt: t.expiresAt,
        })),
    });
});
exports.accountRouter.delete("/extensions/:id", async (req, res) => {
    const result = await ExtensionToken_1.ExtensionToken.updateOne({ _id: common_1.idParams.parse(req.params).id, userId: req.user._id, ...active() }, { revokedAt: new Date() });
    if (!result.matchedCount)
        throw new errors_1.AppError(404, "Extension not found");
    res.status(204).end();
});
/** Settings that follow the user across devices. Only the signed-in user's own document is touched. */
exports.accountRouter.patch("/preferences", async (req, res) => {
    const { theme } = preferences_1.preferencesSchema.parse(req.body);
    const user = await User_1.User.findByIdAndUpdate(req.user._id, { "preferences.theme": theme }, { returnDocument: "after" });
    res.json({ user: (0, User_1.toPublicUser)(user) });
});
