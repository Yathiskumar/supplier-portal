import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../errors";
import { User } from "../models/user";
import { requireAuth } from "./middleware";
import { signToken, type AuthUser } from "./token";

const loginBody = z.object({
  email: z.string().trim().toLowerCase().min(1),
  password: z.string().min(1),
});

export const authRouter = Router();

authRouter.post("/login", async (req, res) => {
  const { email, password } = loginBody.parse(req.body);

  const user = await User.findOne({ email });
  // Same error for "no such user" and "wrong password", so the API
  // does not reveal which emails exist.
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new HttpError(401, "BAD_CREDENTIALS", "Email or password is wrong");
  }

  const authUser: AuthUser = {
    id: user.id,
    name: user.name,
    role: user.role,
    supplierId: user.supplierId?.toString(),
  };
  res.json({ token: signToken(authUser), user: authUser });
});

authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.user });
});
