import { readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { advanceClock } from "../src/clock";
import { config } from "../src/config";
import { runDueJobs } from "../src/jobs/worker";
import { AuditLog } from "../src/models/auditLog";
import { Job } from "../src/models/job";
import { Quote } from "../src/models/quote";
import {
  app,
  bearer,
  connectTestDb,
  createSentRfq,
  disconnectTestDb,
  login,
  resetData,
  SAMPLE_FIELDS,
} from "./helpers";

// The real sample workbook, and what the real document service returns for it.
// The fixtures were produced by posting the samples to the service's /extract route.
const WORKBOOK = readFileSync(path.join(__dirname, "../../doc-service/samples/sample_3_missing_inconsistent.xlsx"));
const fixture = (name: string) => JSON.parse(readFileSync(path.join(__dirname, "fixtures", name), "utf8"));
const MESSY_RESULT = fixture("extract_sample_3_missing_inconsistent.json");
const CLEAN_RESULT = fixture("extract_sample_1_clean.json");

// ---------------------------------------------------------------- fake document service
// Stands in for the Python service: records what the API sends and answers 202.
const received: { token: string; body: string }[] = [];
let serviceUp = true;
const fakeService = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    if (!serviceUp) {
      res.writeHead(503).end();
      return;
    }
    received.push({ token: String(req.headers["x-service-token"]), body: Buffer.concat(chunks).toString("latin1") });
    res.writeHead(202, { "content-type": "application/json" }).end('{"status":"accepted"}');
  });
});

let buyer: string, manager: string, a: string, b: string, outsider: string, rfqId: string;

beforeAll(async () => {
  await connectTestDb("upload");
  await new Promise<void>((resolve) => fakeService.listen(0, "127.0.0.1", resolve));
  config.DOC_SERVICE_URL = `http://127.0.0.1:${(fakeService.address() as AddressInfo).port}`;
  config.FILES_DIR = await mkdtemp(path.join(tmpdir(), "portal-files-"));
});
afterAll(async () => {
  await disconnectTestDb();
  await new Promise((resolve) => fakeService.close(resolve));
});
beforeEach(async () => {
  await resetData();
  received.length = 0;
  serviceUp = true;
  [buyer, manager, a, b, outsider] = await Promise.all([
    login("buyer"),
    login("manager"),
    login("approved"),
    login("active"),
    login("candidate"),
  ]);
  rfqId = await createSentRfq(buyer, manager);
});

// ---------------------------------------------------------------- helpers
const uploadAs = (token: string, file: Buffer = WORKBOOK) =>
  request(app).post(`/rfqs/${rfqId}/quotes/upload`).set(...bearer(token)).attach("file", file, "cost breakdown.xlsx");

const callback = (quoteId: string, body: object, token = config.DOC_SERVICE_TOKEN) =>
  request(app).post(`/internal/extractions/${quoteId}`).set("x-service-token", token).send(body);

const getQuote = async (token: string, id: string) =>
  (await request(app).get(`/quotes/${id}`).set(...bearer(token)).expect(200)).body.quote;

const correct = (token: string, id: string, field: string, value: number | string) =>
  request(app).patch(`/quotes/${id}/fields/${field}`).set(...bearer(token)).send({ value });

async function waitFor(check: () => Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timed out waiting for: ${what}`);
}
const extractionStatus = async (id: string) => (await Quote.findById(id))!.extraction!.status;
const jobOf = async (id: string) => (await Job.findOne({ type: "doc.extract", targetId: id }))!;
// Lets a job that is waiting for its retry time run now.
const skipRetryWait = () => Job.updateMany({}, { $unset: { retryAfter: "" } });

// Uploads as supplier A and waits until the worker has handed the file to the service.
async function uploadAndSend(): Promise<string> {
  const id = (await uploadAs(a).expect(202)).body.quote._id;
  await waitFor(async () => (await extractionStatus(id)) === "processing", "file sent to the document service");
  return id;
}
// Uploads, sends, and delivers the given result through the callback route.
async function uploadAndFinish(result: object = MESSY_RESULT): Promise<string> {
  const id = await uploadAndSend();
  await callback(id, { status: "done", result }).expect(200);
  return id;
}

// ---------------------------------------------------------------- tests
describe("upload: from the supplier's file to extracted fields", () => {
  it("answers at once with status queued, then hands the file to the document service", async () => {
    const res = await uploadAs(a).expect(202);
    expect(res.body.quote).toMatchObject({ version: 1, source: "upload", extraction: { status: "queued" } });

    const id = res.body.quote._id;
    await waitFor(async () => (await extractionStatus(id)) === "processing", "status processing");

    expect(received).toHaveLength(1);
    expect(received[0].token).toBe(config.DOC_SERVICE_TOKEN);
    expect(received[0].body).toContain(id); // the job ID
    expect(received[0].body).toContain("EUR"); // the RFQ's currency
    expect(received[0].body).toContain(WORKBOOK.toString("latin1")); // the file itself
  });

  it("stores the result posted back by the document service, flags included", async () => {
    const id = await uploadAndSend();
    const res = await callback(id, { status: "done", result: MESSY_RESULT }).expect(200);
    expect(res.body).toEqual({ ok: true, applied: true });

    const quote = await getQuote(buyer, id);
    expect(quote.extraction.status).toBe("done");
    expect(quote.currency).toMatchObject({ extracted: "USD", flag: "CURRENCY_MISMATCH" });
    // The row for the RFQ's part (P-1001) was taken from the workbook.
    expect(quote.fields.material).toMatchObject({ extracted: 13.1, confidence: 1, cell: "B8" });
    expect(quote.fields.tooling).toMatchObject({ extracted: null, flag: "MISSING" });
    expect(quote.fields.margin).toMatchObject({ extracted: null, flag: "NOT_A_NUMBER", raw: "TBD" });
    expect(quote.fields.logistics).toMatchObject({ extracted: 1.5, flag: "PARSED_FROM_TEXT" });
    expect(quote.fields.totalUnitPrice).toMatchObject({ extracted: 24, flag: "TOTAL_UNVERIFIED" });
    expect(quote.checks.openFlags).toEqual(["tooling", "logistics", "margin", "totalUnitPrice", "currency"]);

    expect((await jobOf(id)).status).toBe("done");
    expect(await AuditLog.countDocuments({ action: "quote.extraction_finished", entityId: id })).toBe(1);
  });

  it("lets the supplier follow the status of its own upload", async () => {
    const id = (await uploadAs(a).expect(202)).body.quote._id;
    await waitFor(async () => (await extractionStatus(id)) === "processing", "status processing");
    expect((await getQuote(a, id)).extraction.status).toBe("processing");

    await callback(id, { status: "done", result: CLEAN_RESULT }).expect(200);
    const done = await getQuote(a, id);
    expect(done.extraction.status).toBe("done");
    expect(done.fields.totalUnitPrice.extracted).toBe(24.75);

    await request(app).get(`/quotes/${id}`).set(...bearer(b)).expect(404); // not the other supplier's business
  });

  it("marks a broken workbook as failed, with the reason, and nothing crashes", async () => {
    const id = await uploadAndSend();
    const error = { code: "NOT_A_WORKBOOK", message: "The file is not a readable .xlsx workbook" };
    await callback(id, { status: "failed", error }).expect(200);

    const quote = await getQuote(a, id);
    expect(quote.extraction).toMatchObject({ status: "failed", error });
    const res = await correct(buyer, id, "tooling", 1).expect(409);
    expect(res.body.error.code).toBe("NOT_READY");
  });

  it("fails the extraction if the workbook has no row for the RFQ's part", async () => {
    const id = await uploadAndSend();
    const otherParts = structuredClone(MESSY_RESULT);
    otherParts.rows[0].partNumber = "X-1";
    otherParts.rows[1].partNumber = "X-2";
    await callback(id, { status: "done", result: otherParts }).expect(200);

    expect((await getQuote(a, id)).extraction).toMatchObject({ status: "failed", error: { code: "PART_NOT_FOUND" } });
  });

  it("each upload is a new version, and earlier versions are untouched", async () => {
    const first = await uploadAndFinish(MESSY_RESULT);
    const second = await uploadAndFinish(CLEAN_RESULT);

    const versions = (await request(app).get(`/rfqs/${rfqId}/quotes`).set(...bearer(a)).expect(200)).body.quotes;
    expect(versions.map((q: any) => [q._id, q.version])).toEqual([[first, 1], [second, 2]]);
    expect(versions[0].fields.tooling.flag).toBe("MISSING");
    expect(versions[1].fields.tooling.extracted).toBe(1.2);
  });

  it("refuses an upload from a supplier that was not invited, from staff, and with no file", async () => {
    await uploadAs(outsider).expect(404);
    await uploadAs(buyer).expect(403);
    await request(app).post(`/rfqs/${rfqId}/quotes/upload`).set(...bearer(a)).expect(400);
    expect(await Quote.countDocuments()).toBe(0);
  });
});

describe("the callback route", () => {
  it("refuses a missing or wrong service token, and a user token", async () => {
    const id = await uploadAndSend();
    const body = { status: "done", result: CLEAN_RESULT };

    await request(app).post(`/internal/extractions/${id}`).send(body).expect(401);
    await callback(id, body, "wrong-token").expect(401);
    await request(app).post(`/internal/extractions/${id}`).set(...bearer(manager)).send(body).expect(401);
    expect(await extractionStatus(id)).toBe("processing");
  });

  it("applies a result only once", async () => {
    const id = await uploadAndFinish(MESSY_RESULT);

    // A late duplicate with different content changes nothing.
    const res = await callback(id, { status: "done", result: CLEAN_RESULT }).expect(200);
    expect(res.body.applied).toBe(false);
    expect((await getQuote(buyer, id)).fields.tooling.flag).toBe("MISSING");
  });

  it("rejects a body that does not follow the contract, and an unknown quote", async () => {
    const id = await uploadAndSend();
    await callback(id, { status: "done", result: { rows: "nope" } }).expect(400);
    await callback(id, { status: "weird" }).expect(400);
    await callback("000000000000000000000000", { status: "done", result: CLEAN_RESULT }).expect(404);
  });
});

describe("when the document service is down", () => {
  it("still accepts the upload, keeps it queued, and sends it when the service is back", async () => {
    serviceUp = false;
    const id = (await uploadAs(a).expect(202)).body.quote._id;
    await waitFor(async () => (await jobOf(id)).attempts === 1 && (await jobOf(id)).status === "pending", "first failed try");

    expect(await extractionStatus(id)).toBe("queued");
    expect((await getQuote(a, id)).extraction.status).toBe("queued"); // what the supplier sees
    expect((await jobOf(id)).retryAfter!.getTime()).toBeGreaterThan(Date.now()); // a retry is scheduled

    serviceUp = true;
    await skipRetryWait();
    await runDueJobs();
    expect(await extractionStatus(id)).toBe("processing");
    expect(received).toHaveLength(1);
  });

  it("a quote uploaded before the deadline still counts if it is read after the deadline", async () => {
    serviceUp = false;
    const id = (await uploadAs(a).expect(202)).body.quote._id;
    await waitFor(async () => (await jobOf(id)).attempts === 1, "first failed try");

    await advanceClock(22 * 24 * 60 * 60 * 1000); // the deadline passes while the service is down
    serviceUp = true;
    await skipRetryWait();
    await runDueJobs(); // closes the RFQ and sends the waiting file

    await callback(id, { status: "done", result: CLEAN_RESULT }).expect(200);
    const quote = await getQuote(buyer, id);
    expect(quote.extraction.status).toBe("done");
    expect(new Date(quote.submittedAt).getTime()).toBeLessThan(Date.now() + 1000); // stamped at upload time

    // A new upload after the deadline is refused.
    const late = await uploadAs(b).expect(409);
    expect(late.body.error.code).toBe("SUBMISSIONS_CLOSED");
  });

  it("sends the file again if the service accepted it but never reported back", async () => {
    const id = await uploadAndSend();
    expect(received).toHaveLength(1);

    // Pretend the hand-off happened two minutes ago and nothing came back.
    await Quote.updateOne({ _id: id }, { $set: { "extraction.sentAt": new Date(Date.now() - 120_000) } });
    await skipRetryWait();
    await runDueJobs();

    expect(received).toHaveLength(2);
    expect(await extractionStatus(id)).toBe("processing");
  });

  it("does not send the file again while a report is still expected", async () => {
    const id = await uploadAndSend();
    await skipRetryWait();
    await runDueJobs();
    expect(received).toHaveLength(1);
    expect((await jobOf(id)).status).toBe("pending"); // the watchdog is still waiting
  });

  it("gives up after its last retry and tells the supplier to upload again", async () => {
    serviceUp = false;
    const id = (await uploadAs(a).expect(202)).body.quote._id;
    await waitFor(async () => (await jobOf(id)).attempts === 1 && (await jobOf(id)).status === "pending", "first failed try");

    await Job.updateMany({}, { $set: { attempts: 39 }, $unset: { retryAfter: "" } });
    await runDueJobs(); // attempt 40 of 40

    expect((await jobOf(id)).status).toBe("failed");
    expect((await getQuote(a, id)).extraction).toMatchObject({
      status: "failed",
      error: { code: "SERVICE_UNAVAILABLE" },
    });
  });
});

describe("buyer review: corrections and confirmation", () => {
  it("stores a correction next to the original value, which is never overwritten", async () => {
    const id = await uploadAndFinish();
    const res = await correct(buyer, id, "logistics", 1.6).expect(200);

    const field = res.body.quote.fields.logistics;
    expect(field.extracted).toBe(1.5); // what the supplier sent
    expect(field.raw).toBe("1.50 USD");
    expect(field.corrected.value).toBe(1.6); // what the buyer decided
    expect(field.corrected.by).toBeTruthy();
    expect(field.corrected.at).toBeTruthy();
    expect(res.body.quote.checks.openFlags).not.toContain("logistics");
  });

  it("only the buyer can correct, and the supplier never sees corrections", async () => {
    const id = await uploadAndFinish();
    await correct(a, id, "tooling", 1).expect(403);
    await correct(manager, id, "tooling", 1).expect(403);
    await correct(buyer, id, "tooling", 1.1).expect(200);
    await correct(buyer, id, "currency", "eur").expect(200);

    const forSupplier = await getQuote(a, id);
    expect(forSupplier.fields.tooling.flag).toBe("MISSING"); // it sees the flag on its own file
    expect(forSupplier.fields.tooling).not.toHaveProperty("corrected");
    expect(forSupplier.currency).not.toHaveProperty("corrected");
    expect(forSupplier).not.toHaveProperty("checks");
  });

  it("rejects a correction that is not a number, or a field that does not exist", async () => {
    const id = await uploadAndFinish();
    await correct(buyer, id, "tooling", "abc").expect(400);
    await correct(buyer, id, "tooling", -1).expect(400);
    await correct(buyer, id, "currency", 5).expect(400);
    await correct(buyer, id, "password", 1).expect(404);
  });

  it("cannot be confirmed until every flagged field has been checked", async () => {
    const id = await uploadAndFinish();
    const confirm = () => request(app).post(`/quotes/${id}/confirm`).set(...bearer(buyer));

    const blocked = await confirm().expect(409);
    expect(blocked.body.error.code).toBe("OPEN_FLAGS");
    expect(blocked.body.error.message).toContain("tooling");

    await correct(buyer, id, "tooling", 1.1).expect(200);
    await correct(buyer, id, "margin", 1.2).expect(200);
    await correct(buyer, id, "logistics", 1.5).expect(200); // same value: accepted as read
    await correct(buyer, id, "currency", "EUR").expect(200);
    expect((await confirm().expect(409)).body.error.message).toBe("Check these flagged fields first: totalUnitPrice");

    const last = await correct(buyer, id, "totalUnitPrice", 25).expect(200);
    // With the corrections in, the total now equals the sum of its parts.
    expect(last.body.quote.checks).toEqual({ openFlags: [], partsSum: 25, total: 25, totalMatches: true });

    const confirmed = await confirm().expect(200);
    expect(confirmed.body.quote.confirmedAt).toBeTruthy();

    // A confirmed quote is closed to further changes.
    expect((await correct(buyer, id, "tooling", 9).expect(409)).body.error.code).toBe("ALREADY_CONFIRMED");
    expect((await confirm().expect(409)).body.error.code).toBe("ALREADY_CONFIRMED");
  });

  it("a clean workbook can be confirmed straight away", async () => {
    const id = await uploadAndFinish(CLEAN_RESULT);
    await request(app).post(`/quotes/${id}/confirm`).set(...bearer(buyer)).expect(200);
  });

  it("audits every correction and the confirmation", async () => {
    const id = await uploadAndFinish(CLEAN_RESULT);
    await correct(buyer, id, "material", 12.5).expect(200);
    await request(app).post(`/quotes/${id}/confirm`).set(...bearer(buyer)).expect(200);

    const entries = await AuditLog.find({ entityId: id }).sort({ _id: 1 });
    expect(entries.map((e) => e.action)).toEqual([
      "quote.submitted",
      "quote.extraction_finished",
      "quote.field_corrected",
      "quote.confirmed",
    ]);
    expect(entries[2]).toMatchObject({ from: "12.4", to: "12.5", actorRole: "buyer" });
    expect(entries[2].meta).toEqual({ field: "material" });
  });

  it("flags a typed-in quote whose currency differs from the RFQ's", async () => {
    const res = await request(app)
      .post(`/rfqs/${rfqId}/quotes`)
      .set(...bearer(a))
      .send({ currency: "USD", fields: SAMPLE_FIELDS })
      .expect(201);
    expect(res.body.quote.currency).toMatchObject({ extracted: "USD", flag: "CURRENCY_MISMATCH" });
  });
});

describe("supplier isolation: files", () => {
  it("a supplier can download its own file, and it is the same file", async () => {
    const id = await uploadAndSend();
    const { fileId } = await getQuote(a, id);

    const res = await request(app).get(`/files/${fileId}`).set(...bearer(a)).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on("data", (c: Buffer) => chunks.push(c));
      r.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(Buffer.compare(res.body, WORKBOOK)).toBe(0);
    expect(res.headers["content-disposition"]).toContain("cost breakdown.xlsx");
  });

  it("another supplier cannot download it, whatever ID it tries", async () => {
    const id = await uploadAndSend();
    const { fileId } = await getQuote(a, id);

    await request(app).get(`/files/${fileId}`).set(...bearer(b)).expect(404);
    await request(app).get(`/files/${fileId}`).set(...bearer(outsider)).expect(404);
    await request(app).get(`/files/${fileId}`).expect(401);
    await request(app).get("/files/..%2F..%2Fetc%2Fpasswd").set(...bearer(b)).expect(404);
    // Staff can open it.
    await request(app).get(`/files/${fileId}`).set(...bearer(buyer)).expect(200);
  });
});
