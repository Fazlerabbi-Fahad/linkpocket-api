import { z } from "zod";

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email"));

const password = z
  .string()
  .min(8, "Password must be at least 8 characters")
  // bcrypt silently ignores everything past 72 bytes.
  .refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Password is too long");

export const registerSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100, "Name is too long"),
  email,
  password,
});

export const setPasswordSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/, "Invalid link"),
  password,
});

export const emailSchema = email;

export const loginSchema = z.object({
  email,
  password: z.string().min(1, "Password is required").max(200),
});

export const verifyEmailSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/, "Invalid verification token"),
});
