import { Types } from "mongoose";
import type { AuthUser } from "./auth/token";
import { HttpError } from "./errors";

// Supplier isolation lives here. Every query on supplier-owned data is built
// with one of these filters. The supplier ID always comes from the signed
// token, never from the URL or the request body.

export function supplierIdOf(user: AuthUser): Types.ObjectId {
  if (user.role !== "supplier" || !user.supplierId) {
    throw new HttpError(403, "FORBIDDEN", "This action is for supplier users");
  }
  return new Types.ObjectId(user.supplierId);
}

// Filter for collections whose documents carry a `supplierId` (quotes, and
// later files and comments). Staff see everything; a supplier sees only its own.
export function ownedBy(user: AuthUser): { supplierId?: Types.ObjectId } {
  return user.role === "supplier" ? { supplierId: supplierIdOf(user) } : {};
}

// Filter for RFQs. A supplier sees an RFQ only after it is sent, and only if
// it is on the bid list.
export function visibleRfqs(user: AuthUser): Record<string, unknown> {
  if (user.role !== "supplier") return {};
  return {
    status: { $in: ["sent", "closed"] },
    "bidList.supplierId": supplierIdOf(user),
  };
}
