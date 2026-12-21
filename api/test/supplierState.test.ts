import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "../src/models/auditLog";
import { Supplier } from "../src/models/supplier";
import {
  app,
  bearer,
  connectTestDb,
  disconnectTestDb,
  login,
  resetData,
  supplierIdByState,
} from "./helpers";

let buyer: string, manager: string, supplierUser: string;

beforeAll(() => connectTestDb("supplier_state"));
afterAll(disconnectTestDb);
beforeEach(async () => {
  await resetData();
  [buyer, manager, supplierUser] = await Promise.all([login("buyer"), login("manager"), login("approved")]);
});

const move = (token: string, id: string, to: string, reason?: string) =>
  request(app).post(`/suppliers/${id}/state`).set(...bearer(token)).send({ to, reason });

describe("supplier state machine: through the API", () => {
  it("manager approves a candidate, and every site gets a supplier code", async () => {
    const id = await supplierIdByState("candidate");
    const res = await move(manager, id, "approved").expect(200);

    expect(res.body.supplier.state).toBe("approved");
    for (const site of res.body.supplier.sites) {
      expect(site.supplierCode).toMatch(/^SUP-[0-9A-F]{6}-\d{2}$/);
    }
  });

  it("rejects an illegal move with a clear error and leaves the state unchanged", async () => {
    const id = await supplierIdByState("candidate");
    const res = await move(manager, id, "active").expect(409);

    expect(res.body.error.code).toBe("ILLEGAL_TRANSITION");
    expect(res.body.error.message).toBe(
      "Cannot move a supplier from candidate to active. Allowed from candidate: approved, blocked",
    );
    expect((await Supplier.findById(id))!.state).toBe("candidate");
  });

  it("does not let an active supplier go back to approved or candidate", async () => {
    const id = await supplierIdByState("active");
    await move(manager, id, "approved").expect(409);
    await move(manager, id, "candidate").expect(409);
  });

  it.each(["candidate", "approved", "active"])("manager can block a supplier that is %s", async (state) => {
    const id = await supplierIdByState(state);
    const res = await move(manager, id, "blocked", "Quality audit failed").expect(200);
    expect(res.body.supplier.state).toBe("blocked");
    expect(res.body.supplier.blockedFrom).toBe(state);
  });

  it("needs a reason to block", async () => {
    const id = await supplierIdByState("approved");
    await move(manager, id, "blocked").expect(400);
  });

  it("unblocks only to the state the supplier was blocked from", async () => {
    const id = await supplierIdByState("blocked"); // seeded as blocked from "approved"
    await move(manager, id, "active").expect(409);
    const res = await move(manager, id, "approved").expect(200);
    expect(res.body.supplier.state).toBe("approved");
    expect(res.body.supplier.blockedFrom).toBeUndefined();
  });

  it("only a manager can change a state", async () => {
    const id = await supplierIdByState("candidate");
    await move(buyer, id, "approved").expect(403);
    await move(supplierUser, id, "approved").expect(403);
    await request(app).post(`/suppliers/${id}/state`).send({ to: "approved" }).expect(401);
    expect((await Supplier.findById(id))!.state).toBe("candidate");
  });

  it("cannot be bypassed with an ordinary update", async () => {
    const id = await supplierIdByState("candidate");

    await Supplier.updateOne({ _id: id }, { $set: { state: "active" } });
    await Supplier.findByIdAndUpdate(id, { state: "active" });
    const doc = (await Supplier.findById(id))!;
    doc.state = "active";
    await doc.save();

    expect((await Supplier.findById(id))!.state).toBe("candidate");
  });

  it("writes one audit entry per change, with who, from and to", async () => {
    const id = await supplierIdByState("candidate");
    await move(manager, id, "approved");
    await move(manager, id, "active"); // approved -> active
    await move(manager, id, "candidate"); // illegal: must not be logged

    const entries = await AuditLog.find({ entityType: "supplier", entityId: id }).sort({ at: 1, _id: 1 });
    expect(entries.map((e) => `${e.from}->${e.to}`)).toEqual(["candidate->approved", "approved->active"]);
    expect(entries[0].actorRole).toBe("manager");
    expect(entries[0].action).toBe("supplier.state_changed");
  });
});

describe("audit log", () => {
  it("is readable by the manager only", async () => {
    await move(manager, await supplierIdByState("candidate"), "approved");

    const res = await request(app).get("/audit").set(...bearer(manager)).expect(200);
    expect(res.body.entries.length).toBeGreaterThan(0);

    await request(app).get("/audit").set(...bearer(buyer)).expect(403);
    await request(app).get("/audit").set(...bearer(supplierUser)).expect(403);
    await request(app).get("/audit").expect(401);
  });

  it("is append-only: updates and deletes are refused", async () => {
    await move(manager, await supplierIdByState("candidate"), "approved");
    const entry = (await AuditLog.findOne())!;

    await expect(AuditLog.updateOne({ _id: entry._id }, { $set: { to: "x" } })).rejects.toThrow(/append-only/);
    await expect(AuditLog.deleteOne({ _id: entry._id })).rejects.toThrow(/append-only/);
    await expect(AuditLog.deleteMany({})).rejects.toThrow(/append-only/);
    await expect(AuditLog.findByIdAndUpdate(entry._id, { to: "x" })).rejects.toThrow(/append-only/);
    entry.to = "x";
    await expect(entry.save()).rejects.toThrow(/append-only/);

    expect(await AuditLog.countDocuments()).toBe(1);
    expect((await AuditLog.findOne())!.to).toBe("approved");
  });
});
