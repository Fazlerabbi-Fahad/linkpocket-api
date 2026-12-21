import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { requireDb } from "../middleware/requireDb";
import { ExtensionToken } from "../models/ExtensionToken";
import { User, toPublicUser } from "../models/User";
import { idParams } from "../schemas/common";
import { preferencesSchema } from "../schemas/preferences";
import { AppError } from "../utils/errors";

/** The web app's side of connected extensions: session cookie only. */
export const accountRouter = Router();
accountRouter.use(requireDb, requireAuth);

const active = () => ({ revokedAt: null, expiresAt: { $gt: new Date() } });

accountRouter.get("/extensions", async (req, res) => {
  const tokens = await ExtensionToken.find({ userId: req.user!._id, ...active() }).sort({ createdAt: -1 });
  res.json({
    items: tokens.map((t) => ({
      id: t.id as string,
      name: t.name,
      createdAt: t.createdAt,
      lastUsedAt: t.lastUsedAt,
      expiresAt: t.expiresAt,
    })),
  });
});

accountRouter.delete("/extensions/:id", async (req, res) => {
  const result = await ExtensionToken.updateOne(
    { _id: idParams.parse(req.params).id, userId: req.user!._id, ...active() },
    { revokedAt: new Date() },
  );
  if (!result.matchedCount) throw new AppError(404, "Extension not found");
  res.status(204).end();
});

/** Settings that follow the user across devices. Only the signed-in user's own document is touched. */
accountRouter.patch("/preferences", async (req, res) => {
  const { theme } = preferencesSchema.parse(req.body);
  const user = await User.findByIdAndUpdate(req.user!._id, { "preferences.theme": theme }, { returnDocument: "after" });
  res.json({ user: toPublicUser(user!) });
});
