import type { CostField, ExtractionStatus, RfqStatus, Role, SupplierState } from "../api/types";

// The words shown for each status and role. Defined once, so the same status
// never has two different names or colours on two screens.

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

export const RFQ_STATUS: Record<RfqStatus, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "neutral" },
  pending_approval: { label: "Awaiting approval", tone: "warning" },
  approved: { label: "Approved", tone: "info" },
  sent: { label: "Sent", tone: "success" },
  closed: { label: "Closed", tone: "neutral" },
};

// A supplier does not need the internal stages: for it an RFQ is open or closed.
export const INVITATION_STATUS: Record<"sent" | "closed", { label: string; tone: Tone }> = {
  sent: { label: "Open", tone: "success" },
  closed: { label: "Closed", tone: "neutral" },
};

export const ROLE_LABEL: Record<Role, string> = {
  buyer: "Buyer",
  manager: "Manager",
  supplier: "Supplier",
};

export const SUPPLIER_STATE: Record<SupplierState, { label: string; tone: Tone }> = {
  candidate: { label: "Candidate", tone: "neutral" },
  approved: { label: "Approved", tone: "info" },
  active: { label: "Active", tone: "success" },
  blocked: { label: "Blocked", tone: "danger" },
};

// The bid list rule, as the API enforces it: only these states can be invited.
export const canBeInvited = (state: SupplierState) => state === "approved" || state === "active";

// Where an uploaded workbook is on its way through the document service.
export const EXTRACTION_STATUS: Record<ExtractionStatus, { label: string; tone: Tone }> = {
  queued: { label: "Waiting to be read", tone: "neutral" },
  processing: { label: "Being read", tone: "info" },
  done: { label: "Read", tone: "success" },
  failed: { label: "Could not be read", tone: "danger" },
};

export const COST_FIELD_LABEL: Record<CostField, string> = {
  material: "Material",
  process: "Process",
  overhead: "Overhead",
  tooling: "Tooling",
  logistics: "Logistics",
  margin: "Margin",
  totalUnitPrice: "Total unit price",
};
