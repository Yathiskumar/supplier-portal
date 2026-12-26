import { Link } from "react-router";
import { useClock, useMySupplier, useEscalations, useNotices, useParts, useRfqs } from "../api/queries";
import { useAuth } from "../auth/AuthContext";
import { Badge } from "../components/Badge";
import { PageHeader } from "../components/PageHeader";
import { StateMessage } from "../components/StateMessage";
import { SupplierStateNotice } from "../components/SupplierStateNotice";
import { formatDateTime, timeUntil } from "../lib/format";
import { INVITATION_STATUS, RFQ_STATUS } from "../lib/labels";

// One page for both sides. Staff see every RFQ with its internal status.
// A supplier sees only the RFQs sent to it: the API decides that, not this page.
export function RfqListPage() {
  const { user } = useAuth();
  const rfqs = useRfqs();
  const parts = useParts();
  const clock = useClock();
  const isSupplier = user?.role === "supplier";
  const mySupplier = useMySupplier(isSupplier);
  const notices = useNotices(isSupplier);
  const escalations = useEscalations(!!user && !isSupplier);

  const header = isSupplier ? (
    <PageHeader title="Invitations" subtitle="Requests for quotation sent to your company" />
  ) : (
    <PageHeader
      title="RFQs"
      subtitle="Requests for quotation"
      actions={
        user?.role === "buyer" && (
          <Link to="/rfqs/new" className="btn btn-primary">
            New RFQ
          </Link>
        )
      }
    />
  );

  const error = rfqs.error ?? parts.error ?? clock.error;
  if (error) {
    return (
      <>
        {header}
        <div className="alert alert-danger" role="alert">
          The list could not be loaded. {error.message}
        </div>
      </>
    );
  }
  if (!rfqs.data || !parts.data || !clock.data) {
    return (
      <>
        {header}
        <div className="panel">
          <StateMessage>Loading</StateMessage>
        </div>
      </>
    );
  }

  const partById = new Map(parts.data.map((p) => [p._id, p]));
  const now = new Date(clock.data.now);

  return (
    <>
      {header}
      <SupplierStateNotice supplier={mySupplier.data} />
      {notices.data && notices.data.length > 0 && (
        <div className="panel">
          <h2 className="panel-title">Reminders</h2>
          <ul className="notice-list">
            {notices.data.map((notice) => (
              <li key={notice._id}>
                <div>
                  Quotes for <Link to={`/rfqs/${notice.rfqId}`}>{notice.rfqTitle}</Link> are due by{" "}
                  {formatDateTime(notice.deadline)}. No quote had been received from your company.
                </div>
                <div className="cell-sub">{formatDateTime(notice.createdAt)}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {escalations.data && escalations.data.length > 0 && (
        <div className="panel">
          <h2 className="panel-title">Overdue quote reviews</h2>
          <ul className="notice-list">
            {escalations.data.map((item) => (
              <li key={item.quoteId}>
                <div>
                  The quote from {item.supplierName} for <Link to={`/rfqs/${item.rfqId}`}>{item.rfqTitle}</Link> has
                  not been confirmed. It was received on {formatDateTime(item.submittedAt)}.
                </div>
                <div className="cell-sub">Escalated to the manager on {formatDateTime(item.escalatedAt)}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="panel table-scroll">
        {rfqs.data.length === 0 ? (
          <StateMessage title={isSupplier ? "No invitations yet" : "No RFQs yet"}>
            {isSupplier
              ? "An RFQ appears here when a buyer sends one to your company."
              : user?.role === "buyer"
                ? "Select New RFQ to create the first one."
                : "RFQs appear here once a buyer creates them."}
          </StateMessage>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>RFQ</th>
                <th>Part</th>
                <th>Status</th>
                {!isSupplier && <th className="num">Suppliers</th>}
                <th>Currency</th>
                <th>Deadline</th>
              </tr>
            </thead>
            <tbody>
              {rfqs.data.map((rfq) => {
                const part = partById.get(rfq.partId);
                const status =
                  isSupplier && (rfq.status === "sent" || rfq.status === "closed")
                    ? INVITATION_STATUS[rfq.status]
                    : RFQ_STATUS[rfq.status];
                return (
                  <tr key={rfq._id}>
                    <td className="cell-main">
                      <Link to={`/rfqs/${rfq._id}`}>{rfq.title}</Link>
                    </td>
                    <td>
                      <div>{part?.partNumber ?? "Unknown part"}</div>
                      {part && <div className="cell-sub">{part.name}</div>}
                    </td>
                    <td>
                      <Badge label={status.label} tone={status.tone} />
                    </td>
                    {!isSupplier && <td className="num">{rfq.bidList?.length ?? 0}</td>}
                    <td>{rfq.currency}</td>
                    <td>
                      <div>{formatDateTime(rfq.deadline)}</div>
                      {rfq.status !== "closed" && <div className="cell-sub">{timeUntil(rfq.deadline, now)}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
