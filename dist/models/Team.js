"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Team = void 0;
const mongoose_1 = require("mongoose");
const teamSchema = new mongoose_1.Schema({
    ownerId: { type: mongoose_1.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    // Includes the owner.
    seats: { type: Number, required: true, min: 1 },
    members: { type: [{ type: mongoose_1.Schema.Types.ObjectId, ref: "User" }], default: [] },
    // Only a hash of each emailed token is stored.
    invites: {
        type: [{ email: String, tokenHash: String, expiresAt: Date }],
        default: [],
    },
}, { timestamps: true });
teamSchema.index({ "invites.tokenHash": 1 });
exports.Team = (0, mongoose_1.model)("Team", teamSchema);
