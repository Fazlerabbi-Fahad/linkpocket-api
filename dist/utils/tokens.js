"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.hashToken = exports.AUTH_COOKIE = void 0;
exports.setAuthCookie = setAuthCookie;
exports.clearAuthCookie = clearAuthCookie;
exports.readAuthToken = readAuthToken;
exports.createVerificationToken = createVerificationToken;
const node_crypto_1 = __importDefault(require("node:crypto"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const env_1 = require("../config/env");
exports.AUTH_COOKIE = "lp_token";
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const cookieOptions = {
    httpOnly: true,
    sameSite: "lax",
    secure: env_1.env.NODE_ENV === "production",
    path: "/",
};
function setAuthCookie(res, userId) {
    const token = jsonwebtoken_1.default.sign({}, env_1.env.JWT_SECRET, {
        subject: userId,
        expiresIn: SESSION_SECONDS,
        algorithm: "HS256",
    });
    res.cookie(exports.AUTH_COOKIE, token, { ...cookieOptions, maxAge: SESSION_SECONDS * 1000 });
}
function clearAuthCookie(res) {
    res.clearCookie(exports.AUTH_COOKIE, cookieOptions);
}
/** Returns the user id, or null if the token is invalid or expired. */
function readAuthToken(token) {
    try {
        const payload = jsonwebtoken_1.default.verify(token, env_1.env.JWT_SECRET, { algorithms: ["HS256"] });
        return typeof payload === "object" && payload.sub ? payload.sub : null;
    }
    catch {
        return null;
    }
}
const hashToken = (token) => node_crypto_1.default.createHash("sha256").update(token).digest("hex");
exports.hashToken = hashToken;
function createVerificationToken() {
    const token = node_crypto_1.default.randomBytes(32).toString("hex");
    return {
        token,
        tokenHash: (0, exports.hashToken)(token),
        expiresAt: new Date(Date.now() + VERIFICATION_TTL_MS),
    };
}
