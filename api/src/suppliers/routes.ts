import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware";
import { toObjectId } from "../db";
import { HttpError } from "../errors";
import { Supplier, SUPPLIER_STATES } from "../models/supplier";
import { supplierIdOf } from "../scope";
import { changeSupplierState } from "./service";

export const supplierRouter = Router();
supplierRouter.use(requireAuth);

// A supplier user reads its own company. There is no ID in the URL to tamper with.
supplierRouter.get("/me", requireRole("supplier"), async (req, res) => {
  const supplier = await Supplier.findById(supplierIdOf(req.user!));
  if (!supplier) throw new HttpError(404, "NOT_FOUND", "Supplier not found");
  res.json({ supplier });
});

// Staff only: the list of all suppliers.
supplierRouter.get("/", requireRole("buyer", "manager"), async (_req, res) => {
  const suppliers = await Supplier.find().sort({ name: 1 });
  res.json({ suppliers });
});

supplierRouter.get("/:id", requireRole("buyer", "manager"), async (req, res) => {
  const supplier = await Supplier.findById(toObjectId(req.params.id, "Supplier"));
  if (!supplier) throw new HttpError(404, "NOT_FOUND", "Supplier not found");
  res.json({ supplier });
});

const stateBody = z.object({
  to: z.enum(SUPPLIER_STATES),
  reason: z.string().trim().max(500).optional(),
});

// Manager only: move a supplier to another state.
supplierRouter.post("/:id/state", requireRole("manager"), async (req, res) => {
  const { to, reason } = stateBody.parse(req.body);
  if (to === "blocked" && !reason) {
    throw new HttpError(400, "INVALID_INPUT", "A reason is required to block a supplier");
  }
  const supplier = await changeSupplierState(
    toObjectId(req.params.id, "Supplier"),
    to,
    req.user!,
    reason,
  );
  res.json({ supplier });
});
