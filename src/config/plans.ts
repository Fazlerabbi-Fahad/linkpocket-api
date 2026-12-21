import { PUBLIC_PLANS } from "@linkpocket/shared";
import type { PLANS as PLAN_IDS } from "../models/User";
import { env } from "./env";

export type PlanId = (typeof PLAN_IDS)[number];
export type Interval = "month" | "year";
export type Feature = "readLater" | "fullTextSearch" | "aiWorkspace";

export type Plan = {
  name: string;
  /**
   * Display prices in US cents. Paddle charges what its own Price says, so keep the two the same.
   */
  price: Record<Interval, number>;
  priceId: Record<Interval, string | undefined>;
  linkCap: number;
  /** Not counting "Unsorted". */
  collectionCap: number;
  importMaxBytes: number;
  /** Saved prompts in the prompt library. */
  promptCap: number;
  /** People in a team, including the owner. */
  seats: number;
  features: Record<Feature, boolean>;
};

const MB = 1024 * 1024;

const priceIds: Record<PlanId, Plan["priceId"]> = {
  free: { month: undefined, year: undefined },
  pro: { month: env.PADDLE_PRICE_PRO_MONTHLY, year: env.PADDLE_PRICE_PRO_YEARLY },
  team: { month: env.PADDLE_PRICE_TEAM_MONTHLY, year: env.PADDLE_PRICE_TEAM_YEARLY },
};

/**
 * Prices, caps and features come from @linkpocket/shared (also read by the public website);
 * only the Paddle price ids (from the PADDLE_PRICE_* variables) are added here.
 */
export const PLANS = Object.fromEntries(
  (Object.keys(PUBLIC_PLANS) as PlanId[]).map((id) => {
    const { importMaxMb, ...rest } = PUBLIC_PLANS[id];
    return [id, { ...rest, importMaxBytes: importMaxMb * MB, priceId: priceIds[id] }];
  }),
) as Record<PlanId, Plan>;

/** How long paid features stay on after a payment fails. */
export const PAST_DUE_GRACE_DAYS = 7;

export function planForPrice(priceId: string): { plan: "pro" | "team"; interval: Interval } | null {
  for (const plan of ["pro", "team"] as const) {
    for (const interval of ["month", "year"] as const) {
      if (PLANS[plan].priceId[interval] === priceId) return { plan, interval };
    }
  }
  return null;
}
