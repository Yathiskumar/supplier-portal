import type { ClientSession, Types } from "mongoose";
import { writeAudit } from "../audit/write";
import type { AuthUser } from "../auth/token";
import { now } from "../clock";
import { inTransaction } from "../db";
import { HttpError } from "../errors";
import { Job } from "../models/job";
import { Rfq, type RfqStatus } from "../models/rfq";
import { Supplier } from "../models/supplier";

// The RFQ life cycle.
//   draft            -> pending_approval   the buyer sends the bid list for approval
//   pending_approval -> approved           the manager approves it
//   pending_approval -> draft              the manager rejects it
//   approved         -> sent               the buyer sends the RFQ to the suppliers
//   sent             -> closed             the deadline job closes submissions
const ALLOWED: Record<RfqStatus, RfqStatus[]> = {
  draft: ["pending_approval"],
  pending_approval: ["approved", "draft"],
  approved: ["sent"],
  sent: ["closed"],
  closed: [],
};

// The bid list rule: only Approved or Active suppliers.
export async function assertEligibleForBidList(
  supplierIds: Types.ObjectId[],
  session?: ClientSession,
): Promise<void> {
  const suppliers = await Supplier.find({ _id: { $in: supplierIds } }).session(session ?? null);
  for (const id of supplierIds) {
    const supplier = suppliers.find((s) => s._id.equals(id));
    if (!supplier) throw new HttpError(404, "NOT_FOUND", "Supplier not found");
    if (supplier.state !== "approved" && supplier.state !== "active") {
      throw new HttpError(
        409,
        "SUPPLIER_NOT_ELIGIBLE",
        `Only Approved or Active suppliers can be on a bid list. ${supplier.name} is ${supplier.state}.`,
      );
    }
  }
}

interface StatusChange {
  action: string;
  set?: Record<string, unknown>;
  meta?: Record<string, unknown>;
}

// The only function that changes an RFQ's status.
export async function changeRfqStatus(
  rfqId: Types.ObjectId,
  to: RfqStatus,
  actor: AuthUser | "system",
  change: StatusChange,
) {
  return inTransaction(async (session) => {
    const rfq = await Rfq.findById(rfqId).session(session);
    if (!rfq) throw new HttpError(404, "NOT_FOUND", "RFQ not found");

    const from = rfq.status;
    if (!ALLOWED[from].includes(to)) {
      throw new HttpError(
        409,
        "ILLEGAL_TRANSITION",
        `Cannot move an RFQ from ${from} to ${to}. Allowed from ${from}: ${ALLOWED[from].join(", ") || "nothing"}`,
      );
    }

    // Going forward needs a bid list, and every supplier on it is checked
    // again, because one may have been blocked since it was added.
    if (to === "pending_approval" || to === "approved" || to === "sent") {
      if (rfq.bidList.length === 0) {
        throw new HttpError(409, "EMPTY_BID_LIST", "Add at least one supplier to the bid list first");
      }
      await assertEligibleForBidList(
        rfq.bidList.map((b) => b.supplierId),
        session,
      );
    }

    const result = await Rfq.updateOne(
      { _id: rfqId, status: from },
      { $set: { ...change.set, status: to, updatedAt: now() } },
      { session, overwriteImmutable: true },
    );
    if (result.modifiedCount !== 1) {
      throw new HttpError(409, "CONFLICT", "RFQ was changed by someone else. Try again.");
    }

    // Sending the RFQ also schedules its two deadline jobs, in the same
    // transaction: an RFQ can never be sent without them.
    if (to === "sent") {
      const DAY_MS = 24 * 60 * 60 * 1000;
      await Job.create(
        [
          { type: "rfq.reminder", targetId: rfqId, runAt: new Date(rfq.deadline.getTime() - DAY_MS) },
          { type: "rfq.close", targetId: rfqId, runAt: rfq.deadline },
        ],
        { session, ordered: true },
      );
    }

    await writeAudit(
      { actor, action: change.action, entityType: "rfq", entityId: rfqId, from, to, meta: change.meta },
      session,
    );
    return Rfq.findById(rfqId).session(session);
  });
}

// Adds or removes one supplier. Allowed only while the RFQ is a draft.
export async function editBidList(
  rfqId: Types.ObjectId,
  supplierId: Types.ObjectId,
  op: "add" | "remove",
  actor: AuthUser,
) {
  return inTransaction(async (session) => {
    const rfq = await Rfq.findById(rfqId).session(session);
    if (!rfq) throw new HttpError(404, "NOT_FOUND", "RFQ not found");
    if (rfq.status !== "draft") {
      throw new HttpError(409, "RFQ_NOT_DRAFT", `The bid list can only change while the RFQ is a draft. It is ${rfq.status}.`);
    }

    const onList = rfq.bidList.some((b) => b.supplierId.equals(supplierId));
    if (op === "add") {
      if (onList) throw new HttpError(409, "ALREADY_ON_BID_LIST", "Supplier is already on the bid list");
      await assertEligibleForBidList([supplierId], session);
    } else if (!onList) {
      throw new HttpError(404, "NOT_FOUND", "Supplier is not on the bid list");
    }

    const update =
      op === "add"
        ? { $push: { bidList: { supplierId, addedAt: now() } } }
        : { $pull: { bidList: { supplierId } } };
    await Rfq.updateOne({ _id: rfqId, status: "draft" }, update, { session });

    await writeAudit(
      {
        actor,
        action: op === "add" ? "rfq.bid_list_added" : "rfq.bid_list_removed",
        entityType: "rfq",
        entityId: rfqId,
        meta: { supplierId: supplierId.toString() },
      },
      session,
    );
    return Rfq.findById(rfqId).session(session);
  });
}
