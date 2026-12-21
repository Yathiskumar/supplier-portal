import { Schema, model, type InferSchemaType } from "mongoose";

export const ROLES = ["buyer", "manager", "supplier"] as const;
export type Role = (typeof ROLES)[number];

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ROLES, required: true },
    // Set only for supplier users. This is the key every supplier query is filtered by.
    supplierId: { type: Schema.Types.ObjectId, ref: "Supplier" },
  },
  { timestamps: true },
);

export type UserDoc = InferSchemaType<typeof userSchema>;
export const User = model("User", userSchema);
