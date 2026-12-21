import { describe, expect, it } from "vitest";
import { SUPPLIER_STATES, type SupplierState } from "../src/models/supplier";
import { assertTransition } from "../src/suppliers/stateMachine";

// Pure tests of the transition table: no database, no HTTP.
describe("supplier state machine: transition table", () => {
  const legal: [SupplierState, SupplierState][] = [
    ["candidate", "approved"],
    ["approved", "active"],
    ["candidate", "blocked"],
    ["approved", "blocked"],
    ["active", "blocked"],
  ];

  it.each(legal)("allows %s -> %s", (from, to) => {
    expect(() => assertTransition(from, to)).not.toThrow();
  });

  // Every pair that is not in the legal list must be rejected.
  const illegal = SUPPLIER_STATES.filter((s) => s !== "blocked").flatMap((from) =>
    SUPPLIER_STATES.filter((to) => !legal.some(([f, t]) => f === from && t === to)).map(
      (to) => [from, to] as [SupplierState, SupplierState],
    ),
  );

  it.each(illegal)("rejects %s -> %s", (from, to) => {
    expect(() => assertTransition(from, to)).toThrow(/Cannot move|already/);
  });

  it("rejects with a 409 and a message that names both states", () => {
    try {
      assertTransition("candidate", "active");
      expect.unreachable();
    } catch (err: any) {
      expect(err.status).toBe(409);
      expect(err.code).toBe("ILLEGAL_TRANSITION");
      expect(err.message).toContain("candidate");
      expect(err.message).toContain("active");
    }
  });

  it("lets a blocked supplier return only to the state it was blocked from", () => {
    expect(() => assertTransition("blocked", "approved", "approved")).not.toThrow();
    expect(() => assertTransition("blocked", "active", "approved")).toThrow(/blocked from/);
    expect(() => assertTransition("blocked", "candidate", "approved")).toThrow(/blocked from/);
  });
});
