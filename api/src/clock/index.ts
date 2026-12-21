import { Setting } from "../models/setting";

// The one place the API reads the time.
//
// Simulated time = real time + an offset. The offset is stored in MongoDB so
// it survives a restart, and cached here so now() stays a plain function.
let offsetMs = 0;

export function now(): Date {
  return new Date(Date.now() + offsetMs);
}

export function clockOffsetMs(): number {
  return offsetMs;
}

// Reads the stored offset. Called at start-up and before every job run.
export async function loadClock(): Promise<void> {
  const doc = await Setting.findById("clock");
  offsetMs = doc?.offsetMs ?? 0;
}

// Moves the clock forward. Time never goes backwards, except through resetClock().
export async function advanceClock(ms: number): Promise<void> {
  const doc = await Setting.findOneAndUpdate(
    { _id: "clock" },
    { $inc: { offsetMs: ms } },
    { upsert: true, returnDocument: "after" },
  );
  offsetMs = doc!.offsetMs;
}

export async function resetClock(): Promise<void> {
  await Setting.findOneAndUpdate({ _id: "clock" }, { $set: { offsetMs: 0 } }, { upsert: true });
  offsetMs = 0;
}
