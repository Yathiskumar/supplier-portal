import { Router } from "express";
import { requireAuth } from "../auth/middleware";
import { Part } from "../models/part";
import { Rfq } from "../models/rfq";
import { visibleRfqs } from "../scope";

export const partRouter = Router();
partRouter.use(requireAuth);

// Staff see every part. A supplier sees only the parts of the RFQs it was
// invited to: the rest of the catalogue is not its business.
partRouter.get("/", async (req, res) => {
  const user = req.user!;
  const filter =
    user.role === "supplier" ? { _id: { $in: await Rfq.distinct("partId", visibleRfqs(user)) } } : {};
  const parts = await Part.find(filter).sort({ partNumber: 1 });
  res.json({ parts });
});
