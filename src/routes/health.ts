import { Router } from "express";
import { dbStatus, isDbConnected } from "../db/connect";

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  const ok = isDbConnected();
  res.status(ok ? 200 : 503).json({
    status: ok ? "ok" : "degraded",
    db: dbStatus(),
    uptime: Math.round(process.uptime()),
  });
});
