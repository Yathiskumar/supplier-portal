import { Schema, model, type InferSchemaType } from "mongoose";

const partSchema = new Schema(
  {
    partNumber: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    // File name of the GLB model in the models folder. Empty when a part has no model.
    modelFile: { type: String },
    // The file as it was received, before tools/model-optimise shrank it. Kept
    // so the two can be compared in the viewer.
    modelOriginalFile: { type: String },
    // Who made the model and under which licence. Shown next to the viewer.
    modelCredit: { type: String },
  },
  { timestamps: true },
);

export type PartDoc = InferSchemaType<typeof partSchema>;
export const Part = model("Part", partSchema);
