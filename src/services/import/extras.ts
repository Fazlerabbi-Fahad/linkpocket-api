import { parseVariables } from "@linkpocket/shared";
import type { Types } from "mongoose";
import { z } from "zod";
import { PLANS } from "../../config/plans";
import { Collection, PROJECT_STATUSES } from "../../models/Collection";

type ProjectStatus = (typeof PROJECT_STATUSES)[number];
import { Prompt } from "../../models/Prompt";
import type { UserDoc } from "../../models/User";
import { createPromptSchema } from "../../schemas/prompt";
import { planFor } from "../entitlements";
import { yieldToServer } from "./parse";

const folderOf = (path: string) =>
  path.split(/\s+\/\s+/).map((p) => p.trim().slice(0, 60).trim()).filter(Boolean).slice(0, 2);

const project = z.object({
  path: z.string().max(200),
  type: z.literal("project"),
  description: z.string().max(300).catch(""),
  projectStatus: z.enum(PROJECT_STATUSES).catch("active"),
});

export type ProjectDetails = Map<string, { folder: string[]; type: "project"; description: string; projectStatus: ProjectStatus }>;

/** Which collections in a backup were projects, keyed by lowercased path. */
export function projectDetails(collections: unknown[]): ProjectDetails {
  const found: ProjectDetails = new Map();
  for (const item of collections) {
    const parsed = project.safeParse(item);
    if (!parsed.success) continue;
    const { path, ...details } = parsed.data;
    const folder = folderOf(path);
    if (folder.length) found.set(folder.join("\n").toLowerCase(), { folder, ...details });
  }
  return found;
}

const prompt = createPromptSchema.omit({ collectionId: true }).extend({
  project: z.string().max(200).catch(""),
  useCount: z.number().int().min(0).catch(0),
  lastUsedAt: z.coerce.date().nullable().catch(null),
});

const note = (row: number, reason: string) => ({ row, url: "", reason });

/** Adds the prompts that are new, up to the plan's cap. */
export async function importPrompts(user: UserDoc, raw: unknown[], resolve: (folder: string[]) => Promise<Types.ObjectId>) {
  const userId = user._id;
  const key = (p: { title: string; body: string }) => JSON.stringify([p.title, p.body]);
  const known = new Set((await Prompt.find({ userId }).select("title body").lean()).map(key));
  let room = PLANS[await planFor(user)].promptCap - known.size;
  const errors: ReturnType<typeof note>[] = [];
  let imported = 0;
  let over = 0;

  for (const [index, item] of raw.entries()) {
    if (index % 100 === 99) await yieldToServer();
    const parsed = prompt.safeParse(item);
    if (!parsed.success) {
      if (errors.length < 20) errors.push(note(index + 1, `Prompt skipped: ${parsed.error.issues[0]!.message}`));
      continue;
    }
    const { project: path, ...data } = parsed.data;
    if (known.has(key(data))) continue;
    if (room <= 0) {
      over++;
      continue;
    }
    const folder = folderOf(path);
    const target = folder.length ? await resolve(folder) : null;
    const isProject = target && (await Collection.exists({ _id: target, userId, type: "project" }));
    await Prompt.create({ ...data, variables: parseVariables(data.body), collectionId: isProject ? target : null, userId });
    known.add(key(data));
    room--;
    imported++;
  }
  if (over) errors.push(note(0, `Prompt limit reached: ${over} prompts were not imported.`));
  return { imported, errors };
}
