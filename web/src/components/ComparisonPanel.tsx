import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { useMemo, useState, type CSSProperties, type FormEvent } from "react";
import { downloadFile } from "../api/client";
import { useQuotes, useReviewQuote, useSuppliers } from "../api/queries";
import { COST_FIELDS, type CostField, type Quote, type Rfq } from "../api/types";
import { formatAmount, formatDateTime } from "../lib/format";
import { COST_FIELD_LABEL, EXTRACTION_STATUS } from "../lib/labels";
import { Badge } from "./Badge";
import { StateMessage } from "./StateMessage";

// The comparison grid: one column per invited supplier, one row per cost item,
// using each supplier's newest quote version. Staff only.
//
// A value the document service was not sure about is highlighted. The buyer
// types the right value into the cell and saves it; when no flagged value is
// left, the quote can be confirmed.

type Item = "currency" | CostField;
interface Row {
  item: Item;
  label: string;
}
const ROWS: Row[] = [
  { item: "currency", label: "Currency" },
  ...COST_FIELDS.map((f) => ({ item: f, label: COST_FIELD_LABEL[f] })),
];

interface SupplierColumn {
  supplierId: string;
  name: string;
  // The version that counts: the newest one whose file was not rejected.
  quote?: Quote;
  // Set when the supplier uploaded something newer that could not be read.
  failedLater?: Quote;
}

// TanStack Table works out the rows, columns and cells; the markup and the
// styles are ours. No optional features (sorting, paging) are switched on.
const features = tableFeatures({});
const helper = createColumnHelper<typeof features, Row>();

const isRead = (quote?: Quote): quote is Quote => !!quote && (quote.extraction?.status ?? "done") === "done";

export function ComparisonPanel({ rfq, canReview }: { rfq: Rfq; canReview: boolean }) {
  const quotes = useQuotes(rfq._id);
  const suppliers = useSuppliers(true);
  const review = useReviewQuote(rfq._id);

  const supplierColumns = useMemo<SupplierColumn[]>(() => {
    return (rfq.bidList ?? []).map((entry) => {
      // Newest first. A broken re-upload must not hide the good quote before it.
      const versions = (quotes.data ?? [])
        .filter((q) => q.supplierId === entry.supplierId)
        .sort((a, b) => b.version - a.version);
      const usable = versions.find((q) => q.extraction?.status !== "failed");
      return {
        supplierId: entry.supplierId,
        name: suppliers.data?.find((s) => s._id === entry.supplierId)?.name ?? "Supplier",
        quote: usable ?? versions[0],
        failedLater: usable && versions[0] !== usable ? versions[0] : undefined,
      };
    });
  }, [quotes.data, suppliers.data, rfq.bidList]);

  const columns = useMemo(
    () =>
      helper.columns([
        helper.accessor("label", { id: "item", header: "Item" }),
        ...supplierColumns.map((column) =>
          helper.display({
            id: column.supplierId,
            header: () => <SupplierHeader column={column} />,
            cell: ({ row }) => (
              <ValueCell
                quote={column.quote}
                item={row.original.item}
                canEdit={canReview}
                onSave={(value) =>
                  review.correct.mutateAsync({ quoteId: column.quote!._id, field: row.original.item, value })
                }
              />
            ),
          }),
        ),
      ]),
    // `review.correct.mutateAsync` is stable between renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [supplierColumns, canReview],
  );

  const table = useTable({ features, columns, data: ROWS });

  const received = supplierColumns.filter((c) => c.quote).length;
  const error = quotes.error ?? suppliers.error;

  return (
    <div className="panel">
      <div className="panel-header">
        <h2 className="panel-title">Quote comparison</h2>
        <span className="panel-note">
          {received} of {supplierColumns.length} suppliers have sent a quote
        </span>
      </div>
      {(review.correct.error ?? review.confirm.error) && (
        <div className="alert alert-danger" role="alert">
          {(review.correct.error ?? review.confirm.error)!.message}
        </div>
      )}
      {error ? (
        <div className="alert alert-danger" role="alert">
          The quotes could not be loaded. {error.message}
        </div>
      ) : !quotes.data || !suppliers.data ? (
        <StateMessage>Loading</StateMessage>
      ) : received === 0 ? (
        <StateMessage title="No quotes yet">Quotes appear here as soon as a supplier sends one.</StateMessage>
      ) : (
        <div className="table-scroll">
          <table
            className="table grid"
            style={{ "--grid-columns": supplierColumns.length } as CSSProperties}
          >
            <thead>
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id}>
                  {group.headers.map((header) => (
                    <th key={header.id} scope="col">
                      <table.FlexRender header={header} />
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => (
                <tr key={row.id} className={row.original.item === "totalUnitPrice" ? "row-total" : undefined}>
                  {row.getAllCells().map((cell) =>
                    cell.column.id === "item" ? (
                      <th key={cell.id} scope="row">
                        <table.FlexRender cell={cell} />
                      </th>
                    ) : (
                      <table.FlexRender key={cell.id} cell={cell} />
                    ),
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Sum of the parts</th>
                {supplierColumns.map((column) => (
                  <td key={column.supplierId}>
                    <SumCheck quote={column.quote} />
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">Review</th>
                {supplierColumns.map((column) => (
                  <td key={column.supplierId}>
                    <ReviewCell
                      quote={column.quote}
                      canReview={canReview}
                      busy={review.confirm.isPending}
                      onConfirm={() => review.confirm.mutate(column.quote!._id)}
                    />
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

function SupplierHeader({ column }: { column: SupplierColumn }) {
  const { quote } = column;
  const status = quote?.extraction?.status ?? "done";
  return (
    <>
      <div className="grid-supplier">{column.name}</div>
      {!quote ? (
        <div className="cell-sub">No quote yet</div>
      ) : (
        <div className="cell-sub">
          Version {quote.version}, {formatDateTime(quote.submittedAt)}
          {quote.fileId && (
            <>
              {" · "}
              <button
                type="button"
                className="link-button"
                onClick={() => downloadFile(quote.fileId!, quote.fileName ?? `quote-v${quote.version}.xlsx`)}
              >
                File
              </button>
            </>
          )}
        </div>
      )}
      {column.failedLater && (
        <div className="cell-sub">Version {column.failedLater.version} came later but could not be read.</div>
      )}
      {quote && status !== "done" && (
        <div className="grid-status">
          <Badge label={EXTRACTION_STATUS[status].label} tone={EXTRACTION_STATUS[status].tone} />
        </div>
      )}
    </>
  );
}

// One figure of one supplier's quote. Renders the whole <td>, because the
// highlight belongs to the cell.
function ValueCell(props: {
  quote?: Quote;
  item: Item;
  canEdit: boolean;
  onSave: (value: number | string) => Promise<unknown>;
}) {
  const { quote, item, canEdit, onSave } = props;
  if (!isRead(quote)) return <td className="grid-empty"></td>;

  const isCurrency = item === "currency";
  const field = isCurrency ? quote.currency : quote.fields[item];
  const value = field.corrected?.value ?? field.extracted;
  const shown = isCurrency ? ((value as string | null) ?? "Not given") : formatAmount(value as number | null);
  const open = !!field.flag && !field.corrected;
  const editable = canEdit && !!field.flag && !quote.confirmedAt;

  if (!field.flag) return <td className="num">{shown}</td>;

  const original = isCurrency
    ? ((field.extracted as string | null) ?? "nothing")
    : field.extracted === null
      ? "nothing"
      : formatAmount(field.extracted as number);

  return (
    <td className={open ? "grid-flagged" : "grid-checked"}>
      {editable ? (
        <EditValue key={String(value)} start={value} isCurrency={isCurrency} open={open} onSave={onSave} />
      ) : (
        <div className="num">{shown}</div>
      )}
      <div className="cell-sub">
        {open ? field.reason : `Checked by the buyer. The supplier sent ${original}.`}
      </div>
    </td>
  );
}

function EditValue(props: {
  start: number | string | null;
  isCurrency: boolean;
  open: boolean;
  onSave: (value: number | string) => Promise<unknown>;
}) {
  const { start, isCurrency, open, onSave } = props;
  const [text, setText] = useState(start === null ? "" : String(start));
  const [invalid, setInvalid] = useState(false);
  const [saving, setSaving] = useState(false);
  const changed = text.trim() !== (start === null ? "" : String(start));

  async function save(event: FormEvent) {
    event.preventDefault();
    const trimmed = text.trim();
    const value = isCurrency ? trimmed.toUpperCase() : Number(trimmed);
    const ok = isCurrency ? /^[A-Z]{3}$/.test(String(value)) : trimmed !== "" && Number.isFinite(value) && Number(value) >= 0;
    if (!ok) {
      setInvalid(true);
      return;
    }
    setSaving(true);
    await onSave(value).catch(() => {});
    setSaving(false);
  }

  return (
    <form className="grid-edit" onSubmit={save} noValidate>
      <input
        className={`input${invalid ? " input-invalid" : ""}`}
        inputMode={isCurrency ? "text" : "decimal"}
        maxLength={isCurrency ? 3 : 14}
        value={text}
        aria-label={isCurrency ? "Currency" : "Value"}
        onChange={(e) => {
          setText(e.target.value);
          setInvalid(false);
        }}
      />
      {/* An open flag can be accepted as it is; a checked one only saves a change. */}
      {(open || changed) && (
        <button type="submit" className="btn" disabled={saving}>
          {changed || start === null ? "Save" : "Accept"}
        </button>
      )}
      {invalid && <div className="field-error">{isCurrency ? "Use 3 letters, such as EUR." : "Enter a number."}</div>}
    </form>
  );
}

function SumCheck({ quote }: { quote?: Quote }) {
  if (!isRead(quote) || !quote.checks) return null;
  const { partsSum, totalMatches } = quote.checks;
  if (partsSum === null || totalMatches === null) return <span className="cell-sub">Cannot be checked yet</span>;
  return (
    <>
      <div className="num">{formatAmount(partsSum)}</div>
      <div className={`cell-sub num${totalMatches ? "" : " text-danger"}`}>
        {totalMatches ? "Matches the total" : "Differs from the total"}
      </div>
    </>
  );
}

function ReviewCell(props: { quote?: Quote; canReview: boolean; busy: boolean; onConfirm: () => void }) {
  const { quote, canReview, busy, onConfirm } = props;
  if (!quote) return null;
  const status = quote.extraction?.status ?? "done";
  if (status !== "done") {
    return (
      <span className="cell-sub">
        {status === "failed"
          ? "The file could not be read. The supplier has to upload it again."
          : "The file is still being read."}
      </span>
    );
  }
  if (quote.confirmedAt) {
    return (
      <>
        <Badge label="Confirmed" tone="success" />
        <div className="cell-sub">{formatDateTime(quote.confirmedAt)}</div>
      </>
    );
  }
  const left = quote.checks?.openFlags.length ?? 0;
  return (
    <>
      {canReview ? (
        <button type="button" className="btn btn-primary" disabled={left > 0 || busy} onClick={onConfirm}>
          Confirm quote
        </button>
      ) : (
        <Badge label="Not confirmed" tone="neutral" />
      )}
      {left > 0 && (
        <div className="cell-sub">
          {left} flagged {left === 1 ? "value" : "values"} to check first
        </div>
      )}
      {quote.escalatedAt && (
        <div className="cell-sub grid-overdue">
          Review overdue. Escalated to the manager on {formatDateTime(quote.escalatedAt)}.
        </div>
      )}
    </>
  );
}
