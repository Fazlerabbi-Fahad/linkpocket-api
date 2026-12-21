import type { RequestHandler } from "express";
import { EXTENSION_TOKEN_IDLE_MS, ExtensionToken, type ExtensionTokenDoc } from "../models/ExtensionToken";
import { User } from "../models/User";
import { AppError } from "../utils/errors";
import { hashToken } from "../utils/tokens";

declare global {
  namespace Express {
    interface Request {
      extensionToken?: ExtensionTokenDoc;
    }
  }
}

/** Authenticates the browser extension. Cookies play no part. */
export const requireExtensionToken: RequestHandler = async (req, _res, next) => {
  const raw = /^Bearer ([\w-]{20,200})$/.exec(req.get("authorization") ?? "")?.[1];
  const now = new Date();
  // One atomic step, so a token revoked at this moment is never brought back to life.
  const token =
    raw &&
    (await ExtensionToken.findOneAndUpdate(
      { tokenHash: hashToken(raw), revokedAt: null, expiresAt: { $gt: now } },
      { lastUsedAt: now, expiresAt: new Date(now.getTime() + EXTENSION_TOKEN_IDLE_MS) },
      { returnDocument: "after" },
    ));
  const user = token ? await User.findById(token.userId) : null;
  if (!token || !user) throw new AppError(401, "Connect the extension to your account again", "invalid_token");
  if (user.disabled) throw new AppError(403, "This account is disabled", "account_disabled");
  if (!user.emailVerified) throw new AppError(403, "Verify your email address first", "email_unverified");
  req.user = user;
  req.extensionToken = token;
  next();
};
