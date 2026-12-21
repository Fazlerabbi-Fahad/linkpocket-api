import { z } from "zod";
import { COLLECTION_TYPES, PROJECT_STATUSES } from "../models/Collection";
import { hasSomething, objectId } from "./common";

const fields = {
  name: z.string().trim().min(1, "Name is required").max(60, "Name is too long"),
  description: z.string().trim().max(300, "Description is too long"),
  color: z.string().regex(/^#[0-9a-f]{6}$/i, "Use a colour like #6366f1"),
  icon: z.string().trim().min(1).max(16, "Use a single emoji"),
  parentId: objectId.nullable(),
  position: z.number().int().min(0).max(1_000_000),
  type: z.enum(COLLECTION_TYPES),
  projectStatus: z.enum(PROJECT_STATUSES),
};

export const createCollectionSchema = z.object(fields).partial().extend({ name: fields.name });

export const updateCollectionSchema = z
  .object(fields)
  .partial()
  .refine(hasSomething, "Nothing to update");
