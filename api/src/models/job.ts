import { Schema, model, type InferSchemaType } from "mongoose";

export const JOB_TYPES = ["rfq.reminder", "rfq.close", "doc.extract", "quote.escalate"] as const;
export type JobType = (typeof JOB_TYPES)[number];

// One scheduled task. The worker loop in jobs/worker.ts picks these up.
const jobSchema = new Schema({
  type: { type: String, enum: JOB_TYPES, required: true },
  // The record the job is about: an RFQ for deadline jobs, a quote for extraction and escalation.
  targetId: { type: Schema.Types.ObjectId, required: true },
  // When the job is due, in simulated time. Date(0) means "as soon as possible".
  runAt: { type: Date, required: true },
  status: { type: String, enum: ["pending", "running", "done", "failed"], required: true, default: "pending" },
  attempts: { type: Number, required: true, default: 0 },
  lastError: { type: String },
  // Real-time fields: when a worker claimed the job, and when it may run next.
  lockedAt: { type: Date },
  retryAfter: { type: Date },
  finishedAt: { type: Date },
});

// The worker's "what is due" query.
jobSchema.index({ status: 1, runAt: 1 });
// A record can never get two jobs of the same type.
jobSchema.index({ type: 1, targetId: 1 }, { unique: true });

export type JobDoc = InferSchemaType<typeof jobSchema>;
export const Job = model("Job", jobSchema);

export const ASAP = new Date(0);
