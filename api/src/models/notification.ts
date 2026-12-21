import { Schema, model, type InferSchemaType } from "mongoose";

// A message for one supplier. It carries `supplierId`, so it is covered by the
// same isolation filter as quotes.
const notificationSchema = new Schema({
  supplierId: { type: Schema.Types.ObjectId, ref: "Supplier", required: true },
  type: { type: String, enum: ["rfq.deadline_reminder"], required: true },
  rfqId: { type: Schema.Types.ObjectId, ref: "Rfq", required: true },
  rfqTitle: { type: String, required: true },
  deadline: { type: Date, required: true },
  createdAt: { type: Date, required: true },
});

notificationSchema.index({ supplierId: 1, createdAt: -1 });

export type NotificationDoc = InferSchemaType<typeof notificationSchema>;
export const Notification = model("Notification", notificationSchema);
