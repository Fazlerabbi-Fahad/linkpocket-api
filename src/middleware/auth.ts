import type { RequestHandler } from "express";
import { ROLES, User } from "../models/User";
import { AppError } from "../utils/errors";
import { AUTH_COOKIE, readAuthToken } from "../utils/tokens";

/** Loads the user on every request, so role changes and deletions apply immediately. */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const token: unknown = req.cookies?.[AUTH_COOKIE];
  const userId = typeof token === "string" ? readAuthToken(token) : null;
  const user = userId ? await User.findById(userId) : null;
  if (!user || user.disabled) throw new AppError(401, "Not authenticated");
  req.user = user;
  next();
};

/** Use after requireAuth, e.g. router.use(requireAuth, requireRole("admin")). */
export const requireRole =
  (...roles: (typeof ROLES)[number][]): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) throw new AppError(401, "Not authenticated");
    if (!roles.includes(req.user.role)) throw new AppError(403, "Forbidden");
    next();
  };
