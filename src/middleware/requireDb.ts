import type { RequestHandler } from "express";
import { isDbConnected } from "../db/connect";
import { AppError } from "../utils/errors";

/** Fail fast instead of letting queries queue while the database is unreachable. */
export const requireDb: RequestHandler = (_req, _res, next) => {
  if (!isDbConnected()) throw new AppError(503, "Database unavailable, try again shortly");
  next();
};
