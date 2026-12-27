import { useState } from "react";
import { useAudit, useAuditChain, type AuditFilter } from "../api/queries";
import type { AuditEntry } from "../api/types";
import { PageHeader } from "../components/PageHeader";
import { StateMessage } from "../components/StateMessage";
import { formatDateTime } from "../lib/format";
import { COST_FIELD_LABEL, ROLE_LABEL } from "../lib/labels";

// What each action in the log means, in plain words.
const ACTION_LABEL: Record<string, string> = {
  "supplier.state_changed": "Supplier state changed",
  "rfq.created": "RFQ created",
  "rfq.bid_list_added": "Supplier added to the bid list",
  "rfq.bid_list_removed": "Supplier removed from the bid list",
  "rfq.submitted_for_approval": "Bid list sent for approval",
  "rfq.bid_list_approved": "Bid list approved",
  "rfq.bid_list_rejected": "Bid list rejected",
  "rfq.sent": "RFQ sent to suppliers",
  "rfq.reminder_sent": "Deadline reminder sent",
  "rfq.closed": "RFQ closed at the deadline",
  "comment.pinned": "Comment pinned to the 3D model",
  "comment.replied": "Reply on a pinned comment",
  "quote.submitted": "Quote submitted",
  "quote.extraction_finished": "Workbook read by the document service",
  "quote.field_corrected": "Quote value corrected",
  "quote.confirmed": "Quote confirmed",
  "quote.review_escalated": "Quote review overdue, escalated to the manager",
};

const STATE_WORD: Record<string, string> = {
  pending_approval: "awaiting approval",
  done: "read",
  failed: "could not be read",
};
const word = (value: string) => STATE_WORD[value] ?? value;

// The "Details" column: what changed, built from the entry's own fields.
function details(entry: AuditEntry, names: Record<string, string>): string {
  const meta = entry.meta ?? {};
  const parts: string[] = [];
  if (meta.field) {
    const label = COST_FIELD_LABEL[meta.field as keyof typeof COST_FIELD_LABEL] ?? "Currency";
    parts.push(`${label}: ${entry.from ?? "nothing"} to ${entry.to}`);
  } else if (entry.from && entry.to) {
    parts.push(`From ${word(entry.from)} to ${word(entry.to)}`);
  } else if (entry.to && entry.action === "quote.extraction_finished") {
    parts.push(`Result: ${word(entry.to)}`);
  }
  if (entry.entityType === "rfq" && meta.supplierId) parts.push(names[meta.supplierId] ?? "Supplier");
  if (meta.source) parts.push(meta.source === "upload" ? "Uploaded workbook" : "Entered by hand");
  if (meta.suppliersReminded !== undefined) parts.push(`${meta.suppliersReminded} reminded`);
  if (meta.reason) parts.push(`Reason: ${meta.reason}`);
  if (meta.comment) parts.push(`Comment: ${meta.comment}`);
  return parts.join(". ");
}

const FILTERS: { value: AuditFilter; label: string }[] = [
  { value: "all", label: "Everything" },
  { value: "supplier", label: "Suppliers" },
  { value: "rfq", label: "RFQs" },
  { value: "quote", label: "Quotes" },
];
const RECORD_KIND = { supplier: "Supplier", rfq: "RFQ", quote: "Quote" };

// Manager only: every state change and approval, newest first. The log can
// only be added to; the API has no way to change or delete an entry.
export function AuditPage() {
  const [filter, setFilter] = useState<AuditFilter>("all");
  const audit = useAudit(filter);
  const chain = useAuditChain();

  return (
    <>
      <PageHeader
        title="Audit log"
        subtitle="Every state change and approval, newest first. Entries cannot be changed or deleted."
        actions={
          <div className="field field-inline">
            <label htmlFor="audit-filter">Show</label>
            <select
              id="audit-filter"
              className="input"
              value={filter}
              onChange={(e) => setFilter(e.target.value as AuditFilter)}
            >
              {FILTERS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
        }
      />
      {chain.data &&
        (chain.data.ok ? (
          <div className="alert alert-success" role="status">
            Integrity check passed. All {chain.data.entries} entries are linked in one unbroken hash chain.
            {chain.data.unchained > 0 &&
              ` ${chain.data.unchained} older entries were written before the chain was added and are not covered.`}
          </div>
        ) : (
          <div className="alert alert-danger" role="alert">
            Integrity check failed. {chain.data.reason}. The log may have been changed outside the portal.
          </div>
        ))}
      <div className="panel">
        {audit.error ? (
          <div className="alert alert-danger" role="alert">
            The audit log could not be loaded. {audit.error.message}
          </div>
        ) : !audit.data ? (
          <StateMessage>Loading</StateMessage>
        ) : audit.data.entries.length === 0 ? (
          <StateMessage title="Nothing logged yet" />
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>By</th>
                  <th>Action</th>
                  <th>Record</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {audit.data.entries.map((entry) => {
                  const names = audit.data.names;
                  return (
                    <tr key={entry._id}>
                      <td className="nowrap">{formatDateTime(entry.at)}</td>
                      <td className="nowrap">
                        {entry.actorRole === "system" ? (
                          "System"
                        ) : (
                          <>
                            {(entry.actorId && names[entry.actorId]) ?? "Unknown user"}
                            <div className="cell-sub">{ROLE_LABEL[entry.actorRole]}</div>
                          </>
                        )}
                      </td>
                      <td className="cell-main">{ACTION_LABEL[entry.action] ?? entry.action}</td>
                      <td>
                        {names[entry.entityId] ?? "Deleted record"}
                        <div className="cell-sub">{RECORD_KIND[entry.entityType]}</div>
                      </td>
                      <td>{details(entry, names)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
