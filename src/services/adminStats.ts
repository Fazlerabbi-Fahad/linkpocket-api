import { Link } from "../models/Link";
import { LoginEvent } from "../models/LoginEvent";
import { Payment } from "../models/Payment";
import { User } from "../models/User";

const DAY = 86_400_000;
const CACHE_MS = 60_000;
export const STAT_DAYS = 30;

const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** Counts per UTC day for the last STAT_DAYS days, with zeros for quiet days. */
async function perDay(model: typeof User | typeof Link | typeof LoginEvent, since: Date, extra: object = {}) {
  const rows = await (model as typeof User).aggregate<{ _id: string; count: number }>([
    { $match: { createdAt: { $gte: since }, ...extra } },
    { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "UTC" } }, count: { $sum: 1 } } },
  ]);
  const counts = new Map(rows.map((r) => [r._id, r.count]));
  return Array.from({ length: STAT_DAYS }, (_, i) => {
    const date = dayKey(new Date(since.getTime() + i * DAY));
    return { date, count: counts.get(date) ?? 0 };
  });
}

async function compute() {
  const now = new Date();
  const today = startOfDay(now);
  const since = new Date(today.getTime() - (STAT_DAYS - 1) * DAY);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const ok = { success: true };

  const [users, verified, links, countries, paidUsers, byPlan, byCountry, signups, loginsPerDay, linksPerDay, today1, week, month, revenue] =
    await Promise.all([
      User.countDocuments(),
      User.countDocuments({ emailVerified: true }),
      Link.countDocuments(),
      User.distinct("country", { country: { $ne: null } }),
      Payment.aggregate<{ users: number }>([{ $match: { amount: { $gt: 0 } } }, { $group: { _id: "$userId" } }, { $count: "users" }]),
      User.aggregate<{ _id: string; count: number }>([{ $group: { _id: "$plan", count: { $sum: 1 } } }]),
      User.aggregate<{ _id: string; count: number }>([
        { $match: { country: { $ne: null } } },
        { $group: { _id: "$country", count: { $sum: 1 } } },
        { $sort: { count: -1, _id: 1 } },
        { $limit: 10 },
      ]),
      perDay(User, since),
      perDay(LoginEvent, since, ok),
      perDay(Link, since),
      LoginEvent.countDocuments({ ...ok, createdAt: { $gte: today } }),
      LoginEvent.countDocuments({ ...ok, createdAt: { $gte: new Date(today.getTime() - 6 * DAY) } }),
      LoginEvent.countDocuments({ ...ok, createdAt: { $gte: new Date(today.getTime() - 29 * DAY) } }),
      Payment.aggregate<{ total: number; thisMonth: number }>([
        { $match: { currency: "usd" } },
        {
          $group: {
            _id: null,
            total: { $sum: { $subtract: ["$amount", "$tax"] } },
            thisMonth: { $sum: { $cond: [{ $gte: ["$paidAt", monthStart] }, { $subtract: ["$amount", "$tax"] }, 0] } },
          },
        },
      ]),
    ]);

  const plans = { free: 0, pro: 0, team: 0 };
  for (const row of byPlan) if (row._id in plans) plans[row._id as keyof typeof plans] = row.count;

  return {
    generatedAt: now.toISOString(),
    totals: { users, verified, links, countries: countries.length, paidUsers: paidUsers[0]?.users ?? 0 },
    logins: { today: today1, last7Days: week, last30Days: month },
    // Cents, US dollars, tax excluded, from the Payment rows. Moderators never receive this (see the route).
    revenue: { currency: "usd", total: revenue[0]?.total ?? 0, thisMonth: revenue[0]?.thisMonth ?? 0 },
    series: { signups, logins: loginsPerDay, links: linksPerDay },
    countries: byCountry.map((c) => ({ country: c._id, count: c.count })),
    plans,
  };
}

let cached: { at: number; value: ReturnType<typeof compute> } | null = null;

/** Everything on the dashboard from aggregations, reused for 60 seconds. */
export function getAdminStats() {
  if (!cached || Date.now() - cached.at > CACHE_MS) {
    const value = compute();
    cached = { at: Date.now(), value };
    // A failed computation must not be served for a minute.
    value.catch(() => cached?.value === value && (cached = null));
  }
  return cached.value;
}

export const clearAdminStatsCache = () => {
  cached = null;
};
