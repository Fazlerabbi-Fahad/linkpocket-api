import type { Request } from "express";
import { LoginEvent } from "../models/LoginEvent";
import { User, type UserDoc } from "../models/User";
import { clientIp, countryOf, truncateIp } from "../utils/ip";

/** Records a login attempt for an existing account. A failure to record never blocks signing in. */
export async function recordLogin(req: Request, user: UserDoc, success: boolean, reason?: "password" | "suspended") {
  try {
    const ip = clientIp(req);
    const country = countryOf(ip);
    await LoginEvent.create({
      userId: user._id,
      success,
      ip: truncateIp(ip),
      country,
      userAgent: req.get("user-agent")?.slice(0, 300) ?? null,
      reason: reason ?? null,
    });
    if (success) {
      // Keep the last known country when this address cannot be placed (localhost, private ranges).
      await User.updateOne({ _id: user._id }, { lastLoginAt: new Date(), ...(country && { country }) });
    }
  } catch (err) {
    console.error("[auth] could not record the login", err);
  }
}
