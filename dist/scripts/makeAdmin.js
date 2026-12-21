"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
/** Usage: npm run make-admin -w server -- someone@example.com */
const mongoose_1 = __importDefault(require("mongoose"));
const env_1 = require("../config/env");
const User_1 = require("../models/User");
async function main() {
    const email = process.argv[2]?.trim().toLowerCase();
    if (!email)
        throw new Error("Give the account's email address");
    await mongoose_1.default.connect(env_1.env.MONGODB_URI);
    try {
        const user = await User_1.User.findOneAndUpdate({ email }, { role: "admin" });
        if (!user)
            throw new Error(`No account with the email ${email}`);
        console.log(`${email} is now an admin`);
    }
    finally {
        await mongoose_1.default.disconnect();
    }
}
main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
