import { parseVariables } from "@linkpocket/shared";
import type { Types } from "mongoose";
import type { z } from "zod";
import { PLANS } from "../config/plans";
import { Collection } from "../models/Collection";
import { Prompt } from "../models/Prompt";
import type { UserDoc } from "../models/User";
import type { createPromptSchema } from "../schemas/prompt";
import { AppError } from "../utils/errors";
import { planFor, planLimit } from "./entitlements";

export async function assertOwnsProject(id: string, userId: Types.ObjectId) {
  if (!(await Collection.exists({ _id: id, userId, type: "project" }))) throw new AppError(404, "Project not found");
}

/** Records a use. Using a prompt is not an edit, so updatedAt is left alone. */
export async function usePrompt(id: string, userId: Types.ObjectId) {
  const prompt = await Prompt.findOneAndUpdate(
    { _id: id, userId },
    { $inc: { useCount: 1 }, lastUsedAt: new Date() },
    { returnDocument: "after", timestamps: false },
  );
  if (!prompt) throw new AppError(404, "Prompt not found");
  return prompt;
}

export async function createPrompt(user: UserDoc, data: z.output<typeof createPromptSchema>) {
  if (data.collectionId) await assertOwnsProject(data.collectionId, user._id);
  const plan = PLANS[await planFor(user)];
  const full = () => planLimit(`Your ${plan.name} plan is limited to ${plan.promptCap} prompts.`);
  const count = () => Prompt.countDocuments({ userId: user._id });
  if ((await count()) >= plan.promptCap) throw full();
  const prompt = await Prompt.create({ ...data, variables: parseVariables(data.body), userId: user._id });
  // Requests made at the same time can all pass the first check.
  if ((await count()) > plan.promptCap) {
    await prompt.deleteOne();
    throw full();
  }
  return prompt;
}
