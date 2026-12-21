import { Schema, model, type InferSchemaType } from "mongoose";

export const COST_FIELDS = [
  "material",
  "process",
  "overhead",
  "tooling",
  "logistics",
  "margin",
  "totalUnitPrice",
] as const;
export type CostField = (typeof COST_FIELDS)[number];

// One cost figure. The original value is never overwritten: a buyer's
// correction is stored next to it.
const costFieldSchema = new Schema(
  {
    extracted: { type: Number, default: null },
    confidence: { type: Number },
    flag: { type: String },
    corrected: {
      type: new Schema(
        {
          value: { type: Number, required: true },
          by: { type: Schema.Types.ObjectId, ref: "User", required: true },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
    },
  },
  { _id: false },
);

// One document is one version of one supplier's quote for one RFQ.
// A revision inserts a new document; old versions are never changed.
const quoteSchema = new Schema({
  rfqId: { type: Schema.Types.ObjectId, ref: "Rfq", required: true },
  supplierId: { type: Schema.Types.ObjectId, ref: "Supplier", required: true },
  version: { type: Number, required: true },
  source: { type: String, enum: ["manual", "upload"], required: true },
  currency: { type: String, required: true },
  fields: Object.fromEntries(
    COST_FIELDS.map((name) => [name, { type: costFieldSchema, default: () => ({}) }]),
  ),
  note: { type: String },
  submittedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  submittedAt: { type: Date, required: true },
});

// Finds a supplier's versions in order, and makes a duplicate version number impossible.
quoteSchema.index({ rfqId: 1, supplierId: 1, version: 1 }, { unique: true });

export type QuoteDoc = InferSchemaType<typeof quoteSchema>;
export const Quote = model("Quote", quoteSchema);
