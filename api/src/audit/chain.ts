import { createHash } from "node:crypto";
import { AuditHead, AuditLog } from "../models/auditLog";

// The chain starts from this value, before any entry exists.
export const GENESIS_HASH = "0".repeat(64);
const HEAD_ID = "head";

// The part of an entry that the hash covers.
export interface ChainedFields {
  seq: number;
  at: Date;
  actorId?: unknown;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: unknown;
  from?: string | null;
  to?: string | null;
  meta?: unknown;
}

// Writes a value as text in one fixed way (object keys sorted), so the same
// entry always gives the same text, when it is written and when it is checked.
function stable(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (typeof value === "object") {
    // An ObjectId is written as its 24-character ID.
    if (typeof (value as { toHexString?: unknown }).toHexString === "function") {
      return JSON.stringify((value as { toHexString(): string }).toHexString());
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).filter((k) => record[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stable(record[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// hash = SHA-256(previous hash + this entry). Changing either changes the hash.
export function entryHash(prevHash: string, entry: ChainedFields): string {
  const text = stable([
    entry.seq,
    entry.at,
    entry.actorId ?? null,
    entry.actorRole,
    entry.action,
    entry.entityType,
    entry.entityId,
    entry.from ?? null,
    entry.to ?? null,
    entry.meta ?? null,
  ]);
  return createHash("sha256").update(prevHash).update(text).digest("hex");
}

// Makes sure the chain's end marker exists. Called once at start-up.
export async function ensureAuditHead(): Promise<void> {
  await AuditHead.updateOne(
    { _id: HEAD_ID },
    { $setOnInsert: { seq: 0, hash: GENESIS_HASH } },
    { upsert: true },
  );
}

export { HEAD_ID };

export interface ChainReport {
  ok: boolean;
  // How many entries are in the chain and were checked.
  entries: number;
  lastHash: string;
  // Entries written before the chain was added. They are not covered by it.
  unchained: number;
  // Set when the chain is broken: the first entry number that does not fit.
  brokenAt?: number;
  reason?: string;
}

// Walks the chain from the first entry to the last and works every hash out
// again. An entry that was changed, removed or inserted makes it stop there.
export async function verifyChain(): Promise<ChainReport> {
  const unchained = await AuditLog.countDocuments({ seq: { $exists: false } });
  let prevHash = GENESIS_HASH;
  let count = 0;
  const broken = (brokenAt: number, reason: string): ChainReport => ({
    ok: false,
    entries: count,
    lastHash: prevHash,
    unchained,
    brokenAt,
    reason,
  });

  const cursor = AuditLog.find({ seq: { $exists: true } }).sort({ seq: 1 }).lean().cursor();
  for await (const entry of cursor) {
    const expected = count + 1;
    if (entry.seq !== expected) return broken(expected, `Entry ${expected} is missing`);
    if (entry.prevHash !== prevHash) {
      return broken(expected, `Entry ${expected} does not point to the entry before it`);
    }
    if (entry.hash !== entryHash(prevHash, entry as ChainedFields)) {
      return broken(expected, `Entry ${expected} was changed after it was written`);
    }
    prevHash = entry.hash!;
    count = expected;
  }

  // The end marker catches entries removed from the end of the log.
  const head = await AuditHead.findById(HEAD_ID).lean();
  if (head && head.seq !== count) {
    return broken(count + 1, `The log should have ${head.seq} entries but has ${count}`);
  }
  if (head && head.hash !== prevHash) {
    return broken(count, "The newest entry does not match the stored end of the chain");
  }
  return { ok: true, entries: count, lastHash: prevHash, unchained };
}
