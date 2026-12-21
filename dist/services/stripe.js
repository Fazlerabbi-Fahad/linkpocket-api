"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getStripe = getStripe;
const stripe_1 = __importDefault(require("stripe"));
const env_1 = require("../config/env");
const errors_1 = require("../utils/errors");
let client;
/** The app runs without Stripe configured; only billing actions need it. */
function getStripe() {
    if (!env_1.env.STRIPE_SECRET_KEY)
        throw new errors_1.AppError(503, "Billing is not configured on this server");
    client ??= new stripe_1.default(env_1.env.STRIPE_SECRET_KEY);
    return client;
}
