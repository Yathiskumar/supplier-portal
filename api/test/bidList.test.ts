import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Rfq } from "../src/models/rfq";
import {
  app,
  bearer,
  connectTestDb,
  createRfq,
  disconnectTestDb,
  login,
  resetData,
  supplierIdByState,
} from "./helpers";

let buyer: string, manager: string, rfqId: string;

beforeAll(() => connectTestDb("bid_list"));
afterAll(disconnectTestDb);
beforeEach(async () => {
  await resetData();
  [buyer, manager] = await Promise.all([login("buyer"), login("manager")]);
  rfqId = await createRfq(buyer);
});

const add = (supplierId: string) =>
  request(app).post(`/rfqs/${rfqId}/bid-list`).set(...bearer(buyer)).send({ supplierId });
const step = (token: string, action: string, body = {}) =>
  request(app).post(`/rfqs/${rfqId}/${action}`).set(...bearer(token)).send(body);
const block = (supplierId: string) =>
  request(app)
    .post(`/suppliers/${supplierId}/state`)
    .set(...bearer(manager))
    .send({ to: "blocked", reason: "Failed audit" })
    .expect(200);

describe("bid list rule: only Approved or Active suppliers", () => {
  it.each(["approved", "active"])("accepts a supplier that is %s", async (state) => {
    const supplierId = await supplierIdByState(state);
    const res = await add(supplierId).expect(200);
    expect(res.body.rfq.bidList.map((b: any) => b.supplierId)).toEqual([supplierId]);
  });

  it.each(["candidate", "blocked"])("rejects a supplier that is %s", async (state) => {
    const res = await add(await supplierIdByState(state)).expect(409);
    expect(res.body.error.code).toBe("SUPPLIER_NOT_ELIGIBLE");
    expect(res.body.error.message).toContain(state);
    expect((await Rfq.findById(rfqId))!.bidList).toHaveLength(0);
  });

  it("rejects the same supplier twice", async () => {
    const supplierId = await supplierIdByState("approved");
    await add(supplierId).expect(200);
    const res = await add(supplierId).expect(409);
    expect(res.body.error.code).toBe("ALREADY_ON_BID_LIST");
  });

  it("stops the RFQ at approval if a supplier was blocked after it was added", async () => {
    const supplierId = await supplierIdByState("approved");
    await add(supplierId).expect(200);
    await step(buyer, "submit").expect(200);
    await block(supplierId);

    const res = await step(manager, "approve").expect(409);
    expect(res.body.error.code).toBe("SUPPLIER_NOT_ELIGIBLE");
    expect((await Rfq.findById(rfqId))!.status).toBe("pending_approval");
  });

  it("stops the RFQ at send if a supplier was blocked after approval", async () => {
    const supplierId = await supplierIdByState("approved");
    await add(supplierId).expect(200);
    await step(buyer, "submit").expect(200);
    await step(manager, "approve").expect(200);
    await block(supplierId);

    const res = await step(buyer, "send").expect(409);
    expect(res.body.error.code).toBe("SUPPLIER_NOT_ELIGIBLE");
    expect((await Rfq.findById(rfqId))!.status).toBe("approved");
  });

  it("locks the bid list once it has been sent for approval", async () => {
    await add(await supplierIdByState("approved")).expect(200);
    await step(buyer, "submit").expect(200);

    const res = await add(await supplierIdByState("active")).expect(409);
    expect(res.body.error.code).toBe("RFQ_NOT_DRAFT");
  });

  it("cannot be submitted empty", async () => {
    const res = await step(buyer, "submit").expect(409);
    expect(res.body.error.code).toBe("EMPTY_BID_LIST");
  });
});

describe("RFQ life cycle", () => {
  beforeEach(async () => {
    await add(await supplierIdByState("approved")).expect(200);
  });

  it("goes draft -> pending_approval -> approved -> sent", async () => {
    expect((await step(buyer, "submit").expect(200)).body.rfq.status).toBe("pending_approval");
    const approved = (await step(manager, "approve").expect(200)).body.rfq;
    expect(approved.status).toBe("approved");
    expect(approved.approval.decision).toBe("approved");
    const sent = (await step(buyer, "send").expect(200)).body.rfq;
    expect(sent.status).toBe("sent");
    expect(sent.sentAt).toBeTruthy();
  });

  it("cannot be sent before the manager approves", async () => {
    expect((await step(buyer, "send").expect(409)).body.error.code).toBe("ILLEGAL_TRANSITION");
    await step(buyer, "submit").expect(200);
    expect((await step(buyer, "send").expect(409)).body.error.code).toBe("ILLEGAL_TRANSITION");
  });

  it("keeps the roles apart: the buyer cannot approve, the manager cannot send", async () => {
    await step(buyer, "submit").expect(200);
    await step(buyer, "approve").expect(403);
    await step(manager, "approve").expect(200);
    await step(manager, "send").expect(403);
  });

  it("returns to draft when the manager rejects, and the bid list can be changed again", async () => {
    await step(buyer, "submit").expect(200);
    await step(manager, "reject").expect(400); // a comment is required
    const res = await step(manager, "reject", { comment: "Add a second source" }).expect(200);
    expect(res.body.rfq.status).toBe("draft");
    expect(res.body.rfq.approval.decision).toBe("rejected");
    await add(await supplierIdByState("active")).expect(200);
  });

  it("writes an audit entry for every step", async () => {
    await step(buyer, "submit");
    await step(manager, "approve");
    await step(buyer, "send");

    const res = await request(app)
      .get(`/audit?entityType=rfq&entityId=${rfqId}`)
      .set(...bearer(manager))
      .expect(200);
    const actions = res.body.entries.map((e: any) => e.action).reverse();
    expect(actions).toEqual([
      "rfq.created",
      "rfq.bid_list_added",
      "rfq.submitted_for_approval",
      "rfq.bid_list_approved",
      "rfq.sent",
    ]);
  });
});
