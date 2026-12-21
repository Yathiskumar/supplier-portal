import { loadClock, now } from "../clock";
import { Job } from "../models/job";
import { JOBS } from "./handlers";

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

    const kind = JOBS[job.type];
    try {
      const outcome = await kind.run(job.targetId);
      if (outcome?.recheckInMs) {
        // Not finished, not failed: look again later. This does not count as an attempt.
        await Job.updateOne(
          { _id: job._id, status: "running" },
          {
            $set: { status: "pending", retryAfter: new Date(Date.now() + outcome.recheckInMs) },
            $inc: { attempts: -1 },
          },
        );
      } else {
        await Job.updateOne(
          { _id: job._id, status: "running" },
          { $set: { status: "done", finishedAt: now() } },
        );
        finished++;
      }
    } catch (err) {
      console.error(`Job ${job.type} for ${job.targetId} failed (attempt ${job.attempts}):`, String(err));
      const givenUp = job.attempts >= kind.maxAttempts;
      await Job.updateOne(
        { _id: job._id },
        {
          $set: {
            status: givenUp ? "failed" : "pending",
            lastError: String(err),
            retryAfter: new Date(Date.now() + kind.retryDelayMs(job.attempts)),
          },
        },
      );
      if (givenUp) await kind.onGiveUp?.(job.targetId).catch((e) => console.error("onGiveUp failed:", e));
    }
  }
}

// Runs the due jobs now, without waiting for the next poll. Used right after
// an upload so the supplier does not wait up to 5 seconds for nothing.
export function kickWorker(): void {
  runDueJobs().catch((err) => console.error("Worker run failed:", err));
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
