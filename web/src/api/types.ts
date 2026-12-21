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
  sites: { _id: string; name: string; country: string; supplierCode?: string }[];
}
