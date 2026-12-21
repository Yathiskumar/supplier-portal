import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { advanceClock } from "../src/clock";
import { runDueJobs } from "../src/jobs/worker";
import { AuditLog } from "../src/models/auditLog";
import { Job } from "../src/models/job";
import { Notification } from "../src/models/notification";
import { Rfq } from "../src/models/rfq";
import {
  app,
  bearer,
  connectTestDb,
  createSentRfq,
  disconnectTestDb,
  login,
  resetData,
  SAMPLE_FIELDS,
  supplierIdByState,
} from "./helpers";

// The RFQ from createSentRfq() has its deadline 21 days from now.
// Supplier A (approved) and supplier B (active) are invited.
let buyer: string, manager: string, a: string, b: string, rfqId: string;

beforeAll(() => connectTestDb("deadline"));
afterAll(disconnectTestDb);
beforeEach(async () => {
  await resetData();
  [buyer, manager, a, b] = await Promise.all([login("buyer"), login("manager"), login("approved"), login("active")]);
  rfqId = await createSentRfq(buyer, manager);
});

const advance = (body: Record<string, number>, token = manager) =>
  request(app).post("/clock/advance").set(...bearer(token)).send(body);
const submit = (token: string) =>
  request(app).post(`/rfqs/${rfqId}/quotes`).set(...bearer(token)).send({ currency: "EUR", fields: SAMPLE_FIELDS });
const status = async () => (await Rfq.findById(rfqId))!.status;

describe("deadline jobs", () => {
  it("sending an RFQ schedules a reminder 24 hours before the deadline and a close at the deadline", async () => {
    const rfq = (await Rfq.findById(rfqId))!;
    const jobs = await Job.find({ targetId: rfqId }).sort({ runAt: 1 });

    expect(jobs.map((j) => j.type)).toEqual(["rfq.reminder", "rfq.close"]);
    expect(jobs[0].runAt.getTime()).toBe(rfq.deadline.getTime() - 24 * 60 * 60 * 1000);
    expect(jobs[1].runAt.getTime()).toBe(rfq.deadline.getTime());
  });

  it("does nothing while the reminder time is still ahead", async () => {
    const res = await advance({ days: 19 }).expect(200);
    expect(res.body.jobsRun).toBe(0);
    expect(await Notification.countDocuments()).toBe(0);
    expect(await status()).toBe("sent");
  });

  it("reminds only the suppliers that have not quoted yet, and only once", async () => {
    await submit(a).expect(201); // A has quoted, B has not

    const res = await advance({ days: 20, hours: 1 }).expect(200); // 23 hours before the deadline
    expect(res.body.jobsRun).toBe(1);

    const notes = await Notification.find();
    expect(notes).toHaveLength(1);
    expect(notes[0].supplierId.toString()).toBe(await supplierIdByState("active"));
    expect(notes[0].type).toBe("rfq.deadline_reminder");

    // Running the worker again does not send it twice.
    await runDueJobs();
    await advance({ hours: 1 }).expect(200);
    expect(await Notification.countDocuments()).toBe(1);

    const audit = await AuditLog.find({ action: "rfq.reminder_sent" });
    expect(audit).toHaveLength(1);
    expect(audit[0].actorRole).toBe("system");
  });

  it("shows a supplier only its own reminders", async () => {
    await submit(a).expect(201);
    await advance({ days: 20, hours: 1 }).expect(200);

    const forB = await request(app).get("/notifications").set(...bearer(b)).expect(200);
    expect(forB.body.notifications).toHaveLength(1);
    const forA = await request(app).get("/notifications").set(...bearer(a)).expect(200);
    expect(forA.body.notifications).toHaveLength(0);
    await request(app).get("/notifications").set(...bearer(buyer)).expect(403);
  });

  it("still accepts quotes after the reminder, until the deadline", async () => {
    await advance({ days: 20, hours: 23 }).expect(200); // one hour left
    await submit(b).expect(201);
  });

  it("closes the RFQ at the deadline and refuses later quotes", async () => {
    await advance({ days: 21, minutes: 1 }).expect(200);

    const rfq = (await Rfq.findById(rfqId))!;
    expect(rfq.status).toBe("closed");
    expect(rfq.closedAt).toBeTruthy();

    const res = await submit(a).expect(409);
    expect(res.body.error.code).toBe("SUBMISSIONS_CLOSED");

    const audit = await AuditLog.find({ action: "rfq.closed" });
    expect(audit).toHaveLength(1);
    expect(audit[0].actorRole).toBe("system");
    expect(`${audit[0].from}->${audit[0].to}`).toBe("sent->closed");
  });

  it("jumping straight past the deadline closes the RFQ and sends no late reminder", async () => {
    const res = await advance({ days: 30 }).expect(200);
    expect(res.body.jobsRun).toBe(2);
    expect(await status()).toBe("closed");
    expect(await Notification.countDocuments()).toBe(0);
  });

  it("refuses a late quote even if the close job has not run yet", async () => {
    // Move time forward without running the worker: the RFQ still says "sent".
    await advanceClock(22 * 24 * 60 * 60 * 1000);
    expect(await status()).toBe("sent");

    const res = await submit(a).expect(409);
    expect(res.body.error.code).toBe("SUBMISSIONS_CLOSED");
  });

  it("a supplier still sees a closed RFQ and its own quotes", async () => {
    await submit(a).expect(201);
    await advance({ days: 22 }).expect(200);

    const rfq = await request(app).get(`/rfqs/${rfqId}`).set(...bearer(a)).expect(200);
    expect(rfq.body.rfq.status).toBe("closed");
    const quotes = await request(app).get(`/rfqs/${rfqId}/quotes`).set(...bearer(a)).expect(200);
    expect(quotes.body.quotes).toHaveLength(1);
  });
});

describe("simulated clock", () => {
  it("anyone signed in can read the time, and it moves by exactly what was asked", async () => {
    const before = (await request(app).get("/clock").set(...bearer(a)).expect(200)).body;
    await advance({ days: 2, hours: 3 }).expect(200);
    const after = (await request(app).get("/clock").set(...bearer(a)).expect(200)).body;

    expect(after.offsetMs - before.offsetMs).toBe((2 * 24 + 3) * 60 * 60 * 1000);
  });

  it("only a manager can move or reset the clock", async () => {
    await advance({ days: 1 }, buyer).expect(403);
    await advance({ days: 1 }, a).expect(403);
    await request(app).post("/clock/reset").set(...bearer(a)).expect(403);
    await request(app).post("/clock/advance").send({ days: 1 }).expect(401);
  });

  it("rejects an empty or negative move", async () => {
    await advance({}).expect(400);
    await advance({ days: -1 }).expect(400);
  });

  it("reset brings the clock back to real time", async () => {
    await advance({ days: 5 }).expect(200);
    const res = await request(app).post("/clock/reset").set(...bearer(manager)).expect(200);
    expect(res.body.offsetMs).toBe(0);
  });
});
