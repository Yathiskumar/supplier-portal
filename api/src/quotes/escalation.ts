import type { ClientSession, Types } from "mongoose";
import { writeAudit } from "../audit/write";
import { now } from "../clock";
import { config } from "../config";
import { inTransaction } from "../db";
import { Job } from "../models/job";
import { Quote } from "../models/quote";

const DAY_MS = 24 * 60 * 60 * 1000;

// Called when a quote becomes ready for the buyer: at once for a quote typed
// in by hand, and when the workbook has been read for an upload. It starts
// the buyer's time limit, in the same transaction as that change.
export async function scheduleEscalation(quoteId: Types.ObjectId, session: ClientSession): Promise<void> {
  await Job.create(
    [{ type: "quote.escalate", targetId: quoteId, runAt: new Date(now().getTime() + config.REVIEW_LIMIT_DAYS * DAY_MS) }],
    { session },
  );
}

// The job itself, run when the time limit is over. A quote that the buyer has
// confirmed, or that the supplier has since replaced with a newer version, is
// left alone. Otherwise it is marked as escalated and the audit log says so.
export async function escalateReview(quoteId: Types.ObjectId): Promise<void> {
  await inTransaction(async (session) => {
    const quote = await Quote.findById(quoteId).session(session);
    if (!quote || quote.confirmedAt || quote.escalatedAt) return;

    const newer = await Quote.exists({
      rfqId: quote.rfqId,
      supplierId: quote.supplierId,
      version: { $gt: quote.version },
      "extraction.status": { $ne: "failed" },
    }).session(session);
    if (newer) return;

    await Quote.updateOne({ _id: quoteId }, { $set: { escalatedAt: now() } }, { session });
    await writeAudit(
      {
        actor: "system",
        action: "quote.review_escalated",
        entityType: "quote",
        entityId: quoteId,
        meta: { rfqId: quote.rfqId.toString(), supplierId: quote.supplierId.toString(), limitDays: config.REVIEW_LIMIT_DAYS },
      },
      session,
    );
  });
}
