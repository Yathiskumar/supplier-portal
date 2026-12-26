import type { Supplier } from "../api/types";

// Tells a supplier why it has no work to do, when its company is not yet
// approved or has been blocked. Nothing is shown for an approved or active one.
export function SupplierStateNotice({ supplier }: { supplier?: Supplier }) {
  if (supplier?.state === "candidate") {
    return (
      <div className="alert alert-info">
        Your company's registration has not been approved yet. You can receive RFQs once it is.
      </div>
    );
  }
  if (supplier?.state === "blocked") {
    return (
      <div className="alert alert-warning">
        Your company is blocked at the moment. It cannot receive new RFQs or send quotes.
      </div>
    );
  }
  return null;
}
