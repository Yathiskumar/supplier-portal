import { Router } from "express";
import { z } from "zod";
import { writeAudit } from "../audit/write";
import { requireAuth, requireRole } from "../auth/middleware";
import { now } from "../clock";
import { inTransaction, toObjectId } from "../db";
import { HttpError } from "../errors";
import { COST_FIELDS, Quote } from "../models/quote";
import { Rfq } from "../models/rfq";
import { Supplier } from "../models/supplier";
import { ownedBy, supplierIdOf, visibleRfqs } from "../scope";

export const quoteRouter = Router();
quoteRouter.use(requireAuth);

// Note what is NOT in this body: a supplier ID. Even if the caller sends one,
// Zod drops unknown keys, and the quote is saved under the ID from the token.
const submitBody = z.object({
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code"),
  fields: z.object(
    Object.fromEntries(COST_FIELDS.map((f) => [f, z.number().nonnegative().nullable().optional()])),
  ),
  note: z.string().trim().max(1000).optional(),
});

// Supplier: submit a quote, or a revision. Each call adds a new version.
quoteRouter.post("/rfqs/:rfqId/quotes", requireRole("supplier"), async (req, res) => {
  const user = req.user!;
  const supplierId = supplierIdOf(user);
  const body = submitBody.parse(req.body);

  // visibleRfqs() makes an RFQ this supplier was not invited to look the same as one that does not exist.
  const rfq = await Rfq.findOne({ _id: toObjectId(req.params.rfqId, "RFQ"), ...visibleRfqs(user) });
  if (!rfq) throw new HttpError(404, "NOT_FOUND", "RFQ not found");

  if (rfq.status !== "sent" || now() >= rfq.deadline) {
    throw new HttpError(409, "SUBMISSIONS_CLOSED", "This RFQ no longer accepts quotes");
  }
  const supplier = await Supplier.findById(supplierId);
  if (!supplier || (supplier.state !== "approved" && supplier.state !== "active")) {
    throw new HttpError(403, "SUPPLIER_NOT_ELIGIBLE", "Your company cannot submit quotes at the moment");
  }

  const quote = await inTransaction(async (session) => {
    const last = await Quote.findOne({ rfqId: rfq._id, supplierId }).sort({ version: -1 }).session(session);
    const version = (last?.version ?? 0) + 1;

    const fields = Object.fromEntries(
      COST_FIELDS.map((f) => [f, { extracted: body.fields[f] ?? null, confidence: 1 }]),
    );
    const [created] = await Quote.create(
      [
        {
          rfqId: rfq._id,
          supplierId,
          version,
          source: "manual",
          currency: body.currency,
          fields,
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
        meta: { rfqId: rfq._id.toString(), supplierId: supplierId.toString(), version },
      },
      session,
    );
    return created;
  });
  res.status(201).json({ quote });
});

// All versions for an RFQ. A supplier gets only its own; staff get every supplier's.
quoteRouter.get("/rfqs/:rfqId/quotes", async (req, res) => {
  const user = req.user!;
  const rfq = await Rfq.findOne({ _id: toObjectId(req.params.rfqId, "RFQ"), ...visibleRfqs(user) });
  if (!rfq) throw new HttpError(404, "NOT_FOUND", "RFQ not found");

  const quotes = await Quote.find({ rfqId: rfq._id, ...ownedBy(user) }).sort({ supplierId: 1, version: 1 });
  res.json({ quotes });
});

// One quote version by ID. Another supplier's quote looks the same as a missing one.
quoteRouter.get("/quotes/:id", async (req, res) => {
  const quote = await Quote.findOne({ _id: toObjectId(req.params.id, "Quote"), ...ownedBy(req.user!) });
  if (!quote) throw new HttpError(404, "NOT_FOUND", "Quote not found");
  res.json({ quote });
});
