import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { Router } from "express";
import { Types } from "mongoose";
import multer from "multer";
import { z } from "zod";
import { writeAudit } from "../audit/write";
import { requireAuth, requireRole } from "../auth/middleware";
import type { AuthUser } from "../auth/token";
import { now } from "../clock";
import { config } from "../config";
import { inTransaction, toObjectId } from "../db";
import { HttpError } from "../errors";
import { kickWorker } from "../jobs/worker";
import { File } from "../models/file";
import { ASAP, Job } from "../models/job";
import { COST_FIELDS, Quote } from "../models/quote";
import { Rfq } from "../models/rfq";
import { Supplier } from "../models/supplier";
import { ownedBy, supplierIdOf, visibleRfqs } from "../scope";
import { scheduleEscalation } from "./escalation";
import { filePath } from "./extraction";
import { quoteChecks, quoteFor } from "./view";

export const quoteRouter = Router();
quoteRouter.use(requireAuth);

const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

// The checks every submission must pass, whether typed in or uploaded.
// Returns the RFQ and the caller's supplier ID (always from the token).
async function openRfqForSupplier(user: AuthUser, rfqIdParam: unknown) {
  const supplierId = supplierIdOf(user);

  // visibleRfqs() makes an RFQ this supplier was not invited to look the same as one that does not exist.
  const rfq = await Rfq.findOne({ _id: toObjectId(rfqIdParam, "RFQ"), ...visibleRfqs(user) });
  if (!rfq) throw new HttpError(404, "NOT_FOUND", "RFQ not found");

  // The deadline is checked here, at the moment of submission, not by the close job.
  if (rfq.status !== "sent" || now() >= rfq.deadline) {
    throw new HttpError(409, "SUBMISSIONS_CLOSED", "This RFQ no longer accepts quotes");
  }
  const supplier = await Supplier.findById(supplierId);
  if (!supplier || (supplier.state !== "approved" && supplier.state !== "active")) {
    throw new HttpError(403, "SUPPLIER_NOT_ELIGIBLE", "Your company cannot submit quotes at the moment");
  }
  return { rfq, supplierId };
}

async function nextVersion(rfqId: Types.ObjectId, supplierId: Types.ObjectId, session: any): Promise<number> {
  const last = await Quote.findOne({ rfqId, supplierId }).sort({ version: -1 }).session(session);
  return (last?.version ?? 0) + 1;
}

// ------------------------------------------------------------ supplier: submit

// Note what is NOT in this body: a supplier ID. Even if the caller sends one,
// Zod drops unknown keys, and the quote is saved under the ID from the token.
const submitBody = z.object({
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code"),
  fields: z.object(
    Object.fromEntries(COST_FIELDS.map((f) => [f, z.number().nonnegative().nullable().optional()])),
  ),
  note: z.string().trim().max(1000).optional(),
});

// Supplier: type a quote in directly. Each call adds a new version.
quoteRouter.post("/rfqs/:rfqId/quotes", requireRole("supplier"), async (req, res) => {
  const user = req.user!;
  const body = submitBody.parse(req.body);
  const { rfq, supplierId } = await openRfqForSupplier(user, req.params.rfqId);

  const quote = await inTransaction(async (session) => {
    const version = await nextVersion(rfq._id, supplierId, session);
    const mismatch = body.currency !== rfq.currency;
    const [created] = await Quote.create(
      [
        {
          rfqId: rfq._id,
          supplierId,
          version,
          source: "manual",
          currency: {
            extracted: body.currency,
            confidence: 1,
            flag: mismatch ? "CURRENCY_MISMATCH" : undefined,
            reason: mismatch ? `The quote is in ${body.currency} but the RFQ is in ${rfq.currency}` : undefined,
          },
          fields: Object.fromEntries(
            COST_FIELDS.map((f) => [f, { extracted: body.fields[f] ?? null, confidence: 1 }]),
          ),
          note: body.note,
          submittedBy: user.id,
          submittedAt: now(),
        },
      ],
      { session },
    );
    await writeAudit(
      {
        actor: user,
        action: "quote.submitted",
        entityType: "quote",
        entityId: created._id,
        meta: { rfqId: rfq._id.toString(), supplierId: supplierId.toString(), version, source: "manual" },
      },
      session,
    );
    // Typed in by hand, so it is ready for the buyer at once: start the time limit.
    await scheduleEscalation(created._id, session);
    return created;
  });
  res.status(201).json({ quote: quoteFor(quote, user) });
});

// Supplier: upload a cost breakdown workbook. The API answers at once with
// status "queued"; the document service reads the file in the background.
quoteRouter.post("/rfqs/:rfqId/quotes/upload", requireRole("supplier"), upload.single("file"), async (req, res) => {
  const user = req.user!;
  const { rfq, supplierId } = await openRfqForSupplier(user, req.params.rfqId);
  if (!req.file || req.file.size === 0) {
    throw new HttpError(400, "INVALID_UPLOAD", "Attach the workbook in a form field named 'file'");
  }

  // The bytes go to disk first, under a new ID. If the database write below
  // fails, the worst case is an unused file, never a quote without its file.
  const fileId = new Types.ObjectId();
  await mkdir(config.FILES_DIR, { recursive: true });
  await writeFile(filePath(fileId), req.file.buffer);

  const quote = await inTransaction(async (session) => {
    const version = await nextVersion(rfq._id, supplierId, session);
    await File.create(
      [
        {
          _id: fileId,
          supplierId,
          rfqId: rfq._id,
          originalName: req.file!.originalname,
          size: req.file!.size,
          sha256: createHash("sha256").update(req.file!.buffer).digest("hex"),
          uploadedBy: user.id,
          uploadedAt: now(),
        },
      ],
      { session },
    );
    const [created] = await Quote.create(
      [
        {
          rfqId: rfq._id,
          supplierId,
          version,
          source: "upload",
          fileId,
          fileName: req.file!.originalname,
          extraction: { status: "queued" },
          submittedBy: user.id,
          submittedAt: now(),
        },
      ],
      { session },
    );
    // The job is written in the same transaction as the quote, so an upload
    // can never be accepted and then forgotten.
    await Job.create([{ type: "doc.extract", targetId: created._id, runAt: ASAP }], { session });
    await writeAudit(
      {
        actor: user,
        action: "quote.submitted",
        entityType: "quote",
        entityId: created._id,
        meta: { rfqId: rfq._id.toString(), supplierId: supplierId.toString(), version, source: "upload" },
      },
      session,
    );
    return created;
  });

  kickWorker();
  res.status(202).json({ quote: quoteFor(quote, user) });
});

// ------------------------------------------------------------ read

// All versions for an RFQ. A supplier gets only its own; staff get every supplier's.
quoteRouter.get("/rfqs/:rfqId/quotes", async (req, res) => {
  const user = req.user!;
  const rfq = await Rfq.findOne({ _id: toObjectId(req.params.rfqId, "RFQ"), ...visibleRfqs(user) });
  if (!rfq) throw new HttpError(404, "NOT_FOUND", "RFQ not found");

  const quotes = await Quote.find({ rfqId: rfq._id, ...ownedBy(user) }).sort({ supplierId: 1, version: 1 });
  res.json({ quotes: quotes.map((q) => quoteFor(q, user)) });
});

// Staff: quotes whose review is overdue and has been escalated to the manager.
// Declared before "/quotes/:id" so the word "escalated" is not read as an ID.
quoteRouter.get("/quotes/escalated", requireRole("buyer", "manager"), async (_req, res) => {
  const quotes = await Quote.find({ escalatedAt: { $exists: true }, confirmedAt: { $exists: false } }).sort({
    escalatedAt: 1,
  });
  const [rfqs, suppliers] = await Promise.all([
    Rfq.find({ _id: { $in: quotes.map((q) => q.rfqId) } }, "title"),
    Supplier.find({ _id: { $in: quotes.map((q) => q.supplierId) } }, "name"),
  ]);
  res.json({
    escalations: quotes.map((q) => ({
      quoteId: q._id,
      rfqId: q.rfqId,
      rfqTitle: rfqs.find((r) => r._id.equals(q.rfqId))?.title,
      supplierName: suppliers.find((s) => s._id.equals(q.supplierId))?.name,
      version: q.version,
      submittedAt: q.submittedAt,
      escalatedAt: q.escalatedAt,
    })),
  });
});

// One quote version by ID. Another supplier's quote looks the same as a missing one.
quoteRouter.get("/quotes/:id", async (req, res) => {
  const quote = await Quote.findOne({ _id: toObjectId(req.params.id, "Quote"), ...ownedBy(req.user!) });
  if (!quote) throw new HttpError(404, "NOT_FOUND", "Quote not found");
  res.json({ quote: quoteFor(quote, req.user!) });
});

// ------------------------------------------------------------ buyer: review

async function reviewableQuote(idParam: unknown) {
  const quote = await Quote.findById(toObjectId(idParam, "Quote"));
  if (!quote) throw new HttpError(404, "NOT_FOUND", "Quote not found");
  if (quote.extraction && quote.extraction.status !== "done") {
    throw new HttpError(409, "NOT_READY", `The workbook has not been read yet (status: ${quote.extraction.status})`);
  }
  if (quote.confirmedAt) throw new HttpError(409, "ALREADY_CONFIRMED", "This quote has already been confirmed");
  return quote;
}

const correctionBody = z.object({ value: z.union([z.number().nonnegative(), z.string().trim()]) });

// Buyer: correct one figure. The supplier's original value stays in
// `extracted`; the buyer's value goes next to it in `corrected`.
quoteRouter.patch("/quotes/:id/fields/:field", requireRole("buyer"), async (req, res) => {
  const user = req.user!;
  const field = String(req.params.field);
  const { value } = correctionBody.parse(req.body);
  const quote = await reviewableQuote(req.params.id);

  const isCurrency = field === "currency";
  if (!isCurrency && !(COST_FIELDS as readonly string[]).includes(field)) {
    throw new HttpError(404, "NOT_FOUND", `No such field: ${field}`);
  }
  if (isCurrency ? typeof value !== "string" || !/^[A-Za-z]{3}$/.test(value) : typeof value !== "number") {
    throw new HttpError(400, "INVALID_INPUT", isCurrency ? "Use a 3-letter currency code" : "The value must be a number");
  }
  const corrected = { value: isCurrency ? String(value).toUpperCase() : value, by: user.id, at: now() };
  const original = isCurrency ? quote.currency.extracted : quote.fields[field as (typeof COST_FIELDS)[number]].extracted;

  const updated = await inTransaction(async (session) => {
    await Quote.updateOne(
      { _id: quote._id, confirmedAt: { $exists: false } },
      { $set: { [isCurrency ? "currency.corrected" : `fields.${field}.corrected`]: corrected } },
      { session },
    );
    await writeAudit(
      {
        actor: user,
        action: "quote.field_corrected",
        entityType: "quote",
        entityId: quote._id,
        from: original === null || original === undefined ? undefined : String(original),
        to: String(corrected.value),
        meta: { field },
      },
      session,
    );
    return Quote.findById(quote._id).session(session);
  });
  res.json({ quote: quoteFor(updated!, user) });
});

// Buyer: confirm the quote. Refused while any flagged figure has not been looked at.
quoteRouter.post("/quotes/:id/confirm", requireRole("buyer"), async (req, res) => {
  const user = req.user!;
  const quote = await reviewableQuote(req.params.id);

  const { openFlags } = quoteChecks(quote);
  if (openFlags.length > 0) {
    throw new HttpError(409, "OPEN_FLAGS", `Check these flagged fields first: ${openFlags.join(", ")}`);
  }

  const updated = await inTransaction(async (session) => {
    await Quote.updateOne(
      { _id: quote._id, confirmedAt: { $exists: false } },
      { $set: { confirmedBy: user.id, confirmedAt: now() } },
      { session },
    );
    await writeAudit(
      { actor: user, action: "quote.confirmed", entityType: "quote", entityId: quote._id },
      session,
    );
    return Quote.findById(quote._id).session(session);
  });
  res.json({ quote: quoteFor(updated!, user) });
});
