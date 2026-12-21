import bcrypt from "bcrypt";
import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { requireDb } from "../middleware/requireDb";
import { User, toPublicUser, type UserDoc } from "../models/User";
import { loginSchema, registerSchema, setPasswordSchema, verifyEmailSchema } from "../schemas/auth";
import { audit } from "../services/audit";
import { recordLogin } from "../services/loginTracking";
import { isSuperAdminEmail } from "../services/superAdmin";
import { AppError } from "../utils/errors";
import { ensureUnsorted } from "../services/collections";
import { sendVerificationEmail } from "../utils/mailer";
import { clearAuthCookie, createVerificationToken, hashToken, setAuthCookie } from "../utils/tokens";

const BCRYPT_ROUNDS = 12;
// Compared against when the email is unknown, so both login failures take as long.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", BCRYPT_ROUNDS);

export const authRouter = Router();

// Logout only clears the cookie, so it works even when the database is down.
authRouter.post("/logout", (_req, res) => {
  clearAuthCookie(res);
  res.status(204).end();
});

authRouter.use(requireDb);

authRouter.post("/register", async (req, res) => {
  const { name, email, password } = registerSchema.parse(req.body);
  const verification = createVerificationToken();

  // role, plan and emailVerified are never taken from the request. The one way to get a
  // role is an address listed in SUPER_ADMIN_EMAILS in the server's own environment.
  const superAdmin = isSuperAdminEmail(email);
  const user = await User.create({
    name,
    email,
    passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
    verificationTokenHash: verification.tokenHash,
    verificationTokenExpiresAt: verification.expiresAt,
    ...(superAdmin && { role: "superadmin", emailVerified: true }),
  });
  if (superAdmin) await audit(null, "role.change", user, { from: "user", to: "superadmin", via: "SUPER_ADMIN_EMAILS" }, req);

  await deliverVerification(user, verification.token);
  await createDefaultCollection(user);
  await recordLogin(req, user, true);
  setAuthCookie(res, user.id);
  res.status(201).json({ user: toPublicUser(user) });
});

authRouter.post("/login", async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const user = await User.findOne({ email }).select("+passwordHash");
  const matches = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !matches) {
    if (user) await recordLogin(req, user, false, "password");
    throw new AppError(401, "Invalid email or password");
  }
  if (user.disabled) {
    await recordLogin(req, user, false, "suspended");
    throw new AppError(403, "This account is suspended");
  }

  await createDefaultCollection(user);
  await recordLogin(req, user, true);
  setAuthCookie(res, user.id);
  res.json({ user: toPublicUser(user) });
});

authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: toPublicUser(req.user!) });
});

authRouter.post("/verify-email", async (req, res) => {
  const { token } = verifyEmailSchema.parse(req.body);
  // The hash is kept until it expires, so opening the same link twice still succeeds.
  const user = await User.findOneAndUpdate(
    { verificationTokenHash: hashToken(token), verificationTokenExpiresAt: { $gt: new Date() } },
    { emailVerified: true },
  );
  if (!user) throw new AppError(400, "This verification link is invalid or has expired");
  res.json({ verified: true });
});

/** The one-time link emailed to staff created by an admin. It also verifies the email. */
authRouter.post("/set-password", async (req, res) => {
  const { token, password } = setPasswordSchema.parse(req.body);
  const user = await User.findOneAndUpdate(
    { passwordSetupHash: hashToken(token), passwordSetupExpiresAt: { $gt: new Date() } },
    {
      passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
      emailVerified: true,
      $unset: { passwordSetupHash: 1, passwordSetupExpiresAt: 1 },
    },
  );
  if (!user) throw new AppError(400, "This link is invalid or has expired");
  res.json({ done: true });
});

authRouter.post("/resend-verification", requireAuth, async (req, res) => {
  const user = req.user!;
  if (user.emailVerified) throw new AppError(400, "Your email is already verified");

  const verification = createVerificationToken();
  await User.updateOne(
    { _id: user._id },
    {
      verificationTokenHash: verification.tokenHash,
      verificationTokenExpiresAt: verification.expiresAt,
    },
  );
  await deliverVerification(user, verification.token);
  res.json({ sent: true });
});

/** Signing in must not fail over this; the collections and links routes create it too. */
async function createDefaultCollection(user: UserDoc) {
  try {
    await ensureUnsorted(user._id);
  } catch (err) {
    console.error("[auth] could not create the default collection", err);
  }
}

/** A mail failure must not undo an account that already exists; the user can resend. */
async function deliverVerification(user: UserDoc, token: string) {
  try {
    await sendVerificationEmail(user.email, token);
  } catch (err) {
    console.error("[mail] failed to send verification email", err);
  }
}
