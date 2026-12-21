/** Usage: npm run make-admin -w server -- someone@example.com */
import mongoose from "mongoose";
import { env } from "../config/env";
import { User } from "../models/User";

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) throw new Error("Give the account's email address");
  await mongoose.connect(env.MONGODB_URI);
  try {
    const user = await User.findOneAndUpdate({ email }, { role: "admin" });
    if (!user) throw new Error(`No account with the email ${email}`);
    console.log(`${email} is now an admin`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
