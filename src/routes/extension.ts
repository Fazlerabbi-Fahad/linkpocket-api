import crypto from "node:crypto";
import cookieParser from "cookie-parser";
import { Router } from "express";
import { env } from "../config/env";
import { PLANS } from "../config/plans";
import { requireAuth } from "../middleware/auth";
import { requireExtensionToken } from "../middleware/extensionAuth";
import { rateLimit } from "../middleware/rateLimit";
import { requireDb } from "../middleware/requireDb";
import { requireFeature } from "../middleware/requireFeature";
import { Collection } from "../models/Collection";
import { EXTENSION_TOKEN_IDLE_MS, ExtensionToken } from "../models/ExtensionToken";
import { Link, toPublicLink } from "../models/Link";
import { Prompt } from "../models/Prompt";
import { idParams } from "../schemas/common";
import { extensionPromptsSchema, extensionSaveSchema, tokenNameSchema } from "../schemas/extension";
import { ensureUnsorted } from "../services/collections";
import { planFor } from "../services/entitlements";
import { createLink } from "../services/links";
import { usePrompt } from "../services/prompts";
import { listTags } from "../services/tags";
import { AppError } from "../utils/errors";
import { hashToken } from "../utils/tokens";

export const extensionRouter = Router();
extensionRouter.use(requireDb);

/**
 * Issues a token to the signed-in web app. This is the only route here that reads the session
 * cookie, and it refuses requests that come from any other page.
 */
extensionRouter.post(
  "/token",
  cookieParser(),
  (req, _res, next) => {
    if (req.get("origin") && req.get("origin") !== env.CLIENT_URL) throw new AppError(403, "Forbidden");
    next();
  },
  requireAuth,
  rateLimit("extension-token", 10, 60 * 60 * 1000, (req) => String(req.user!._id)),
  async (req, res) => {
    const user = req.user!;
    if (!user.emailVerified) throw new AppError(403, "Verify your email address first", "email_unverified");
    const { name } = tokenNameSchema.parse(req.body);
    const token = `lpx_${crypto.randomBytes(32).toString("base64url")}`;
    const expiresAt = new Date(Date.now() + EXTENSION_TOKEN_IDLE_MS);
    await ExtensionToken.create({ userId: user._id, tokenHash: hashToken(token), name, expiresAt });
    // Shown this once: only the hash is kept.
    res.status(201).set("Cache-Control", "no-store").json({ token, name, expiresAt });
  },
);

extensionRouter.use(requireExtensionToken);

extensionRouter.delete("/token", async (req, res) => {
  await req.extensionToken!.updateOne({ revokedAt: new Date() });
  res.status(204).end();
});

extensionRouter.post(
  "/save",
  rateLimit("extension-save", 60, 60_000, (req) => String(req.extensionToken!._id)),
  async (req, res) => {
    const { note, ...input } = extensionSaveSchema.parse(req.body);
    // An output saved from a page belongs to the conversation saved at that address, if there is one.
    if (input.kind === "ai_output" && !input.ai?.sourceConversationId) {
      const conversation = await Link.findOne({ userId: req.user!._id, normalizedUrl: input.url.normalized, kind: "ai_conversation" });
      if (conversation) input.ai = { ...input.ai, sourceConversationId: conversation.id };
    }
    const { link, created } = await createLink(
      req.user!,
      { ...input, notes: note },
      { source: "extension", deferMetadata: true },
    );
    res.status(created ? 201 : 200).json({ link: toPublicLink(link), alreadySaved: !created });
  },
);

extensionRouter.get("/me", async (req, res) => {
  const user = req.user!;
  const id = await planFor(user);
  const plan = PLANS[id];
  const links = await Link.countDocuments({ userId: user._id });
  res.json({
    name: user.name,
    plan: { id, name: plan.name, readLater: plan.features.readLater },
    usage: { links, linkCap: plan.linkCap === Infinity ? null : plan.linkCap },
  });
});

extensionRouter.get("/tags", async (req, res) => {
  res.json({ items: (await listTags(req.user!._id)).map((t) => t.name) });
});

extensionRouter.get("/collections", async (req, res) => {
  const userId = req.user!._id;
  await ensureUnsorted(userId);
  const collections = await Collection.find({ userId }).sort({ isDefault: -1, position: 1, createdAt: 1 });
  res.json({
    items: collections.map((c) => ({
      id: c.id as string,
      name: c.name,
      parentId: c.parentId ? String(c.parentId) : null,
      isDefault: c.isDefault,
    })),
  });
});

const aiWorkspace = requireFeature("aiWorkspace");

extensionRouter.get("/projects", aiWorkspace, async (req, res) => {
  const projects = await Collection.find({ userId: req.user!._id, type: "project" }).sort({ position: 1, createdAt: 1 });
  res.json({ items: projects.map((p) => ({ id: p.id as string, name: p.name, icon: p.icon })) });
});

/** The first matches only: favourites and recently used first when there is no search. */
extensionRouter.get("/prompts", aiWorkspace, async (req, res) => {
  const { q } = extensionPromptsSchema.parse(req.query);
  const filter = { userId: req.user!._id, ...(q && { $text: { $search: q } }) };
  const prompts = await Prompt.find(filter, q ? { score: { $meta: "textScore" } } : {})
    .sort(q ? { score: { $meta: "textScore" }, _id: -1 } : { isFavorite: -1, lastUsedAt: -1, createdAt: -1, _id: -1 })
    .limit(20);
  res.json({ items: prompts.map((p) => ({ id: p.id as string, title: p.title, body: p.body, variables: p.variables })) });
});

extensionRouter.post("/prompts/:id/use", aiWorkspace, async (req, res) => {
  await usePrompt(idParams.parse(req.params).id, req.user!._id);
  res.status(204).end();
});
