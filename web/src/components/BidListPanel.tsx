import { useEditBidList, useSuppliers } from "../api/queries";
import type { Rfq } from "../api/types";
import { canBeInvited, SUPPLIER_STATE } from "../lib/labels";
import { Badge } from "./Badge";
import { StateMessage } from "./StateMessage";

// The bid list: the suppliers invited to quote on this RFQ. Staff only.
//
// While the buyer can still edit it (a draft), every supplier is listed with a
// checkbox. A tick or untick is saved at once. After that the list is fixed and
// only the invited suppliers are shown.
export function BidListPanel({ rfq, canEdit }: { rfq: Rfq; canEdit: boolean }) {
  const suppliers = useSuppliers(true);
  const editBidList = useEditBidList(rfq._id);
  const invited = new Set(rfq.bidList?.map((b) => b.supplierId));

  const rows = (suppliers.data ?? []).filter((s) => canEdit || invited.has(s._id));

  return (
    <div className="panel table-scroll">
      <div className="panel-header">
        <h2 className="panel-title">Bid list</h2>
        <span className="panel-note">
          {canEdit
            ? `${invited.size} selected. Only approved and active suppliers can be invited.`
            : `${invited.size} ${invited.size === 1 ? "supplier" : "suppliers"}`}
        </span>
      </div>

      {editBidList.error && (
        <div className="alert alert-danger" role="alert">
          The bid list was not changed. {editBidList.error.message}
        </div>
      )}

      {suppliers.error ? (
        <div className="alert alert-danger" role="alert">
          The suppliers could not be loaded. {suppliers.error.message}
        </div>
      ) : !suppliers.data ? (
        <StateMessage>Loading</StateMessage>
      ) : rows.length === 0 ? (
        <StateMessage title="No suppliers on the bid list" />
      ) : (
        <table className="table">
          <thead>
            <tr>
              {canEdit && (
                <th className="check">
                  <span className="visually-hidden">Invite</span>
                </th>
              )}
              <th>Supplier</th>
              <th>Country</th>
              <th>State</th>
              <th>Sites</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((supplier) => {
              const state = SUPPLIER_STATE[supplier.state];
              const eligible = canBeInvited(supplier.state);
              const checkboxId = `invite-${supplier._id}`;
              return (
                <tr key={supplier._id} className={canEdit && !eligible ? "row-disabled" : undefined}>
                  {canEdit && (
                    <td className="check">
                      <input
                        id={checkboxId}
                        type="checkbox"
                        className="checkbox"
                        checked={invited.has(supplier._id)}
                        disabled={!eligible || editBidList.isPending}
                        onChange={(e) => editBidList.mutate({ supplierId: supplier._id, invite: e.target.checked })}
                      />
                    </td>
                  )}
                  <td className="cell-main">
                    {canEdit ? <label htmlFor={checkboxId}>{supplier.name}</label> : supplier.name}
                    {canEdit && !eligible && (
                      <div className="cell-sub">Cannot be invited while {state.label.toLowerCase()}</div>
                    )}
                    {!canEdit && !eligible && (
                      <div className="cell-sub">No longer eligible. The RFQ cannot move forward with this supplier.</div>
                    )}
                  </td>
                  <td>{supplier.country}</td>
                  <td>
                    <Badge label={state.label} tone={state.tone} />
                  </td>
                  <td>{supplier.sites.map((site) => site.name).join(", ")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
