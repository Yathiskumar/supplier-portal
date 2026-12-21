import { timingSafeEqual } from "node:crypto";
import { Router, type RequestHandler } from "express";
import { config } from "../config";
import { toObjectId } from "../db";
import { HttpError } from "../errors";
import { applyExtraction, callbackBody } from "../quotes/extraction";

// Routes called by our own services, not by users. They are protected by a
// shared secret instead of a user token.
const requireServiceToken: RequestHandler = (req, _res, next) => {
  const given = Buffer.from(String(req.headers["x-service-token"] ?? ""));
  const expected = Buffer.from(config.DOC_SERVICE_TOKEN);
  // timingSafeEqual compares in constant time, so the secret cannot be guessed byte by byte.
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new HttpError(401, "BAD_SERVICE_TOKEN", "Service token is missing or wrong");
  }
  next();
};

export const internalRouter = Router();

// The document service posts the result of an extraction here.
internalRouter.post("/extractions/:quoteId", requireServiceToken, async (req, res) => {
  const body = callbackBody.parse(req.body);
  const applied = await applyExtraction(toObjectId(req.params.quoteId, "Quote"), body);
  res.json({ ok: true, applied });
});
