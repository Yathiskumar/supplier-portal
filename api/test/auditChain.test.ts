import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "../src/models/auditLog";
import {
  app,
  bearer,
  connectTestDb,
  createRfq,
  createSentRfq,
  disconnectTestDb,
  login,
  resetData,
} from "./helpers";

let buyer: string, manager: string;

beforeAll(() => connectTestDb("audit_chain"));
afterAll(disconnectTestDb);
beforeEach(async () => {
  await resetData();
  [buyer, manager] = await Promise.all([login("buyer"), login("manager")]);
});

const verify = async () =>
  (await request(app).get("/audit/verify").set(...bearer(manager)).expect(200)).body;
// The raw collection: what someone with direct database access would use.
// Mongoose itself refuses to change or delete audit entries.
const raw = () => mongoose.connection.db!.collection("audit_log");

describe("audit log hash chain", () => {
  it("links every entry to the one before it", async () => {
    await createSentRfq(buyer, manager);
    const entries = await AuditLog.find().sort({ seq: 1 });
    expect(entries.length).toBeGreaterThan(3);
    entries.forEach((entry, i) => {
      expect(entry.seq).toBe(i + 1);
      expect(entry.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.prevHash).toBe(i === 0 ? "0".repeat(64) : entries[i - 1].hash);
    });

    const report = await verify();
    expect(report).toMatchObject({ ok: true, entries: entries.length, unchained: 0 });
    expect(report.lastHash).toBe(entries.at(-1)!.hash);
  });

  it("keeps one unbroken chain when many changes are written at the same time", async () => {
    await Promise.all(Array.from({ length: 8 }, () => createRfq(buyer)));
    const report = await verify();
    expect(report).toMatchObject({ ok: true, entries: 8 });
  });

  it("finds an entry that was changed in the database", async () => {
    await createSentRfq(buyer, manager);
    await raw().updateOne({ seq: 2 }, { $set: { action: "something.else" } });
    const report = await verify();
    expect(report).toMatchObject({ ok: false, brokenAt: 2 });
    expect(report.reason).toContain("changed");
  });

  it("finds an entry that was removed from the middle", async () => {
    await createSentRfq(buyer, manager);
    await raw().deleteOne({ seq: 3 });
    expect(await verify()).toMatchObject({ ok: false, brokenAt: 3 });
  });

  it("finds an entry that was removed from the end", async () => {
    await createSentRfq(buyer, manager);
    const last = await AuditLog.countDocuments();
    await raw().deleteOne({ seq: last });
    expect(await verify()).toMatchObject({ ok: false, brokenAt: last });
  });

  it("only a manager can run the check", async () => {
    await request(app).get("/audit/verify").set(...bearer(buyer)).expect(403);
    await request(app).get("/audit/verify").expect(401);
  });
});
