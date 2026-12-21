"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.recordLogin = recordLogin;
const LoginEvent_1 = require("../models/LoginEvent");
const User_1 = require("../models/User");
const ip_1 = require("../utils/ip");
/** Records a login attempt for an existing account. A failure to record never blocks signing in. */
async function recordLogin(req, user, success, reason) {
    try {
        const ip = (0, ip_1.clientIp)(req);
        const country = (0, ip_1.countryOf)(ip);
        await LoginEvent_1.LoginEvent.create({
            userId: user._id,
            success,
            ip: (0, ip_1.truncateIp)(ip),
            country,
            userAgent: req.get("user-agent")?.slice(0, 300) ?? null,
            reason: reason ?? null,
        });
        if (success) {
            // Keep the last known country when this address cannot be placed (localhost, private ranges).
            await User_1.User.updateOne({ _id: user._id }, { lastLoginAt: new Date(), ...(country && { country }) });
        }
    }
    catch (err) {
        console.error("[auth] could not record the login", err);
    }
}
