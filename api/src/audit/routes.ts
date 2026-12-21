import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware";
import { toObjectId } from "../db";
import { AuditLog } from "../models/auditLog";

const query = z.object({
  entityType: z.enum(["supplier", "rfq", "quote"]).optional(),
  entityId: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const auditRouter = Router();

// Only the manager can read the audit log.
auditRouter.get("/", requireAuth, requireRole("manager"), async (req, res) => {
  const { entityType, entityId, limit } = query.parse(req.query);
  const filter: Record<string, unknown> = {};
  if (entityType) filter.entityType = entityType;
  if (entityId) filter.entityId = toObjectId(entityId, "Entity");

  const entries = await AuditLog.find(filter).sort({ at: -1, _id: -1 }).limit(limit);
  res.json({ entries });
});
