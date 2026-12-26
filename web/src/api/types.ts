// The shapes the API returns. Kept in one file so screens share them.

export type Role = "buyer" | "manager" | "supplier";

export interface User {
  id: string;
  name: string;
  role: Role;
  supplierId?: string;
}

export type RfqStatus = "draft" | "pending_approval" | "approved" | "sent" | "closed";

export interface Rfq {
  _id: string;
  title: string;
  partId: string;
  currency: string;
  deadline: string;
  status: RfqStatus;
  sentAt?: string;
  closedAt?: string;
  createdAt?: string;
  // Staff only. The API leaves these out for a supplier.
  bidList?: { supplierId: string; addedAt: string }[];
  approval?: { decision: "approved" | "rejected"; decidedAt: string; comment?: string };
}

export interface Part {
  _id: string;
  partNumber: string;
  name: string;
  // Set when the part has a 3D model.
  modelFile?: string;
  // Set when the model was optimised and the file from before is kept for comparison.
  modelOriginalFile?: string;
  // Where the model comes from and its licence.
  modelCredit?: string;
}

export interface Clock {
  now: string;
  offsetMs: number;
  simulated: boolean;
}

export type SupplierState = "candidate" | "approved" | "active" | "blocked";

export interface Supplier {
  _id: string;
  name: string;
  country: string;
  state: SupplierState;
  // Set while blocked: the state the supplier returns to when unblocked.
  blockedFrom?: SupplierState;
  sites: { _id: string; name: string; country: string; supplierCode?: string }[];
}

export const COST_FIELDS = [
  "material",
  "process",
  "overhead",
  "tooling",
  "logistics",
  "margin",
  "totalUnitPrice",
] as const;
export type CostField = (typeof COST_FIELDS)[number];

// One figure of a quote. `extracted` is what the supplier sent; `corrected`
// is the buyer's value next to it, which the API leaves out for a supplier.
export interface QuoteValue<T> {
  extracted: T | null;
  confidence?: number;
  flag?: string;
  reason?: string;
  raw?: string;
  cell?: string;
  corrected?: { value: T; at: string };
}

export type ExtractionStatus = "queued" | "processing" | "done" | "failed";

// One version of one supplier's quote for one RFQ.
export interface Quote {
  _id: string;
  rfqId: string;
  supplierId: string;
  version: number;
  source: "manual" | "upload";
  currency: QuoteValue<string>;
  fields: Record<CostField, QuoteValue<number>>;
  fileId?: string;
  fileName?: string;
  extraction?: { status: ExtractionStatus; error?: { code: string; message: string } };
  submittedAt: string;
  confirmedAt?: string;
  // Staff only: the buyer did not review this quote within the time limit.
  escalatedAt?: string;
  // Staff only.
  checks?: { openFlags: string[]; partsSum: number | null; total: number | null; totalMatches: boolean | null };
}

// One line of the audit log, exactly as it was written.
export interface AuditEntry {
  _id: string;
  at: string;
  actorId?: string;
  actorRole: Role | "system";
  action: string;
  entityType: "supplier" | "rfq" | "quote";
  entityId: string;
  from?: string;
  to?: string;
  meta?: Record<string, string | number>;
}

// A message for a supplier, for example a deadline reminder.
export interface Notice {
  _id: string;
  type: string;
  rfqId: string;
  rfqTitle: string;
  deadline: string;
  createdAt: string;
}

// Where a comment sits on the model: a point and the surface direction there,
// both in the named mesh's own coordinates.
export interface Anchor {
  meshName: string;
  point: [number, number, number];
  normal: [number, number, number];
}

// One pin on the model with its conversation. `supplierId` is whose thread it is in.
export interface PinnedComment {
  _id: string;
  rfqId: string;
  supplierId: string;
  anchor: Anchor;
  messages: { authorRole: "buyer" | "supplier"; authorName: string; text: string; at: string }[];
  createdAt: string;
}

// A quote whose review is overdue and has been escalated to the manager.
export interface Escalation {
  quoteId: string;
  rfqId: string;
  rfqTitle: string;
  supplierName: string;
  version: number;
  submittedAt: string;
  escalatedAt: string;
}
