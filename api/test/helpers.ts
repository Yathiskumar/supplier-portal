import mongoose from "mongoose";
import request from "supertest";
import { inject } from "vitest";
import { createApp } from "../src/app";
import { loadClock } from "../src/clock";
import { initModels } from "../src/db";
import { Part } from "../src/models/part";
import { Supplier, type SupplierState } from "../src/models/supplier";
import { seedIfEmpty } from "../src/seed";

export const app = createApp();

// Each test file gets its own database, so files can run in parallel.
export async function connectTestDb(name: string): Promise<void> {
  await mongoose.connect(inject("mongoUri"), { dbName: `test_${name}` });
  await initModels();
}

export async function disconnectTestDb(): Promise<void> {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

// Empties every collection and loads the seed data again.
// It uses the raw driver, because the audit log refuses deletes through Mongoose.
export async function resetData(): Promise<void> {
  const collections = await mongoose.connection.db!.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
  await loadClock(); // the stored clock offset was just wiped, so forget the cached one too
  await seedIfEmpty();
}

export const EMAIL = {
  buyer: "buyer@portal.test",
  manager: "manager@portal.test",
  candidate: "aster@supplier.test",
  approved: "borealis@supplier.test",
  active: "cobalt@supplier.test",
  blocked: "delta@supplier.test",
} as const;

// Signs in through the real login route and returns the token.
export async function login(who: keyof typeof EMAIL): Promise<string> {
  const res = await request(app)
    .post("/auth/login")
    .send({ email: EMAIL[who], password: "test-password" });
  if (res.status !== 200) throw new Error(`login failed for ${who}: ${res.status}`);
  return res.body.token;
}

export function bearer(token: string): [string, string] {
  return ["Authorization", `Bearer ${token}`];
}

export async function supplierIdByState(state: string): Promise<string> {
  const supplier = await Supplier.findOne({ state: state as SupplierState });
  return supplier!.id;
}

export async function partId(): Promise<string> {
  return (await Part.findOne({ partNumber: "P-1001" }))!.id;
}

export function inDays(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

// Creates an RFQ as the buyer and returns its ID.
export async function createRfq(buyerToken: string): Promise<string> {
  const res = await request(app)
    .post("/rfqs")
    .set(...bearer(buyerToken))
    .send({ title: "Test RFQ", partId: await partId(), currency: "EUR", deadline: inDays(21) });
  if (res.status !== 201) throw new Error(`createRfq failed: ${JSON.stringify(res.body)}`);
  return res.body.rfq._id;
}

// Takes a new RFQ all the way to "sent", inviting the Approved and the Active supplier.
export async function createSentRfq(buyerToken: string, managerToken: string): Promise<string> {
  const rfqId = await createRfq(buyerToken);
  for (const state of ["approved", "active"]) {
    await request(app)
      .post(`/rfqs/${rfqId}/bid-list`)
      .set(...bearer(buyerToken))
      .send({ supplierId: await supplierIdByState(state) })
      .expect(200);
  }
  await request(app).post(`/rfqs/${rfqId}/submit`).set(...bearer(buyerToken)).expect(200);
  await request(app).post(`/rfqs/${rfqId}/approve`).set(...bearer(managerToken)).expect(200);
  await request(app).post(`/rfqs/${rfqId}/send`).set(...bearer(buyerToken)).expect(200);
  return rfqId;
}

export const SAMPLE_FIELDS = {
  material: 10,
  process: 5,
  overhead: 2,
  tooling: 1,
  logistics: 1.5,
  margin: 2.5,
  totalUnitPrice: 22,
};
