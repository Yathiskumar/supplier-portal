import { useState, type FormEvent } from "react";
import { useChangeSupplierState, useSuppliers } from "../api/queries";
import type { Supplier, SupplierState } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Badge } from "../components/Badge";
import { PageHeader } from "../components/PageHeader";
import { StateMessage } from "../components/StateMessage";
import { SUPPLIER_STATE } from "../lib/labels";

// The moves a manager can make from each state, with the word on the button.
// The API has the same table and is the one that enforces it; this copy only
// decides which buttons to draw.
//   candidate -> approved   the registration is approved
//   approved  -> active     the supplier has won business
//   any state -> blocked    and back to the state it was blocked from
function movesFor(supplier: Supplier): { to: SupplierState; label: string }[] {
  switch (supplier.state) {
    case "candidate":
      return [
        { to: "approved", label: "Approve" },
        { to: "blocked", label: "Block" },
      ];
    case "approved":
      return [
        { to: "active", label: "Mark as active" },
        { to: "blocked", label: "Block" },
      ];
    case "active":
      return [{ to: "blocked", label: "Block" }];
    case "blocked":
      return supplier.blockedFrom ? [{ to: supplier.blockedFrom, label: "Unblock" }] : [];
  }
}

// Staff only: every supplier and its state. The manager can change a state.
export function SuppliersPage() {
  const { user } = useAuth();
  const suppliers = useSuppliers(true);
  const change = useChangeSupplierState();
  const isManager = user?.role === "manager";

  // The supplier being blocked, while the reason is typed in.
  const [blocking, setBlocking] = useState<Supplier | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState(false);

  function move(supplier: Supplier, to: SupplierState) {
    if (to === "blocked") {
      change.reset();
      setBlocking(supplier);
      setReason("");
      setReasonError(false);
      return;
    }
    setBlocking(null);
    change.mutate({ supplierId: supplier._id, to });
  }

  function block(event: FormEvent) {
    event.preventDefault();
    if (!blocking) return;
    if (!reason.trim()) {
      setReasonError(true);
      return;
    }
    change.mutate(
      { supplierId: blocking._id, to: "blocked", reason: reason.trim() },
      { onSuccess: () => setBlocking(null) },
    );
  }

  return (
    <>
      <PageHeader
        title="Suppliers"
        subtitle={
          isManager
            ? "Approve, activate or block a supplier. Every change is written to the audit log."
            : "Only approved and active suppliers can be invited to an RFQ. The manager changes a supplier's state."
        }
      />
      <div className="panel">
        {change.error && (
          <div className="alert alert-danger" role="alert">
            The state was not changed. {change.error.message}
          </div>
        )}
        {blocking && (
          <form className="step-form step-form-top" onSubmit={block} noValidate>
            <div className="field">
              <label htmlFor="block-reason">Reason for blocking {blocking.name}</label>
              <textarea
                id="block-reason"
                className={`input${reasonError ? " input-invalid" : ""}`}
                rows={3}
                maxLength={500}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setReasonError(false);
                }}
                autoFocus
              />
              {reasonError ? (
                <div className="field-error">Enter a reason. It is kept in the audit log.</div>
              ) : (
                <div className="field-hint">
                  A blocked supplier cannot be invited or send quotes. The reason is kept in the audit log.
                </div>
              )}
            </div>
            <div className="step-actions">
              <button type="submit" className="btn btn-primary" disabled={change.isPending}>
                Block supplier
              </button>
              <button type="button" className="btn" onClick={() => setBlocking(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}
        {suppliers.error ? (
          <div className="alert alert-danger" role="alert">
            The suppliers could not be loaded. {suppliers.error.message}
          </div>
        ) : !suppliers.data ? (
          <StateMessage>Loading</StateMessage>
        ) : (
          <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Supplier</th>
                <th>Country</th>
                <th>Sites</th>
                <th>State</th>
                {isManager && <th>Change state</th>}
              </tr>
            </thead>
            <tbody>
              {suppliers.data.map((supplier) => {
                const state = SUPPLIER_STATE[supplier.state];
                return (
                  <tr key={supplier._id}>
                    <td className="cell-main">{supplier.name}</td>
                    <td>{supplier.country}</td>
                    <td>
                      {supplier.sites.map((site) => (
                        <div key={site._id}>
                          {site.name}
                          {site.supplierCode && <span className="cell-sub"> {site.supplierCode}</span>}
                        </div>
                      ))}
                    </td>
                    <td>
                      <Badge label={state.label} tone={state.tone} />
                      {supplier.state === "blocked" && supplier.blockedFrom && (
                        <div className="cell-sub">Was {SUPPLIER_STATE[supplier.blockedFrom].label.toLowerCase()}</div>
                      )}
                    </td>
                    {isManager && (
                      <td>
                        <div className="row-actions">
                          {movesFor(supplier).map((m) => (
                            <button
                              key={m.to}
                              type="button"
                              className="btn btn-sm"
                              disabled={change.isPending}
                              onClick={() => move(supplier, m.to)}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                      </td>
                    )}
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
