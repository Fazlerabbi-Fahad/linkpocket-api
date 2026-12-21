"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isSuperAdminEmail = void 0;
exports.ensureSuperAdmins = ensureSuperAdmins;
const env_1 = require("../config/env");
const User_1 = require("../models/User");
const audit_1 = require("./audit");
const isSuperAdminEmail = (email) => env_1.env.SUPER_ADMIN_EMAILS.includes(email.toLowerCase());
exports.isSuperAdminEmail = isSuperAdminEmail;
/** On every start: accounts listed in SUPER_ADMIN_EMAILS become verified super admins. */
async function ensureSuperAdmins() {
    for (const email of env_1.env.SUPER_ADMIN_EMAILS) {
        const user = await User_1.User.findOne({ email });
        if (!user || (user.role === "superadmin" && user.emailVerified && !user.disabled))
            continue;
        const from = user.role;
        user.set({ role: "superadmin", emailVerified: true, disabled: false });
        await user.save();
        if (from !== "superadmin")
            await (0, audit_1.audit)(null, "role.change", user, { from, to: "superadmin", via: "SUPER_ADMIN_EMAILS" });
    }
}
