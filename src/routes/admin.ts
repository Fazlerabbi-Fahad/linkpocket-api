import { Router, type Request } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { requireAuth, requireRole } from "../middleware/auth";
import { requireDb } from "../middleware/requireDb";
import { AuditLog } from "../models/AuditLog";
import { Link } from "../models/Link";
import { LoginEvent } from "../models/LoginEvent";
import { Subscription } from "../models/Subscription";
import { PLANS, RANK, ROLES, STAFF_ROLES, User, type UserDoc } from "../models/User";
import { emailSchema, registerSchema } from "../schemas/auth";
import { audit } from "../services/audit";
import { getAdminStats } from "../services/adminStats";
import { ownPlan } from "../services/entitlements";
import { addStaff, assertCanGrant, assertCanManage, removeStaff, setRole } from "../services/staff";
import { AppError } from "../utils/errors";

export const adminRouter = Router();
/** Every admin route needs a staff role; the narrower rules are on the routes themselves. */
adminRouter.use(requireDb, requireAuth, requireRole("moderator", "admin", "superadmin"));
const adminsOnly = requireRole("admin", "superadmin");

const paging = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

const objectId = (id: string) => {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, "Not found");
  return id;
};
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Moderators get no revenue. Decided here, so the figure is never sent to them at all. */
adminRouter.get("/stats", async (req, res) => {
  const { revenue, ...stats } = await getAdminStats();
  res.json(req.user!.role === "moderator" ? stats : { ...stats, revenue });
});

const usersQuery = paging.extend({
  q: z.string().trim().max(100).optional(),
  plan: z.enum(PLANS).optional(),
  role: z.enum(ROLES).optional(),
  status: z.enum(["active", "suspended", "unverified"]).optional(),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).optional(),
  sort: z.enum(["name", "email", "role", "plan", "country", "lastLoginAt", "createdAt"]).default("createdAt"),
  dir: z.enum(["asc", "desc"]).default("desc"),
});

/** Whether the signed-in staff member may suspend this person. */
const canSuspend = (actor: UserDoc, target: UserDoc) =>
  target.id !== actor.id && target.role !== "superadmin" && RANK[actor.role] > RANK[target.role];

adminRouter.get("/users", async (req, res) => {
  const actor = req.user!;
  const { page, limit, q, plan, role, status, country, sort, dir } = usersQuery.parse(req.query);
  const filter: Record<string, unknown> = {};
  if (q) {
    const rx = new RegExp(escapeRegex(q), "i");
    filter.$or = [{ email: rx }, { name: rx }];
  }
  if (plan) filter.plan = plan;
  if (role) filter.role = role;
  if (country) filter.country = country;
  if (status === "suspended") filter.disabled = true;
  if (status === "active") Object.assign(filter, { disabled: false, emailVerified: true });
  if (status === "unverified") Object.assign(filter, { disabled: false, emailVerified: false });

  const [users, total, countries] = await Promise.all([
    User.find(filter)
      .collation({ locale: "en", strength: 2 })
      .sort({ [sort]: dir === "asc" ? 1 : -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    User.countDocuments(filter),
    User.distinct("country", { country: { $ne: null } }),
  ]);
  const ids = users.map((u) => u._id);
  const [subscriptions, linkCounts] = await Promise.all([
    Subscription.find({ userId: { $in: ids } }),
    Link.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { userId: { $in: ids } } },
      { $group: { _id: "$userId", count: { $sum: 1 } } },
    ]),
  ]);
  const byUser = new Map(subscriptions.filter((r) => r.providerSubscriptionId).map((r) => [String(r.userId), r]));
  const links = new Map(linkCounts.map((c) => [String(c._id), c.count]));

  const items = users.map((u) => {
    const s = byUser.get(u.id);
    return {
      id: u.id as string,
      name: u.name,
      email: u.email,
      role: u.role,
      plan: ownPlan(u),
      status: s?.status ?? null,
      currentPeriodEnd: s?.currentPeriodEnd ?? null,
      cancelAtPeriodEnd: s?.cancelAtPeriodEnd ?? false,
      country: u.country ?? null,
      linkCount: links.get(u.id) ?? 0,
      lastLoginAt: u.lastLoginAt ?? null,
      createdAt: u.createdAt,
      suspended: u.disabled,
      emailVerified: u.emailVerified,
      canSuspend: canSuspend(actor, u),
    };
  });
  res.json({ items, page, total, totalPages: Math.ceil(total / limit), countries: countries.filter(Boolean).sort() });
});

async function setSuspended(req: Request, suspended: boolean) {
  const target = await User.findById(objectId(String(req.params.id)));
  if (!target) throw new AppError(404, "Not found");
  if (!canSuspend(req.user!, target)) throw new AppError(403, "You cannot suspend this account");
  if (target.disabled !== suspended) {
    target.disabled = suspended;
    await target.save();
    await audit(req.user!, suspended ? "user.suspend" : "user.unsuspend", target, {}, req);
  }
  return target;
}

adminRouter.post("/users/:id/suspend", async (req, res) => {
  const user = await setSuspended(req, true);
  res.json({ id: user.id, suspended: user.disabled });
});

adminRouter.post("/users/:id/unsuspend", async (req, res) => {
  const user = await setSuspended(req, false);
  res.json({ id: user.id, suspended: user.disabled });
});

adminRouter.get("/logins", adminsOnly, async (req, res) => {
  const { page, limit } = paging.parse(req.query);
  const [events, total] = await Promise.all([
    LoginEvent.find()
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate<{ userId: { name: string; email: string } | null }>("userId", "name email"),
    LoginEvent.countDocuments(),
  ]);
  const items = events.map((e) => ({
    id: e.id as string,
    name: e.userId?.name ?? null,
    email: e.userId?.email ?? null,
    success: e.success,
    reason: e.reason ?? null,
    ip: e.ip ?? null,
    country: e.country ?? null,
    userAgent: e.userAgent ?? null,
    createdAt: e.createdAt,
  }));
  res.json({ items, page, total, totalPages: Math.ceil(total / limit) });
});

adminRouter.get("/audit", adminsOnly, async (req, res) => {
  const { page, limit } = paging.parse(req.query);
  const [rows, total] = await Promise.all([
    AuditLog.find()
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    AuditLog.countDocuments(),
  ]);
  const items = rows.map((r) => ({
    id: r.id as string,
    actor: r.actorEmail ?? "System",
    action: r.action,
    target: r.targetEmail,
    details: r.details ?? {},
    ip: r.ip ?? null,
    createdAt: r.createdAt,
  }));
  res.json({ items, page, total, totalPages: Math.ceil(total / limit) });
});

// ---- Staff ----------------------------------------------------------------

const staffItem = (u: UserDoc, actor: UserDoc, grantedBy?: { name: string; email: string } | null) => {
  const manageable = (() => {
    try {
      assertCanManage(actor, u);
      return true;
    } catch {
      return false;
    }
  })();
  return {
    id: u.id as string,
    name: u.name,
    email: u.email,
    role: u.role,
    createdBy: grantedBy ?? null,
    since: u.staffGrantedAt ?? u.createdAt,
    lastLoginAt: u.lastLoginAt ?? null,
    suspended: u.disabled,
    // Changing between admin and moderator is for super admins; admins can only remove moderators.
    canChangeRole: manageable && actor.role === "superadmin",
    canRemove: manageable,
  };
};

adminRouter.get("/staff", adminsOnly, async (req, res) => {
  const actor = req.user!;
  const staff = await User.find({ role: { $in: STAFF_ROLES } }).sort({ role: -1, createdAt: 1 });
  const granters = await User.find({ _id: { $in: staff.map((s) => s.staffGrantedBy).filter(Boolean) } }).select("name email");
  const byId = new Map(granters.map((g) => [g.id, { name: g.name, email: g.email }]));
  res.json({
    items: staff.map((u) => staffItem(u, actor, u.staffGrantedBy ? (byId.get(String(u.staffGrantedBy)) ?? null) : null)),
    canMakeAdmins: actor.role === "superadmin",
  });
});

const newStaff = z.object({
  name: registerSchema.shape.name,
  email: emailSchema,
  role: z.enum(["admin", "moderator"]),
});

adminRouter.post("/staff", adminsOnly, async (req, res) => {
  const input = newStaff.parse(req.body);
  const { user, created, emailSent } = await addStaff(req.user!, input, req);
  res.status(created ? 201 : 200).json({ staff: staffItem(user, req.user!), created, emailSent });
});

adminRouter.patch("/staff/:id", requireRole("superadmin"), async (req, res) => {
  const { role } = z.object({ role: z.enum(["admin", "moderator"]) }).strict().parse(req.body);
  const target = await User.findById(objectId(String(req.params.id)));
  if (!target || target.role === "user") throw new AppError(404, "Not found");
  assertCanManage(req.user!, target);
  assertCanGrant(req.user!, role);
  await setRole(req.user!, target, role, req);
  res.json({ staff: staffItem(target, req.user!) });
});

adminRouter.delete("/staff/:id", adminsOnly, async (req, res) => {
  const target = await User.findById(objectId(String(req.params.id)));
  if (!target) throw new AppError(404, "Not found");
  await removeStaff(req.user!, target, req);
  res.status(204).end();
});
