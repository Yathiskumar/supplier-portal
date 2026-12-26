import { commentRouter } from "./comments/routes";
import express from "express";
import { auditRouter } from "./audit/routes";
import { authRouter } from "./auth/routes";
import { clockRouter } from "./clock/routes";
import { errorHandler, HttpError } from "./errors";
import { fileRouter } from "./files/routes";
import { internalRouter } from "./internal/routes";
import { notificationRouter } from "./notifications/routes";
import { partRouter } from "./parts/routes";
import { quoteRouter } from "./quotes/routes";
import { rfqRouter } from "./rfqs/routes";
import { supplierRouter } from "./suppliers/routes";

// Builds the Express app without starting it, so tests can use it directly.
export function createApp() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.use("/auth", authRouter);
  app.use("/suppliers", supplierRouter);
  app.use("/rfqs", rfqRouter);
  app.use("/parts", partRouter);
  app.use("/audit", auditRouter);
  app.use("/clock", clockRouter);
  app.use("/notifications", notificationRouter);
  app.use("/files", fileRouter);
  app.use("/internal", internalRouter); // service-to-service, guarded by a shared secret
  app.use(commentRouter); // /rfqs/:rfqId/comments and /comments/:id/replies
  app.use(quoteRouter); // /rfqs/:rfqId/quotes and /quotes/:id

  app.use((_req, _res) => {
    throw new HttpError(404, "NOT_FOUND", "No such route");
  });
  app.use(errorHandler);
  return app;
}
