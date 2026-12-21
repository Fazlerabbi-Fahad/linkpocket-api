"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.extensionRouter = void 0;
const node_crypto_1 = __importDefault(require("node:crypto"));
const cookie_parser_1 = __importDefault(require("cookie-parser"));
const express_1 = require("express");
const env_1 = require("../config/env");
const plans_1 = require("../config/plans");
const auth_1 = require("../middleware/auth");
const extensionAuth_1 = require("../middleware/extensionAuth");
const rateLimit_1 = require("../middleware/rateLimit");
const requireDb_1 = require("../middleware/requireDb");
const requireFeature_1 = require("../middleware/requireFeature");
const Collection_1 = require("../models/Collection");
const ExtensionToken_1 = require("../models/ExtensionToken");
const Link_1 = require("../models/Link");
const Prompt_1 = require("../models/Prompt");
const common_1 = require("../schemas/common");
const extension_1 = require("../schemas/extension");
const collections_1 = require("../services/collections");
const entitlements_1 = require("../services/entitlements");
const links_1 = require("../services/links");
const prompts_1 = require("../services/prompts");
const tags_1 = require("../services/tags");
const errors_1 = require("../utils/errors");
const tokens_1 = require("../utils/tokens");
exports.extensionRouter = (0, express_1.Router)();
exports.extensionRouter.use(requireDb_1.requireDb);
/**
 * Issues a token to the signed-in web app. This is the only route here that reads the session
 * cookie, and it refuses requests that come from any other page.
 */
exports.extensionRouter.post("/token", (0, cookie_parser_1.default)(), (req, _res, next) => {
    if (req.get("origin") && req.get("origin") !== env_1.env.CLIENT_URL)
        throw new errors_1.AppError(403, "Forbidden");
    next();
}, auth_1.requireAuth, (0, rateLimit_1.rateLimit)("extension-token", 10, 60 * 60 * 1000, (req) => String(req.user._id)), async (req, res) => {
    const user = req.user;
    if (!user.emailVerified)
        throw new errors_1.AppError(403, "Verify your email address first", "email_unverified");
    const { name } = extension_1.tokenNameSchema.parse(req.body);
    const token = `lpx_${node_crypto_1.default.randomBytes(32).toString("base64url")}`;
    const expiresAt = new Date(Date.now() + ExtensionToken_1.EXTENSION_TOKEN_IDLE_MS);
    await ExtensionToken_1.ExtensionToken.create({ userId: user._id, tokenHash: (0, tokens_1.hashToken)(token), name, expiresAt });
    // Shown this once: only the hash is kept.
    res.status(201).set("Cache-Control", "no-store").json({ token, name, expiresAt });
});
exports.extensionRouter.use(extensionAuth_1.requireExtensionToken);
exports.extensionRouter.delete("/token", async (req, res) => {
    await req.extensionToken.updateOne({ revokedAt: new Date() });
    res.status(204).end();
});
exports.extensionRouter.post("/save", (0, rateLimit_1.rateLimit)("extension-save", 60, 60_000, (req) => String(req.extensionToken._id)), async (req, res) => {
    const { note, ...input } = extension_1.extensionSaveSchema.parse(req.body);
    // An output saved from a page belongs to the conversation saved at that address, if there is one.
    if (input.kind === "ai_output" && !input.ai?.sourceConversationId) {
        const conversation = await Link_1.Link.findOne({ userId: req.user._id, normalizedUrl: input.url.normalized, kind: "ai_conversation" });
        if (conversation)
            input.ai = { ...input.ai, sourceConversationId: conversation.id };
    }
    const { link, created } = await (0, links_1.createLink)(req.user, { ...input, notes: note }, { source: "extension", deferMetadata: true });
    res.status(created ? 201 : 200).json({ link: (0, Link_1.toPublicLink)(link), alreadySaved: !created });
});
exports.extensionRouter.get("/me", async (req, res) => {
    const user = req.user;
    const id = await (0, entitlements_1.planFor)(user);
    const plan = plans_1.PLANS[id];
    const links = await Link_1.Link.countDocuments({ userId: user._id });
    res.json({
        name: user.name,
        plan: { id, name: plan.name, readLater: plan.features.readLater },
        usage: { links, linkCap: plan.linkCap === Infinity ? null : plan.linkCap },
    });
});
exports.extensionRouter.get("/tags", async (req, res) => {
    res.json({ items: (await (0, tags_1.listTags)(req.user._id)).map((t) => t.name) });
});
exports.extensionRouter.get("/collections", async (req, res) => {
    const userId = req.user._id;
    await (0, collections_1.ensureUnsorted)(userId);
    const collections = await Collection_1.Collection.find({ userId }).sort({ isDefault: -1, position: 1, createdAt: 1 });
    res.json({
        items: collections.map((c) => ({
            id: c.id,
            name: c.name,
            parentId: c.parentId ? String(c.parentId) : null,
            isDefault: c.isDefault,
        })),
    });
});
const aiWorkspace = (0, requireFeature_1.requireFeature)("aiWorkspace");
exports.extensionRouter.get("/projects", aiWorkspace, async (req, res) => {
    const projects = await Collection_1.Collection.find({ userId: req.user._id, type: "project" }).sort({ position: 1, createdAt: 1 });
    res.json({ items: projects.map((p) => ({ id: p.id, name: p.name, icon: p.icon })) });
});
/** The first matches only: favourites and recently used first when there is no search. */
exports.extensionRouter.get("/prompts", aiWorkspace, async (req, res) => {
    const { q } = extension_1.extensionPromptsSchema.parse(req.query);
    const filter = { userId: req.user._id, ...(q && { $text: { $search: q } }) };
    const prompts = await Prompt_1.Prompt.find(filter, q ? { score: { $meta: "textScore" } } : {})
        .sort(q ? { score: { $meta: "textScore" }, _id: -1 } : { isFavorite: -1, lastUsedAt: -1, createdAt: -1, _id: -1 })
        .limit(20);
    res.json({ items: prompts.map((p) => ({ id: p.id, title: p.title, body: p.body, variables: p.variables })) });
});
exports.extensionRouter.post("/prompts/:id/use", aiWorkspace, async (req, res) => {
    await (0, prompts_1.usePrompt)(common_1.idParams.parse(req.params).id, req.user._id);
    res.status(204).end();
});
