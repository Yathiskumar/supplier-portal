import { Schema, model } from "mongoose";

// Small key/value settings. Today it holds one document: the simulated clock.
const settingSchema = new Schema({
  _id: { type: String, required: true },
  offsetMs: { type: Number, required: true, default: 0 },
});

export const Setting = model("Setting", settingSchema);
