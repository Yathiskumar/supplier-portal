import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware";
import { config } from "../config";
import { HttpError } from "../errors";
import { runDueJobs } from "../jobs/worker";
import { advanceClock, clockOffsetMs, now, resetClock } from "./index";

export const clockRouter = Router();
clockRouter.use(requireAuth);

const state = () => ({ now: now(), offsetMs: clockOffsetMs(), simulated: config.SIMULATED_CLOCK });

// Anyone signed in can read the portal's time.
clockRouter.get("/", (_req, res) => {
  res.json(state());
});

// The two routes below exist only for testing deadlines. They are off unless
// SIMULATED_CLOCK=true, and only a manager can call them.
clockRouter.use(requireRole("manager"), (_req, _res, next) => {
  if (!config.SIMULATED_CLOCK) throw new HttpError(404, "NOT_FOUND", "No such route");
  next();
});

const advanceBody = z
  .object({
    days: z.number().nonnegative().default(0),
    hours: z.number().nonnegative().default(0),
    minutes: z.number().nonnegative().default(0),
  })
  .refine((b) => b.days + b.hours + b.minutes > 0, "Give days, hours or minutes greater than zero");

// Moves the clock forward and runs any job that became due, so the result is visible at once.
clockRouter.post("/advance", async (req, res) => {
  const { days, hours, minutes } = advanceBody.parse(req.body);
  await advanceClock(((days * 24 + hours) * 60 + minutes) * 60_000);
  const jobsRun = await runDueJobs();
  res.json({ ...state(), jobsRun });
});

clockRouter.post("/reset", async (_req, res) => {
  await resetClock();
  res.json(state());
});
