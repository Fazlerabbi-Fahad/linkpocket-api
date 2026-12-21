"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PAST_DUE_GRACE_DAYS = exports.PLANS = void 0;
exports.planForPrice = planForPrice;
const shared_1 = require("@linkpocket/shared");
const env_1 = require("./env");
const MB = 1024 * 1024;
const priceIds = {
    free: { month: undefined, year: undefined },
    pro: { month: env_1.env.PADDLE_PRICE_PRO_MONTHLY, year: env_1.env.PADDLE_PRICE_PRO_YEARLY },
    team: { month: env_1.env.PADDLE_PRICE_TEAM_MONTHLY, year: env_1.env.PADDLE_PRICE_TEAM_YEARLY },
};
/**
 * Prices, caps and features come from @linkpocket/shared (also read by the public website);
 * only the Paddle price ids (from the PADDLE_PRICE_* variables) are added here.
 */
exports.PLANS = Object.fromEntries(Object.keys(shared_1.PUBLIC_PLANS).map((id) => {
    const { importMaxMb, ...rest } = shared_1.PUBLIC_PLANS[id];
    return [id, { ...rest, importMaxBytes: importMaxMb * MB, priceId: priceIds[id] }];
}));
/** How long paid features stay on after a payment fails. */
exports.PAST_DUE_GRACE_DAYS = 7;
function planForPrice(priceId) {
    for (const plan of ["pro", "team"]) {
        for (const interval of ["month", "year"]) {
            if (exports.PLANS[plan].priceId[interval] === priceId)
                return { plan, interval };
        }
    }
    return null;
}
