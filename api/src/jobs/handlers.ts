import type { Types } from "mongoose";
import { writeAudit } from "../audit/write";
import { now } from "../clock";
import { inTransaction } from "../db";
import type { JobType } from "../models/job";
import { Notification } from "../models/notification";
import { Quote } from "../models/quote";
import { Rfq } from "../models/rfq";
import { escalateReview } from "../quotes/escalation";
import { giveUpExtraction, requestExtraction } from "../quotes/extraction";
import { changeRfqStatus } from "../rfqs/service";

// Each handler is safe to run twice: it checks its record first and does
// nothing if the work is already done or no longer applies.

// 24 hours before the deadline: remind every invited supplier that has not quoted yet.
async function sendReminder(rfqId: Types.ObjectId): Promise<void> {
  await inTransaction(async (session) => {
    const rfq = await Rfq.findById(rfqId).session(session);
    if (!rfq || rfq.status !== "sent" || rfq.reminderSentAt || now() >= rfq.deadline) return;

    const quoted = await Quote.distinct("supplierId", { rfqId }).session(session);
    const toRemind = rfq.bidList
      .map((b) => b.supplierId)
      .filter((id) => !quoted.some((q) => id.equals(q)));

    if (toRemind.length > 0) {
      await Notification.create(
        toRemind.map((supplierId) => ({
          supplierId,
          type: "rfq.deadline_reminder",
          rfqId,
          rfqTitle: rfq.title,
          deadline: rfq.deadline,
          createdAt: now(),
        })),
        { session, ordered: true },
      );
    }
    await Rfq.updateOne({ _id: rfqId }, { $set: { reminderSentAt: now() } }, { session });
    await writeAudit(
      {
        actor: "system",
        action: "rfq.reminder_sent",
        entityType: "rfq",
        entityId: rfqId,
        meta: { suppliersReminded: toRemind.length },
      },
      session,
    );
  });
}

// At the deadline: close the RFQ. It goes through the same status function as every other change.
async function closeRfq(rfqId: Types.ObjectId): Promise<void> {
  const rfq = await Rfq.findById(rfqId);
  if (!rfq || rfq.status !== "sent") return;
  await changeRfqStatus(rfqId, "closed", "system", { action: "rfq.closed", set: { closedAt: now() } });
}

// A handler may return { recheckInMs } to say "not finished, run me again later".
export type JobOutcome = { recheckInMs: number } | void;

interface JobKind {
  run: (targetId: Types.ObjectId) => Promise<JobOutcome>;
  // How many failures before giving up, and how long to wait after failure number n.
  maxAttempts: number;
  retryDelayMs: (attempt: number) => number;
  // Called once when the job has failed for the last time.
  onGiveUp?: (targetId: Types.ObjectId) => Promise<void>;
}

const quickRetry = { maxAttempts: 5, retryDelayMs: (n: number) => 30_000 * n };

export const JOBS: Record<JobType, JobKind> = {
  "rfq.reminder": { run: sendReminder, ...quickRetry },
  "rfq.close": { run: closeRfq, ...quickRetry },
  // The buyer's time limit for reviewing a quote has passed.
  "quote.escalate": { run: escalateReview, ...quickRetry },
  // The document service may be down for a while, so this one keeps trying
  // for more than an hour: 15 s, 30 s, ... up to 2 minutes between tries.
  "doc.extract": {
    run: requestExtraction,
    maxAttempts: 40,
    retryDelayMs: (n) => Math.min(15_000 * n, 120_000),
    onGiveUp: giveUpExtraction,
  },
};
