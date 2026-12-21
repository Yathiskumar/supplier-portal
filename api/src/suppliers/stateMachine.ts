import { HttpError } from "../errors";
import type { SupplierState } from "../models/supplier";

// The whole supplier state machine is this table.
//   candidate -> approved   a manager approves the registration
//   approved  -> active     the supplier has won business
//   any state -> blocked    a manager stops the supplier
// A blocked supplier can only go back to the state it was blocked from.
const ALLOWED: Record<SupplierState, SupplierState[]> = {
  candidate: ["approved", "blocked"],
  approved: ["active", "blocked"],
  active: ["blocked"],
  blocked: [],
};

// Throws a clear 409 error if the move is not allowed. Returns nothing if it is.
export function assertTransition(
  from: SupplierState,
  to: SupplierState,
  blockedFrom?: SupplierState | null,
): void {
  if (from === to) {
    throw illegal(`Supplier is already ${from}`);
  }
  if (from === "blocked") {
    if (to === blockedFrom) return;
    throw illegal(
      `A blocked supplier can only return to the state it was blocked from (${blockedFrom}), not ${to}`,
    );
  }
  if (!ALLOWED[from].includes(to)) {
    throw illegal(
      `Cannot move a supplier from ${from} to ${to}. Allowed from ${from}: ${ALLOWED[from].join(", ")}`,
    );
  }
}

function illegal(message: string): HttpError {
  return new HttpError(409, "ILLEGAL_TRANSITION", message);
}
