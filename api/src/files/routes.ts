import { Router } from "express";
import { requireAuth } from "../auth/middleware";
import { toObjectId } from "../db";
import { HttpError } from "../errors";
import { File } from "../models/file";
import { filePath } from "../quotes/extraction";
import { ownedBy } from "../scope";

export const fileRouter = Router();

// Download an uploaded file. Files are only ever reached through this route,
// which applies the same owner filter as quotes: a supplier gets its own
// files, and another supplier's file looks the same as a missing one.
fileRouter.get("/:id", requireAuth, async (req, res) => {
  const file = await File.findOne({ _id: toObjectId(req.params.id, "File"), ...ownedBy(req.user!) });
  if (!file) throw new HttpError(404, "NOT_FOUND", "File not found");
  res.download(filePath(file._id), file.originalName);
});
