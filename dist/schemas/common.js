"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.hasSomething = exports.idParams = exports.objectId = void 0;
const zod_1 = require("zod");
exports.objectId = zod_1.z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id");
exports.idParams = zod_1.z.object({ id: exports.objectId });
const hasSomething = (value) => Object.values(value).some((v) => v !== undefined);
exports.hasSomething = hasSomething;
