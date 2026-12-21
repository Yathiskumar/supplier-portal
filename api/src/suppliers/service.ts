import type { Types } from "mongoose";
import { writeAudit } from "../audit/write";
import type { AuthUser } from "../auth/token";
import { now } from "../clock";
import { inTransaction } from "../db";
import { HttpError } from "../errors";
import { Supplier, type SupplierState } from "../models/supplier";
import { assertTransition } from "./stateMachine";

// One supplier code per site, for example SUP-0A1B2C-01.
export function siteCode(supplierId: Types.ObjectId, siteIndex: number): string {
  const suffix = supplierId.toString().slice(-6).toUpperCase();
  return `SUP-${suffix}-${String(siteIndex + 1).padStart(2, "0")}`;
}

// The only function that changes a supplier's state.
// It checks the move, writes the new state and writes the audit entry in one transaction.
export async function changeSupplierState(
  supplierId: Types.ObjectId,
  to: SupplierState,
  actor: AuthUser | "system",
  reason?: string,
) {
  return inTransaction(async (session) => {
    const supplier = await Supplier.findById(supplierId).session(session);
    if (!supplier) throw new HttpError(404, "NOT_FOUND", "Supplier not found");

    const from = supplier.state;
    assertTransition(from, to, supplier.blockedFrom);

    const set: Record<string, unknown> = { state: to, updatedAt: now() };
    const unset: Record<string, unknown> = {};
    if (to === "blocked") set.blockedFrom = from;
    else unset.blockedFrom = "";

    // Approval issues a supplier code for every site that does not have one yet.
    if (from === "candidate" && to === "approved") {
      set.sites = supplier.sites.map((site, i) => ({
        ...site.toObject(),
        supplierCode: site.supplierCode ?? siteCode(supplier._id, i),
      }));
    }

    // `state: from` in the filter means: only write if nobody changed it meanwhile.
    const result = await Supplier.updateOne(
      { _id: supplierId, state: from },
      { $set: set, $unset: unset },
      { session, overwriteImmutable: true },
    );
    if (result.modifiedCount !== 1) {
      throw new HttpError(409, "CONFLICT", "Supplier was changed by someone else. Try again.");
    }

    await writeAudit(
      {
        actor,
        action: "supplier.state_changed",
        entityType: "supplier",
        entityId: supplierId,
        from,
        to,
        meta: reason ? { reason } : undefined,
      },
      session,
    );

    return Supplier.findById(supplierId).session(session);
  });
}
