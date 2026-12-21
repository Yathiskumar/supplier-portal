import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { useClock, useCreateRfq, useParts } from "../api/queries";
import { useAuth } from "../auth/AuthContext";
import { PageHeader } from "../components/PageHeader";
import { StateMessage } from "../components/StateMessage";
import { toLocalInputValue } from "../lib/format";

const CURRENCIES = ["EUR", "USD", "GBP", "JPY", "INR"];
const DEFAULT_DAYS = 21; // suppliers normally get about three weeks

export function NewRfqPage() {
  const { user } = useAuth();
  const parts = useParts();
  const clock = useClock();

  const header = (
    <PageHeader
      title="New RFQ"
      breadcrumb={
        <>
          <Link to="/rfqs">RFQs</Link>
          <span>New RFQ</span>
        </>
      }
    />
  );

  // Only a buyer creates RFQs. The API enforces this too.
  if (user?.role !== "buyer") return <Navigate to="/rfqs" replace />;

  const error = parts.error ?? clock.error;
  if (error) {
    return (
      <>
        {header}
        <div className="alert alert-danger" role="alert">
          The form could not be loaded. {error.message}
        </div>
      </>
    );
  }
  if (!parts.data || !clock.data) {
    return (
      <>
        {header}
        <div className="panel">
          <StateMessage>Loading</StateMessage>
        </div>
      </>
    );
  }

  // The default deadline: 21 days from the portal's time, at 17:00.
  const defaultDeadline = new Date(new Date(clock.data.now).getTime() + DEFAULT_DAYS * 24 * 60 * 60 * 1000);
  defaultDeadline.setHours(17, 0, 0, 0);

  return (
    <>
      {header}
      <NewRfqForm
        parts={parts.data}
        now={new Date(clock.data.now)}
        defaultDeadline={toLocalInputValue(defaultDeadline)}
      />
    </>
  );
}

function NewRfqForm({
  parts,
  now,
  defaultDeadline,
}: {
  parts: { _id: string; partNumber: string; name: string }[];
  now: Date;
  defaultDeadline: string;
}) {
  const navigate = useNavigate();
  const createRfq = useCreateRfq();
  const [title, setTitle] = useState("");
  const [partId, setPartId] = useState(parts[0]?._id ?? "");
  const [currency, setCurrency] = useState(CURRENCIES[0]);
  const [deadline, setDeadline] = useState(defaultDeadline);
  const [errors, setErrors] = useState<{ title?: string; deadline?: string }>({});

  function submit(event: FormEvent) {
    event.preventDefault();
    // Checked here for a quick, clear message. The API checks the same rules again.
    const found: typeof errors = {};
    if (!title.trim()) found.title = "Enter a title.";
    if (!deadline || new Date(deadline) <= now) found.deadline = "The deadline must be in the future.";
    setErrors(found);
    if (found.title || found.deadline) return;

    createRfq.mutate(
      { title: title.trim(), partId, currency, deadline: new Date(deadline).toISOString() },
      { onSuccess: (rfq) => navigate(`/rfqs/${rfq._id}`) },
    );
  }

  return (
    <form className="panel form" onSubmit={submit} noValidate>
      <div className="panel-body">
        {createRfq.error && (
          <div className="alert alert-danger" role="alert">
            The RFQ could not be created. {createRfq.error.message}
          </div>
        )}
        <div className="field">
          <label htmlFor="title">Title</label>
          <input
            id="title"
            className={`input${errors.title ? " input-invalid" : ""}`}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
            autoFocus
          />
          {errors.title && <div className="field-error">{errors.title}</div>}
        </div>
        <div className="field">
          <label htmlFor="part">Part</label>
          <select id="part" className="input" value={partId} onChange={(e) => setPartId(e.target.value)}>
            {parts.map((part) => (
              <option key={part._id} value={part._id}>
                {part.partNumber} · {part.name}
              </option>
            ))}
          </select>
        </div>
        <div className="form-row">
          <div className="field">
            <label htmlFor="currency">Currency</label>
            <select id="currency" className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="deadline">Deadline</label>
            <input
              id="deadline"
              type="datetime-local"
              className={`input${errors.deadline ? " input-invalid" : ""}`}
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
            />
            {errors.deadline ? (
              <div className="field-error">{errors.deadline}</div>
            ) : (
              <div className="field-hint">Suppliers cannot submit a quote after this time.</div>
            )}
          </div>
        </div>
      </div>
      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={createRfq.isPending}>
          {createRfq.isPending ? "Creating RFQ" : "Create RFQ"}
        </button>
        <Link to="/rfqs" className="btn">
          Cancel
        </Link>
      </div>
    </form>
  );
}
