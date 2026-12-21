import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { User } from "../src/models/User";
import { clearDb, signIn, startDb, stopDb } from "./helpers";

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

describe("theme preference", () => {
  it("is unset until chosen, so a device's own choice is not overridden", async () => {
    const web = await signIn();
    expect((await web.get("/api/auth/me")).body.user.preferences).toEqual({ theme: null });
  });

  it("is saved on the user and comes back with the session", async () => {
    const web = await signIn();
    for (const theme of ["dark", "light", "system"]) {
      const res = await web.patch("/api/account/preferences", { theme });
      expect(res.status).toBe(200);
      expect(res.body.user.preferences.theme).toBe(theme);
    }
    await web.patch("/api/account/preferences", { theme: "dark" });
    expect((await web.get("/api/auth/me")).body.user.preferences.theme).toBe("dark");
  });

  it("is returned on login, so it follows the user to another device", async () => {
    const credentials = { email: "theme@example.test", password: "local-test-only-pass-93" };
    const registered = await request(app).post("/api/auth/register").send({ name: "Theme", ...credentials });
    expect(registered.body.user.preferences.theme).toBeNull();
    const cookie = registered.headers["set-cookie"]![0]!.split(";")[0]!;
    await request(app).patch("/api/account/preferences").set("Cookie", cookie).send({ theme: "dark" });
    const login = await request(app).post("/api/auth/login").send(credentials);
    expect(login.body.user.preferences.theme).toBe("dark");
  });

  it("accepts only the three options and nothing else", async () => {
    const web = await signIn();
    for (const body of [{ theme: "sepia" }, { theme: "" }, {}, { theme: "dark", role: "admin" }, { theme: ["dark"] }]) {
      expect((await web.patch("/api/account/preferences", body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await User.findById(web.user._id))!.preferences?.theme ?? null).toBeNull();
  });

  it("belongs to the signed-in user only", async () => {
    const a = await signIn();
    const b = await signIn();
    await a.patch("/api/account/preferences", { theme: "dark" });
    expect((await b.get("/api/auth/me")).body.user.preferences.theme).toBeNull();
    expect((await request(app).patch("/api/account/preferences").send({ theme: "dark" })).status).toBe(401);
  });
});
