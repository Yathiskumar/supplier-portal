import { lazy, Suspense, useMemo } from "react";
import { Link, useParams } from "react-router";
import { ApiError } from "../api/client";
import { useClock, useParts, useRfq, useSuppliers } from "../api/queries";
import { useAuth } from "../auth/AuthContext";
import { Badge } from "../components/Badge";
import { BidListPanel } from "../components/BidListPanel";
import { ComparisonPanel } from "../components/ComparisonPanel";
import { PageHeader } from "../components/PageHeader";
import { RfqNextStep } from "../components/RfqNextStep";
import { StateMessage } from "../components/StateMessage";
import { SupplierQuotePanel } from "../components/SupplierQuotePanel";
import { formatDateTime, timeUntil } from "../lib/format";
import { INVITATION_STATUS, RFQ_STATUS } from "../lib/labels";

// The viewer brings three.js with it, which is large. It is loaded only when
// an RFQ page is opened, so the sign-in and list pages stay small.
const PartViewer = lazy(() => import("../viewer/PartViewer").then((m) => ({ default: m.PartViewer })));

export function RfqPage() {
  const { id = "" } = useParams();
  const { user } = useAuth();
  const rfq = useRfq(id);
  const parts = useParts();
  const clock = useClock();
  const isSupplier = user?.role === "supplier";
  const suppliers = useSuppliers(!!user && !isSupplier);

  // Who can discuss the model. Kept the same object between renders, so the
  // 3D viewer is not redrawn every time other data on this page refreshes.
  const status = rfq.data?.status;
  const bidList = rfq.data?.bidList;
  const discussion = useMemo(() => {
    if (!user || (status !== "sent" && status !== "closed")) return undefined;
    return {
      rfqId: id,
      canWrite: user.role !== "manager",
      threads: isSupplier
        ? []
        : (bidList ?? []).map((entry) => ({
            id: entry.supplierId,
            name: suppliers.data?.find((s) => s._id === entry.supplierId)?.name ?? "Supplier",
          })),
    };
  }, [user, status, bidList, suppliers.data, isSupplier, id]);
  const listName = isSupplier ? "Invitations" : "RFQs";

  const breadcrumb = (title: string) => (
    <>
      <Link to="/rfqs">{listName}</Link>
      <span>{title}</span>
    </>
  );

  const error = rfq.error ?? parts.error ?? clock.error;
  if (error) {
    // The API answers "not found" both for an RFQ that does not exist and for
    // one this user may not see, so the page cannot tell them apart either.
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <>
        <PageHeader title="RFQ" breadcrumb={breadcrumb("RFQ")} />
        {notFound ? (
          <div className="panel">
            <StateMessage title="RFQ not found">
              It does not exist, or you do not have access to it. <Link to="/rfqs">Back to {listName}</Link>
            </StateMessage>
          </div>
        ) : (
          <div className="alert alert-danger" role="alert">
            The RFQ could not be loaded. {error.message}
          </div>
        )}
      </>
    );
  }
  if (!rfq.data || !parts.data || !clock.data) {
    return (
      <>
        <PageHeader title="RFQ" breadcrumb={breadcrumb("RFQ")} />
        <div className="panel">
          <StateMessage>Loading</StateMessage>
        </div>
      </>
    );
  }

  const data = rfq.data;
  const part = parts.data.find((p) => p._id === data.partId);
  const statusLabel =
    isSupplier && (data.status === "sent" || data.status === "closed")
      ? INVITATION_STATUS[data.status]
      : RFQ_STATUS[data.status];

  return (
    <>
      <PageHeader
        title={data.title}
        badge={<Badge label={statusLabel.label} tone={statusLabel.tone} />}
        breadcrumb={breadcrumb(data.title)}
      />
      {user && !isSupplier && <RfqNextStep rfq={data} role={user.role} />}
      <div className="panel">
        <h2 className="panel-title">Details</h2>
        <dl className="details">
          <dt>Part</dt>
          <dd>{part ? `${part.partNumber} · ${part.name}` : "Unknown part"}</dd>
          <dt>Currency</dt>
          <dd>{data.currency}</dd>
          <dt>Deadline</dt>
          <dd>
            {formatDateTime(data.deadline)}
            {data.status !== "closed" && (
              <span className="cell-sub"> ({timeUntil(data.deadline, new Date(clock.data.now))})</span>
            )}
          </dd>
          {data.createdAt && (
            <>
              <dt>Created</dt>
              <dd>{formatDateTime(data.createdAt)}</dd>
            </>
          )}
          {data.approval && (
            <>
              <dt>Bid list approval</dt>
              <dd>
                {data.approval.decision === "approved" ? "Approved" : "Rejected"} on{" "}
                {formatDateTime(data.approval.decidedAt)}
                {data.approval.comment && <div className="cell-sub">Comment: {data.approval.comment}</div>}
              </dd>
            </>
          )}
          {data.sentAt && (
            <>
              <dt>Sent to suppliers</dt>
              <dd>{formatDateTime(data.sentAt)}</dd>
            </>
          )}
          {data.closedAt && (
            <>
              <dt>Closed</dt>
              <dd>{formatDateTime(data.closedAt)}</dd>
            </>
          )}
        </dl>
      </div>
      {part?.modelFile && (
        <Suspense
          fallback={
            <div className="panel">
              <StateMessage>Loading the 3D viewer</StateMessage>
            </div>
          }
        >
          <PartViewer part={part} discussion={discussion} />
        </Suspense>
      )}
      {isSupplier && (
        <SupplierQuotePanel
          rfq={data}
          open={data.status === "sent" && new Date(data.deadline) > new Date(clock.data.now)}
        />
      )}
      {!isSupplier && (data.status === "sent" || data.status === "closed") && (
        <ComparisonPanel rfq={data} canReview={user?.role === "buyer"} />
      )}
      {!isSupplier && <BidListPanel rfq={data} canEdit={user?.role === "buyer" && data.status === "draft"} />}
    </>
  );
}
