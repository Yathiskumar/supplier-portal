import { loadClock, now } from "../clock";
import { Job } from "../models/job";
import { HANDLERS } from "./handlers";

const MAX_ATTEMPTS = 5;
const RETRY_DELAY_MS = 30_000;
const STALE_LOCK_MS = 5 * 60_000;
const POLL_EVERY_MS = 5_000;

// Runs every job that is due, oldest first. Returns how many finished.
export async function runDueJobs(): Promise<number> {
  await loadClock();

  // A job stuck in "running" means a worker died in the middle of it. Free it.
  await Job.updateMany(
    { status: "running", lockedAt: { $lt: new Date(Date.now() - STALE_LOCK_MS) } },
    { $set: { status: "pending" } },
  );

  let finished = 0;
  for (;;) {
    // Claim one job. The update is atomic, so two workers can never take the same job.
    const job = await Job.findOneAndUpdate(
      {
        status: "pending",
        runAt: { $lte: now() },
        $or: [{ retryAfter: { $exists: false } }, { retryAfter: { $lte: new Date() } }],
      },
      { $set: { status: "running", lockedAt: new Date() }, $inc: { attempts: 1 } },
      { sort: { runAt: 1, _id: 1 }, returnDocument: "after" },
    );
    if (!job) return finished;

    try {
      await HANDLERS[job.type](job.rfqId);
      await Job.updateOne({ _id: job._id }, { $set: { status: "done", finishedAt: now() } });
      finished++;
    } catch (err) {
      console.error(`Job ${job.type} for RFQ ${job.rfqId} failed (attempt ${job.attempts}):`, err);
      const givenUp = job.attempts >= MAX_ATTEMPTS;
      await Job.updateOne(
        { _id: job._id },
        {
          $set: {
            status: givenUp ? "failed" : "pending",
            lastError: String(err),
            retryAfter: new Date(Date.now() + RETRY_DELAY_MS * job.attempts),
          },
        },
      );
    }
  }
}

// Starts the polling loop. One run at a time: a slow run is never overlapped by the next.
export function startWorker(): void {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runDueJobs();
    } catch (err) {
      console.error("Worker run failed:", err);
    } finally {
      running = false;
    }
  }, POLL_EVERY_MS);
}
