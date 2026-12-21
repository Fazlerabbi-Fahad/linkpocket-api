import { env } from "../config/env";

/**
 * Development stand-in for email delivery: prints the link to the server log.
 * Replace the body with a real provider before deploying.
 */
export async function sendVerificationEmail(email: string, token: string) {
  if (env.NODE_ENV === "production") {
    // Never write live tokens to production logs.
    console.warn("[mail] no email provider configured; verification email not sent");
    return;
  }
  const link = `${env.CLIENT_URL}/verify-email?token=${token}`;
  console.log(`[mail] verification link for ${email}:\n  ${link}`);
}

/** Development stand-in, like the verification email above. */
export async function sendInviteEmail(email: string, teamName: string, link: string) {
  if (env.NODE_ENV === "production") {
    console.warn("[mail] no email provider configured; team invitation not sent");
    return;
  }
  console.log(`[mail] invitation to ${teamName} for ${email}:\n  ${link}`);
}

/** Development stand-in, like the verification email above. The link sets a password; it never contains one. */
export async function sendPasswordSetupEmail(email: string, link: string) {
  if (env.NODE_ENV === "production") {
    console.warn("[mail] no email provider configured; password setup email not sent");
    return;
  }
  console.log(`[mail] set-your-password link for ${email} (valid 24 hours):\n  ${link}`);
}
