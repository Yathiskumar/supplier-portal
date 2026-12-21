import type { ClientSession, Types } from "mongoose";
import type { AuthUser } from "../auth/token";
import { now } from "../clock";
import { AuditLog } from "../models/auditLog";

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
export async function writeAudit(entry: AuditEntry, session: ClientSession): Promise<void> {
  const { actor, ...rest } = entry;
  await AuditLog.create(
    [
      {
        ...rest,
        at: now(),
        actorId: actor === "system" ? undefined : actor.id,
        actorRole: actor === "system" ? "system" : actor.role,
      },
    ],
    { session },
  );
}
