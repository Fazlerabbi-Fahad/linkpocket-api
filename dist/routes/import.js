"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.importRouter = exports.MAX_FILE_BYTES = void 0;
const express_1 = require("express");
const multer_1 = __importDefault(require("multer"));
const plans_1 = require("../config/plans");
const auth_1 = require("../middleware/auth");
const requireDb_1 = require("../middleware/requireDb");
const ImportJob_1 = require("../models/ImportJob");
const Link_1 = require("../models/Link");
const common_1 = require("../schemas/common");
const entitlements_1 = require("../services/entitlements");
const job_1 = require("../services/import/job");
const parse_1 = require("../services/import/parse");
const rows_1 = require("../services/import/rows");
const errors_1 = require("../utils/errors");
exports.MAX_FILE_BYTES = 10 * 1024 * 1024;
// Browsers and operating systems disagree about the type of a CSV file.
const TYPES = [
    "text/html",
    "text/csv",
    "text/plain",
    "application/csv",
    "application/vnd.ms-excel",
    "application/octet-stream",
    "application/json",
];
const upload = (0, multer_1.default)({
    storage: multer_1.default.memoryStorage(),
    limits: { fileSize: exports.MAX_FILE_BYTES, files: 1, fields: 0 },
    fileFilter: (_req, file, done) => {
        if (/\.(html?|csv|json)$/i.test(file.originalname) && TYPES.includes(file.mimetype))
            done(null, true);
        else
            done(new errors_1.AppError(415, "Upload an .html, .csv or .json file"));
    },
}).single("file");
const receiveFile = (req, res, next) => {
    upload(req, res, (err) => {
        if (!err)
            return next(req.file ? undefined : new errors_1.AppError(400, "Choose a file to upload"));
        if (err instanceof errors_1.AppError)
            return next(err);
        const tooLarge = err instanceof multer_1.default.MulterError && err.code === "LIMIT_FILE_SIZE";
        next(new errors_1.AppError(tooLarge ? 413 : 400, tooLarge ? "The file is larger than 10 MB" : "The upload could not be read"));
    });
};
/** The upload limit above is the largest of any plan; this applies the user's own. */
const checkImportSize = async (req, _res, next) => {
    const plan = plans_1.PLANS[await (0, entitlements_1.planFor)(req.user)];
    if (req.file.size > plan.importMaxBytes) {
        throw (0, entitlements_1.planLimit)(`Your ${plan.name} plan imports files up to ${plan.importMaxBytes / (1024 * 1024)} MB.`, 413);
    }
    next();
};
exports.importRouter = (0, express_1.Router)();
exports.importRouter.use(requireDb_1.requireDb, auth_1.requireAuth);
/** Reads the file and reports what is in it. Nothing is saved. */
exports.importRouter.post("/preview", receiveFile, checkImportSize, async (req, res) => {
    const user = req.user;
    const content = (0, parse_1.decode)(req.file.buffer);
    const source = (0, parse_1.detectFormat)(content);
    const { rows: raw, prompts } = await (0, parse_1.parseBackup)(content, source);
    const { rows, invalid, duplicates, errors } = await (0, rows_1.validateRows)(raw);
    const limit = plans_1.PLANS[await (0, entitlements_1.planFor)(user)].linkCap;
    res.json({
        source,
        found: raw.length,
        links: rows.length,
        prompts: prompts.length,
        collections: (0, rows_1.countCollections)(rows),
        invalid,
        duplicates,
        errors: errors.slice(0, 5),
        // How many more links the plan allows; null for no limit.
        room: limit === Infinity ? null : Math.max(0, limit - (await Link_1.Link.countDocuments({ userId: user._id }))),
    });
});
exports.importRouter.post("/", receiveFile, checkImportSize, async (req, res) => {
    const content = (0, parse_1.decode)(req.file.buffer);
    const fileName = req.file.originalname.slice(0, 200);
    const job = await (0, job_1.startImport)(req.user, content, (0, parse_1.detectFormat)(content), fileName);
    res.status(202).json({ job: (0, ImportJob_1.toPublicImport)(job) });
});
exports.importRouter.get("/", async (req, res) => {
    const jobs = await ImportJob_1.ImportJob.find({ userId: req.user._id }).sort({ createdAt: -1, _id: -1 }).limit(20);
    res.json({ items: jobs.map(ImportJob_1.toPublicImport) });
});
const notFound = () => new errors_1.AppError(404, "Import not found");
exports.importRouter.get("/:id", async (req, res) => {
    const job = await ImportJob_1.ImportJob.findOne({ _id: common_1.idParams.parse(req.params).id, userId: req.user._id });
    if (!job)
        throw notFound();
    res.json({ job: (0, ImportJob_1.toPublicImport)(job) });
});
/** Stops after the batch in progress. Links already imported are kept. */
exports.importRouter.post("/:id/cancel", async (req, res) => {
    const filter = { _id: common_1.idParams.parse(req.params).id, userId: req.user._id };
    const job = await ImportJob_1.ImportJob.findOneAndUpdate({ ...filter, active: true }, { status: "cancelled", active: false, finishedAt: new Date() }, { returnDocument: "after" });
    if (!job)
        throw (await ImportJob_1.ImportJob.exists(filter)) ? new errors_1.AppError(409, "This import has already finished") : notFound();
    res.json({ job: (0, ImportJob_1.toPublicImport)(job) });
});
