import type { RequestHandler } from "express";
import type { Feature } from "../config/plans";
import { assertFeature } from "../services/entitlements";

/** Use after requireAuth. */
export const requireFeature =
  (feature: Feature): RequestHandler =>
  async (req, _res, next) => {
    await assertFeature(req.user!, feature);
    next();
  };
