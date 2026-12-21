import { Router } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { requireDb } from "../middleware/requireDb";
import { EXPORT_FORMATS } from "../services/export";

export const exportRouter = Router();
exportRouter.use(requireDb, requireAuth);

const query = z.object({ format: z.enum(["html", "csv", "json"]) });

exportRouter.get("/", async (req, res) => {
  const { format } = query.parse(req.query);
  const { type, write } = EXPORT_FORMATS[format];
  res.set({
    "Content-Type": type,
    "Content-Disposition": `attachment; filename="linkpocket-${new Date().toISOString().slice(0, 10)}.${format}"`,
    "Cache-Control": "private, no-store",
  });
  // Streamed, so a large library is never held in memory at once.
  await pipeline(Readable.from(write(req.user!._id)), res);
});
