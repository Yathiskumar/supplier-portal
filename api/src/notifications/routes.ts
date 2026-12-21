import { Router } from "express";
import { requireAuth, requireRole } from "../auth/middleware";
import { Notification } from "../models/notification";
import { ownedBy } from "../scope";

export const notificationRouter = Router();

// A supplier's own notifications, newest first.
notificationRouter.get("/", requireAuth, requireRole("supplier"), async (req, res) => {
  const notifications = await Notification.find(ownedBy(req.user!)).sort({ createdAt: -1 }).limit(100);
  res.json({ notifications });
});
