import { scheduleEscalation } from "./escalation";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Types } from "mongoose";
import { z } from "zod";
import { writeAudit } from "../audit/write";
import { now } from "../clock";
import { config } from "../config";
import { inTransaction } from "../db";
import { HttpError } from "../errors";
import { File } from "../models/file";
import { Job } from "../models/job";
import { Part } from "../models/part";
import { COST_FIELDS, Quote } from "../models/quote";
import { Rfq } from "../models/rfq";

// If the document service has not reported back within this time, the file is sent again.
export const CALLBACK_TIMEOUT_MS = 60_000;

export function filePath(fileId: Types.ObjectId | string): string {
  // The name on disk is the file's ID, never anything the uploader typed.
  return path.join(config.FILES_DIR, fileId.toString());
}

// ---------------------------------------------------------------- outgoing

// Job handler: hands the uploaded workbook to the document service.
// The service answers 202 at once and reports the result later through the
// callback route. This job stays alive as a watchdog until that happens.
export async function requestExtraction(quoteId: Types.ObjectId): Promise<{ recheckInMs: number } | void> {
  const quote = await Quote.findById(quoteId);
  if (!quote?.extraction || !quote.fileId) return;
  const { status, sentAt } = quote.extraction;
  if (status === "done" || status === "failed") return; // the callback arrived: nothing left to do

  // Sent recently and still waiting for the callback: look again later.
  const waitedMs = sentAt ? Date.now() - sentAt.getTime() : Infinity;
  if (status === "processing" && waitedMs < CALLBACK_TIMEOUT_MS) {
    return { recheckInMs: CALLBACK_TIMEOUT_MS - waitedMs };
  }

  const [rfq, file] = await Promise.all([Rfq.findById(quote.rfqId), File.findById(quote.fileId)]);
  if (!rfq || !file) throw new Error("Quote has no RFQ or file");

  const form = new FormData();
  form.set("job_id", quote.id);
  form.set("rfq_currency", rfq.currency);
  form.set("file", new Blob([await readFile(filePath(file._id))]), file.originalName);

  // If the service is down this throws, and the worker retries the job later.
  const res = await fetch(`${config.DOC_SERVICE_URL}/extract/async`, {
    method: "POST",
    headers: { "x-service-token": config.DOC_SERVICE_TOKEN },
    body: form,
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status !== 202) throw new Error(`Document service answered ${res.status}`);

  await Quote.updateOne(
    { _id: quoteId, "extraction.status": { $in: ["queued", "processing"] } },
    { $set: { "extraction.status": "processing", "extraction.sentAt": new Date() } },
  );
  return { recheckInMs: CALLBACK_TIMEOUT_MS };
}

// Called when the worker has given up on the job after all its retries.
export async function giveUpExtraction(quoteId: Types.ObjectId): Promise<void> {
  await applyExtraction(quoteId, {
    status: "failed",
    error: { code: "SERVICE_UNAVAILABLE", message: "The document service could not be reached. Upload the file again." },
  });
}

// ---------------------------------------------------------------- incoming

const fieldResult = z.object({
  value: z.number().nullable(),
  confidence: z.number(),
  flag: z.string().nullable(),
  reason: z.string().nullable(),
  raw: z.string().nullable(),
  cell: z.string().nullable(),
});

// The contract with the document service: what it posts to the callback route.
export const callbackBody = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("done"),
    result: z.object({
      sheet: z.string(),
      headerRow: z.number(),
      currency: z.object({
        value: z.string().nullable(),
        confidence: z.number(),
        flag: z.string().nullable(),
        reason: z.string().nullable(),
      }),
      unmappedHeaders: z.array(z.string()),
      rows: z.array(z.object({ partNumber: z.string().nullable(), fields: z.record(z.string(), fieldResult) })),
    }),
  }),
  z.object({
    status: z.literal("failed"),
    error: z.object({ code: z.string(), message: z.string() }),
  }),
]);
export type CallbackBody = z.infer<typeof callbackBody>;

// Stores the result of an extraction on the quote. Safe to call twice: a
// result for a quote that already has one is ignored. Returns whether it was applied.
export async function applyExtraction(quoteId: Types.ObjectId, body: CallbackBody): Promise<boolean> {
  return inTransaction(async (session) => {
    const quote = await Quote.findById(quoteId).session(session);
    if (!quote?.extraction) throw new HttpError(404, "NOT_FOUND", "Quote not found");
    if (quote.extraction.status === "done" || quote.extraction.status === "failed") return false;

    const set: Record<string, unknown> = { "extraction.finishedAt": now() };
    let outcome = body;

    if (outcome.status === "done") {
      // A workbook has one row per part. Take the row for this RFQ's part.
      const rfq = await Rfq.findById(quote.rfqId).session(session);
      const part = await Part.findById(rfq?.partId).session(session);
      const rows = outcome.result.rows;
      const row = rows.find((r) => r.partNumber === part?.partNumber) ?? (rows.length === 1 ? rows[0] : null);

      if (!row) {
        outcome = {
          status: "failed",
          error: { code: "PART_NOT_FOUND", message: `The workbook has no row for part ${part?.partNumber}` },
        };
      } else {
        const { result } = outcome;
        set["extraction.status"] = "done";
        set["extraction.sheet"] = result.sheet;
        set["extraction.headerRow"] = result.headerRow;
        set["extraction.unmappedHeaders"] = result.unmappedHeaders;
        set.currency = {
          extracted: result.currency.value,
          confidence: result.currency.confidence,
          flag: result.currency.flag ?? undefined,
          reason: result.currency.reason ?? undefined,
        };
        for (const name of COST_FIELDS) {
          const f = row.fields[name];
          set[`fields.${name}`] = {
            extracted: f?.value ?? null,
            confidence: f?.confidence ?? 0,
            flag: f ? (f.flag ?? undefined) : "COLUMN_NOT_FOUND",
            reason: f?.reason ?? undefined,
            raw: f?.raw ?? undefined,
            cell: f?.cell ?? undefined,
          };
        }
      }
    }
    if (outcome.status === "failed") {
      set["extraction.status"] = "failed";
      set["extraction.error"] = outcome.error;
    }

    await Quote.updateOne({ _id: quoteId }, { $set: set }, { session });
    // A workbook that could be read is now waiting for the buyer: start the time limit.
    if (outcome.status === "done") await scheduleEscalation(quoteId, session);
    // The watchdog job has nothing left to wait for.
    await Job.updateOne(
      { type: "doc.extract", targetId: quoteId, status: { $in: ["pending", "running"] } },
      { $set: { status: "done", finishedAt: now() } },
      { session },
    );
    await writeAudit(
      {
        actor: "system",
        action: "quote.extraction_finished",
        entityType: "quote",
        entityId: quoteId,
        to: outcome.status,
        meta: outcome.status === "failed" ? { error: outcome.error.code } : undefined,
      },
      session,
    );
    return true;
  });
}
