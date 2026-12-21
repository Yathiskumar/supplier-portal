import { Schema, model, type InferSchemaType } from "mongoose";

// One uploaded file. The bytes live on disk under the file's ID; this record
// says whose it is. It carries `supplierId`, so the isolation filter covers it.
const fileSchema = new Schema({
  supplierId: { type: Schema.Types.ObjectId, ref: "Supplier", required: true },
  rfqId: { type: Schema.Types.ObjectId, ref: "Rfq", required: true },
  originalName: { type: String, required: true },
  size: { type: Number, required: true },
  sha256: { type: String, required: true },
  uploadedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  uploadedAt: { type: Date, required: true },
});

fileSchema.index({ supplierId: 1, rfqId: 1 });

export type FileDoc = InferSchemaType<typeof fileSchema>;
export const File = model("File", fileSchema);
