import { Schema, model, type InferSchemaType } from "mongoose";

export const RFQ_STATUSES = ["draft", "pending_approval", "approved", "sent", "closed"] as const;
export type RfqStatus = (typeof RFQ_STATUSES)[number];

// The bid list is embedded: 3 to 8 entries, always shown with the RFQ.
const bidSchema = new Schema(
  {
    supplierId: { type: Schema.Types.ObjectId, ref: "Supplier", required: true },
    addedAt: { type: Date, required: true },
  },
  { _id: false },
);

const approvalSchema = new Schema(
  {
    decision: { type: String, enum: ["approved", "rejected"], required: true },
    decidedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    decidedAt: { type: Date, required: true },
    comment: { type: String },
  },
  { _id: false },
);

const rfqSchema = new Schema(
  {
    title: { type: String, required: true },
    partId: { type: Schema.Types.ObjectId, ref: "Part", required: true },
    buyerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    currency: { type: String, required: true },
    deadline: { type: Date, required: true },
    // Like the supplier state: only changeRfqStatus() in rfqs/service.ts writes this.
    status: { type: String, enum: RFQ_STATUSES, required: true, default: "draft", immutable: true },
    bidList: { type: [bidSchema], default: [] },
    approval: { type: approvalSchema },
    sentAt: { type: Date },
    reminderSentAt: { type: Date },
    closedAt: { type: Date },
  },
  { timestamps: true },
);

// The buyer's RFQ list, and the deadline job's "what is due" query.
rfqSchema.index({ status: 1, deadline: 1 });
// A supplier's "my invitations" query.
rfqSchema.index({ "bidList.supplierId": 1, status: 1 });

export type RfqDoc = InferSchemaType<typeof rfqSchema>;
export const Rfq = model("Rfq", rfqSchema);
