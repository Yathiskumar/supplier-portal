import { Part } from "../src/models/part";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Quote } from "../src/models/quote";
import {
  app,
  bearer,
  connectTestDb,
  createRfq,
  createSentRfq,
  disconnectTestDb,
  login,
  resetData,
  SAMPLE_FIELDS,
  supplierIdByState,
} from "./helpers";

// Supplier A (Borealis, approved) and supplier B (Cobalt, active) are both invited.
// The outsider (Aster, candidate) is not invited.
let buyer: string, manager: string, a: string, b: string, outsider: string;
let rfqId: string, aId: string, bId: string;

beforeAll(() => connectTestDb("isolation"));
afterAll(disconnectTestDb);
beforeEach(async () => {
  await resetData();
  [buyer, manager, a, b, outsider] = await Promise.all([
    login("buyer"),
    login("manager"),
    login("approved"),
    login("active"),
    login("candidate"),
  ]);
  rfqId = await createSentRfq(buyer, manager);
  [aId, bId] = await Promise.all([supplierIdByState("approved"), supplierIdByState("active")]);
});

const submit = (token: string, body: Record<string, unknown> = {}) =>
  request(app)
    .post(`/rfqs/${rfqId}/quotes`)
    .set(...bearer(token))
    .send({ currency: "EUR", fields: SAMPLE_FIELDS, ...body });
const get = (token: string, path: string) => request(app).get(path).set(...bearer(token));

describe("supplier isolation: quotes", () => {
  it("a supplier cannot read another supplier's quote by its ID", async () => {
    const quoteOfA = (await submit(a).expect(201)).body.quote;

    await get(a, `/quotes/${quoteOfA._id}`).expect(200);
    const res = await get(b, `/quotes/${quoteOfA._id}`).expect(404);
    // Same answer as for an ID that does not exist, so nothing leaks.
    const missing = await get(b, "/quotes/000000000000000000000000").expect(404);
    expect(res.body).toEqual(missing.body);
  });

  it("the quote list for an RFQ shows a supplier only its own versions", async () => {
    await submit(a).expect(201);
    await submit(a).expect(201);
    await submit(b).expect(201);

    const forA = (await get(a, `/rfqs/${rfqId}/quotes`).expect(200)).body.quotes;
    expect(forA).toHaveLength(2);
    expect(forA.every((q: any) => q.supplierId === aId)).toBe(true);

    const forB = (await get(b, `/rfqs/${rfqId}/quotes`).expect(200)).body.quotes;
    expect(forB).toHaveLength(1);
    expect(forB[0].supplierId).toBe(bId);

    // Staff see all three.
    expect((await get(buyer, `/rfqs/${rfqId}/quotes`).expect(200)).body.quotes).toHaveLength(3);
  });

  it("ignores a supplier ID in the URL query", async () => {
    await submit(a).expect(201);
    const res = await get(b, `/rfqs/${rfqId}/quotes?supplierId=${aId}`).expect(200);
    expect(res.body.quotes).toHaveLength(0);
  });

  it("ignores a supplier ID in the request body: the quote is saved under the caller", async () => {
    const res = await submit(b, { supplierId: aId, version: 99, submittedBy: aId }).expect(201);
    expect(res.body.quote.supplierId).toBe(bId);
    expect(res.body.quote.version).toBe(1);
    expect(await Quote.countDocuments({ supplierId: aId })).toBe(0);
  });

  it("keeps every version when a supplier revises its quote", async () => {
    await submit(a).expect(201);
    await submit(a, { fields: { ...SAMPLE_FIELDS, material: 9, totalUnitPrice: 21 } }).expect(201);

    const versions = (await get(a, `/rfqs/${rfqId}/quotes`).expect(200)).body.quotes;
    expect(versions.map((q: any) => q.version)).toEqual([1, 2]);
    expect(versions[0].fields.material.extracted).toBe(10);
    expect(versions[1].fields.material.extracted).toBe(9);
  });
});

describe("supplier isolation: RFQs", () => {
  it("a supplier that was not invited cannot see the RFQ or quote on it", async () => {
    await get(outsider, `/rfqs/${rfqId}`).expect(404);
    await get(outsider, `/rfqs/${rfqId}/quotes`).expect(404);
    await submit(outsider).expect(404);
    expect((await get(outsider, "/rfqs").expect(200)).body.rfqs).toHaveLength(0);
  });

  it("an invited supplier sees the RFQ without the bid list or the approval", async () => {
    const res = await get(a, `/rfqs/${rfqId}`).expect(200);
    expect(res.body.rfq.title).toBe("Test RFQ");
    expect(res.body.rfq).not.toHaveProperty("bidList");
    expect(res.body.rfq).not.toHaveProperty("approval");
    expect(res.body.rfq).not.toHaveProperty("buyerId");
    // Nowhere in the response does the other supplier's ID appear.
    expect(JSON.stringify(res.body)).not.toContain(bId);

    const list = await get(a, "/rfqs").expect(200);
    expect(list.body.rfqs).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(bId);
  });

  it("a supplier cannot see an RFQ before it is sent, even if it is on the bid list", async () => {
    const draftId = await createRfq(buyer);
    await request(app)
      .post(`/rfqs/${draftId}/bid-list`)
      .set(...bearer(buyer))
      .send({ supplierId: aId })
      .expect(200);

    await get(a, `/rfqs/${draftId}`).expect(404);
    await request(app)
      .post(`/rfqs/${draftId}/quotes`)
      .set(...bearer(a))
      .send({ currency: "EUR", fields: SAMPLE_FIELDS })
      .expect(404);
  });
});

describe("supplier isolation: parts", () => {
  it("a supplier sees only the parts of the RFQs it was invited to", async () => {
    // The catalogue has two parts. The RFQ is for one of them.
    expect((await get(buyer, "/parts").expect(200)).body.parts).toHaveLength(2);
    expect((await get(a, "/parts").expect(200)).body.parts).toHaveLength(1);
    expect((await get(outsider, "/parts").expect(200)).body.parts).toEqual([]);
    await request(app).get("/parts").expect(401);
  });

  it("a supplier can load the 3D model only for a part it was invited to quote on", async () => {
    const part = await Part.findOneAndUpdate({ partNumber: "P-1001" }, { modelFile: "toycar.glb" }, { new: true });
    const url = `/parts/${part!._id}/model`;

    const res = await get(a, url).expect(200);
    expect(res.headers["content-type"]).toContain("model/gltf-binary");
    await get(buyer, url).expect(200);
    await get(outsider, url).expect(404);
    await request(app).get(url).expect(401);

    // The file from before optimisation follows the same rule, and is "not found" when a part keeps none.
    await get(a, `${url}?file=original`).expect(404);
    await Part.updateOne({ _id: part!._id }, { modelOriginalFile: "toycar.glb" });
    await get(a, `${url}?file=original`).expect(200);
    await get(outsider, `${url}?file=original`).expect(404);
  });
});

describe("supplier isolation: comments pinned to the 3D model", () => {
  const anchor = { meshName: "ToyCar", point: [1, 2, 3], normal: [0, 1, 0] };
  const pin = (token: string, body: Record<string, unknown> = {}) =>
    request(app)
      .post(`/rfqs/${rfqId}/comments`)
      .set(...bearer(token))
      .send({ anchor, text: "What tolerance here?", ...body });
  const reply = (token: string, id: string) =>
    request(app).post(`/comments/${id}/replies`).set(...bearer(token)).send({ text: "A reply" });

  it("a supplier sees only its own thread, the buyer sees every thread", async () => {
    await pin(a).expect(201);
    await pin(b).expect(201);

    const ofA = (await get(a, `/rfqs/${rfqId}/comments`).expect(200)).body.comments;
    expect(ofA).toHaveLength(1);
    expect(ofA[0].supplierId).toBe(aId);
    expect((await get(b, `/rfqs/${rfqId}/comments`).expect(200)).body.comments).toHaveLength(1);
    expect((await get(buyer, `/rfqs/${rfqId}/comments`).expect(200)).body.comments).toHaveLength(2);
    expect((await get(manager, `/rfqs/${rfqId}/comments`).expect(200)).body.comments).toHaveLength(2);
  });

  it("a supplier cannot pin a comment into another supplier's thread by sending its ID", async () => {
    const res = await pin(a, { supplierId: bId }).expect(201);
    expect(res.body.comment.supplierId).toBe(aId);
    expect((await get(b, `/rfqs/${rfqId}/comments`).expect(200)).body.comments).toEqual([]);
  });

  it("a supplier cannot reply on another supplier's pin, and cannot tell it exists", async () => {
    const ofA = (await pin(a).expect(201)).body.comment;

    const res = await reply(b, ofA._id).expect(404);
    const missing = await reply(b, "000000000000000000000000").expect(404);
    expect(res.body).toEqual(missing.body);

    await reply(a, ofA._id).expect(201);
    const afterBuyer = (await reply(buyer, ofA._id).expect(201)).body.comment;
    expect(afterBuyer.messages.map((m: { authorRole: string }) => m.authorRole)).toEqual([
      "supplier",
      "supplier",
      "buyer",
    ]);
  });

  it("a supplier that was not invited can neither read nor write", async () => {
    await get(outsider, `/rfqs/${rfqId}/comments`).expect(404);
    await pin(outsider).expect(404);
  });

  it("the buyer writes into one named supplier's thread, which must be on the bid list", async () => {
    await pin(buyer, { supplierId: aId }).expect(201);
    expect((await get(a, `/rfqs/${rfqId}/comments`).expect(200)).body.comments).toHaveLength(1);
    expect((await get(b, `/rfqs/${rfqId}/comments`).expect(200)).body.comments).toEqual([]);

    await pin(buyer, { supplierId: await supplierIdByState("candidate") }).expect(400);
    await pin(manager, { supplierId: aId }).expect(403);
  });
});

describe("supplier isolation: staff-only routes", () => {
  it("a supplier cannot list suppliers, read another supplier, or read the audit log", async () => {
    await get(a, "/suppliers").expect(403);
    await get(a, `/suppliers/${bId}`).expect(403);
    await get(a, "/audit").expect(403);
  });

  it("a supplier can read its own company, and only its own", async () => {
    const res = await get(a, "/suppliers/me").expect(200);
    expect(res.body.supplier._id).toBe(aId);
  });

  it("a supplier cannot act as a buyer or a manager", async () => {
    await request(app).post("/rfqs").set(...bearer(a)).send({}).expect(403);
    await request(app).post(`/rfqs/${rfqId}/bid-list`).set(...bearer(a)).send({ supplierId: aId }).expect(403);
    await request(app).post(`/rfqs/${rfqId}/approve`).set(...bearer(a)).expect(403);
    await request(app).post(`/suppliers/${aId}/state`).set(...bearer(a)).send({ to: "active" }).expect(403);
  });

  it("staff cannot submit a quote", async () => {
    await submit(buyer).expect(403);
    await submit(manager).expect(403);
  });

  it("a blocked supplier that was invited earlier can no longer quote", async () => {
    await request(app)
      .post(`/suppliers/${aId}/state`)
      .set(...bearer(manager))
      .send({ to: "blocked", reason: "Failed audit" })
      .expect(200);
    const res = await submit(a).expect(403);
    expect(res.body.error.code).toBe("SUPPLIER_NOT_ELIGIBLE");
  });

  it("every route refuses a request with no token", async () => {
    for (const path of ["/rfqs", `/rfqs/${rfqId}`, `/rfqs/${rfqId}/quotes`, "/suppliers", "/suppliers/me", "/audit"]) {
      await request(app).get(path).expect(401);
    }
  });
});
