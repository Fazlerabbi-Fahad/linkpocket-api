import { z } from "zod";
import { THEMES } from "../models/User";

export const preferencesSchema = z.object({ theme: z.enum(THEMES) }).strict();
