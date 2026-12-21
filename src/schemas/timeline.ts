import { z } from "zod";
import { LINK_KINDS } from "../models/Link";
import { platform } from "./ai";

/** "<milliseconds>_<id>" of the last entry already shown. */
const cursor = z
  .string()
  .regex(/^\d{1,15}_[a-f0-9]{24}$/, "Invalid cursor")
  .transform((value) => {
    const [ms, id] = value.split("_") as [string, string];
    return { date: new Date(Number(ms)), id };
  });

const instant = z.iso.datetime({ offset: true, error: "Use a date and time like 2026-01-31T00:00:00Z" });

export const timelineSchema = z.object({
  cursor: cursor.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  kind: z.enum([...LINK_KINDS, "prompt"]).optional(),
  platform: platform.optional(),
  // Both ends are included. The client sends the edges of days in the user's own time zone.
  from: instant.transform((v) => new Date(v)).optional(),
  to: instant.transform((v) => new Date(v)).optional(),
});
