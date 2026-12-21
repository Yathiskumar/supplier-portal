import type { Types } from "mongoose";
import { writeAudit } from "../audit/write";
import { now } from "../clock";
import { inTransaction } from "../db";
import type { JobType } from "../models/job";
import { Notification } from "../models/notification";
import { Quote } from "../models/quote";
import { Rfq } from "../models/rfq";
import { changeRfqStatus } from "../rfqs/service";

// Each handler is safe to run twice: it checks the RFQ first and does nothing
// if the work is already done or no longer applies.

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

export const HANDLERS: Record<JobType, (rfqId: Types.ObjectId) => Promise<void>> = {
  "rfq.reminder": sendReminder,
  "rfq.close": closeRfq,
};
