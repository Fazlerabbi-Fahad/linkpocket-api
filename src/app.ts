import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { env } from "./config/env";
import { errorHandler, notFound } from "./middleware/error";
import { requireDb } from "./middleware/requireDb";
import { accountRouter } from "./routes/account";
import { adminRouter } from "./routes/admin";
import { authRouter } from "./routes/auth";
import { billingRouter, paddleWebhook } from "./routes/billing";
import { collectionsRouter } from "./routes/collections";
import { exportRouter } from "./routes/export";
import { extensionRouter } from "./routes/extension";
import { importRouter } from "./routes/import";
import { linksRouter } from "./routes/links";
import { promptsRouter } from "./routes/prompts";
import { aiRouter, projectsRouter } from "./routes/timeline";
import { readLaterRouter } from "./routes/readLater";
import { tagsRouter } from "./routes/tags";
import { teamRouter } from "./routes/team";
import { healthRouter } from "./routes/health";

export const app = express();

app.disable("x-powered-by");
// Off unless TRUST_PROXY is set: otherwise anyone could fake their IP with X-Forwarded-For.
app.set("trust proxy", env.TRUST_PROXY);
// The extension's routes have their own CORS rule and never allow credentials.
app.use("/api/extension", cors({ origin: env.EXTENSION_ORIGINS }));
const webCors = cors({ origin: env.CLIENT_URL, credentials: true });
app.use((req, res, next) => (/^\/api\/extension(\/|$)/i.test(req.path) ? next() : webCors(req, res, next)));
// Above the JSON parser: the signature check needs the raw bytes.
app.post("/api/billing/paddle/webhook", express.raw({ type: "application/json", limit: "1mb" }), requireDb, paddleWebhook);
app.use(express.json({ limit: "160kb" }));
// Above the cookie parser: these routes authenticate with a bearer token.
app.use("/api/extension", extensionRouter);
app.use(cookieParser());

app.use("/api/health", healthRouter);
app.use("/api/auth", authRouter);
app.use("/api/collections", collectionsRouter);
app.use("/api/links", linksRouter);
app.use("/api/tags", tagsRouter);
app.use("/api/read-later", readLaterRouter);
app.use("/api/import", importRouter);
app.use("/api/export", exportRouter);
app.use("/api/billing", billingRouter);
app.use("/api/team", teamRouter);
app.use("/api/admin", adminRouter);
app.use("/api/account", accountRouter);
app.use("/api/prompts", promptsRouter);
app.use("/api/ai", aiRouter);
app.use("/api/projects", projectsRouter);

app.use(notFound);
app.use(errorHandler);
