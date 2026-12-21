import express from "express";
import { authRouter } from "./auth/routes";
import { errorHandler, HttpError } from "./errors";

// Builds the Express app without starting it, so tests can use it directly.
export function createApp() {
  const app = express();
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.use("/auth", authRouter);

  app.use((_req, _res) => {
    throw new HttpError(404, "NOT_FOUND", "No such route");
  });
  app.use(errorHandler);
  return app;
}
