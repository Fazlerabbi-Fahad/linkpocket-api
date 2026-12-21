"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.app = void 0;
const cookie_parser_1 = __importDefault(require("cookie-parser"));
const cors_1 = __importDefault(require("cors"));
const express_1 = __importDefault(require("express"));
const env_1 = require("./config/env");
const error_1 = require("./middleware/error");
const requireDb_1 = require("./middleware/requireDb");
const account_1 = require("./routes/account");
const admin_1 = require("./routes/admin");
const auth_1 = require("./routes/auth");
const billing_1 = require("./routes/billing");
const collections_1 = require("./routes/collections");
const export_1 = require("./routes/export");
const extension_1 = require("./routes/extension");
const import_1 = require("./routes/import");
const links_1 = require("./routes/links");
const prompts_1 = require("./routes/prompts");
const timeline_1 = require("./routes/timeline");
const readLater_1 = require("./routes/readLater");
const tags_1 = require("./routes/tags");
const team_1 = require("./routes/team");
const health_1 = require("./routes/health");
exports.app = (0, express_1.default)();
exports.app.disable("x-powered-by");
// Off unless TRUST_PROXY is set: otherwise anyone could fake their IP with X-Forwarded-For.
exports.app.set("trust proxy", env_1.env.TRUST_PROXY);
// The extension's routes have their own CORS rule and never allow credentials.
exports.app.use("/api/extension", (0, cors_1.default)({ origin: env_1.env.EXTENSION_ORIGINS }));
const webCors = (0, cors_1.default)({ origin: env_1.env.CLIENT_URL, credentials: true });
exports.app.use((req, res, next) => (/^\/api\/extension(\/|$)/i.test(req.path) ? next() : webCors(req, res, next)));
// Above the JSON parser: the signature check needs the raw bytes.
exports.app.post("/api/billing/paddle/webhook", express_1.default.raw({ type: "application/json", limit: "1mb" }), requireDb_1.requireDb, billing_1.paddleWebhook);
exports.app.use(express_1.default.json({ limit: "160kb" }));
// Above the cookie parser: these routes authenticate with a bearer token.
exports.app.use("/api/extension", extension_1.extensionRouter);
exports.app.use((0, cookie_parser_1.default)());
exports.app.use("/api/health", health_1.healthRouter);
exports.app.use("/api/auth", auth_1.authRouter);
exports.app.use("/api/collections", collections_1.collectionsRouter);
exports.app.use("/api/links", links_1.linksRouter);
exports.app.use("/api/tags", tags_1.tagsRouter);
exports.app.use("/api/read-later", readLater_1.readLaterRouter);
exports.app.use("/api/import", import_1.importRouter);
exports.app.use("/api/export", export_1.exportRouter);
exports.app.use("/api/billing", billing_1.billingRouter);
exports.app.use("/api/team", team_1.teamRouter);
exports.app.use("/api/admin", admin_1.adminRouter);
exports.app.use("/api/account", account_1.accountRouter);
exports.app.use("/api/prompts", prompts_1.promptsRouter);
exports.app.use("/api/ai", timeline_1.aiRouter);
exports.app.use("/api/projects", timeline_1.projectsRouter);
exports.app.use(error_1.notFound);
exports.app.use(error_1.errorHandler);
