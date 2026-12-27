import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware";
import { toObjectId } from "../db";
import { AuditLog } from "../models/auditLog";
import { Quote } from "../models/quote";
import { Rfq } from "../models/rfq";
import { Supplier } from "../models/supplier";
import { User } from "../models/user";
import { verifyChain } from "./chain";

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
  res.json({ entries, names: await namesFor(entries) });
});

// Checks the hash chain: has any entry been changed or removed since it was written?
auditRouter.get("/verify", requireAuth, requireRole("manager"), async (_req, res) => {
  res.json(await verifyChain());
});

// The log stores IDs, which never change. This looks up what each ID is called
// today (a user's name, a supplier's name, an RFQ's title) so a person can read
// the log. The entries themselves are returned exactly as they were written.
async function namesFor(entries: InstanceType<typeof AuditLog>[]): Promise<Record<string, string>> {
  const ids = (type: string) => entries.filter((e) => e.entityType === type).map((e) => e.entityId);

  const quotes = await Quote.find({ _id: { $in: ids("quote") } }, "rfqId supplierId version");
  const metaIds = entries.flatMap((e) => [e.meta?.supplierId, e.meta?.rfqId]).filter(Boolean);
  const [users, suppliers, rfqs] = await Promise.all([
    User.find({ _id: { $in: entries.map((e) => e.actorId).filter(Boolean) } }, "name"),
    Supplier.find({ _id: { $in: [...ids("supplier"), ...quotes.map((q) => q.supplierId), ...metaIds] } }, "name"),
    Rfq.find({ _id: { $in: [...ids("rfq"), ...quotes.map((q) => q.rfqId), ...metaIds] } }, "title"),
  ]);

  const names: Record<string, string> = {};
  for (const user of users) names[user._id.toString()] = user.name;
  for (const supplier of suppliers) names[supplier._id.toString()] = supplier.name;
  for (const rfq of rfqs) names[rfq._id.toString()] = rfq.title;
  for (const quote of quotes) {
    const supplier = names[quote.supplierId.toString()] ?? "a supplier";
    const rfq = names[quote.rfqId.toString()] ?? "an RFQ";
    names[quote._id.toString()] = `${supplier}, version ${quote.version}, for ${rfq}`;
  }
  return names;
}
