import { useRef, useState, type FormEvent } from "react";
import { downloadFile } from "../api/client";
import { useMySupplier, useQuotes, useUploadQuote } from "../api/queries";
import { COST_FIELDS, type Quote, type Rfq } from "../api/types";
import { formatAmount, formatDateTime } from "../lib/format";
import { COST_FIELD_LABEL, EXTRACTION_STATUS } from "../lib/labels";
import { Badge } from "./Badge";
import { StateMessage } from "./StateMessage";

const MAX_BYTES = 30 * 1024 * 1024;

// The supplier's side of an RFQ: upload a cost breakdown workbook, watch it
// being read, and see every version sent so far. The API only ever returns
// this supplier's own quotes, so nothing is filtered here.
export function SupplierQuotePanel({ rfq, open }: { rfq: Rfq; open: boolean }) {
  const quotes = useQuotes(rfq._id);
  const upload = useUploadQuote(rfq._id);
  // A blocked company can still see its earlier quotes, but not send a new one.
  const blocked = useMySupplier(true).data?.state === "blocked";
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [shownId, setShownId] = useState<string | null>(null);

  function choose(chosen: File | null) {
    upload.reset();
    setFile(chosen);
    if (!chosen) setFileError("");
    else if (!chosen.name.toLowerCase().endsWith(".xlsx")) setFileError("Choose an Excel workbook (.xlsx).");
    else if (chosen.size > MAX_BYTES) setFileError("The file is larger than 30 MB.");
    else setFileError("");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!file) {
      setFileError("Choose a file first.");
      return;
    }
    if (fileError) return;
    upload.mutate(file, {
      onSuccess: (quote) => {
        setFile(null);
        setShownId(quote._id);
        if (fileInput.current) fileInput.current.value = "";
      },
    });
  }

  // Newest version first.
  const versions = [...(quotes.data ?? [])].sort((a, b) => b.version - a.version);
  const shown = versions.find((q) => q._id === shownId) ?? versions[0];

  return (
    <>
      <div className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Your quote</h2>
          {versions.length > 0 && (
            <span className="panel-note">
              {versions.length} {versions.length === 1 ? "version" : "versions"} sent
            </span>
          )}
        </div>

        {blocked ? (
          <div className="alert alert-warning">
            Your company is blocked at the moment. It cannot send quotes.
          </div>
        ) : open ? (
          <form className="upload" onSubmit={submit} noValidate>
            {upload.error && (
              <div className="alert alert-danger" role="alert">
                {upload.error.message}
              </div>
            )}
            <div className="field">
              <label htmlFor="quote-file">Cost breakdown workbook</label>
              <div className="upload-row">
                <input
                  id="quote-file"
                  ref={fileInput}
                  type="file"
                  accept=".xlsx"
                  className={`input input-file${fileError ? " input-invalid" : ""}`}
                  onChange={(e) => choose(e.target.files?.[0] ?? null)}
                />
                <button type="submit" className="btn btn-primary" disabled={upload.isPending}>
                  {upload.isPending ? "Uploading" : "Upload"}
                </button>
              </div>
              {fileError ? (
                <div className="field-error">{fileError}</div>
              ) : (
                <div className="field-hint">
                  Excel workbook (.xlsx), up to 30 MB. Each upload is kept as a new version. The newest one that can be read counts.
                </div>
              )}
            </div>
          </form>
        ) : (
          <div className="alert alert-info">This RFQ is closed. New quotes are no longer accepted.</div>
        )}

        {quotes.error ? (
          <div className="alert alert-danger" role="alert">
            Your quotes could not be loaded. {quotes.error.message}
          </div>
        ) : !quotes.data ? (
          <StateMessage>Loading</StateMessage>
        ) : versions.length === 0 ? (
          <StateMessage title="No quote sent yet">
            {open ? "Upload your cost breakdown workbook above." : "No quote was sent for this RFQ."}
          </StateMessage>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Version</th>
                  <th>Sent</th>
                  <th>File</th>
                  <th>Status</th>
                  <th className="num">Total unit price</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {versions.map((quote) => (
                  <VersionRow
                    key={quote._id}
                    quote={quote}
                    latest={quote === versions[0]}
                    shown={quote === shown}
                    onShow={() => setShownId(quote._id)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {shown && <VersionDetails quote={shown} />}
    </>
  );
}

const flagCount = (quote: Quote) =>
  COST_FIELDS.filter((f) => quote.fields[f].flag).length + (quote.currency.flag ? 1 : 0);

function VersionRow(props: { quote: Quote; latest: boolean; shown: boolean; onShow: () => void }) {
  const { quote, latest, shown, onShow } = props;
  const status = quote.extraction?.status ?? "done";
  const label = EXTRACTION_STATUS[status];
  const flags = status === "done" ? flagCount(quote) : 0;
  const total = quote.fields.totalUnitPrice.extracted;

  return (
    <tr className={shown ? "row-selected" : undefined}>
      <td>
        <span className="cell-main">Version {quote.version}</span>
        {latest && <div className="cell-sub">Newest</div>}
      </td>
      <td>{formatDateTime(quote.submittedAt)}</td>
      <td>
        {quote.fileId ? (
          <button
            type="button"
            className="link-button"
            onClick={() => downloadFile(quote.fileId!, quote.fileName ?? `quote-v${quote.version}.xlsx`)}
          >
            {quote.fileName ?? "Download"}
          </button>
        ) : (
          "Entered by hand"
        )}
      </td>
      <td>
        <Badge label={quote.source === "manual" ? "Received" : label.label} tone={label.tone} />
        {flags > 0 && (
          <div className="cell-sub">
            {flags} {flags === 1 ? "value" : "values"} to check
          </div>
        )}
      </td>
      <td className="num">
        {status === "done" && total !== null ? `${formatAmount(total)} ${quote.currency.extracted ?? ""}` : ""}
      </td>
      <td className="num">
        <button type="button" className="link-button" onClick={onShow} aria-pressed={shown}>
          {shown ? "Shown below" : "Show"}
        </button>
      </td>
    </tr>
  );
}

// What was read from one version, figure by figure, with the reason next to
// anything the reader was not sure about.
function VersionDetails({ quote }: { quote: Quote }) {
  const status = quote.extraction?.status ?? "done";
  const title = `Version ${quote.version}: what was read`;

  if (status === "queued" || status === "processing") {
    return (
      <div className="panel">
        <h2 className="panel-title">{title}</h2>
        <StateMessage title={EXTRACTION_STATUS[status].label}>
          This page updates by itself when the workbook has been read.
        </StateMessage>
      </div>
    );
  }
  if (status === "failed") {
    // The document service's own words, made to end with a full stop.
    const message = quote.extraction?.error?.message?.trim().replace(/\.$/, "");
    const reason = message ? `${message.charAt(0).toLowerCase()}${message.slice(1)}.` : "";
    return (
      <div className="panel">
        <h2 className="panel-title">{title}</h2>
        <div className="alert alert-danger" role="alert">
          The workbook could not be read{reason ? `: ${reason}` : "."} Correct the file and upload it again.
        </div>
      </div>
    );
  }

  const flags = flagCount(quote);
  return (
    <div className="panel">
      <div className="panel-header">
        <h2 className="panel-title">{title}</h2>
        <span className="panel-note">
          {flags === 0 ? "No problems found" : `${flags} ${flags === 1 ? "value" : "values"} to check`}
        </span>
      </div>
      {flags > 0 && (
        <div className="alert alert-warning">
          Some values could not be read with certainty. The buyer will check them. To correct one yourself, upload a
          new version.
        </div>
      )}
      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Value</th>
              <th>Cell</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            <tr className={quote.currency.flag ? "row-flagged" : undefined}>
              <td>Currency</td>
              <td className="num">{quote.currency.extracted ?? "Not given"}</td>
              <td></td>
              <td>{quote.currency.reason ?? ""}</td>
            </tr>
            {COST_FIELDS.map((name) => {
              const field = quote.fields[name];
              return (
                <tr key={name} className={field.flag ? "row-flagged" : undefined}>
                  <td>{COST_FIELD_LABEL[name]}</td>
                  <td className="num">{formatAmount(field.extracted)}</td>
                  <td>{field.cell ?? ""}</td>
                  <td>{field.reason ?? ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
