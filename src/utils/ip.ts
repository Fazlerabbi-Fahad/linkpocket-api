import type { Request } from "express";
import geoip from "geoip-lite";
import ipaddr from "ipaddr.js";

/** req.ip honours X-Forwarded-For only if app.set("trust proxy") (TRUST_PROXY) allows it. */
export const clientIp = (req: Request): string | null => req.ip?.replace(/^::ffff:/, "") || null;

/** Keeps enough for statistics, not enough to identify a person: IPv4 /24, IPv6 /48. */
export function truncateIp(ip: string | null): string | null {
  if (!ip) return null;
  if (ip.includes(":")) {
    try {
      return ipaddr.parse(ip).toNormalizedString().split(":").slice(0, 3).join(":") + "::";
    } catch {
      return null;
    }
  }
  const parts = ip.split(".");
  return parts.length === 4 ? `${parts.slice(0, 3).join(".")}.0` : null;
}

export const countryOf = (ip: string | null): string | null => (ip ? (geoip.lookup(ip)?.country ?? null) : null);
