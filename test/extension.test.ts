import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { PLANS } from "../src/config/plans";
import { resetRateLimits } from "../src/middleware/rateLimit";
import { ExtensionToken } from "../src/models/ExtensionToken";
import { Link } from "../src/models/Link";
import { User } from "../src/models/User";
import { startMetadataBackfill } from "../src/services/metadataBackfill";
import { fetchMetadata } from "../src/services/metadata";
import { hashToken } from "../src/utils/tokens";
import { clearDb, signIn, startDb, stopDb } from "./helpers";

vi.mock("../src/services/metadata", async (original) => ({
  ...(await original<typeof import("../src/services/metadata")>()),
  fetchMetadata: vi.fn(async () => ({
    title: "Fetched title",
    description: "Fetched description",
    faviconUrl: "",
    previewImage: "",
  })),
}));

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  resetRateLimits();
  vi.mocked(fetchMetadata).mockClear();
});

const ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

async function connect(plan: "free" | "pro" = "free") {
  const web = await signIn(plan);
  await User.updateOne({ _id: web.user._id }, { emailVerified: true });
  const res = await web.post("/api/extension/token", { name: "Chrome on Windows" });
  expect(res.status).toBe(201);
  const token = res.body.token as string;
  const call = (method: "get" | "post" | "delete", path: string) =>
    request(app)[method](`/api/extension${path}`).set("Authorization", `Bearer ${token}`);
  return { web, token, call, save: (body: object) => call("post", "/save").send(body) };
}

describe("issuing tokens", () => {
  it("returns a random token once and stores only its hash", async () => {
    const { token } = await connect();
    expect(token).toMatch(/^lpx_[\w-]{43}$/);
    const stored = await ExtensionToken.findOne().lean();
    expect(stored!.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored!.name).toBe("Chrome on Windows");
  });

  it("needs a session, a verified email and the web app's origin", async () => {
    expect((await request(app).post("/api/extension/token").send({ name: "x" })).status).toBe(401);
    const web = await signIn();
    expect((await web.post("/api/extension/token", { name: "x" })).body.code).toBe("email_unverified");
    await User.updateOne({ _id: web.user._id }, { emailVerified: true });
    const foreign = await web.post("/api/extension/token", { name: "x" }).set("Origin", "https://evil.example");
    expect(foreign.status).toBe(403);
    expect((await web.post("/api/extension/token", {})).status).toBe(400);
  });

  it("limits how often tokens can be created", async () => {
    const { web } = await connect();
    for (let i = 0; i < 9; i++) await web.post("/api/extension/token", { name: "again" });
    expect((await web.post("/api/extension/token", { name: "again" })).status).toBe(429);
  });
});

describe("saving", () => {
  it("saves with the given fields, marks the source and fetches the preview afterwards", async () => {
    const { save } = await connect("pro");
    const res = await save({
      url: "example.com/a?utm_source=x",
      title: "My title",
      note: "a note",
      tags: ["React ", "react"],
      readLater: false,
    });
    expect(res.status).toBe(201);
    expect(res.body.alreadySaved).toBe(false);
    expect(res.body.link).toMatchObject({ title: "My title", notes: "a note", tags: ["react"] });
    await startMetadataBackfill();
    const link = await Link.findOne();
    expect(link!.source).toBe("extension");
    expect(link!.normalizedUrl).toBe("https://example.com/a");
    expect(link!.title).toBe("My title");
    expect(link!.description).toBe("Fetched description");
  });

  it("uses the page's own title when none is sent", async () => {
    const { save } = await connect();
    await save({ url: "https://example.com/untitled" });
    await startMetadataBackfill();
    expect((await Link.findOne())!.title).toBe("Fetched title");
  });

  it("returns the existing link instead of failing", async () => {
    const { save } = await connect();
    const first = await save({ url: "https://example.com/a", title: "First" });
    const again = await save({ url: "https://example.com/a/#top", title: "Second" });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ alreadySaved: true, link: { id: first.body.link.id, title: "First" } });
    expect(await Link.countDocuments()).toBe(1);
  });

  it("enforces the plan cap but still reports links already saved", async () => {
    const { web, save } = await connect();
    const unsorted = (await web.get("/api/collections")).body.items[0].id;
    await Link.insertMany(
      Array.from({ length: PLANS.free.linkCap }, (_, i) => ({
        userId: web.user._id,
        collectionId: unsorted,
        url: `https://example.com/${i}`,
        normalizedUrl: `https://example.com/${i}`,
        title: "x",
      })),
    );
    const full = await save({ url: "https://example.com/new" });
    expect(full.status).toBe(403);
    expect(full.body.code).toBe("plan_limit");
    expect((await save({ url: "https://example.com/1" })).body.alreadySaved).toBe(true);
  });

  it("keeps read later for paid plans", async () => {
    const free = await connect();
    expect((await free.save({ url: "https://example.com/r", readLater: true })).body.code).toBe("plan_limit");
    const pro = await connect("pro");
    expect((await pro.save({ url: "https://example.com/r", readLater: true })).body.link.readLater).toBe(true);
  });

  it("validates input", async () => {
    const { save } = await connect();
    expect((await save({ url: "javascript:alert(1)" })).status).toBe(400);
    expect((await save({ url: "https://example.com", collectionId: "nope" })).status).toBe(400);
  });

  it("allows 60 saves a minute for each token", async () => {
    const a = await connect();
    const b = await connect();
    for (let i = 0; i < 60; i++) await a.save({ url: "https://example.com/same" });
    const limited = await a.save({ url: "https://example.com/same" });
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();
    expect((await b.save({ url: "https://example.com/same" })).status).toBe(201);
  });
});

describe("token checks", () => {
  it("stops working once revoked, from the web app or the extension", async () => {
    const { web, call } = await connect();
    const list = (await web.get("/api/account/extensions")).body.items;
    expect(list).toHaveLength(1);
    expect(list[0]).not.toHaveProperty("tokenHash");
    expect((await web.delete(`/api/account/extensions/${list[0].id}`)).status).toBe(204);
    expect((await call("get", "/me")).status).toBe(401);
    expect((await web.get("/api/account/extensions")).body.items).toHaveLength(0);

    const other = await connect();
    expect((await other.call("delete", "/token")).status).toBe(204);
    expect((await other.call("get", "/me")).status).toBe(401);
  });

  it("expires after 180 days without use, and use pushes that back", async () => {
    const { call } = await connect();
    const soon = new Date(Date.now() + 1000);
    await ExtensionToken.updateOne({}, { expiresAt: soon });
    expect((await call("get", "/me")).status).toBe(200);
    const used = await ExtensionToken.findOne();
    expect(used!.lastUsedAt).toBeInstanceOf(Date);
    expect(used!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 179 * 86_400_000);
    await ExtensionToken.updateOne({}, { expiresAt: new Date(Date.now() - 1000) });
    expect((await call("get", "/me")).status).toBe(401);
  });

  it("rejects unverified and disabled users", async () => {
    const { web, call } = await connect();
    await User.updateOne({ _id: web.user._id }, { emailVerified: false });
    expect((await call("get", "/me")).body.code).toBe("email_unverified");
    await User.updateOne({ _id: web.user._id }, { emailVerified: true, disabled: true });
    expect((await call("get", "/me")).body.code).toBe("account_disabled");
    expect((await web.get("/api/links")).status).toBe(401);
  });

  it("is not accepted by cookie routes, and cookies are not accepted here", async () => {
    const { web, token } = await connect();
    for (const path of ["/api/links", "/api/collections", "/api/tags", "/api/account/extensions", "/api/auth/me", "/api/export"]) {
      expect((await request(app).get(path).set("Authorization", `Bearer ${token}`)).status, path).toBe(401);
      expect((await request(app).get(path).set("Cookie", `lp_token=${token}`)).status, path).toBe(401);
    }
    const create = await request(app).post("/api/extension/token").set("Authorization", `Bearer ${token}`).send({ name: "x" });
    expect(create.status).toBe(401);
    expect((await web.get("/api/extension/me")).status).toBe(401);
  });

  it("only reaches the token owner's data", async () => {
    const alice = await connect("pro");
    const bob = await connect("pro");
    const bobs = (await bob.web.post("/api/collections", { name: "Bob's" })).body.collection.id;
    await bob.save({ url: "https://example.com/secret", tags: ["bob-only"] });

    expect((await alice.call("get", "/tags")).body.items).toEqual([]);
    const collections = (await alice.call("get", "/collections")).body.items;
    expect(collections.map((c: { name: string }) => c.name)).not.toContain("Bob's");
    expect((await alice.save({ url: "https://example.com/x", collectionId: bobs })).status).toBe(404);
    // The same address saved by someone else is new to this user.
    expect((await alice.save({ url: "https://example.com/secret" })).body.alreadySaved).toBe(false);
    expect((await alice.call("get", "/me")).body.usage.links).toBe(1);
    const bobsToken = (await bob.web.get("/api/account/extensions")).body.items[0].id;
    expect((await alice.web.delete(`/api/account/extensions/${bobsToken}`)).status).toBe(404);
  });

  it("answers CORS only for listed extension origins, without credentials", async () => {
    const preflight = (origin: string) => request(app).options("/api/extension/save").set("Origin", origin);
    const ok = await preflight(ORIGIN);
    expect(ok.headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(ok.headers["access-control-allow-credentials"]).toBeUndefined();
    expect((await preflight("http://localhost:3000")).headers["access-control-allow-origin"]).toBeUndefined();
    expect((await preflight("chrome-extension://zzzz")).headers["access-control-allow-origin"]).toBeUndefined();
  });
});
