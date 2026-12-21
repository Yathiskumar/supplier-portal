import type { RfqStatus, Role } from "../api/types";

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
