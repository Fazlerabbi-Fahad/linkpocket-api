import { detectPlatform, fillTemplate, parseVariables } from "@linkpocket/shared";
import { Types } from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PLANS } from "../src/config/plans";
import { Article } from "../src/models/Article";
import { Collection } from "../src/models/Collection";
import { Link } from "../src/models/Link";
import { Prompt } from "../src/models/Prompt";
import { importQueue } from "../src/services/import/job";
import { fetchMetadata } from "../src/services/metadata";
import { startMetadataBackfill } from "../src/services/metadataBackfill";
import { migrate } from "../src/services/migrate";
import { clearDb, signIn, startDb, stopDb } from "./helpers";

vi.mock("../src/services/metadata", async (original) => ({
  ...(await original<typeof import("../src/services/metadata")>()),
  fetchMetadata: vi.fn(async () => ({ title: "Fetched", description: "", faviconUrl: "", previewImage: "" })),
}));

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  await Article.deleteMany();
  vi.mocked(fetchMetadata).mockClear();
});

type User = Awaited<ReturnType<typeof signIn>>;
const CHAT = "https://chatgpt.com/c/abc";

const conversation = (u: User, extra: object = {}) =>
  u.post("/api/links", { kind: "ai_conversation", url: CHAT, title: "Planning chat", ...extra });
const output = (u: User, extra: object = {}) =>
  u.post("/api/links", { kind: "ai_output", url: CHAT, title: "Draft", ai: { content: "text" }, ...extra });
const project = async (u: User, name = "Launch") =>
  (await u.post("/api/collections", { name, type: "project" })).body.collection.id as string;

describe("shared helpers", () => {
  it("detects the platform from the hostname only", () => {
    expect(detectPlatform("https://chatgpt.com/c/1")).toBe("chatgpt");
    expect(detectPlatform("https://chat.openai.com/c/1")).toBe("chatgpt");
    expect(detectPlatform("claude.ai/chat/1")).toBe("claude");
    expect(detectPlatform("https://gemini.google.com/app")).toBe("gemini");
    expect(detectPlatform("https://WWW.Perplexity.ai/search/x")).toBe("perplexity");
    for (const url of ["https://google.com", "https://claude.ai.evil.example", "https://evil.example/claude.ai", "constructor", "", "::"]) {
      expect(detectPlatform(url), url).toBe("other");
    }
  });

  it("parses and fills variables in one pass", () => {
    const body = "Write to {{name}} about {{ topic }}. Bye {{name}} {{}}";
    expect(parseVariables(body)).toEqual(["name", "topic"]);
    expect(fillTemplate(body, { name: "{{topic}}", topic: "$& cats" })).toBe("Write to {{topic}} about $& cats. Bye {{topic}} {{}}");
  });
});

describe("AI items", () => {
  it("saves a conversation without fetching anything", async () => {
    const u = await signIn("pro");
    const res = await conversation(u, { ai: { purpose: "planning", summary: "Roadmap" } });
    expect(res.status).toBe(201);
    expect(res.body.link).toMatchObject({
      kind: "ai_conversation",
      ai: { platform: "chatgpt", purpose: "planning", workStatus: "open", summary: "Roadmap" },
    });
    expect(fetchMetadata).not.toHaveBeenCalled();
    expect((await conversation(u)).status).toBe(409);
  });

  it("never reads AI pages for later, even when saved as plain links", async () => {
    const u = await signIn("pro");
    const chat = (await conversation(u)).body.link.id;
    const plain = (await u.post("/api/links", { url: "https://claude.ai/share/x" })).body.link.id;
    for (const id of [chat, plain]) {
      expect((await u.post(`/api/links/${id}/extract`)).status).toBe(400);
      expect((await u.put(`/api/links/${id}/read-later`)).status).toBe(400);
    }
    expect((await conversation(u, { url: "https://claude.ai/chat/2", readLater: true })).status).toBe(400);
    await startMetadataBackfill();
    expect(fetchMetadata).not.toHaveBeenCalled();
    expect(await Article.countDocuments()).toBe(0);
  });

  it("allows many outputs per conversation but one saved entry per address", async () => {
    const u = await signIn();
    const chat = (await conversation(u)).body.link.id;
    const first = await output(u, { url: undefined, ai: { content: "one", sourceConversationId: chat } });
    expect(first.status).toBe(201);
    expect(first.body.link).toMatchObject({ url: CHAT, ai: { platform: "chatgpt", sourceConversationId: chat } });
    expect((await output(u)).status).toBe(201);
    expect((await u.post("/api/links", { url: CHAT })).status).toBe(409);

    await u.delete(`/api/links/${chat}`);
    expect((await u.get(`/api/links/${first.body.link.id}`)).body.link.ai.sourceConversationId).toBeNull();
  });

  it("enforces the unique index only for links and conversations", async () => {
    const userId = new Types.ObjectId();
    const doc = { userId, collectionId: new Types.ObjectId(), url: CHAT, normalizedUrl: CHAT, title: "x" };
    await Link.create({ ...doc, kind: "ai_output" });
    await Link.create({ ...doc, kind: "ai_output" });
    await Link.create({ ...doc, kind: "ai_conversation" });
    await expect(Link.create({ ...doc, kind: "link" })).rejects.toMatchObject({ code: 11000 });
  });

  it("validates kinds, sizes and ownership of the source", async () => {
    const u = await signIn();
    const other = await signIn();
    const theirs = (await conversation(other)).body.link.id;
    expect((await output(u, { ai: { sourceConversationId: theirs } })).status).toBe(404);
    expect((await output(u, { ai: { content: "é".repeat(10_241) } })).status).toBe(400);
    expect((await output(u, { ai: { content: "a".repeat(20_480) } })).status).toBe(201);
    expect((await conversation(u, { ai: { content: "no" } })).status).toBe(400);
    expect((await u.post("/api/links", { url: "https://example.com", ai: { purpose: "coding" } })).status).toBe(400);
    expect((await conversation(u, { ai: { summary: "x".repeat(1001) } })).status).toBe(400);
  });

  it("edits AI details, filters by kind and searches summaries and content", async () => {
    const u = await signIn("pro");
    const chat = (await conversation(u, { ai: { summary: "quarterly zebra roadmap" } })).body.link.id;
    await output(u, { ai: { content: "a giraffe poem" } });
    const edited = await u.patch(`/api/links/${chat}`, { ai: { workStatus: "follow_up" } });
    expect(edited.body.link.ai).toMatchObject({ workStatus: "follow_up", summary: "quarterly zebra roadmap" });
    expect((await u.get("/api/links?kind=ai_output")).body.total).toBe(1);
    expect((await u.get("/api/links/search?q=zebra")).body.items[0].id).toBe(chat);
    expect((await u.get("/api/links/search?q=giraffe")).body.total).toBe(1);
  });

  it("counts AI items toward the link cap", async () => {
    const u = await signIn();
    const unsorted = (await u.get("/api/collections")).body.items[0].id;
    await Link.insertMany(
      Array.from({ length: PLANS.free.linkCap - 1 }, (_, i) => ({
        userId: u.user._id, collectionId: unsorted, url: `https://e.com/${i}`, normalizedUrl: `https://e.com/${i}`, title: "x",
      })),
    );
    expect((await conversation(u)).status).toBe(201);
    expect((await output(u)).body.code).toBe("plan_limit");
  });
});

describe("migration", () => {
  it("marks old links and replaces the old indexes, keeping the data", async () => {
    const links = Link.collection;
    await links.dropIndexes();
    await links.createIndex({ userId: 1, normalizedUrl: 1 }, { unique: true });
    await links.createIndex({ userId: 1, title: "text" }, { name: "link_text" });
    const userId = new Types.ObjectId();
    await links.insertOne({ userId, normalizedUrl: CHAT, url: CHAT, title: "old" });
    await Collection.collection.insertOne({ userId, name: "Old" });

    await migrate();
    await migrate();

    expect((await links.findOne({ userId }))!.kind).toBe("link");
    expect((await Collection.collection.findOne({ userId }))!.type).toBe("folder");
    const names = (await links.indexes()).map((i) => i.name);
    expect(names).toContain("link_saved_url");
    expect(names).toContain("link_search");
    expect(names).not.toContain("link_text");
    await Link.create({ userId, collectionId: new Types.ObjectId(), url: CHAT, normalizedUrl: CHAT, title: "o", kind: "ai_output" });
  });
});

describe("prompts", () => {
  const body = "Summarise {{topic}} for {{audience}}";

  it("creates, parses variables, updates, filters and records uses", async () => {
    const u = await signIn();
    const res = await u.post("/api/prompts", { title: "Summary", body, tags: ["Writing"], platformHint: "claude" });
    expect(res.status).toBe(201);
    const { id, updatedAt } = res.body.prompt;
    expect(res.body.prompt).toMatchObject({ variables: ["topic", "audience"], tags: ["writing"], useCount: 0 });
    await u.post("/api/prompts", { title: "Other", body: "walrus" });

    expect((await u.get("/api/prompts?q=walrus")).body.items.map((p: { title: string }) => p.title)).toEqual(["Other"]);
    expect((await u.get("/api/prompts?tags=writing&platform=claude")).body.total).toBe(1);
    expect((await u.get("/api/prompts/tags")).body.items).toEqual([{ name: "writing", count: 1 }]);

    const used = (await u.post(`/api/prompts/${id}/use`)).body.prompt;
    expect(used.useCount).toBe(1);
    expect(used.lastUsedAt).not.toBeNull();
    expect(used.updatedAt).toBe(updatedAt);
    expect((await u.patch(`/api/prompts/${id}`, { body: "{{x}}" })).body.prompt.variables).toEqual(["x"]);
    expect((await u.delete(`/api/prompts/${id}`)).status).toBe(204);
  });

  it("limits size, projects and the number per plan", async () => {
    const u = await signIn();
    const folder = (await u.post("/api/collections", { name: "Folder" })).body.collection.id;
    expect((await u.post("/api/prompts", { title: "t", body: "a".repeat(20_481) })).status).toBe(400);
    expect((await u.post("/api/prompts", { title: "t", body, collectionId: folder })).status).toBe(404);
    await Prompt.insertMany(Array.from({ length: PLANS.free.promptCap }, () => ({ userId: u.user._id, title: "t", body: "b" })));
    expect((await u.post("/api/prompts", { title: "t", body })).body.code).toBe("plan_limit");
  });
});

describe("timelines", () => {
  it("merges everything newest first and pages with a cursor", async () => {
    const u = await signIn();
    const id = await project(u);
    await conversation(u, { collectionId: id });
    await u.post("/api/prompts", { title: "P", body: "b", collectionId: id, platformHint: "claude" });
    await u.post("/api/links", { url: "https://example.com/a", collectionId: id });
    await output(u, { collectionId: id });
    await u.post("/api/links", { url: "https://example.com/elsewhere" });

    const kinds: string[] = [];
    let cursor = "";
    for (let i = 0; i < 5; i++) {
      const res = await u.get(`/api/projects/${id}/timeline?limit=3${cursor && `&cursor=${cursor}`}`);
      kinds.push(...res.body.items.map((e: { kind: string }) => e.kind));
      cursor = res.body.nextCursor ?? "";
      if (!cursor) break;
    }
    expect(kinds).toEqual(["ai_output", "link", "prompt", "ai_conversation"]);
    expect((await u.get("/api/ai/timeline")).body.items).toHaveLength(5);
  });

  it("does not skip entries made at the same instant", async () => {
    const u = await signIn();
    const createdAt = new Date("2026-03-01T10:00:00Z");
    await Prompt.insertMany(Array.from({ length: 5 }, () => ({ userId: u.user._id, title: "t", body: "b", createdAt })), { timestamps: false });
    const seen = new Set<string>();
    let cursor = "";
    do {
      const res = await u.get(`/api/ai/timeline?limit=2${cursor && `&cursor=${cursor}`}`);
      for (const e of res.body.items) seen.add(e.prompt.id);
      cursor = res.body.nextCursor ?? "";
    } while (cursor);
    expect(seen.size).toBe(5);
  });

  it("filters by kind, platform and date", async () => {
    const u = await signIn();
    await conversation(u);
    await u.post("/api/prompts", { title: "P", body: "b", platformHint: "claude" });
    await u.post("/api/links", { url: "https://example.com/a" });
    const count = async (query: string) => (await u.get(`/api/ai/timeline?${query}`)).body.items.length;
    expect(await count("kind=prompt")).toBe(1);
    expect(await count("kind=link")).toBe(1);
    expect(await count("platform=chatgpt")).toBe(1);
    expect(await count("platform=claude")).toBe(1);
    expect(await count("to=2000-01-01T00:00:00Z")).toBe(0);
    expect(await count("from=2000-01-01T00:00:00%2B06:00")).toBe(3);
    expect((await u.get("/api/ai/timeline?cursor=nope")).status).toBe(400);
  });
});

describe("privacy between users", () => {
  it("hides prompts, projects and timelines", async () => {
    const a = await signIn();
    const b = await signIn();
    const id = await project(a);
    await conversation(a, { collectionId: id });
    const prompt = (await a.post("/api/prompts", { title: "secret", body: "secret", tags: ["mine"], collectionId: id })).body.prompt.id;

    expect((await b.get("/api/prompts")).body.total).toBe(0);
    expect((await b.get("/api/prompts?q=secret")).body.total).toBe(0);
    expect((await b.get(`/api/prompts?projectId=${id}`)).body.total).toBe(0);
    expect((await b.get("/api/prompts/tags")).body.items).toEqual([]);
    for (const res of [
      await b.get(`/api/prompts/${prompt}`),
      await b.patch(`/api/prompts/${prompt}`, { title: "taken" }),
      await b.delete(`/api/prompts/${prompt}`),
      await b.post(`/api/prompts/${prompt}/use`),
      await b.get(`/api/projects/${id}/timeline`),
      await b.post("/api/prompts", { title: "t", body: "b", collectionId: id }),
    ]) {
      expect(res.status).toBe(404);
    }
    expect((await b.get("/api/ai/timeline")).body.items).toEqual([]);
  });
});

describe("projects", () => {
  it("is a collection type, and releases prompts when it stops being one", async () => {
    const u = await signIn();
    const id = await project(u);
    await u.post("/api/prompts", { title: "t", body: "b", collectionId: id });
    expect((await u.patch(`/api/collections/${id}`, { projectStatus: "paused" })).body.collection).toMatchObject({ type: "project", projectStatus: "paused" });
    await u.patch(`/api/collections/${id}`, { type: "folder" });
    expect((await Prompt.findOne())!.collectionId).toBeNull();
    expect((await u.get(`/api/projects/${id}/timeline`)).status).toBe(404);
  });
});

describe("the aiWorkspace flag", () => {
  afterEach(() => {
    PLANS.free.features.aiWorkspace = true;
  });

  it("is on for every plan, and switching it off blocks the AI features only", async () => {
    expect(Object.values(PLANS).every((p) => p.features.aiWorkspace)).toBe(true);
    const u = await signIn();
    const id = await project(u);
    const chat = (await conversation(u)).body.link.id;
    PLANS.free.features.aiWorkspace = false;
    for (const res of [
      await u.get("/api/prompts"),
      await u.post("/api/prompts", { title: "t", body: "b" }),
      await u.get("/api/ai/timeline"),
      await u.get(`/api/projects/${id}/timeline`),
      await output(u),
      await u.post("/api/collections", { name: "New", type: "project" }),
      await u.patch(`/api/links/${chat}`, { ai: { workStatus: "done" } }),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("plan_limit");
    }
    // Ordinary links keep working, and what was saved stays readable.
    expect((await u.post("/api/links", { url: "https://example.com" })).status).toBe(201);
    expect((await u.get(`/api/links/${chat}`)).status).toBe(200);
  });
});

describe("export and import", () => {
  it("restores AI items, projects and prompts from JSON, once", async () => {
    const a = await signIn("pro");
    const id = await project(a);
    await a.patch(`/api/collections/${id}`, { description: "Ship it", projectStatus: "paused" });
    const chat = (await conversation(a, { collectionId: id, ai: { summary: "sum" } })).body.link.id;
    await output(a, { ai: { content: "one", sourceConversationId: chat } });
    await output(a, { ai: { content: "two", sourceConversationId: chat } });
    await a.post("/api/prompts", { title: "P", body: "{{x}}", collectionId: id });

    const file = (await a.get("/api/export?format=json")).text;
    expect((await a.get("/api/export?format=csv")).text.trim().split("\r\n")).toHaveLength(2);

    const b = await signIn("pro");
    const upload = async () => {
      const res = await b.post("/api/import").attach("file", Buffer.from(file), "backup.json");
      expect(res.status).toBe(202);
      await importQueue.onIdle();
      return (await b.get(`/api/import/${res.body.job.id}`)).body.job;
    };
    const job = await upload();
    expect(job.status).toBe("done");
    expect(job.totals).toMatchObject({ imported: 3, prompts: 1 });
    expect((await upload()).totals).toMatchObject({ imported: 0, prompts: 0, duplicates: 3 });

    const items = (await b.get("/api/links?limit=10")).body.items;
    const restored = items.find((l: { kind: string }) => l.kind === "ai_conversation");
    expect(restored.ai.summary).toBe("sum");
    for (const o of items.filter((l: { kind: string }) => l.kind === "ai_output")) {
      expect(o.ai.sourceConversationId).toBe(restored.id);
    }
    const restoredProject = await Collection.findOne({ userId: b.user._id, type: "project" });
    expect(restoredProject).toMatchObject({ name: "Launch", description: "Ship it", projectStatus: "paused" });
    expect(await Prompt.findOne({ userId: b.user._id })).toMatchObject({ variables: ["x"], collectionId: restoredProject!._id });
  });
});
