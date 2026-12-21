import { capText, cleanTitle, isNewChat } from "@linkpocket/shared";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { PLANS } from "../src/config/plans";
import { resetRateLimits } from "../src/middleware/rateLimit";
import { Link } from "../src/models/Link";
import { Prompt } from "../src/models/Prompt";
import { User } from "../src/models/User";
import { fetchMetadata } from "../src/services/metadata";
import { startMetadataBackfill } from "../src/services/metadataBackfill";
import { clearDb, signIn, startDb, stopDb } from "./helpers";

vi.mock("../src/services/metadata", async (original) => ({
  ...(await original<typeof import("../src/services/metadata")>()),
  fetchMetadata: vi.fn(async () => ({ title: "Fetched", description: "", faviconUrl: "", previewImage: "" })),
}));

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  resetRateLimits();
  vi.mocked(fetchMetadata).mockClear();
});

async function connect() {
  const web = await signIn();
  await User.updateOne({ _id: web.user._id }, { emailVerified: true });
  const token = (await web.post("/api/extension/token", { name: "Test" })).body.token as string;
  const call = (method: "get" | "post", path: string) =>
    request(app)[method](`/api/extension${path}`).set("Authorization", `Bearer ${token}`);
  return { web, call, save: (body: object) => call("post", "/save").send(body) };
}

const URL_ = "https://claude.ai/chat/abc";

describe("title cleanup", () => {
  it.each([
    ["chatgpt", "Trip plan - ChatGPT", "Trip plan"],
    ["chatgpt", "Trip plan | ChatGPT", "Trip plan"],
    ["chatgpt", "ChatGPT - Trip plan", "Trip plan"],
    ["chatgpt", "ChatGPT", ""],
    ["claude", "Fix the parser - Claude", "Fix the parser"],
    ["claude", "(2) Fix the parser | Claude", "Fix the parser"],
    ["claude", "Claude", ""],
    ["gemini", "Recipe ideas - Google Gemini", "Recipe ideas"],
    ["gemini", "Recipe ideas | Gemini", "Recipe ideas"],
    ["gemini", "Google Gemini", ""],
    ["perplexity", "Solar panels - Perplexity", "Solar panels"],
    ["perplexity", "Solar panels | Perplexity AI", "Solar panels"],
    ["perplexity", "Perplexity", ""],
  ] as const)("%s: %s", (platform, title, expected) => {
    expect(cleanTitle(title, platform)).toBe(expected);
  });

  it("leaves names that are part of the title alone", () => {
    expect(cleanTitle("Claude vs ChatGPT", "claude")).toBe("Claude vs ChatGPT");
    expect(cleanTitle("Ask about Claude - Claude", "claude")).toBe("Ask about Claude");
    expect(cleanTitle("Well-being - ChatGPT", "other")).toBe("Well-being - ChatGPT");
  });

  it("knows a chat without a link yet", () => {
    for (const url of [
      "https://chatgpt.com/",
      "https://chatgpt.com/?temporary-chat=true",
      "https://chat.openai.com",
      "https://chatgpt.com/g/g-abc",
      "https://claude.ai/new",
      "https://claude.ai/project/123",
      "https://gemini.google.com/app",
      "https://gemini.google.com/u/1/app",
      "https://www.perplexity.ai/",
    ]) {
      expect(isNewChat(url), url).toBe(true);
    }
    for (const url of [
      "https://chatgpt.com/c/1",
      "https://claude.ai/chat/1",
      "https://claude.ai/share/1",
      "https://gemini.google.com/app/1a2b",
      "https://www.perplexity.ai/search/solar-abc",
      "https://example.com/",
    ]) {
      expect(isNewChat(url), url).toBe(false);
    }
  });

  it("caps selected text without splitting a character", () => {
    expect(capText("short")).toEqual({ text: "short", cut: false });
    const capped = capText("é".repeat(11_000));
    expect(capped.cut).toBe(true);
    expect(capped.text).toBe("é".repeat(10_240));
    expect(capText("ab😀", 5)).toEqual({ text: "ab", cut: true });
  });
});

describe("saving AI items from the extension", () => {
  it("saves a conversation with its details and fetches nothing", async () => {
    const { web, save } = await connect();
    const project = (await web.post("/api/collections", { name: "P", type: "project" })).body.collection.id;
    const res = await save({
      kind: "ai_conversation",
      url: URL_,
      title: "Parser",
      collectionId: project,
      tags: ["code"],
      ai: { purpose: "coding", workStatus: "follow_up", summary: "Fix it" },
    });
    expect(res.status).toBe(201);
    expect(res.body.link).toMatchObject({
      kind: "ai_conversation",
      collectionId: project,
      ai: { platform: "claude", purpose: "coding", workStatus: "follow_up", summary: "Fix it" },
    });
    await startMetadataBackfill();
    expect(fetchMetadata).not.toHaveBeenCalled();
    expect((await save({ kind: "ai_conversation", url: URL_ })).body.alreadySaved).toBe(true);
  });

  it("links an output to the saved conversation at that address, only your own", async () => {
    const a = await connect();
    const b = await connect();
    await b.save({ kind: "ai_conversation", url: URL_ });
    const loose = await a.save({ kind: "ai_output", url: URL_, ai: { content: "one" } });
    expect(loose.body.link.ai.sourceConversationId).toBeNull();
    const chat = (await a.save({ kind: "ai_conversation", url: URL_ })).body.link.id;
    const linked = await a.save({ kind: "ai_output", url: `${URL_}#part`, ai: { content: "two" } });
    expect(linked.status).toBe(201);
    expect(linked.body.link.ai.sourceConversationId).toBe(chat);
  });

  it("applies the same limits as the web app", async () => {
    const { save } = await connect();
    expect((await save({ kind: "ai_output", url: URL_, ai: { content: "a".repeat(20_481) } })).status).toBe(400);
    expect((await save({ kind: "ai_conversation", url: URL_, ai: { purpose: "cooking" } })).status).toBe(400);
    expect((await save({ url: "https://example.com", ai: { summary: "x" } })).status).toBe(400);
    expect((await save({ kind: "ai_output", url: URL_, ai: { sourceConversationId: "0".repeat(24) } })).status).toBe(404);
  });
});

describe("projects and prompts in the popup", () => {
  it("lists only your projects, and searches and uses only your prompts", async () => {
    const a = await connect();
    const b = await connect();
    await a.web.post("/api/collections", { name: "Folder" });
    await a.web.post("/api/collections", { name: "Mine", type: "project" });
    await b.web.post("/api/collections", { name: "Theirs", type: "project" });
    expect((await a.call("get", "/projects")).body.items.map((p: { name: string }) => p.name)).toEqual(["Mine"]);

    const id = (await a.web.post("/api/prompts", { title: "Walrus facts", body: "About {{topic}}" })).body.prompt.id;
    await a.web.post("/api/prompts", { title: "Other", body: "text" });
    const theirs = (await b.web.post("/api/prompts", { title: "Walrus secrets", body: "no" })).body.prompt.id;
    const found = (await a.call("get", "/prompts?q=walrus")).body.items;
    expect(found).toEqual([{ id, title: "Walrus facts", body: "About {{topic}}", variables: ["topic"] }]);
    expect((await a.call("get", "/prompts")).body.items).toHaveLength(2);

    expect((await a.call("post", `/prompts/${id}/use`)).status).toBe(204);
    expect((await Prompt.findById(id))!.useCount).toBe(1);
    expect((await a.call("post", `/prompts/${theirs}/use`)).status).toBe(404);
  });

  describe("guards", () => {
    afterEach(() => {
      PLANS.free.features.aiWorkspace = true;
    });

    it("need the extension token, not the session cookie", async () => {
      const { web } = await connect();
      for (const path of ["/api/extension/projects", "/api/extension/prompts"]) {
        expect((await request(app).get(path)).status).toBe(401);
        expect((await web.get(path)).status).toBe(401);
      }
    });

    it("need the aiWorkspace feature, while ordinary saving carries on", async () => {
      const { call, save } = await connect();
      PLANS.free.features.aiWorkspace = false;
      for (const res of [
        await call("get", "/projects"),
        await call("get", "/prompts"),
        await call("post", `/prompts/${"0".repeat(24)}/use`),
        await save({ kind: "ai_conversation", url: URL_ }),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("plan_limit");
      }
      expect((await save({ url: "https://example.com" })).status).toBe(201);
      expect(await Link.countDocuments()).toBe(1);
    });
  });
});
