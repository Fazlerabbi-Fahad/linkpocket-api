"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.countryOf = exports.clientIp = void 0;
exports.truncateIp = truncateIp;
const geoip_lite_1 = __importDefault(require("geoip-lite"));
const ipaddr_js_1 = __importDefault(require("ipaddr.js"));
/** req.ip honours X-Forwarded-For only if app.set("trust proxy") (TRUST_PROXY) allows it. */
const clientIp = (req) => req.ip?.replace(/^::ffff:/, "") || null;
exports.clientIp = clientIp;
/** Keeps enough for statistics, not enough to identify a person: IPv4 /24, IPv6 /48. */
function truncateIp(ip) {
    if (!ip)
        return null;
    if (ip.includes(":")) {
        try {
            return ipaddr_js_1.default.parse(ip).toNormalizedString().split(":").slice(0, 3).join(":") + "::";
        }
        catch {
            return null;
        }
    }
    const parts = ip.split(".");
    return parts.length === 4 ? `${parts.slice(0, 3).join(".")}.0` : null;
}
const countryOf = (ip) => (ip ? (geoip_lite_1.default.lookup(ip)?.country ?? null) : null);
exports.countryOf = countryOf;
