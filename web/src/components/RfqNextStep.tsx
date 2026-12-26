import { useState, type FormEvent } from "react";
import { useRfqAction } from "../api/queries";
import type { Rfq, Role } from "../api/types";
import { formatDateTime } from "../lib/format";

// The bar at the top of an RFQ page: where the RFQ stands, and the one action
// this user can take next.
//
//   draft -> awaiting approval -> approved -> sent -> closed
//   buyer sends for approval, the manager approves or rejects, the buyer sends.
export function RfqNextStep({ rfq, role }: { rfq: Rfq; role: Role }) {
  const action = useRfqAction(rfq._id);
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState("");
  const [commentError, setCommentError] = useState(false);

  const isBuyer = role === "buyer";
  const isManager = role === "manager";
  const invited = rfq.bidList?.length ?? 0;
  const rejected = rfq.status === "draft" && rfq.approval?.decision === "rejected";

  function reject(event: FormEvent) {
    event.preventDefault();
    if (!comment.trim()) {
      setCommentError(true);
      return;
    }
    action.mutate({ action: "reject", comment: comment.trim() }, { onSuccess: () => setRejecting(false) });
  }

  let title: string;
  let text: string;
  let buttons = null;

  switch (rfq.status) {
    case "draft":
      title = rejected ? "The manager rejected the bid list" : "Draft";
      text = rejected
        ? `Reason: ${rfq.approval?.comment ?? "none given"}. Change the bid list and send it for approval again.`
        : invited === 0
          ? "Select at least one supplier in the bid list, then send it for approval."
          : "The bid list needs the manager's approval before the RFQ can be sent.";
      if (isBuyer) {
        buttons = (
          <button
            type="button"
            className="btn btn-primary"
            disabled={invited === 0 || action.isPending}
            onClick={() => action.mutate({ action: "submit" })}
          >
            Send for approval
          </button>
        );
      }
      break;
    case "pending_approval":
      title = "Awaiting approval";
      text = isManager
        ? "Check the bid list below, then approve or reject it."
        : "The manager has been asked to approve the bid list.";
      if (isManager && !rejecting) {
        buttons = (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={action.isPending}
              onClick={() => action.mutate({ action: "approve" })}
            >
              Approve bid list
            </button>
            <button type="button" className="btn" disabled={action.isPending} onClick={() => setRejecting(true)}>
              Reject
            </button>
          </>
        );
      }
      break;
    case "approved":
      title = "Bid list approved";
      text = isBuyer
        ? "The RFQ is ready to go to the suppliers on the bid list."
        : "The buyer can now send the RFQ to the suppliers.";
      if (isBuyer) {
        buttons = (
          <button
            type="button"
            className="btn btn-primary"
            disabled={action.isPending}
            onClick={() => action.mutate({ action: "send" })}
          >
            Send to suppliers
          </button>
        );
      }
      break;
    case "sent":
      title = "Sent to suppliers";
      text = `Suppliers can submit quotes until ${formatDateTime(rfq.deadline)}.`;
      break;
    case "closed":
      title = "Closed";
      text = "The deadline has passed. No more quotes are accepted.";
      break;
  }

  return (
    <div className="panel">
      {action.error && (
        <div className="alert alert-danger" role="alert">
          {action.error.message}
        </div>
      )}
      <div className="step">
        <div>
          <div className="step-title">{title}</div>
          <div className="step-text">{text}</div>
        </div>
        {buttons && <div className="step-actions">{buttons}</div>}
      </div>
      {rejecting && rfq.status === "pending_approval" && (
        <form className="step-form" onSubmit={reject} noValidate>
          <div className="field">
            <label htmlFor="reject-comment">Reason for rejecting</label>
            <textarea
              id="reject-comment"
              className={`input${commentError ? " input-invalid" : ""}`}
              rows={3}
              maxLength={500}
              value={comment}
              onChange={(e) => {
                setComment(e.target.value);
                setCommentError(false);
              }}
              autoFocus
            />
            {commentError ? (
              <div className="field-error">Enter a reason. The buyer sees it.</div>
            ) : (
              <div className="field-hint">The buyer sees this and can change the bid list.</div>
            )}
          </div>
          <div className="step-actions">
            <button type="submit" className="btn btn-primary" disabled={action.isPending}>
              Reject bid list
            </button>
            <button type="button" className="btn" onClick={() => setRejecting(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
