"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppError = void 0;
class AppError extends Error {
    status;
    code;
    constructor(status, message, 
    /** Lets the client react to a kind of error, such as a plan limit. */
    code) {
        super(message);
        this.status = status;
        this.code = code;
        this.name = "AppError";
    }
}
exports.AppError = AppError;
