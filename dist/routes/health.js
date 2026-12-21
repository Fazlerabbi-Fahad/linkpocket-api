"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.healthRouter = void 0;
const express_1 = require("express");
const connect_1 = require("../db/connect");
exports.healthRouter = (0, express_1.Router)();
exports.healthRouter.get("/", (_req, res) => {
    const ok = (0, connect_1.isDbConnected)();
    res.status(ok ? 200 : 503).json({
        status: ok ? "ok" : "degraded",
        db: (0, connect_1.dbStatus)(),
        uptime: Math.round(process.uptime()),
    });
});
