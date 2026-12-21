import { env } from "../config/env";
import { User } from "../models/User";
import { audit } from "./audit";

export const isSuperAdminEmail = (email: string) => env.SUPER_ADMIN_EMAILS.includes(email.toLowerCase());

/** On every start: accounts listed in SUPER_ADMIN_EMAILS become verified super admins. */
export async function ensureSuperAdmins() {
  for (const email of env.SUPER_ADMIN_EMAILS) {
    const user = await User.findOne({ email });
    if (!user || (user.role === "superadmin" && user.emailVerified && !user.disabled)) continue;
    const from = user.role;
    user.set({ role: "superadmin", emailVerified: true, disabled: false });
    await user.save();
    if (from !== "superadmin") await audit(null, "role.change", user, { from, to: "superadmin", via: "SUPER_ADMIN_EMAILS" });
  }
}
