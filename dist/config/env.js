"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.env = void 0;
const node_path_1 = __importDefault(require("node:path"));
const dotenv_1 = __importDefault(require("dotenv"));
const zod_1 = require("zod");
// Resolves to server/.env from both src/ and dist/, whatever the working directory.
dotenv_1.default.config({ path: node_path_1.default.resolve(__dirname, "../../.env"), quiet: true });
// Empty lines in .env mean "not set".
const optional = zod_1.z.string().optional().transform((v) => v?.trim() || undefined);
const schema = zod_1.z.object({
    NODE_ENV: zod_1.z.enum(["development", "production", "test"]).default("development"),
    MONGODB_URI: zod_1.z.string({ error: "is required" }).regex(/^mongodb(\+srv)?:\/\//, "must be a MongoDB connection string"),
    JWT_SECRET: zod_1.z.string({ error: "is required" }).min(32, "must be at least 32 characters"),
    CLIENT_URL: zod_1.z.url({ error: "must be a URL" }).transform((url) => new URL(url).origin),
    PORT: zod_1.z.coerce.number({ error: "must be a number" }).int().min(1).max(65535),
    // Comma separated, e.g. chrome-extension://abcdefghijklmnopabcdefghijklmnop
    EXTENSION_ORIGINS: zod_1.z
        .string()
        .default("")
        .transform((v) => v.split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean))
        .pipe(zod_1.z.array(zod_1.z.string().regex(/^(chrome|moz)-extension:\/\/[a-z0-9-]+$/, "must list extension origins"))),
    // Comma separated emails that are always super admins. Never hard-code addresses in source.
    SUPER_ADMIN_EMAILS: zod_1.z
        .string()
        .default("")
        .transform((v) => v.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean))
        .pipe(zod_1.z.array(zod_1.z.email("must list email addresses"))),
    // Set only behind a reverse proxy you control: a number of proxies, "loopback", or addresses/subnets.
    // Without it the client IP is the socket's, and X-Forwarded-For is ignored.
    TRUST_PROXY: optional.transform((v) => (v === undefined ? false : /^\d+$/.test(v) ? Number(v) : v)),
    // Paddle Billing. "sandbox" talks to sandbox-api.paddle.com, "production" to api.paddle.com.
    // Switching to live needs only new values for these variables.
    PADDLE_ENV: zod_1.z.enum(["sandbox", "production"], { error: 'must be "sandbox" or "production"' }).default("sandbox"),
    PADDLE_API_KEY: optional,
    PADDLE_WEBHOOK_SECRET: optional,
    PADDLE_PRICE_PRO_MONTHLY: optional,
    PADDLE_PRICE_PRO_YEARLY: optional,
    PADDLE_PRICE_TEAM_MONTHLY: optional,
    PADDLE_PRICE_TEAM_YEARLY: optional,
});
const parsed = schema.safeParse(process.env);
if (!parsed.success) {
    console.error("Invalid environment. Check server/.env (see server/.env.example):");
    for (const issue of parsed.error.issues) {
        console.error(`  - ${issue.path.join(".")} ${issue.message}`);
    }
    process.exit(1);
}
exports.env = parsed.data;
