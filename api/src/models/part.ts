import { Schema, model, type InferSchemaType } from "mongoose";

const partSchema = new Schema(
  {
    partNumber: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    // File name of the glTF/GLB model. Filled in when the 3D viewer is added.
    modelFile: { type: String },
  },
  { timestamps: true },
);

export type PartDoc = InferSchemaType<typeof partSchema>;
export const Part = model("Part", partSchema);
