import { Router } from "express";
import { z } from "zod";
import { writeAudit } from "../audit/write";
import { requireAuth, requireRole } from "../auth/middleware";
import type { AuthUser } from "../auth/token";
import { now } from "../clock";
import { inTransaction, toObjectId } from "../db";
import { HttpError } from "../errors";
import { Comment } from "../models/comment";
import { Rfq } from "../models/rfq";
import { ownedBy, supplierIdOf, visibleRfqs } from "../scope";

export const commentRouter = Router();
commentRouter.use(requireAuth);

// An RFQ the caller may see and that has reached the suppliers. For a
// supplier, an RFQ it was not invited to looks the same as a missing one.
async function discussableRfq(user: AuthUser, rfqIdParam: unknown) {
  const rfq = await Rfq.findOne({ _id: toObjectId(rfqIdParam, "RFQ"), ...visibleRfqs(user) });
  if (!rfq) throw new HttpError(404, "NOT_FOUND", "RFQ not found");
  if (rfq.status !== "sent" && rfq.status !== "closed") {
    throw new HttpError(409, "NOT_SENT", "Comments open once the RFQ has been sent to suppliers");
  }
  return rfq;
}

const message = (user: AuthUser, text: string) => ({
  authorId: user.id,
  authorRole: user.role,
  authorName: user.name,
  text,
  at: now(),
});

// All pins for an RFQ. A supplier gets only its own thread; staff get every
// supplier's, each marked with the supplier it belongs to.
commentRouter.get("/rfqs/:rfqId/comments", async (req, res) => {
  const user = req.user!;
  const rfq = await discussableRfq(user, req.params.rfqId);
  const comments = await Comment.find({ rfqId: rfq._id, ...ownedBy(user) }).sort({ createdAt: 1 });
  res.json({ comments });
});

const xyz = z.array(z.number().finite()).length(3);
const text = z.string().trim().min(1, "Write a comment").max(1000);
const createBody = z.object({
  anchor: z.object({ meshName: z.string().min(1).max(200), point: xyz, normal: xyz }),
  text,
  // Read for a buyer only. A supplier's thread is always its own.
  supplierId: z.string().optional(),
});

// Pin a new comment to the model. The manager can read comments but does not write them.
commentRouter.post("/rfqs/:rfqId/comments", requireRole("buyer", "supplier"), async (req, res) => {
  const user = req.user!;
  const body = createBody.parse(req.body);
  const rfq = await discussableRfq(user, req.params.rfqId);

  // Whose thread: for a supplier, the ID in its token, whatever the body says.
  // For the buyer, the supplier it names, which must be on this RFQ's bid list.
  const supplierId =
    user.role === "supplier" ? supplierIdOf(user) : toObjectId(body.supplierId, "Supplier");
  if (!rfq.bidList.some((entry) => entry.supplierId.equals(supplierId))) {
    throw new HttpError(400, "NOT_ON_BID_LIST", "That supplier is not on this RFQ's bid list");
  }

  const comment = await inTransaction(async (session) => {
    const [created] = await Comment.create(
      [{ rfqId: rfq._id, supplierId, anchor: body.anchor, messages: [message(user, body.text)], createdAt: now() }],
      { session },
    );
    await writeAudit(
      {
        actor: user,
        action: "comment.pinned",
        entityType: "rfq",
        entityId: rfq._id,
        meta: { supplierId: supplierId.toString(), commentId: created._id.toString() },
      },
      session,
    );
    return created;
  });
  res.status(201).json({ comment });
});

// Reply on an existing pin. The owner filter makes another supplier's pin
// look the same as one that does not exist.
commentRouter.post("/comments/:id/replies", requireRole("buyer", "supplier"), async (req, res) => {
  const user = req.user!;
  const body = z.object({ text }).parse(req.body);
  const existing = await Comment.findOne({ _id: toObjectId(req.params.id, "Comment"), ...ownedBy(user) });
  if (!existing) throw new HttpError(404, "NOT_FOUND", "Comment not found");
  await discussableRfq(user, existing.rfqId.toString());

  const comment = await inTransaction(async (session) => {
    const updated = await Comment.findOneAndUpdate(
      { _id: existing._id },
      { $push: { messages: message(user, body.text) } },
      { new: true, session },
    );
    await writeAudit(
      {
        actor: user,
        action: "comment.replied",
        entityType: "rfq",
        entityId: existing.rfqId,
        meta: { supplierId: existing.supplierId.toString(), commentId: existing._id.toString() },
      },
      session,
    );
    return updated;
  });
  res.status(201).json({ comment });
});
