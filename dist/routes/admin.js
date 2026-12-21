"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.adminRouter = void 0;
const express_1 = require("express");
const mongoose_1 = __importDefault(require("mongoose"));
const zod_1 = require("zod");
const auth_1 = require("../middleware/auth");
const requireDb_1 = require("../middleware/requireDb");
const AuditLog_1 = require("../models/AuditLog");
const Link_1 = require("../models/Link");
const LoginEvent_1 = require("../models/LoginEvent");
const Subscription_1 = require("../models/Subscription");
const User_1 = require("../models/User");
const auth_2 = require("../schemas/auth");
const audit_1 = require("../services/audit");
const adminStats_1 = require("../services/adminStats");
const entitlements_1 = require("../services/entitlements");
const staff_1 = require("../services/staff");
const errors_1 = require("../utils/errors");
exports.adminRouter = (0, express_1.Router)();
/** Every admin route needs a staff role; the narrower rules are on the routes themselves. */
exports.adminRouter.use(requireDb_1.requireDb, auth_1.requireAuth, (0, auth_1.requireRole)("moderator", "admin", "superadmin"));
const adminsOnly = (0, auth_1.requireRole)("admin", "superadmin");
const paging = zod_1.z.object({
    page: zod_1.z.coerce.number().int().min(1).max(100_000).default(1),
    limit: zod_1.z.coerce.number().int().min(1).max(100).default(25),
});
const objectId = (id) => {
    if (!mongoose_1.default.isValidObjectId(id))
        throw new errors_1.AppError(404, "Not found");
    return id;
};
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Moderators get no revenue. Decided here, so the figure is never sent to them at all. */
exports.adminRouter.get("/stats", async (req, res) => {
    const { revenue, ...stats } = await (0, adminStats_1.getAdminStats)();
    res.json(req.user.role === "moderator" ? stats : { ...stats, revenue });
});
const usersQuery = paging.extend({
    q: zod_1.z.string().trim().max(100).optional(),
    plan: zod_1.z.enum(User_1.PLANS).optional(),
    role: zod_1.z.enum(User_1.ROLES).optional(),
    status: zod_1.z.enum(["active", "suspended", "unverified"]).optional(),
    country: zod_1.z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).optional(),
    sort: zod_1.z.enum(["name", "email", "role", "plan", "country", "lastLoginAt", "createdAt"]).default("createdAt"),
    dir: zod_1.z.enum(["asc", "desc"]).default("desc"),
});
/** Whether the signed-in staff member may suspend this person. */
const canSuspend = (actor, target) => target.id !== actor.id && target.role !== "superadmin" && User_1.RANK[actor.role] > User_1.RANK[target.role];
exports.adminRouter.get("/users", async (req, res) => {
    const actor = req.user;
    const { page, limit, q, plan, role, status, country, sort, dir } = usersQuery.parse(req.query);
    const filter = {};
    if (q) {
        const rx = new RegExp(escapeRegex(q), "i");
        filter.$or = [{ email: rx }, { name: rx }];
    }
    if (plan)
        filter.plan = plan;
    if (role)
        filter.role = role;
    if (country)
        filter.country = country;
    if (status === "suspended")
        filter.disabled = true;
    if (status === "active")
        Object.assign(filter, { disabled: false, emailVerified: true });
    if (status === "unverified")
        Object.assign(filter, { disabled: false, emailVerified: false });
    const [users, total, countries] = await Promise.all([
        User_1.User.find(filter)
            .collation({ locale: "en", strength: 2 })
            .sort({ [sort]: dir === "asc" ? 1 : -1, _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit),
        User_1.User.countDocuments(filter),
        User_1.User.distinct("country", { country: { $ne: null } }),
    ]);
    const ids = users.map((u) => u._id);
    const [subscriptions, linkCounts] = await Promise.all([
        Subscription_1.Subscription.find({ userId: { $in: ids } }),
        Link_1.Link.aggregate([
            { $match: { userId: { $in: ids } } },
            { $group: { _id: "$userId", count: { $sum: 1 } } },
        ]),
    ]);
    const byUser = new Map(subscriptions.filter((r) => r.providerSubscriptionId).map((r) => [String(r.userId), r]));
    const links = new Map(linkCounts.map((c) => [String(c._id), c.count]));
    const items = users.map((u) => {
        const s = byUser.get(u.id);
        return {
            id: u.id,
            name: u.name,
            email: u.email,
            role: u.role,
            plan: (0, entitlements_1.ownPlan)(u),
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
async function setSuspended(req, suspended) {
    const target = await User_1.User.findById(objectId(String(req.params.id)));
    if (!target)
        throw new errors_1.AppError(404, "Not found");
    if (!canSuspend(req.user, target))
        throw new errors_1.AppError(403, "You cannot suspend this account");
    if (target.disabled !== suspended) {
        target.disabled = suspended;
        await target.save();
        await (0, audit_1.audit)(req.user, suspended ? "user.suspend" : "user.unsuspend", target, {}, req);
    }
    return target;
}
exports.adminRouter.post("/users/:id/suspend", async (req, res) => {
    const user = await setSuspended(req, true);
    res.json({ id: user.id, suspended: user.disabled });
});
exports.adminRouter.post("/users/:id/unsuspend", async (req, res) => {
    const user = await setSuspended(req, false);
    res.json({ id: user.id, suspended: user.disabled });
});
exports.adminRouter.get("/logins", adminsOnly, async (req, res) => {
    const { page, limit } = paging.parse(req.query);
    const [events, total] = await Promise.all([
        LoginEvent_1.LoginEvent.find()
            .sort({ createdAt: -1, _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .populate("userId", "name email"),
        LoginEvent_1.LoginEvent.countDocuments(),
    ]);
    const items = events.map((e) => ({
        id: e.id,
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
exports.adminRouter.get("/audit", adminsOnly, async (req, res) => {
    const { page, limit } = paging.parse(req.query);
    const [rows, total] = await Promise.all([
        AuditLog_1.AuditLog.find()
            .sort({ createdAt: -1, _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit),
        AuditLog_1.AuditLog.countDocuments(),
    ]);
    const items = rows.map((r) => ({
        id: r.id,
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
const staffItem = (u, actor, grantedBy) => {
    const manageable = (() => {
        try {
            (0, staff_1.assertCanManage)(actor, u);
            return true;
        }
        catch {
            return false;
        }
    })();
    return {
        id: u.id,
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
exports.adminRouter.get("/staff", adminsOnly, async (req, res) => {
    const actor = req.user;
    const staff = await User_1.User.find({ role: { $in: User_1.STAFF_ROLES } }).sort({ role: -1, createdAt: 1 });
    const granters = await User_1.User.find({ _id: { $in: staff.map((s) => s.staffGrantedBy).filter(Boolean) } }).select("name email");
    const byId = new Map(granters.map((g) => [g.id, { name: g.name, email: g.email }]));
    res.json({
        items: staff.map((u) => staffItem(u, actor, u.staffGrantedBy ? (byId.get(String(u.staffGrantedBy)) ?? null) : null)),
        canMakeAdmins: actor.role === "superadmin",
    });
});
const newStaff = zod_1.z.object({
    name: auth_2.registerSchema.shape.name,
    email: auth_2.emailSchema,
    role: zod_1.z.enum(["admin", "moderator"]),
});
exports.adminRouter.post("/staff", adminsOnly, async (req, res) => {
    const input = newStaff.parse(req.body);
    const { user, created, emailSent } = await (0, staff_1.addStaff)(req.user, input, req);
    res.status(created ? 201 : 200).json({ staff: staffItem(user, req.user), created, emailSent });
});
exports.adminRouter.patch("/staff/:id", (0, auth_1.requireRole)("superadmin"), async (req, res) => {
    const { role } = zod_1.z.object({ role: zod_1.z.enum(["admin", "moderator"]) }).strict().parse(req.body);
    const target = await User_1.User.findById(objectId(String(req.params.id)));
    if (!target || target.role === "user")
        throw new errors_1.AppError(404, "Not found");
    (0, staff_1.assertCanManage)(req.user, target);
    (0, staff_1.assertCanGrant)(req.user, role);
    await (0, staff_1.setRole)(req.user, target, role, req);
    res.json({ staff: staffItem(target, req.user) });
});
exports.adminRouter.delete("/staff/:id", adminsOnly, async (req, res) => {
    const target = await User_1.User.findById(objectId(String(req.params.id)));
    if (!target)
        throw new errors_1.AppError(404, "Not found");
    await (0, staff_1.removeStaff)(req.user, target, req);
    res.status(204).end();
});
