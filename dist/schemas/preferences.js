"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.preferencesSchema = void 0;
const zod_1 = require("zod");
const User_1 = require("../models/User");
exports.preferencesSchema = zod_1.z.object({ theme: zod_1.z.enum(User_1.THEMES) }).strict();
