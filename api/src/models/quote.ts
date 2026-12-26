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

// One cost figure. `extracted` is what the supplier sent and is never
// overwritten: a buyer's correction is stored next to it in `corrected`.
const costFieldSchema = new Schema(
  {
    extracted: { type: Number, default: null },
    confidence: { type: Number },
    flag: { type: String },
    reason: { type: String },
    // What the workbook cell held, and where it is, so the buyer can check the file.
    raw: { type: String },
    cell: { type: String },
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
const costField = { type: costFieldSchema, required: true, default: () => ({}) };

const currencySchema = new Schema(
  {
    extracted: { type: String, default: null },
    confidence: { type: Number },
    flag: { type: String },
    reason: { type: String },
    corrected: {
      type: new Schema(
        {
          value: { type: String, required: true },
          by: { type: Schema.Types.ObjectId, ref: "User", required: true },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
    },
  },
  { _id: false },
);

// Where an uploaded workbook is in the document pipeline.
export const EXTRACTION_STATUSES = ["queued", "processing", "done", "failed"] as const;
const extractionSchema = new Schema(
  {
    status: { type: String, enum: EXTRACTION_STATUSES, required: true },
    // Real time the file was last handed to the document service.
    sentAt: { type: Date },
    finishedAt: { type: Date },
    error: { type: new Schema({ code: String, message: String }, { _id: false }) },
    sheet: { type: String },
    headerRow: { type: Number },
    unmappedHeaders: { type: [String], default: undefined },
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
  currency: { type: currencySchema, required: true, default: () => ({}) },
  fields: {
    type: new Schema(
      {
        material: costField,
        process: costField,
        overhead: costField,
        tooling: costField,
        logistics: costField,
        margin: costField,
        totalUnitPrice: costField,
      },
      { _id: false },
    ),
    required: true,
    default: () => ({}),
  },
  note: { type: String },
  // Set for uploads only.
  fileId: { type: Schema.Types.ObjectId, ref: "File" },
  // Copied from the file record so a list of versions can show it without a second lookup.
  fileName: { type: String },
  extraction: { type: extractionSchema },
  submittedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  submittedAt: { type: Date, required: true },
  // Set when the buyer has checked every flagged figure.
  confirmedBy: { type: Schema.Types.ObjectId, ref: "User" },
  confirmedAt: { type: Date },
  // Set by the escalation job when the buyer has not reviewed the quote in time.
  escalatedAt: { type: Date },
});

// Finds a supplier's versions in order, and makes a duplicate version number impossible.
quoteSchema.index({ rfqId: 1, supplierId: 1, version: 1 }, { unique: true });

export type QuoteDoc = InferSchemaType<typeof quoteSchema>;
export const Quote = model("Quote", quoteSchema);
