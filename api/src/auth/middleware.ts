import type { RequestHandler } from "express";
import { HttpError } from "../errors";
import type { Role } from "../models/user";
import { verifyToken, type AuthUser } from "./token";

// Adds `req.user` to Express's request type.
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

// Rejects the request unless it carries a valid "Authorization: Bearer <token>" header.
export const requireAuth: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization ?? "";
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) {
    throw new HttpError(401, "NOT_SIGNED_IN", "Sign in first");
  }
  try {
    req.user = verifyToken(token);
  } catch {
    throw new HttpError(401, "BAD_TOKEN", "Token is invalid or expired");
  }
  next();
};

// Use after requireAuth: requireRole("buyer", "manager").
export function requireRole(...allowed: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) throw new HttpError(401, "NOT_SIGNED_IN", "Sign in first");
    if (!allowed.includes(req.user.role)) {
      throw new HttpError(403, "FORBIDDEN", `This action needs one of these roles: ${allowed.join(", ")}`);
    }
    next();
  };
}
