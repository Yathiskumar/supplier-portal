import type { ClientSession, Types } from "mongoose";
import type { AuthUser } from "../auth/token";
import { now } from "../clock";
import { AuditHead, AuditLog } from "../models/auditLog";
import { entryHash, HEAD_ID } from "./chain";

export interface AuditEntry {
  actor: AuthUser | "system";
  action: string;
  entityType: "supplier" | "rfq" | "quote";
  entityId: Types.ObjectId;
  from?: string;
  to?: string;
  meta?: Record<string, unknown>;
}

// Writes one audit entry inside the caller's transaction, so the entry and
// the change it describes are saved together.
//
// Each entry is linked to the one before it by a hash (see chain.ts). Taking
// the next number from the end marker also makes two writers queue up: if two
// transactions reach this point together, MongoDB reports a conflict for one
// of them and `inTransaction` runs it again, so the chain never forks.
export async function writeAudit(entry: AuditEntry, session: ClientSession): Promise<void> {
  const { actor, ...rest } = entry;
  const head = await AuditHead.findOneAndUpdate(
    { _id: HEAD_ID },
    { $inc: { seq: 1 } },
    { session },
  );
  if (!head) throw new Error("audit chain is not initialised");

  const fields = {
    ...rest,
    at: now(),
    actorId: actor === "system" ? undefined : actor.id,
    actorRole: actor === "system" ? "system" : actor.role,
    seq: head.seq + 1,
  };
  const hash = entryHash(head.hash, fields);
  await AuditLog.create([{ ...fields, prevHash: head.hash, hash }], { session });
  await AuditHead.updateOne({ _id: HEAD_ID }, { $set: { hash } }, { session });
}
