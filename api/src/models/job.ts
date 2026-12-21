import { Schema, model, type InferSchemaType } from "mongoose";

export const JOB_TYPES = ["rfq.reminder", "rfq.close"] as const;
export type JobType = (typeof JOB_TYPES)[number];

// One scheduled task. The worker loop in jobs/worker.ts picks these up.
const jobSchema = new Schema({
  type: { type: String, enum: JOB_TYPES, required: true },
  rfqId: { type: Schema.Types.ObjectId, ref: "Rfq", required: true },
  // When the job is due, in simulated time.
  runAt: { type: Date, required: true },
  status: { type: String, enum: ["pending", "running", "done", "failed"], required: true, default: "pending" },
  attempts: { type: Number, required: true, default: 0 },
  lastError: { type: String },
  // Real-time fields: when a worker claimed the job, and when a failed job may be retried.
  lockedAt: { type: Date },
  retryAfter: { type: Date },
  finishedAt: { type: Date },
});

// The worker's "what is due" query.
jobSchema.index({ status: 1, runAt: 1 });
// An RFQ can never get two reminder jobs or two close jobs.
jobSchema.index({ type: 1, rfqId: 1 }, { unique: true });

export type JobDoc = InferSchemaType<typeof jobSchema>;
export const Job = model("Job", jobSchema);
