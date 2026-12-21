"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.clearAdminStatsCache = exports.STAT_DAYS = void 0;
exports.getAdminStats = getAdminStats;
const Link_1 = require("../models/Link");
const LoginEvent_1 = require("../models/LoginEvent");
const Payment_1 = require("../models/Payment");
const User_1 = require("../models/User");
const DAY = 86_400_000;
const CACHE_MS = 60_000;
exports.STAT_DAYS = 30;
const dayKey = (d) => d.toISOString().slice(0, 10);
const startOfDay = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
/** Counts per UTC day for the last STAT_DAYS days, with zeros for quiet days. */
async function perDay(model, since, extra = {}) {
    const rows = await model.aggregate([
        { $match: { createdAt: { $gte: since }, ...extra } },
        { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "UTC" } }, count: { $sum: 1 } } },
    ]);
    const counts = new Map(rows.map((r) => [r._id, r.count]));
    return Array.from({ length: exports.STAT_DAYS }, (_, i) => {
        const date = dayKey(new Date(since.getTime() + i * DAY));
        return { date, count: counts.get(date) ?? 0 };
    });
}
async function compute() {
    const now = new Date();
    const today = startOfDay(now);
    const since = new Date(today.getTime() - (exports.STAT_DAYS - 1) * DAY);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const ok = { success: true };
    const [users, verified, links, countries, paidUsers, byPlan, byCountry, signups, loginsPerDay, linksPerDay, today1, week, month, revenue] = await Promise.all([
        User_1.User.countDocuments(),
        User_1.User.countDocuments({ emailVerified: true }),
        Link_1.Link.countDocuments(),
        User_1.User.distinct("country", { country: { $ne: null } }),
        Payment_1.Payment.aggregate([{ $match: { amount: { $gt: 0 } } }, { $group: { _id: "$userId" } }, { $count: "users" }]),
        User_1.User.aggregate([{ $group: { _id: "$plan", count: { $sum: 1 } } }]),
        User_1.User.aggregate([
            { $match: { country: { $ne: null } } },
            { $group: { _id: "$country", count: { $sum: 1 } } },
            { $sort: { count: -1, _id: 1 } },
            { $limit: 10 },
        ]),
        perDay(User_1.User, since),
        perDay(LoginEvent_1.LoginEvent, since, ok),
        perDay(Link_1.Link, since),
        LoginEvent_1.LoginEvent.countDocuments({ ...ok, createdAt: { $gte: today } }),
        LoginEvent_1.LoginEvent.countDocuments({ ...ok, createdAt: { $gte: new Date(today.getTime() - 6 * DAY) } }),
        LoginEvent_1.LoginEvent.countDocuments({ ...ok, createdAt: { $gte: new Date(today.getTime() - 29 * DAY) } }),
        Payment_1.Payment.aggregate([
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
    for (const row of byPlan)
        if (row._id in plans)
            plans[row._id] = row.count;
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
let cached = null;
/** Everything on the dashboard from aggregations, reused for 60 seconds. */
function getAdminStats() {
    if (!cached || Date.now() - cached.at > CACHE_MS) {
        const value = compute();
        cached = { at: Date.now(), value };
        // A failed computation must not be served for a minute.
        value.catch(() => cached?.value === value && (cached = null));
    }
    return cached.value;
}
const clearAdminStatsCache = () => {
    cached = null;
};
exports.clearAdminStatsCache = clearAdminStatsCache;
