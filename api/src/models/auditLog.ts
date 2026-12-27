import { Schema, model, type InferSchemaType } from "mongoose";

const auditLogSchema = new Schema({
  at: { type: Date, required: true },
  // Who did it. `actorId` is empty when the system itself acted (for example a deadline job).
  actorId: { type: Schema.Types.ObjectId, ref: "User" },
  actorRole: { type: String, required: true },
  // What happened, for example "supplier.state_changed" or "rfq.approved".
  action: { type: String, required: true },
  // Which record it happened to.
  entityType: { type: String, required: true },
  entityId: { type: Schema.Types.ObjectId, required: true },
  from: { type: String },
  to: { type: String },
  meta: { type: Schema.Types.Mixed },
  // The hash chain. `seq` counts entries from 1. `hash` is a fingerprint of
  // this entry together with `prevHash`, the fingerprint of the entry before it.
  seq: { type: Number },
  prevHash: { type: String },
  hash: { type: String },
});

auditLogSchema.index({ entityType: 1, entityId: 1, at: 1 });
auditLogSchema.index({ at: -1 });
// No two entries can take the same place in the chain.
auditLogSchema.index({ seq: 1 }, { unique: true, partialFilterExpression: { seq: { $exists: true } } });

// Append-only: the application can insert entries but never change or remove them.
function refuse(): never {
  throw new Error("audit_log is append-only");
}
auditLogSchema.pre(
  [
    "updateOne",
    "updateMany",
    "findOneAndUpdate",
    "replaceOne",
    "findOneAndReplace",
    "deleteOne",
    "deleteMany",
    "findOneAndDelete",
  ],
  refuse,
);
auditLogSchema.pre("deleteOne", { document: true, query: false }, refuse);
auditLogSchema.pre("save", function () {
  if (!this.isNew) refuse();
});

export type AuditLogDoc = InferSchemaType<typeof auditLogSchema>;
export const AuditLog = model("AuditLog", auditLogSchema, "audit_log");

// One document that remembers the end of the chain: the number and the hash of
// the newest entry. Every new entry reads it and moves it forward.
const auditHeadSchema = new Schema({
  _id: { type: String, required: true },
  seq: { type: Number, required: true, default: 0 },
  hash: { type: String, required: true },
});
export const AuditHead = model("AuditHead", auditHeadSchema, "audit_head");
