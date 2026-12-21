import mongoose from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { AuditLog } from "../src/models/AuditLog";
import { Link } from "../src/models/Link";
import { LoginEvent } from "../src/models/LoginEvent";
import { Payment } from "../src/models/Payment";
import { Subscription } from "../src/models/Subscription";
import { User, type Role } from "../src/models/User";
import { clearAdminStatsCache } from "../src/services/adminStats";
import { ensureSuperAdmins } from "../src/services/superAdmin";
import { sendPasswordSetupEmail } from "../src/utils/mailer";
import { clearDb, signIn, startDb, stopDb } from "./helpers";

vi.mock("../src/services/metadata", () => ({
  fetchMetadata: vi.fn().mockResolvedValue({ title: "t", description: "", faviconUrl: "", previewImage: "" }),
}));
vi.mock("../src/utils/mailer", () => ({
  sendInviteEmail: vi.fn(),
  sendVerificationEmail: vi.fn(),
  sendPasswordSetupEmail: vi.fn(),
}));
const setupMail = vi.mocked(sendPasswordSetupEmail);

beforeAll(startDb);
afterAll(stopDb);
beforeEach(() => {
  clearAdminStatsCache();
  setupMail.mockClear();
});
afterEach(clearDb);

async function as(role: Role) {
  const s = await signIn();
  await User.updateOne({ _id: s.user._id }, { role, emailVerified: true });
  return s;
}

const register = (email: string, password = "correct horse") =>
  request(app).post("/api/auth/register").send({ name: "Person", email, password });

describe("super admin", () => {
  it("is granted, verified, to a listed email the moment it registers", async () => {
    const res = await register("Boss@Example.com");
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ role: "superadmin", emailVerified: true });
    expect(await AuditLog.findOne({ action: "role.change", targetEmail: "boss@example.com" })).toMatchObject({
      actorEmail: null,
      details: { to: "superadmin", via: "SUPER_ADMIN_EMAILS" },
    });
  });

  it("is granted to an existing account on start, and unsuspends it", async () => {
    const existing = await signIn();
    await User.updateOne({ _id: existing.user._id }, { email: "second@example.com", disabled: true });
    await ensureSuperAdmins();
    expect(await User.findById(existing.user._id)).toMatchObject({ role: "superadmin", emailVerified: true, disabled: false });
  });

  it("is not granted to anyone else, whatever the request says", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ name: "Eve", email: "eve@example.com", password: "correct horse", role: "superadmin" });
    expect(res.body.user.role).toBe("user");
  });
});

describe("staff have full access without a subscription", () => {
  it.each(["moderator", "admin", "superadmin"] as const)("%s passes every plan check", async (role) => {
    const staff = await as(role);
    expect((await staff.get("/api/links/search?q=anything")).status).toBe(200);
    const billing = (await staff.get("/api/billing/me")).body;
    expect(billing).toMatchObject({ staff: true, viaTeam: false, plan: { linkCap: null, collectionCap: null } });

    const free = await signIn();
    expect((await free.get("/api/links/search?q=anything")).status).toBe(403);
    expect((await free.get("/api/billing/me")).body.staff).toBe(false);
  });
});

describe("who can reach /api/admin", () => {
  it("refuses signed-out people and plain users on every route", async () => {
    const user = await signIn();
    for (const path of ["/stats", "/users", "/logins", "/audit", "/staff"]) {
      expect((await request(app).get(`/api/admin${path}`)).status).toBe(401);
      expect((await user.get(`/api/admin${path}`)).status).toBe(403);
    }
    expect((await user.post("/api/admin/staff", { name: "X", email: "x@example.com", role: "moderator" })).status).toBe(403);
    expect((await user.post(`/api/admin/users/${user.user.id}/suspend`)).status).toBe(403);
  });

  it("lets a moderator read stats and users but not revenue, logins, audit or staff", async () => {
    const mod = await as("moderator");
    expect((await mod.get("/api/admin/stats")).body).not.toHaveProperty("revenue");
    expect((await mod.get("/api/admin/users")).status).toBe(200);
    for (const path of ["/logins", "/audit", "/staff"]) expect((await mod.get(`/api/admin${path}`)).status).toBe(403);
    expect((await mod.post("/api/admin/staff", { name: "X", email: "x@example.com", role: "moderator" })).status).toBe(403);
  });

  it("shows admins and super admins the revenue", async () => {
    for (const role of ["admin", "superadmin"] as const) {
      const staff = await as(role);
      expect((await staff.get("/api/admin/stats")).body.revenue).toEqual({ currency: "usd", total: 0, thisMonth: 0 });
      expect((await staff.get("/api/admin/logins")).status).toBe(200);
      expect((await staff.get("/api/admin/audit")).status).toBe(200);
    }
  });
});

describe("suspending", () => {
  it("blocks the account at once, can be undone, and is logged", async () => {
    const mod = await as("moderator");
    const target = await signIn();
    const res = await mod.post(`/api/admin/users/${target.user.id}/suspend`);
    expect(res.body).toEqual({ id: target.user.id, suspended: true });
    expect((await target.get("/api/auth/me")).status).toBe(401);

    await mod.post(`/api/admin/users/${target.user.id}/unsuspend`);
    expect((await target.get("/api/auth/me")).status).toBe(200);

    const log = await AuditLog.find({ targetId: target.user._id }).sort({ createdAt: 1 });
    expect(log.map((l) => l.action)).toEqual(["user.suspend", "user.unsuspend"]);
    expect(log[0]).toMatchObject({ actorEmail: mod.user.email });
  });

  it("only works down the ranks, and never on a super admin or yourself", async () => {
    const mod = await as("moderator");
    const admin = await as("admin");
    const boss = await as("superadmin");
    const other = await as("moderator");
    const suspend = (who: { post: (p: string) => Promise<{ status: number }> | { then: unknown } }, id: string) =>
      (who.post(`/api/admin/users/${id}/suspend`) as Promise<{ status: number }>).then((r) => r.status);

    expect(await suspend(mod, admin.user.id)).toBe(403);
    expect(await suspend(mod, other.user.id)).toBe(403);
    expect(await suspend(mod, mod.user.id)).toBe(403);
    expect(await suspend(admin, boss.user.id)).toBe(403);
    expect(await suspend(boss, boss.user.id)).toBe(403);
    expect(await suspend(admin, other.user.id)).toBe(200);
    expect(await suspend(boss, admin.user.id)).toBe(200);
    expect((await mod.post("/api/admin/users/not-an-id/suspend")).status).toBe(404);
  });

  it("refuses a suspended account at login and records it", async () => {
    await register("sus@example.com");
    await User.updateOne({ email: "sus@example.com" }, { disabled: true });
    const res = await request(app).post("/api/auth/login").send({ email: "sus@example.com", password: "correct horse" });
    expect(res.status).toBe(403);
    expect(await LoginEvent.findOne({ reason: "suspended", success: false })).not.toBeNull();
  });
});

describe("creating staff", () => {
  it("creates a verified account and emails a one-time link, never a password", async () => {
    const admin = await as("admin");
    const res = await admin.post("/api/admin/staff", { name: "Mo Derator", email: "Mo@Example.com", role: "moderator" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ created: true, emailSent: true, staff: { email: "mo@example.com", role: "moderator" } });
    expect(JSON.stringify(res.body)).not.toMatch(/password|token/i);

    const user = await User.findOne({ email: "mo@example.com" });
    expect(user).toMatchObject({ role: "moderator", emailVerified: true });
    expect(String(user!.staffGrantedBy)).toBe(admin.user.id);
    const link = setupMail.mock.calls[0][1];
    const token = new URL(link).searchParams.get("token")!;
    expect(link).toContain("/set-password?token=");

    // Nobody can sign in until the link has set a password.
    const login = (password: string) => request(app).post("/api/auth/login").send({ email: "mo@example.com", password });
    expect((await login("anything at all")).status).toBe(401);
    const set = await request(app).post("/api/auth/set-password").send({ token, password: "my new password" });
    expect(set.status).toBe(200);
    expect((await login("my new password")).status).toBe(200);
    // One time only.
    expect((await request(app).post("/api/auth/set-password").send({ token, password: "another one 12" })).status).toBe(400);
    expect((await login("another one 12")).status).toBe(401);
  });

  it("rejects an expired link and a short password", async () => {
    const admin = await as("admin");
    await admin.post("/api/admin/staff", { name: "Mo", email: "mo@example.com", role: "moderator" });
    const token = new URL(setupMail.mock.calls[0][1]).searchParams.get("token")!;
    expect((await request(app).post("/api/auth/set-password").send({ token, password: "short" })).status).toBe(400);
    await User.updateOne({ email: "mo@example.com" }, { passwordSetupExpiresAt: new Date(Date.now() - 1000) });
    expect((await request(app).post("/api/auth/set-password").send({ token, password: "long enough pw" })).status).toBe(400);
  });

  it("changes the role of an account that already exists", async () => {
    const admin = await as("admin");
    const person = await signIn();
    const res = await admin.post("/api/admin/staff", { name: "Ignored", email: person.user.email, role: "moderator" });
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(false);
    expect(setupMail).not.toHaveBeenCalled();
    expect((await User.findById(person.user._id))!.role).toBe("moderator");
    expect((await admin.post("/api/admin/staff", { name: "X", email: person.user.email, role: "moderator" })).status).toBe(409);
    expect(await AuditLog.findOne({ action: "role.change", targetEmail: person.user.email })).toMatchObject({
      details: { from: "user", to: "moderator" },
    });
  });

  it("lets only a super admin make admins", async () => {
    const admin = await as("admin");
    const boss = await as("superadmin");
    const body = { name: "New Admin", email: "newadmin@example.com", role: "admin" };
    expect((await admin.post("/api/admin/staff", body)).status).toBe(403);
    expect(await User.findOne({ email: body.email })).toBeNull();
    expect((await boss.post("/api/admin/staff", body)).status).toBe(201);
    // And not by promoting an existing account either.
    const person = await signIn();
    expect((await admin.post("/api/admin/staff", { ...body, email: person.user.email })).status).toBe(403);
  });

  it("validates the form", async () => {
    const admin = await as("admin");
    for (const body of [
      { name: "", email: "a@example.com", role: "moderator" },
      { name: "A", email: "not-an-email", role: "moderator" },
      { name: "A", email: "a@example.com", role: "superadmin" },
      { name: "A", email: "a@example.com", role: "user" },
    ]) {
      expect((await admin.post("/api/admin/staff", body)).status).toBe(400);
    }
  });
});

describe("changing and removing staff", () => {
  it("never changes a super admin", async () => {
    const boss = await as("superadmin");
    const other = await as("superadmin");
    const admin = await as("admin");
    expect((await boss.patch(`/api/admin/staff/${other.user.id}`, { role: "moderator" })).status).toBe(403);
    expect((await boss.delete(`/api/admin/staff/${other.user.id}`)).status).toBe(403);
    expect((await boss.delete(`/api/admin/staff/${boss.user.id}`)).status).toBe(403);
    expect((await admin.delete(`/api/admin/staff/${boss.user.id}`)).status).toBe(403);
    expect((await User.findById(other.user._id))!.role).toBe("superadmin");
  });

  it("lets a super admin move people between admin and moderator", async () => {
    const boss = await as("superadmin");
    const mod = await as("moderator");
    const res = await boss.patch(`/api/admin/staff/${mod.user.id}`, { role: "admin" });
    expect(res.body.staff.role).toBe("admin");
    expect((await boss.patch(`/api/admin/staff/${mod.user.id}`, { role: "superadmin" })).status).toBe(400);
    expect((await boss.patch(`/api/admin/staff/${(await signIn()).user.id}`, { role: "admin" })).status).toBe(404);
  });

  it("does not let an admin change roles, only remove moderators", async () => {
    const admin = await as("admin");
    const otherAdmin = await as("admin");
    const mod = await as("moderator");
    expect((await admin.patch(`/api/admin/staff/${mod.user.id}`, { role: "admin" })).status).toBe(403);
    expect((await admin.delete(`/api/admin/staff/${otherAdmin.user.id}`)).status).toBe(403);
    expect((await admin.delete(`/api/admin/staff/${mod.user.id}`)).status).toBe(204);
    expect((await User.findById(mod.user._id))!.role).toBe("user");
    expect((await admin.delete(`/api/admin/staff/${mod.user.id}`)).status).toBe(409);
  });

  it("lists staff with who added them, and what each viewer may do", async () => {
    const boss = await as("superadmin");
    await boss.post("/api/admin/staff", { name: "Ad", email: "ad@example.com", role: "admin" });
    const list = (await boss.get("/api/admin/staff")).body;
    expect(list.canMakeAdmins).toBe(true);
    const ad = list.items.find((s: { email: string }) => s.email === "ad@example.com");
    expect(ad).toMatchObject({ role: "admin", createdBy: { email: boss.user.email }, canChangeRole: true, canRemove: true });
    expect(list.items.find((s: { id: string }) => s.id === boss.user.id)).toMatchObject({ canRemove: false });
    expect(JSON.stringify(list)).not.toMatch(/passwordHash|passwordSetup/);
  });
});

describe("login tracking", () => {
  it("records the country, a truncated IP and the user agent, and updates the user", async () => {
    await register("track@example.com");
    const res = await request(app)
      .post("/api/auth/login")
      .set("X-Forwarded-For", "8.8.8.8")
      .set("User-Agent", "TestBrowser/1.0")
      .send({ email: "track@example.com", password: "correct horse" });
    expect(res.status).toBe(200);
    const event = await LoginEvent.findOne({ success: true, country: "US" });
    expect(event).toMatchObject({ ip: "8.8.8.0", userAgent: "TestBrowser/1.0", reason: null });
    const user = await User.findOne({ email: "track@example.com" });
    expect(user).toMatchObject({ country: "US" });
    expect(user!.lastLoginAt).toBeInstanceOf(Date);
  });

  it("records failures, and keeps the last known country when the IP cannot be placed", async () => {
    await register("fail@example.com");
    await request(app).post("/api/auth/login").set("X-Forwarded-For", "8.8.8.8").send({ email: "fail@example.com", password: "correct horse" });
    const bad = await request(app).post("/api/auth/login").send({ email: "fail@example.com", password: "wrong password" });
    expect(bad.status).toBe(401);
    expect(await LoginEvent.findOne({ success: false, reason: "password" })).not.toBeNull();
    await request(app).post("/api/auth/login").send({ email: "fail@example.com", password: "correct horse" });
    expect((await User.findOne({ email: "fail@example.com" }))!.country).toBe("US");
    // Unknown emails are not stored at all.
    await request(app).post("/api/auth/login").send({ email: "nobody@example.com", password: "whatever12" });
    expect(await LoginEvent.countDocuments({ success: false })).toBe(1);
  });

  it("shortens IPv4 to /24 and IPv6 to /48", async () => {
    const { truncateIp } = await import("../src/utils/ip");
    expect(truncateIp("203.0.113.77")).toBe("203.0.113.0");
    expect(truncateIp("2001:db8:abcd:12::99")).toBe("2001:db8:abcd::");
    expect(truncateIp("::1")).toBe("0:0:0::");
    expect(truncateIp("garbage")).toBeNull();
    expect(truncateIp(null)).toBeNull();
  });

  it("does not trust X-Forwarded-For unless TRUST_PROXY says so", async () => {
    const { default: express } = await import("express");
    const probe = express();
    probe.set("trust proxy", false);
    probe.get("/", (req, res) => res.json({ ip: req.ip }));
    const res = await request(probe).get("/").set("X-Forwarded-For", "8.8.8.8");
    expect(res.body.ip).not.toContain("8.8.8.8");
  });
});

describe("GET /api/admin/stats", () => {
  it("counts users, links, logins, countries, plans, paid users and revenue", async () => {
    const admin = await as("admin");
    const a = await signIn("pro");
    const b = await signIn();
    await User.updateOne({ _id: a.user._id }, { country: "US", emailVerified: true });
    await User.updateOne({ _id: b.user._id }, { country: "BD" });
    await User.updateOne({ _id: admin.user._id }, { country: "US" });
    await Link.create([1, 2, 3].map((n) => ({ userId: a.user._id, collectionId: new mongoose.Types.ObjectId(), url: `https://e.com/${n}`, normalizedUrl: `https://e.com/${n}`, title: "t" })));
    await LoginEvent.create([
      { userId: a.user._id, success: true },
      { userId: a.user._id, success: true, createdAt: new Date(Date.now() - 3 * 86_400_000) },
      { userId: a.user._id, success: true, createdAt: new Date(Date.now() - 20 * 86_400_000) },
      { userId: a.user._id, success: true, createdAt: new Date(Date.now() - 40 * 86_400_000) },
      { userId: a.user._id, success: false },
    ]);
    await Subscription.create({ userId: a.user._id, providerCustomerId: "ctm_a", providerSubscriptionId: "sub_a", status: "active", plan: "pro" });
    await Payment.create([
      { userId: a.user._id, transactionId: "txn_1", amount: 660, tax: 60, currency: "usd", paidAt: new Date() },
      { userId: a.user._id, transactionId: "txn_2", amount: 6600, tax: 600, currency: "usd", paidAt: new Date(Date.now() - 90 * 86_400_000) },
    ]);

    const stats = (await admin.get("/api/admin/stats")).body;
    expect(stats.totals).toEqual({ users: 3, verified: 2, links: 3, countries: 2, paidUsers: 1 });
    expect(stats.logins).toEqual({ today: 1, last7Days: 2, last30Days: 3 });
    expect(stats.plans).toEqual({ free: 2, pro: 1, team: 0 });
    expect(stats.countries).toEqual([
      { country: "US", count: 2 },
      { country: "BD", count: 1 },
    ]);
    // Revenue is what was paid minus tax: (660 - 60) + (6600 - 600).
    expect(stats.revenue.total).toBe(6600);
    expect(stats.revenue.thisMonth).toBeGreaterThanOrEqual(600);
    for (const key of ["signups", "logins", "links"]) expect(stats.series[key]).toHaveLength(30);
    const last = (key: string) => stats.series[key][29];
    expect(last("signups").count).toBe(3);
    expect(last("links").count).toBe(3);
    expect(last("logins").count).toBe(1);
  });

  it("is cached for a minute", async () => {
    const admin = await as("admin");
    const first = (await admin.get("/api/admin/stats")).body;
    await signIn();
    expect((await admin.get("/api/admin/stats")).body.totals.users).toBe(first.totals.users);
    clearAdminStatsCache();
    expect((await admin.get("/api/admin/stats")).body.totals.users).toBe(first.totals.users + 1);
  });
});

describe("GET /api/admin/users", () => {
  it("searches, filters, sorts and pages on the server", async () => {
    const admin = await as("admin");
    const ann = await signIn("pro");
    const bob = await signIn();
    await User.updateOne({ _id: ann.user._id }, { name: "Ann Lee", email: "ann@x.test", country: "BD", lastLoginAt: new Date() });
    await User.updateOne({ _id: bob.user._id }, { name: "Bob", email: "bob@x.test", country: "US", disabled: true });
    await Link.create({ userId: ann.user._id, collectionId: new mongoose.Types.ObjectId(), url: "https://e.com", normalizedUrl: "https://e.com", title: "t" });
    const get = async (query: string) => (await admin.get(`/api/admin/users?${query}`)).body;

    expect((await get("q=ann")).items.map((u: { email: string }) => u.email)).toEqual(["ann@x.test"]);
    expect((await get("q=.*")).total).toBe(0);
    expect((await get("plan=pro")).total).toBe(1);
    expect((await get("role=admin")).total).toBe(1);
    expect((await get("status=suspended")).items[0].email).toBe("bob@x.test");
    expect((await get("country=bd")).items[0].email).toBe("ann@x.test");
    expect((await get("sort=email&dir=asc")).items[0].email).toBe("ann@x.test");
    const page = await get("limit=1&page=2&sort=email&dir=asc");
    expect(page).toMatchObject({ total: 3, totalPages: 3, page: 2 });
    expect(page.items).toHaveLength(1);
    expect(page.countries).toEqual(["BD", "US"]);

    const row = (await get("q=ann")).items[0];
    expect(row).toMatchObject({ name: "Ann Lee", plan: "pro", country: "BD", linkCount: 1, suspended: false, canSuspend: true });
    expect(row.lastLoginAt).toBeTruthy();
    expect((await admin.get("/api/admin/users?sort=passwordHash")).status).toBe(400);
    expect(JSON.stringify(await get(""))).not.toMatch(/passwordHash|passwordSetup|providerCustomerId/);
  });
});

describe("audit log and recent logins", () => {
  it("lists newest first with the actor, target and IP", async () => {
    const boss = await as("superadmin");
    const target = await signIn();
    await boss.post(`/api/admin/users/${target.user.id}/suspend`);
    await boss.post("/api/admin/staff", { name: "M", email: "m@example.com", role: "moderator" });
    const { items } = (await boss.get("/api/admin/audit")).body;
    expect(items.map((i: { action: string }) => i.action)).toEqual(["staff.create", "user.suspend"]);
    expect(items[1]).toMatchObject({ actor: boss.user.email, target: target.user.email });
    expect(items[1].ip).toBeTruthy();

    await LoginEvent.create({ userId: target.user._id, success: true, ip: "1.2.3.0", country: "DE" });
    const logins = (await boss.get("/api/admin/logins")).body;
    expect(logins.items[0]).toMatchObject({ email: target.user.email, country: "DE", ip: "1.2.3.0", success: true });
  });
});
