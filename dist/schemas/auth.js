"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.verifyEmailSchema = exports.loginSchema = exports.emailSchema = exports.setPasswordSchema = exports.registerSchema = void 0;
const zod_1 = require("zod");
const email = zod_1.z.string().trim().toLowerCase().pipe(zod_1.z.email("Enter a valid email"));
const password = zod_1.z
    .string()
    .min(8, "Password must be at least 8 characters")
    // bcrypt silently ignores everything past 72 bytes.
    .refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Password is too long");
exports.registerSchema = zod_1.z.object({
    name: zod_1.z.string().trim().min(1, "Name is required").max(100, "Name is too long"),
    email,
    password,
});
exports.setPasswordSchema = zod_1.z.object({
    token: zod_1.z.string().regex(/^[a-f0-9]{64}$/, "Invalid link"),
    password,
});
exports.emailSchema = email;
exports.loginSchema = zod_1.z.object({
    email,
    password: zod_1.z.string().min(1, "Password is required").max(200),
});
exports.verifyEmailSchema = zod_1.z.object({
    token: zod_1.z.string().regex(/^[a-f0-9]{64}$/, "Invalid verification token"),
});
