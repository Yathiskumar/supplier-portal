import path from "node:path";
import { Router } from "express";
import { requireAuth } from "../auth/middleware";
import type { AuthUser } from "../auth/token";
import { config } from "../config";
import { toObjectId } from "../db";
import { HttpError } from "../errors";
import { Part } from "../models/part";
import { Rfq } from "../models/rfq";
import { visibleRfqs } from "../scope";

export const partRouter = Router();
partRouter.use(requireAuth);

// Staff see every part. A supplier sees only the parts of the RFQs it was
// invited to: the rest of the catalogue is not its business.
async function visibleParts(user: AuthUser) {
  return user.role === "supplier" ? { _id: { $in: await Rfq.distinct("partId", visibleRfqs(user)) } } : {};
}

partRouter.get("/", async (req, res) => {
  const parts = await Part.find(await visibleParts(req.user!)).sort({ partNumber: 1 });
  res.json({ parts });
});

// The part's 3D model, as a GLB file. It goes through the same filter as the
// list above, so a supplier that was not invited gets "not found", and the
// file is never reachable by a plain public address.
partRouter.get("/:id/model", async (req, res) => {
  const part = await Part.findOne({ _id: toObjectId(req.params.id, "Part"), ...(await visibleParts(req.user!)) });
  // "?file=original" asks for the file as it was before optimisation.
  const file = req.query.file === "original" ? part?.modelOriginalFile : part?.modelFile;
  if (!file) throw new HttpError(404, "NOT_FOUND", "Model not found");

  // path.basename() drops any folder from the stored name, so it cannot point outside the models folder.
  res.type("model/gltf-binary");
  // The browser may keep its copy, but must ask the API whether it is still current and allowed.
  res.set("Cache-Control", "private, no-cache");
  res.sendFile(path.resolve(config.MODELS_DIR, path.basename(file)));
});
