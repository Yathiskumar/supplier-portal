import jwt from "jsonwebtoken";
import { config } from "../config";
import type { Role } from "../models/user";

// What the API knows about the caller on every request. It comes only from
// the signed token, never from the URL or the request body.
export interface AuthUser {
  id: string;
  name: string;
  role: Role;
  supplierId?: string;
}

export function signToken(user: AuthUser): string {
  const { id, ...claims } = user;
  return jwt.sign(claims, config.JWT_SECRET, { subject: id, expiresIn: "8h" });
}

export function verifyToken(token: string): AuthUser {
  const payload = jwt.verify(token, config.JWT_SECRET) as jwt.JwtPayload;
  return {
    id: String(payload.sub),
    name: payload.name,
    role: payload.role,
    supplierId: payload.supplierId,
  };
}
