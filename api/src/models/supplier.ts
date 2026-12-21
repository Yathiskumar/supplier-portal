import { Schema, model, type InferSchemaType } from "mongoose";

export const SUPPLIER_STATES = ["candidate", "approved", "active", "blocked"] as const;
export type SupplierState = (typeof SUPPLIER_STATES)[number];

// Sites are embedded: a supplier has a few of them and they are always shown with it.
const siteSchema = new Schema({
  name: { type: String, required: true },
  country: { type: String, required: true },
  // Issued by the portal when the supplier is approved. Empty for a candidate.
  supplierCode: { type: String },
});

const supplierSchema = new Schema(
  {
    name: { type: String, required: true },
    country: { type: String, required: true },
    // `immutable` makes Mongoose ignore any ordinary update to this field.
    // Only changeSupplierState() in suppliers/service.ts is allowed to write it.
    state: {
      type: String,
      enum: SUPPLIER_STATES,
      required: true,
      default: "candidate",
      immutable: true,
    },
    // The state a blocked supplier was in before it was blocked.
    blockedFrom: { type: String, enum: SUPPLIER_STATES },
    sites: { type: [siteSchema], default: [] },
  },
  { timestamps: true },
);

export type SupplierDoc = InferSchemaType<typeof supplierSchema>;
export const Supplier = model("Supplier", supplierSchema);
