import { Router } from "express";
import { z } from "zod";
import { writeAudit } from "../audit/write";
import { requireAuth, requireRole } from "../auth/middleware";
import type { AuthUser } from "../auth/token";
import { now } from "../clock";
import { inTransaction, toObjectId } from "../db";
import { HttpError } from "../errors";
import { Part } from "../models/part";
import { Rfq } from "../models/rfq";
import { visibleRfqs } from "../scope";
import { changeRfqStatus, editBidList } from "./service";

// What a supplier is allowed to see of an RFQ. The bid list and the approval
// are left out: the names of the other invited suppliers are not its business.
function forUser(rfq: InstanceType<typeof Rfq>, user: AuthUser) {
  if (user.role !== "supplier") return rfq;
  return {
    _id: rfq._id,
    title: rfq.title,
    partId: rfq.partId,
    currency: rfq.currency,
    deadline: rfq.deadline,
    status: rfq.status,
    sentAt: rfq.sentAt,
    closedAt: rfq.closedAt,
  };
}

export const rfqRouter = Router();
rfqRouter.use(requireAuth);

rfqRouter.get("/", async (req, res) => {
  const rfqs = await Rfq.find(visibleRfqs(req.user!)).sort({ createdAt: -1 });
  res.json({ rfqs: rfqs.map((r) => forUser(r, req.user!)) });
});

rfqRouter.get("/:id", async (req, res) => {
  const rfq = await Rfq.findOne({ _id: toObjectId(req.params.id, "RFQ"), ...visibleRfqs(req.user!) });
  if (!rfq) throw new HttpError(404, "NOT_FOUND", "RFQ not found");
  res.json({ rfq: forUser(rfq, req.user!) });
});

const createBody = z.object({
  title: z.string().trim().min(1).max(200),
  partId: z.string(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code"),
  deadline: z.coerce.date(),
});

rfqRouter.post("/", requireRole("buyer"), async (req, res) => {
  const body = createBody.parse(req.body);
  if (body.deadline <= now()) {
    throw new HttpError(400, "INVALID_INPUT", "The deadline must be in the future");
  }
  const part = await Part.findById(toObjectId(body.partId, "Part"));
  if (!part) throw new HttpError(404, "NOT_FOUND", "Part not found");

  const rfq = await inTransaction(async (session) => {
    const [created] = await Rfq.create(
      [{ ...body, partId: part._id, buyerId: req.user!.id }],
      { session },
    );
    await writeAudit(
      { actor: req.user!, action: "rfq.created", entityType: "rfq", entityId: created._id, to: "draft" },
      session,
    );
    return created;
  });
  res.status(201).json({ rfq });
});

const bidBody = z.object({ supplierId: z.string() });

rfqRouter.post("/:id/bid-list", requireRole("buyer"), async (req, res) => {
  const { supplierId } = bidBody.parse(req.body);
  const rfq = await editBidList(
    toObjectId(req.params.id, "RFQ"),
    toObjectId(supplierId, "Supplier"),
    "add",
    req.user!,
  );
  res.json({ rfq });
});

rfqRouter.delete("/:id/bid-list/:supplierId", requireRole("buyer"), async (req, res) => {
  const rfq = await editBidList(
    toObjectId(req.params.id, "RFQ"),
    toObjectId(req.params.supplierId, "Supplier"),
    "remove",
    req.user!,
  );
  res.json({ rfq });
});

// Buyer: send the bid list to the manager for approval.
rfqRouter.post("/:id/submit", requireRole("buyer"), async (req, res) => {
  const rfq = await changeRfqStatus(toObjectId(req.params.id, "RFQ"), "pending_approval", req.user!, {
    action: "rfq.submitted_for_approval",
  });
  res.json({ rfq });
});

const decisionBody = z.object({ comment: z.string().trim().max(500).optional() });

// Manager: approve the bid list.
rfqRouter.post("/:id/approve", requireRole("manager"), async (req, res) => {
  const { comment } = decisionBody.parse(req.body ?? {});
  const rfq = await changeRfqStatus(toObjectId(req.params.id, "RFQ"), "approved", req.user!, {
    action: "rfq.bid_list_approved",
    set: { approval: { decision: "approved", decidedBy: req.user!.id, decidedAt: now(), comment } },
    meta: comment ? { comment } : undefined,
  });
  res.json({ rfq });
});

// Manager: reject the bid list. The RFQ goes back to draft so the buyer can fix it.
rfqRouter.post("/:id/reject", requireRole("manager"), async (req, res) => {
  const { comment } = decisionBody.parse(req.body ?? {});
  if (!comment) throw new HttpError(400, "INVALID_INPUT", "A comment is required to reject a bid list");
  const rfq = await changeRfqStatus(toObjectId(req.params.id, "RFQ"), "draft", req.user!, {
    action: "rfq.bid_list_rejected",
    set: { approval: { decision: "rejected", decidedBy: req.user!.id, decidedAt: now(), comment } },
    meta: { comment },
  });
  res.json({ rfq });
});

// Buyer: send the approved RFQ to the suppliers on the bid list.
rfqRouter.post("/:id/send", requireRole("buyer"), async (req, res) => {
  const rfq = await changeRfqStatus(toObjectId(req.params.id, "RFQ"), "sent", req.user!, {
    action: "rfq.sent",
    set: { sentAt: now() },
  });
  res.json({ rfq });
});
