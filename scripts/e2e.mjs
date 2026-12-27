// End-to-end check against the running project.
//
// It plays the main flow through the real API, the same calls the web app makes:
//   buyer sends an RFQ -> supplier uploads a workbook with mistakes ->
//   the document service flags them -> buyer corrects -> buyer confirms.
//
// Run it while the project is up:
//   docker compose run --rm e2e          (no tools needed on your machine)
//   node scripts/e2e.mjs                 (needs Node.js 22 or newer)
//
// It prints PASS or FAIL for each step and exits with 1 if anything failed.
// It only adds data (one new RFQ per run) and never moves the test clock.

import { readFile } from "node:fs/promises";

const API = process.env.API_URL ?? "http://localhost:4000";
const PASSWORD = process.env.SEED_PASSWORD ?? "portal-demo-1";
const SAMPLE =
  process.env.SAMPLE_FILE ??
  new URL("../doc-service/samples/sample_3_missing_inconsistent.xlsx", import.meta.url);

let failed = 0;
function check(name, ok, detail = "") {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  return ok;
}
// A step the rest depends on. If it fails there is no point going on.
function must(name, ok, detail = "") {
  if (!check(name, ok, detail)) {
    console.log("\nStopped: the next steps need this one.");
    process.exit(1);
  }
}

async function call(method, path, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(API + path, { method, headers, body: form ?? (body && JSON.stringify(body)) });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON, keep null
  }
  return { status: res.status, json };
}

async function signIn(email) {
  const res = await call("POST", "/auth/login", { body: { email, password: PASSWORD } });
  must(`sign in as ${email}`, res.status === 200, `HTTP ${res.status}`);
  return res.json.token;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- start

console.log(`End-to-end check against ${API}\n`);

try {
  await fetch(`${API}/clock`);
} catch {
  console.log(`FAIL  the API does not answer at ${API}. Start the project first: docker compose up --build`);
  process.exit(1);
}

const buyer = await signIn("buyer@portal.test");
const manager = await signIn("manager@portal.test");
const cobalt = await signIn("cobalt@supplier.test");
const borealis = await signIn("borealis@supplier.test");

// ---------------------------------------------------------------- 1. the RFQ

const parts = await call("GET", "/parts", { token: buyer });
const suppliers = await call("GET", "/suppliers", { token: buyer });
const clock = await call("GET", "/clock", { token: buyer });
const bySite = (name) => suppliers.json.suppliers.find((s) => s.name.startsWith(name))?._id;
const deadline = new Date(new Date(clock.json.now).getTime() + 21 * 24 * 60 * 60 * 1000);

const created = await call("POST", "/rfqs", {
  token: buyer,
  body: {
    title: `End-to-end check ${new Date().toISOString().slice(0, 19).replace("T", " ")}`,
    partId: parts.json.parts[0]._id,
    currency: "EUR",
    deadline: deadline.toISOString(),
  },
});
must("buyer creates an RFQ", created.status === 201, `HTTP ${created.status}`);
const rfqId = created.json.rfq._id;

for (const name of ["Borealis", "Cobalt"]) {
  const added = await call("POST", `/rfqs/${rfqId}/bid-list`, { token: buyer, body: { supplierId: bySite(name) } });
  must(`buyer adds ${name} to the bid list`, added.status === 200, `HTTP ${added.status}`);
}
const submitted = await call("POST", `/rfqs/${rfqId}/submit`, { token: buyer });
must("buyer sends the bid list for approval", submitted.status === 200, `HTTP ${submitted.status}`);
const approved = await call("POST", `/rfqs/${rfqId}/approve`, { token: manager });
must("manager approves the bid list", approved.status === 200, `HTTP ${approved.status}`);
const sent = await call("POST", `/rfqs/${rfqId}/send`, { token: buyer });
must("buyer sends the RFQ to the suppliers", sent.status === 200 && sent.json.rfq.status === "sent", `status ${sent.json?.rfq?.status}`);

// ---------------------------------------------------------------- 2. upload

const form = new FormData();
form.append(
  "file",
  new Blob([await readFile(SAMPLE)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  }),
  "sample_3_missing_inconsistent.xlsx",
);
const upload = await call("POST", `/rfqs/${rfqId}/quotes/upload`, { token: cobalt, form });
must(
  "supplier uploads a workbook; the API answers at once with status queued",
  upload.status === 202 && upload.json.quote.extraction.status === "queued",
  `HTTP ${upload.status}`,
);
const quoteId = upload.json.quote._id;

// The file is read in the background. Ask until it is done (up to 60 seconds).
let status = "queued";
for (let i = 0; i < 60 && status !== "done" && status !== "failed"; i += 1) {
  await sleep(1000);
  status = (await call("GET", `/quotes/${quoteId}`, { token: cobalt })).json.quote.extraction.status;
}
must("the document service reads the file in the background", status === "done", `status ${status}`);

// ---------------------------------------------------------------- 3. flags

let quote = (await call("GET", `/quotes/${quoteId}`, { token: buyer })).json.quote;
const flagged = quote.checks.openFlags;
must("the mistakes in the workbook are flagged for the buyer", flagged.length > 0, `flagged: ${flagged.join(", ") || "none"}`);

const early = await call("POST", `/quotes/${quoteId}/confirm`, { token: buyer });
check("confirming is refused while flags are open", early.status === 409 && early.json.error.code === "OPEN_FLAGS", `HTTP ${early.status}`);

const other = await call("GET", `/quotes/${quoteId}`, { token: borealis });
check("another supplier cannot read this quote", other.status === 404, `HTTP ${other.status}`);

// ---------------------------------------------------------------- 4. correction

// The buyer checks each flagged figure. Here: keep the supplier's number where
// there is one, use 0 where it is missing, then make the total add up.
const originals = Object.fromEntries(Object.entries(quote.fields).map(([name, f]) => [name, f.extracted]));
const components = ["material", "process", "overhead", "tooling", "logistics", "margin"];
let allCorrected = true;
for (const field of flagged.filter((f) => f !== "totalUnitPrice")) {
  const value = field === "currency" ? (quote.currency.extracted ?? "EUR") : (quote.fields[field].extracted ?? 0);
  const res = await call("PATCH", `/quotes/${quoteId}/fields/${field}`, { token: buyer, body: { value } });
  if (res.status !== 200) allCorrected = false;
  else quote = res.json.quote;
}
if (flagged.includes("totalUnitPrice")) {
  const sum = components.reduce((s, f) => s + (quote.fields[f].corrected?.value ?? quote.fields[f].extracted ?? 0), 0);
  const res = await call("PATCH", `/quotes/${quoteId}/fields/totalUnitPrice`, {
    token: buyer,
    body: { value: Math.round(sum * 10000) / 10000 },
  });
  if (res.status !== 200) allCorrected = false;
  else quote = res.json.quote;
}
must("buyer corrects every flagged figure", allCorrected && quote.checks.openFlags.length === 0, `${flagged.length} corrected`);
check(
  "the supplier's original figures are kept next to the corrections",
  Object.entries(originals).every(([name, value]) => quote.fields[name].extracted === value),
);
const supplierView = (await call("GET", `/quotes/${quoteId}`, { token: cobalt })).json.quote;
check(
  "the supplier does not see the buyer's corrections",
  Object.values(supplierView.fields).every((f) => f.corrected === undefined),
);

// ---------------------------------------------------------------- 5. confirmation

const confirmed = await call("POST", `/quotes/${quoteId}/confirm`, { token: buyer });
must("buyer confirms the quote", confirmed.status === 200 && Boolean(confirmed.json.quote.confirmedAt), `HTTP ${confirmed.status}`);
const again = await call("POST", `/quotes/${quoteId}/confirm`, { token: buyer });
check("a confirmed quote cannot be confirmed or changed again", again.status === 409, `HTTP ${again.status}`);

// ---------------------------------------------------------------- 6. audit log

const audit = await call("GET", `/audit?entityType=quote&entityId=${quoteId}`, { token: manager });
const actions = audit.json.entries.map((e) => e.action);
check(
  "every step is in the audit log",
  ["quote.submitted", "quote.field_corrected", "quote.confirmed"].every((a) => actions.includes(a)),
  `${actions.length} entries for this quote`,
);
const chain = await call("GET", "/audit/verify", { token: manager });
check("the audit log's hash chain is unbroken", chain.status === 200 && chain.json.ok === true, `${chain.json?.entries} entries checked`);

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
