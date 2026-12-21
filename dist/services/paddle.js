"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getPaddle = getPaddle;
const paddle_node_sdk_1 = require("@paddle/paddle-node-sdk");
const env_1 = require("../config/env");
const errors_1 = require("../utils/errors");
let client;
/** The app runs without Paddle configured; only billing actions need it. */
function getPaddle() {
    if (!env_1.env.PADDLE_API_KEY)
        throw new errors_1.AppError(503, "Billing is not configured on this server");
    client ??= new paddle_node_sdk_1.Paddle(env_1.env.PADDLE_API_KEY, {
        environment: env_1.env.PADDLE_ENV === "production" ? paddle_node_sdk_1.Environment.production : paddle_node_sdk_1.Environment.sandbox,
    });
    return client;
}
