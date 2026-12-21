"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isDbConnected = exports.dbStatus = void 0;
exports.connectDb = connectDb;
const mongoose_1 = __importDefault(require("mongoose"));
const BASE_DELAY_MS = 1_000;
const MAX_DELAY_MS = 30_000;
const STATES = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting",
};
const dbStatus = () => STATES[mongoose_1.default.connection.readyState] ?? "unknown";
exports.dbStatus = dbStatus;
const isDbConnected = () => mongoose_1.default.connection.readyState === 1;
exports.isDbConnected = isDbConnected;
// After the first successful connection the driver reconnects by itself; these only log it.
// Failures before that are reported by the retry loop in connectDb.
let hasConnected = false;
mongoose_1.default.connection.on("disconnected", () => hasConnected && console.warn("[db] disconnected"));
mongoose_1.default.connection.on("reconnected", () => console.log("[db] reconnected"));
mongoose_1.default.connection.on("error", (err) => hasConnected && console.error(`[db] error: ${err.message}`));
/** Retries the first connection forever, with exponential backoff. */
async function connectDb(uri) {
    for (let attempt = 1;; attempt++) {
        try {
            console.log(`[db] connecting (attempt ${attempt})`);
            await mongoose_1.default.connect(uri, { serverSelectionTimeoutMS: 5_000 });
            hasConnected = true;
            console.log(`[db] connected to "${mongoose_1.default.connection.name}" on ${mongoose_1.default.connection.host}`);
            return;
        }
        catch (err) {
            const delay = Math.min(BASE_DELAY_MS * 2 ** (attempt - 1), MAX_DELAY_MS);
            const message = err instanceof Error ? err.message : String(err);
            console.error(`[db] connection failed: ${message}. Retrying in ${delay / 1000}s`);
            await new Promise((resolve) => setTimeout(resolve, delay));
        }
    }
}
