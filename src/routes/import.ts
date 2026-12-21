import { Router, type RequestHandler } from "express";
import multer from "multer";
import { PLANS } from "../config/plans";
import { requireAuth } from "../middleware/auth";
import { requireDb } from "../middleware/requireDb";
import { ImportJob, toPublicImport } from "../models/ImportJob";
import { Link } from "../models/Link";
import { idParams } from "../schemas/common";
import { planFor, planLimit } from "../services/entitlements";
import { startImport } from "../services/import/job";
import { decode, detectFormat, parseBackup } from "../services/import/parse";
import { countCollections, validateRows } from "../services/import/rows";
import { AppError } from "../utils/errors";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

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

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 0 },
  fileFilter: (_req, file, done) => {
    if (/\.(html?|csv|json)$/i.test(file.originalname) && TYPES.includes(file.mimetype)) done(null, true);
    else done(new AppError(415, "Upload an .html, .csv or .json file"));
  },
}).single("file");

const receiveFile: RequestHandler = (req, res, next) => {
  upload(req, res, (err: unknown) => {
    if (!err) return next(req.file ? undefined : new AppError(400, "Choose a file to upload"));
    if (err instanceof AppError) return next(err);
    const tooLarge = err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE";
    next(new AppError(tooLarge ? 413 : 400, tooLarge ? "The file is larger than 10 MB" : "The upload could not be read"));
  });
};

/** The upload limit above is the largest of any plan; this applies the user's own. */
const checkImportSize: RequestHandler = async (req, _res, next) => {
  const plan = PLANS[await planFor(req.user!)];
  if (req.file!.size > plan.importMaxBytes) {
    throw planLimit(`Your ${plan.name} plan imports files up to ${plan.importMaxBytes / (1024 * 1024)} MB.`, 413);
  }
  next();
};

export const importRouter = Router();
importRouter.use(requireDb, requireAuth);

/** Reads the file and reports what is in it. Nothing is saved. */
importRouter.post("/preview", receiveFile, checkImportSize, async (req, res) => {
  const user = req.user!;
  const content = decode(req.file!.buffer);
  const source = detectFormat(content);
  const { rows: raw, prompts } = await parseBackup(content, source);
  const { rows, invalid, duplicates, errors } = await validateRows(raw);
  const limit = PLANS[await planFor(user)].linkCap;

  res.json({
    source,
    found: raw.length,
    links: rows.length,
    prompts: prompts.length,
    collections: countCollections(rows),
    invalid,
    duplicates,
    errors: errors.slice(0, 5),
    // How many more links the plan allows; null for no limit.
    room: limit === Infinity ? null : Math.max(0, limit - (await Link.countDocuments({ userId: user._id }))),
  });
});

importRouter.post("/", receiveFile, checkImportSize, async (req, res) => {
  const content = decode(req.file!.buffer);
  const fileName = req.file!.originalname.slice(0, 200);
  const job = await startImport(req.user!, content, detectFormat(content), fileName);
  res.status(202).json({ job: toPublicImport(job) });
});

importRouter.get("/", async (req, res) => {
  const jobs = await ImportJob.find({ userId: req.user!._id }).sort({ createdAt: -1, _id: -1 }).limit(20);
  res.json({ items: jobs.map(toPublicImport) });
});

const notFound = () => new AppError(404, "Import not found");

importRouter.get("/:id", async (req, res) => {
  const job = await ImportJob.findOne({ _id: idParams.parse(req.params).id, userId: req.user!._id });
  if (!job) throw notFound();
  res.json({ job: toPublicImport(job) });
});

/** Stops after the batch in progress. Links already imported are kept. */
importRouter.post("/:id/cancel", async (req, res) => {
  const filter = { _id: idParams.parse(req.params).id, userId: req.user!._id };
  const job = await ImportJob.findOneAndUpdate(
    { ...filter, active: true },
    { status: "cancelled", active: false, finishedAt: new Date() },
    { returnDocument: "after" },
  );
  if (!job) throw (await ImportJob.exists(filter)) ? new AppError(409, "This import has already finished") : notFound();
  res.json({ job: toPublicImport(job) });
});
