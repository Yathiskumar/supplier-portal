import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";

// Thrown anywhere in a route. The handler below turns it into a JSON response.
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

// Every error leaves the API in the same shape: { error: { code, message } }.
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: { code: "INVALID_INPUT", message: "Request body is not valid", details: err.issues },
    });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: "INTERNAL", message: "Unexpected server error" } });
};
