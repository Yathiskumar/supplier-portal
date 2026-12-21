import mongoose, { Types, type ClientSession } from "mongoose";
import { HttpError } from "./errors";

// Runs `fn` in a MongoDB transaction: every write inside it is saved together,
// or none of them is.
export async function inTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

// Turns an ID from the URL into an ObjectId. A malformed ID is treated as "not found".
export function toObjectId(value: unknown, what = "Record"): Types.ObjectId {
  if (typeof value !== "string" || !/^[0-9a-f]{24}$/i.test(value)) {
    throw new HttpError(404, "NOT_FOUND", `${what} not found`);
  }
  return new Types.ObjectId(value);
}

// Builds the indexes of every model. Called once at start-up, before any request.
export async function initModels(): Promise<void> {
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
}
