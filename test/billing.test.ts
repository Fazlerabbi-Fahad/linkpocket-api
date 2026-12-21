import crypto from "node:crypto";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { Payment } from "../src/models/Payment";
import { Subscription } from "../src/models/Subscription";
import { Team } from "../src/models/Team";
import { User } from "../src/models/User";
import { WebhookEvent } from "../src/models/WebhookEvent";
import { importQueue } from "../src/services/import/job";
import { getPaddle } from "../src/services/paddle";
import { sendInviteEmail } from "../src/utils/mailer";
import { clearDb, signIn, startDb, stopDb } from "./helpers";

vi.mock("../src/services/metadata", () => ({
  fetchMetadata: vi.fn().mockResolvedValue({ title: "t", description: "", faviconUrl: "", previewImage: "" }),
}));
vi.mock("../src/utils/mailer", () => ({ sendInviteEmail: vi.fn(), sendVerificationEmail: vi.fn() }));
const mail = vi.mocked(sendInviteEmail);

// Calls to Paddle's API are replaced; signature checking is the real library.
const paddle = getPaddle();
const SECRET = "pdl_ntfset_fake_secret";
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

type User_ = Awaited<ReturnType<typeof signIn>>;

/** The body Paddle posts, in its own snake_case, for a subscription. */
function subscriptionData(user: User_ | null, o: { id?: string; status?: string; price?: string; cancel?: boolean; periodEnd?: number; noPeriod?: boolean } = {}) {
  const { id = "sub_1", status = "active", price = "pri_pro_month", cancel = false, periodEnd = Date.now() + 30 * DAY, noPeriod = false } = o;
  return {
    id,
    status,
    customer_id: user ? `ctm_${user.user.id}` : "ctm_x",
    address_id: "add_1",
    business_id: null,
    currency_code: "USD",
    created_at: iso(Date.now()),
    updated_at: iso(Date.now()),
    started_at: iso(Date.now()),
    first_billed_at: iso(Date.now()),
    next_billed_at: iso(periodEnd),
    paused_at: null,
    canceled_at: status === "canceled" ? iso(Date.now()) : null,
    discount: null,
    collection_mode: "automatic",
    billing_details: null,
    current_billing_period: noPeriod ? null : { starts_at: iso(periodEnd - 30 * DAY), ends_at: iso(periodEnd) },
    billing_cycle: { interval: "month", frequency: 1 },
    scheduled_change: cancel ? { action: "cancel", effective_at: iso(periodEnd), resume_at: null } : null,
    items: [
      {
        status: "active",
        quantity: 1,
        recurring: true,
        created_at: iso(Date.now()),
        updated_at: iso(Date.now()),
        previously_billed_at: iso(Date.now()),
        next_billed_at: iso(periodEnd),
        trial_dates: null,
        price: { id: price, product_id: "pro_1", description: "d", name: null, type: "standard", billing_cycle: null, trial_period: null, tax_mode: "account_setting", unit_price: { amount: "600", currency_code: "USD" }, unit_price_overrides: [], custom_data: null, status: "active", quantity: { minimum: 1, maximum: 1 }, import_meta: null, created_at: iso(Date.now()), updated_at: iso(Date.now()) },
        product: null,
      },
    ],
    consent_requirements: null,
    custom_data: user ? { userId: user.user.id } : null,
    import_meta: null,
  };
}

function transactionData(user: User_ | null, o: { id?: string; subscription?: string | null; amount?: string; tax?: string; customData?: object | null } = {}) {
  const { id = "txn_1", subscription = "sub_1", amount = "660", tax = "60", customData } = o;
  const totals = { subtotal: "600", discount: "0", tax, total: amount, credit: "0", credit_to_balance: "0", balance: "0", grand_total: amount, grand_total_tax: tax, fee: null, earnings: null, currency_code: "USD" };
  return {
    id,
    status: "completed",
    customer_id: "ctm_x",
    address_id: "add_1",
    business_id: null,
    custom_data: customData === undefined ? (user ? { userId: user.user.id } : null) : customData,
    currency_code: "USD",
    origin: "web",
    subscription_id: subscription,
    invoice_id: null,
    invoice_number: null,
    collection_mode: "automatic",
    discount_id: null,
    billing_details: null,
    billing_period: null,
    items: [],
    details: { tax_rates_used: [], totals, adjusted_totals: null, payout_totals: null, adjusted_payout_totals: null, line_items: [] },
    payments: [],
    checkout: null,
    created_at: iso(Date.now()),
    updated_at: iso(Date.now()),
    billed_at: iso(Date.now() - 1000),
    revised_at: null,
  };
}

let n = 0;
/** Posts an event signed the way Paddle signs it: HMAC-SHA256 of "timestamp:body". */
function send(type: string, data: object, o: { id?: string; secret?: string; at?: number; signedAt?: number } = {}) {
  const { id = `evt_${++n}`, secret = SECRET, at = Date.now(), signedAt = Math.floor(Date.now() / 1000) } = o;
  const payload = JSON.stringify({ event_id: id, event_type: type, occurred_at: iso(at), notification_id: `ntf_${id}`, data });
  const h1 = crypto.createHmac("sha256", secret).update(`${signedAt}:${payload}`).digest("hex");
  return request(app)
    .post("/api/billing/paddle/webhook")
    .set("Content-Type", "application/json")
    .set("Paddle-Signature", `ts=${signedAt};h1=${h1}`)
    .send(payload);
}

/** Runs a subscription event for the user and checks that it was accepted. */
async function sub(type: string, user: User_, o: Parameters<typeof subscriptionData>[1] = {}, eventOptions = {}) {
  const res = await send(type, subscriptionData(user, o), eventOptions);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res;
}

/** A user whose checkout has completed and whose subscription Paddle has reported. */
async function subscribe(price = "pri_pro_month", status = "active") {
  const user = await signIn();
  await sub("subscription.created", user, { id: `sub_${user.user.id}`, price, status });
  return user;
}
/** The period that was paid for has run out, and Paddle reports the subscription cancelled. */
async function end(user: User_, o: Parameters<typeof subscriptionData>[1] = {}) {
  await Subscription.updateOne({ userId: user.user._id }, { currentPeriodEnd: new Date(Date.now() - 1000) });
  await sub("subscription.canceled", user, { id: subId(user), ...o, status: "canceled", noPeriod: true });
}
const subId = (user: User_) => `sub_${user.user.id}`;

const reload = async (user: User_) => (await User.findById(user.user._id))!;
const billing = async (user: User_) => (await user.get("/api/billing/me")).body;
const addLink = (user: User_, i: number) => user.post("/api/links", { url: `https://l.test/${i}` });
const fill = async (user: User_, count: number) => {
  const { Link } = await import("../src/models/Link");
  const { Types } = await import("mongoose");
  const collectionId = new Types.ObjectId();
  await Link.insertMany(
    Array.from({ length: count }, (_, i) => ({
      userId: user.user._id,
      collectionId,
      url: `https://f.test/${i}`,
      normalizedUrl: `https://f.test/${i}`,
      title: "f",
    })),
  );
};

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  mail.mockReset();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await importQueue.onIdle();
});

describe("webhook security", () => {
  it("rejects a missing or wrong signature, a changed body and an old timestamp", async () => {
    const user = await signIn();
    const data = subscriptionData(user);
    expect((await send("subscription.created", data, { secret: "pdl_ntfset_wrong" })).status).toBe(400);
    expect((await send("subscription.created", data, { signedAt: Math.floor(Date.now() / 1000) - 60 })).status).toBe(400);
    const unsigned = await request(app).post("/api/billing/paddle/webhook").set("Content-Type", "application/json").send("{}");
    expect(unsigned.status).toBe(400);

    const payload = JSON.stringify({ event_id: "evt_t", event_type: "subscription.created", occurred_at: iso(Date.now()), data });
    const ts = Math.floor(Date.now() / 1000);
    const h1 = crypto.createHmac("sha256", SECRET).update(`${ts}:${payload}`).digest("hex");
    const tampered = await request(app)
      .post("/api/billing/paddle/webhook")
      .set("Content-Type", "application/json")
      .set("Paddle-Signature", `ts=${ts};h1=${h1}`)
      .send(payload.replace("evt_t", "evt_x"));
    expect(tampered.status).toBe(400);

    expect((await reload(user)).plan).toBe("free");
    expect(await WebhookEvent.countDocuments()).toBe(0);
    expect(await Subscription.countDocuments()).toBe(0);
  });

  it("is not reachable at the old Stripe address", async () => {
    expect((await request(app).post("/api/billing/webhook").send({})).status).toBe(401); // just an authenticated route now
  });

  it("applies an event only once", async () => {
    const user = await signIn();
    expect((await send("subscription.created", subscriptionData(user), { id: "evt_same" })).body).toEqual({ received: true });
    expect((await send("subscription.created", subscriptionData(user), { id: "evt_same" })).body).toEqual({ received: true, duplicate: true });
    expect(await WebhookEvent.countDocuments()).toBe(1);
  });

  it("asks Paddle to retry while the same event is in progress", async () => {
    const user = await signIn();
    await WebhookEvent.create({ _id: "evt_busy", type: "x", claimedAt: new Date() });
    expect((await send("subscription.created", subscriptionData(user), { id: "evt_busy" })).status).toBe(409);
  });

  it("processes a retry after a failure", async () => {
    const user = await signIn();
    vi.spyOn(User, "findById").mockRejectedValueOnce(new Error("database hiccup"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await send("subscription.created", subscriptionData(user), { id: "evt_retry" })).status).toBe(500);
    expect((await send("subscription.created", subscriptionData(user), { id: "evt_retry" })).status).toBe(200);
    expect((await reload(user)).plan).toBe("pro");
  });
});

describe("subscription events", () => {
  it.each(["subscription.created", "subscription.activated", "subscription.updated"])("%s updates the plan from customData.userId", async (type) => {
    const user = await signIn();
    await sub(type, user, { price: "pri_pro_year" });
    expect((await reload(user)).plan).toBe("pro");
    expect(await billing(user)).toMatchObject({
      plan: { id: "pro", linkCap: null },
      subscription: { status: "active", interval: "year", cancelAtPeriodEnd: false, live: true },
    });
    expect(await Subscription.findOne()).toMatchObject({
      provider: "paddle",
      providerCustomerId: `ctm_${user.user.id}`,
      providerSubscriptionId: "sub_1",
      priceId: "pri_pro_year",
    });
  });

  it("creates the team for a Team subscription, ignoring any teamId the browser sent", async () => {
    const user = await signIn();
    const data = { ...subscriptionData(user, { price: "pri_team_month" }), custom_data: { userId: user.user.id, teamId: "f".repeat(24) } };
    expect((await send("subscription.created", data)).status).toBe(200);
    const team = await Team.findOne();
    expect(team!.ownerId.toString()).toBe(user.user.id);
    expect((await Subscription.findOne())!.teamId!.toString()).toBe(team!.id);
    expect((await reload(user)).plan).toBe("team");
  });

  it("keeps the plan until a cancelled subscription's period ends, then drops to free", async () => {
    const user = await subscribe();
    const id = subId(user);
    // "Cancel at period end" is a scheduled change on a still-active subscription.
    await sub("subscription.updated", user, { id, cancel: true });
    expect(await billing(user)).toMatchObject({ plan: { id: "pro" }, subscription: { cancelAtPeriodEnd: true, status: "active" } });
    expect((await reload(user)).plan).toBe("pro");

    // The period ends and Paddle sends subscription.canceled.
    await end(user);
    expect(await reload(user)).toMatchObject({ plan: "free" });
  });

  it("keeps access to the end of the paid period when a subscription is cancelled immediately", async () => {
    const user = await subscribe();
    const end = Date.now() + 10 * DAY;
    await sub("subscription.updated", user, { id: subId(user), periodEnd: end });
    await sub("subscription.canceled", user, { id: subId(user), status: "canceled", noPeriod: true });

    const row = await reload(user);
    expect(row.plan).toBe("pro");
    expect(row.planGraceEndsAt!.getTime()).toBe(end);
    expect((await billing(user)).plan.id).toBe("pro");

    // Once that date passes, every limit and feature check sees Free.
    await User.updateOne({ _id: user.user._id }, { planGraceEndsAt: new Date(Date.now() - 1000) });
    expect((await billing(user)).plan.id).toBe("free");
  });

  it("gives a past-due subscription a grace period, and payment restores it", async () => {
    const user = await subscribe();
    const id = subId(user);
    await sub("subscription.past_due", user, { id, status: "past_due" });

    const during = await billing(user);
    expect(during).toMatchObject({ plan: { id: "pro" }, subscription: { status: "past_due" } });
    const ends = new Date(during.graceEndsAt).getTime();
    expect(ends).toBeGreaterThan(Date.now() + 6 * DAY);
    expect(ends).toBeLessThan(Date.now() + 8 * DAY);

    // Further retries do not extend it.
    await sub("subscription.updated", user, { id, status: "past_due" });
    expect((await billing(user)).graceEndsAt).toBe(during.graceEndsAt);

    await User.updateOne({ _id: user.user._id }, { planGraceEndsAt: new Date(Date.now() - 1000) });
    expect((await billing(user)).plan.id).toBe("free");

    await sub("subscription.updated", user, { id });
    expect(await billing(user)).toMatchObject({ plan: { id: "pro" }, graceEndsAt: null });
  });

  it("starts the grace period on transaction.payment_failed", async () => {
    const user = await subscribe();
    const res = await send("transaction.payment_failed", transactionData(user, { subscription: subId(user) }));
    expect(res.status).toBe(200);
    expect(await billing(user)).toMatchObject({ plan: { id: "pro" }, subscription: { status: "past_due" } });
    expect((await billing(user)).graceEndsAt).not.toBeNull();
  });

  it("ignores an event older than the one already applied", async () => {
    const user = await signIn();
    const id = "sub_order";
    await sub("subscription.updated", user, { id, price: "pri_team_month" }, { at: Date.now() });
    await sub("subscription.updated", user, { id, price: "pri_pro_month" }, { at: Date.now() - 60_000 });
    expect((await Subscription.findOne())!.plan).toBe("team");
    expect((await reload(user)).plan).toBe("team");
  });

  it("is not replaced by a different subscription while one is live", async () => {
    const victim = await subscribe();
    const attacker = await signIn();
    // The attacker's checkout names the victim in customData.
    const data = { ...subscriptionData(attacker, { id: "sub_evil", price: "pri_team_month" }), custom_data: { userId: victim.user.id } };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await send("subscription.created", data)).status).toBe(200);
    expect(await Subscription.findOne({ userId: victim.user._id })).toMatchObject({ providerSubscriptionId: subId(victim), plan: "pro" });
  });

  it("ignores events without a known user, with an unknown price, and unrelated types", async () => {
    const user = await signIn();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await send("subscription.created", subscriptionData(null))).status).toBe(200);
    expect((await send("subscription.created", { ...subscriptionData(null), custom_data: { userId: "not-an-id" } })).status).toBe(200);
    expect((await sub("subscription.created", user, { price: "pri_other" })).status).toBe(200);
    expect((await send("customer.created", { id: "ctm_1" })).status).toBe(200);
    expect(await Subscription.countDocuments()).toBe(0);
    expect((await reload(user)).plan).toBe("free");
  });
});

describe("transaction.completed", () => {
  it("saves one Payment per transaction, with amount, currency, tax and status", async () => {
    const user = await subscribe();
    const data = transactionData(user, { id: "txn_abc", subscription: subId(user), amount: "660", tax: "60" });
    await send("transaction.completed", data);
    await send("transaction.completed", data, { id: "evt_other_delivery" });
    expect(await Payment.countDocuments()).toBe(1);
    expect(await Payment.findOne()).toMatchObject({
      transactionId: "txn_abc",
      amount: 660,
      tax: 60,
      currency: "usd",
      status: "completed",
      provider: "paddle",
    });
    expect((await Payment.findOne())!.userId.toString()).toBe(user.user.id);
    expect((await Payment.findOne())!.paidAt.getTime()).toBeLessThan(Date.now());
  });

  it("finds the user from the subscription on a renewal that carries no customData", async () => {
    const user = await subscribe();
    await send("transaction.completed", transactionData(user, { id: "txn_renew", subscription: subId(user), customData: null }));
    expect((await Payment.findOne({ transactionId: "txn_renew" }))!.userId.toString()).toBe(user.user.id);
  });

  it("can arrive before the subscription event", async () => {
    const user = await signIn();
    await send("transaction.completed", transactionData(user, { id: "txn_first", subscription: "sub_later" }));
    expect(await Payment.countDocuments()).toBe(1);
    await sub("subscription.created", user, { id: "sub_later" });
    expect((await reload(user)).plan).toBe("pro");
  });

  it("skips free and unattributable transactions", async () => {
    const user = await signIn();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await send("transaction.completed", transactionData(user, { id: "txn_free", amount: "0", tax: "0" }));
    await send("transaction.completed", transactionData(null, { id: "txn_nobody", subscription: null }));
    expect(await Payment.countDocuments()).toBe(0);
  });

  it("feeds the admin dashboard: paid users and revenue without tax", async () => {
    const a = await subscribe();
    const b = await signIn();
    const boss = await signIn();
    await User.updateOne({ _id: boss.user._id }, { role: "admin" });
    await send("transaction.completed", transactionData(a, { id: "txn_1", subscription: subId(a), amount: "660", tax: "60" }));
    await send("transaction.completed", transactionData(a, { id: "txn_2", subscription: subId(a), amount: "660", tax: "60" }));
    await send("transaction.completed", transactionData(b, { id: "txn_3", subscription: null, amount: "6600", tax: "600" }));
    const stats = (await boss.get("/api/admin/stats")).body;
    expect(stats.totals.paidUsers).toBe(2);
    expect(stats.revenue).toEqual({ currency: "usd", total: 600 + 600 + 6000, thisMonth: 7200 });
  });
});

describe("limits", () => {
  it("never lets the client choose a plan", async () => {
    const user = await signIn();
    await user.patch("/api/auth/me", { plan: "pro" });
    await request(app).post("/api/auth/register").send({ name: "A", email: "a@x.test", password: "long-enough-1", plan: "pro" });
    expect((await reload(user)).plan).toBe("free");
    expect((await User.findOne({ email: "a@x.test" }))!.plan).toBe("free");
  });

  it("blocks new links at the cap but keeps everything after a downgrade", async () => {
    const user = await subscribe();
    await fill(user, 120);
    expect((await addLink(user, 1)).status).toBe(201);

    const id = subId(user);
    await end(user);

    const blocked = await addLink(user, 2);
    expect(blocked.status).toBe(403);
    expect(blocked.body).toMatchObject({ code: "plan_limit", error: expect.stringContaining("100 links") });
    expect((await user.get("/api/links")).body.total).toBe(121);
    expect(await billing(user)).toMatchObject({ plan: { linkCap: 100 }, usage: { links: 121 } });
    const first = (await user.get("/api/links?limit=1")).body.items[0];
    expect((await user.patch(`/api/links/${first.id}`, { title: "Still editable" })).status).toBe(200);
  });

  it("limits collections on the free plan only", async () => {
    const free = await signIn();
    for (let i = 0; i < 10; i++) expect((await free.post("/api/collections", { name: `c${i}` })).status).toBe(201);
    const over = await free.post("/api/collections", { name: "c10" });
    expect(over.body.code).toBe("plan_limit");
    const pro = await signIn("pro");
    for (let i = 0; i < 11; i++) expect((await pro.post("/api/collections", { name: `c${i}` })).status).toBe(201);
  });

  it("applies the collection cap and upload size to imports", async () => {
    const user = await signIn();
    const upload = (content: string | Buffer) =>
      request(app).post("/api/import").set("Cookie", user.cookie).attach("file", Buffer.from(content as string), "a.csv");

    const big = await upload(Buffer.alloc(5 * 1024 * 1024 + 1, "a"));
    expect(big.status).toBe(413);
    expect(big.body.code).toBe("plan_limit");

    const rows = Array.from({ length: 12 }, (_, i) => `https://i.test/${i},Folder ${i}`).join("\n");
    const { job } = (await upload(`url,collection\n${rows}\n`)).body;
    await importQueue.onIdle();
    const result = (await user.get(`/api/import/${job.id}`)).body.job;
    expect(result).toMatchObject({ status: "done", totals: { imported: 12 } });
    expect(result.errors[0].reason).toContain("Collection limit");
    expect((await billing(user)).usage.collections).toBe(10);
  });
});

describe("requireFeature", () => {
  const id = "a".repeat(24);

  it("refuses paid features on the free plan", async () => {
    const user = await signIn();
    const link = (await addLink(user, 1)).body.link;
    for (const res of [
      await user.get("/api/links/search?q=word"),
      await user.post(`/api/links/${link.id}/extract`),
      await request(app).put(`/api/links/${link.id}/read-later`).set("Cookie", user.cookie),
      await user.post("/api/links", { url: "https://rl.test", readLater: true }),
    ]) {
      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.code).toBe("plan_limit");
    }
    expect((await user.get("/api/links")).body.total).toBe(1);
  });

  it("leaves reading, listing and removing open, so nothing is stranded", async () => {
    const user = await signIn();
    const link = (await addLink(user, 1)).body.link;
    expect((await user.get("/api/links/search?tags=x")).status).toBe(200);
    expect((await user.get("/api/read-later")).status).toBe(200);
    expect((await user.get(`/api/links/${link.id}/reader`)).status).toBe(200);
    expect((await user.delete(`/api/links/${link.id}/read-later`)).status).toBe(200);
  });

  it("allows them on paid plans, and checks sign-in first", async () => {
    const user = await subscribe();
    expect((await user.get("/api/links/search?q=word")).status).toBe(200);
    expect((await request(app).post(`/api/links/${id}/extract`)).status).toBe(401);
  });
});

describe("billing/me and plans", () => {
  it("gives the signed-in user what checkout needs, and never the old checkout route", async () => {
    const user = await signIn();
    const me = await billing(user);
    expect(me.checkout).toEqual({
      userId: user.user.id,
      email: user.user.email,
      teamId: null,
      prices: { pro: { month: "pri_pro_month", year: "pri_pro_year" }, team: { month: "pri_team_month", year: "pri_team_year" } },
    });
    expect((await user.post("/api/billing/checkout", { plan: "pro", interval: "month" })).status).toBe(404);
    expect((await request(app).get("/api/billing/me")).status).toBe(401);
  });

  it("gives staff no checkout, and refuses their subscription actions", async () => {
    const staff = await signIn();
    await User.updateOne({ _id: staff.user._id }, { role: "moderator" });
    expect(await billing(staff)).toMatchObject({ staff: true, checkout: null, plan: { id: "team" } });
    for (const path of ["portal", "cancel", "resume"]) expect((await staff.post(`/api/billing/${path}`)).status, path).toBe(403);
    expect((await staff.post("/api/billing/change-plan", { plan: "pro", interval: "month" })).status).toBe(403);
  });

  it("serves plans to anyone, without price ids", async () => {
    const { plans } = (await request(app).get("/api/billing/plans")).body;
    expect(plans.map((p: { id: string }) => p.id)).toEqual(["free", "pro", "team"]);
    expect(JSON.stringify(plans)).not.toContain("pri_");
  });
});

describe("managing a subscription", () => {
  const stub = () => ({
    update: vi.spyOn(paddle.subscriptions, "update").mockResolvedValue({} as never),
    cancel: vi.spyOn(paddle.subscriptions, "cancel").mockResolvedValue({} as never),
    portal: vi.spyOn(paddle.customerPortalSessions, "create").mockResolvedValue({
      urls: {
        general: { overview: "https://portal.test/overview" },
        subscriptions: [{ id: "sub_x", cancelSubscription: "https://portal.test/cancel", updateSubscriptionPaymentMethod: "https://portal.test/payment", viewSubscription: "https://portal.test/view" }],
      },
    } as never),
  });

  it("changes plan with proration, and waits for the webhook before the plan changes", async () => {
    const user = await subscribe();
    const { update } = stub();
    const res = await user.post("/api/billing/change-plan", { plan: "team", interval: "year" });
    expect(res.body).toEqual({ ok: true });
    expect(update).toHaveBeenCalledWith(subId(user), { items: [{ priceId: "pri_team_year", quantity: 1 }], prorationBillingMode: "prorated_immediately" });
    expect((await reload(user)).plan).toBe("pro");

    await sub("subscription.updated", user, { id: subId(user), price: "pri_team_year" });
    expect((await reload(user)).plan).toBe("team");
  });

  it("refuses a change to the current plan, while a cancellation is pending, and bad input", async () => {
    const user = await subscribe();
    const { update } = stub();
    expect((await user.post("/api/billing/change-plan", { plan: "pro", interval: "month" })).status).toBe(409);
    expect((await user.post("/api/billing/change-plan", { plan: "free", interval: "month" })).status).toBe(400);
    await sub("subscription.updated", user, { id: subId(user), cancel: true });
    expect((await user.post("/api/billing/change-plan", { plan: "team", interval: "month" })).status).toBe(409);
    expect(update).not.toHaveBeenCalled();
  });

  it("cancels at the period end, then resumes", async () => {
    const user = await subscribe();
    const { cancel, update } = stub();
    expect((await user.post("/api/billing/cancel")).body).toEqual({ ok: true });
    expect(cancel).toHaveBeenCalledWith(subId(user), { effectiveFrom: "next_billing_period" });
    expect((await billing(user)).subscription.cancelAtPeriodEnd).toBe(false);

    expect((await user.post("/api/billing/resume")).status).toBe(409);
    await sub("subscription.updated", user, { id: subId(user), cancel: true });
    expect((await user.post("/api/billing/cancel")).status).toBe(409);
    expect((await user.post("/api/billing/resume")).body).toEqual({ ok: true });
    expect(update).toHaveBeenCalledWith(subId(user), { scheduledChange: null });
  });

  it("needs a live subscription", async () => {
    const user = await signIn();
    const { cancel } = stub();
    expect((await user.post("/api/billing/cancel")).status).toBe(404);
    expect((await user.post("/api/billing/change-plan", { plan: "pro", interval: "month" })).status).toBe(404);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("reports a Paddle failure as a 502", async () => {
    const user = await subscribe();
    const { ApiError } = await import("@paddle/paddle-node-sdk");
    vi.spyOn(paddle.subscriptions, "cancel").mockRejectedValue(new ApiError({ type: "request_error", code: "x", detail: "Nope", documentation_url: "" } as never, null, 400));
    expect((await user.post("/api/billing/cancel")).status).toBe(502);
  });

  it("opens the customer portal only for someone with a billing account", async () => {
    const { portal } = stub();
    expect((await (await signIn()).post("/api/billing/portal")).status).toBe(404);
    const user = await subscribe();
    expect((await user.post("/api/billing/portal")).body).toEqual({
      url: "https://portal.test/overview",
      updatePaymentMethodUrl: "https://portal.test/payment",
    });
    expect(portal).toHaveBeenCalledWith(`ctm_${user.user.id}`, [subId(user)]);
  });
});

describe("teams", () => {
  const tokenFor = () => new URL(mail.mock.calls.at(-1)![2]).searchParams.get("token")!;
  const invite = (owner: User_, email: string) => owner.post("/api/team/invites", { email });

  async function join(owner: User_) {
    const member = await signIn();
    await invite(owner, member.user.email);
    expect((await member.post("/api/team/accept", { token: tokenFor() })).status).toBe(200);
    return member;
  }

  it("gives members the plan while the owner pays, and takes it back after", async () => {
    const owner = await subscribe("pri_team_month");
    const member = await join(owner);
    expect(await billing(member)).toMatchObject({ plan: { id: "team" }, viaTeam: true, subscription: null });
    // Joining does not write the plan; only the webhook does.
    expect((await reload(member)).plan).toBe("free");

    await end(owner, { price: "pri_team_month" });
    expect((await billing(member)).plan.id).toBe("free");
    expect((await Team.findOne())!.members).toHaveLength(1);
  });

  it("enforces seats, counting pending invitations, even in parallel", async () => {
    const owner = await subscribe("pri_team_month");
    const results = await Promise.all(Array.from({ length: 7 }, (_, i) => invite(owner, `m${i}@x.test`)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(4);
    expect(results.find((r) => r.status !== 201)!.body.code).toBe("plan_limit");
    expect((await owner.get("/api/team")).body.team).toMatchObject({ seats: 5, usedSeats: 5 });
  });

  it("only lets the invited address accept, once", async () => {
    const owner = await subscribe("pri_team_month");
    const invited = await signIn();
    const other = await signIn();
    await invite(owner, invited.user.email);
    const token = tokenFor();
    expect((await other.post("/api/team/accept", { token })).status).toBe(400);
    expect((await invited.post("/api/team/accept", { token })).status).toBe(200);
    expect((await invited.post("/api/team/accept", { token })).status).toBe(400);
  });

  it("lets the owner remove members and members leave, but nobody else", async () => {
    const owner = await subscribe("pri_team_month");
    const a = await join(owner);
    const b = await join(owner);
    expect((await a.delete(`/api/team/members/${b.user.id}`)).status).toBe(404);
    expect((await (await signIn()).delete(`/api/team/members/${a.user.id}`)).status).toBe(404);
    expect((await a.delete(`/api/team/members/${a.user.id}`)).status).toBe(204);
    expect((await owner.delete(`/api/team/members/${b.user.id}`)).status).toBe(204);
    expect((await billing(b)).plan.id).toBe("free");
    expect((await owner.get("/api/team")).body.team.usedSeats).toBe(1);
  });

  it("needs the Team plan to invite", async () => {
    const pro = await subscribe();
    expect((await invite(pro, "x@x.test")).body.code).toBe("plan_limit");
  });
});

describe("admin", () => {
  it("lists users with plan and status, for admins only", async () => {
    const user = await subscribe();
    expect((await request(app).get("/api/admin/users")).status).toBe(401);
    expect((await user.get("/api/admin/users")).status).toBe(403);

    const admin = await signIn();
    await User.updateOne({ _id: admin.user._id }, { role: "admin" });
    const res = await admin.get("/api/admin/users");
    expect(res.body.total).toBe(2);
    expect(res.body.items.find((u: { id: string }) => u.id === user.user.id)).toMatchObject({ plan: "pro", status: "active" });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|providerCustomerId|ctm_/);
    expect((await admin.patch(`/api/admin/users/${user.user.id}`, { plan: "free" })).status).toBe(404);
  });
});


describe("migration from Stripe fields", () => {
  it("renames the fields, marks old rows as Stripe, and is safe to run twice", async () => {
    const { migrateBilling } = await import("../src/services/migrate");
    const user = await signIn();
    await Subscription.collection.insertOne({
      userId: user.user._id,
      stripeCustomerId: "cus_old",
      stripeSubscriptionId: "sub_old",
      plan: "pro",
      status: "active",
      cancelAtPeriodEnd: false,
    });
    await Payment.collection.insertOne({ userId: user.user._id, stripeInvoiceId: "in_old", amount: 600, currency: "usd", paidAt: new Date() });

    await migrateBilling();
    await migrateBilling();

    const row = (await Subscription.collection.findOne({ userId: user.user._id }))!;
    expect(row).toMatchObject({ provider: "stripe", providerCustomerId: "cus_old", providerSubscriptionId: "sub_old", plan: "pro", priceId: null });
    expect(row).not.toHaveProperty("stripeCustomerId");
    expect(row).not.toHaveProperty("stripeSubscriptionId");
    expect(await Payment.collection.findOne({ transactionId: "in_old" })).toMatchObject({ provider: "stripe", tax: 0, status: "completed", amount: 600 });
    expect(await Payment.collection.findOne({ stripeInvoiceId: { $exists: true } })).toBeNull();
  });
});
