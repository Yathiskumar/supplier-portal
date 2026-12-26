import { Schema, model, type InferSchemaType } from "mongoose";

// One message in a thread. The author's name is copied in, so the thread
// reads the same later even if the user is renamed.
const messageSchema = new Schema(
  {
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    authorRole: { type: String, enum: ["buyer", "supplier"], required: true },
    authorName: { type: String, required: true },
    text: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { _id: false },
);

// Where a comment is pinned on the part's 3D model. The point and the
// surface direction are in the named mesh's own coordinates, not the scene's.
// That is what keeps the pin on the same spot of the part when the camera
// moves, when the parts are pulled apart, or when the model is placed differently.
const anchorSchema = new Schema(
  {
    meshName: { type: String, required: true },
    point: { type: [Number], required: true },
    normal: { type: [Number], required: true },
  },
  { _id: false },
);

// One document is one pin with its conversation. `supplierId` says whose
// thread it belongs to: the conversation is between the buyer and that one
// supplier, and no other supplier can read it.
const commentSchema = new Schema({
  rfqId: { type: Schema.Types.ObjectId, ref: "Rfq", required: true },
  supplierId: { type: Schema.Types.ObjectId, ref: "Supplier", required: true },
  anchor: { type: anchorSchema, required: true },
  messages: { type: [messageSchema], required: true },
  createdAt: { type: Date, required: true },
});

// The main read: one supplier's pins for one RFQ, oldest first.
commentSchema.index({ rfqId: 1, supplierId: 1, createdAt: 1 });

export type CommentDoc = InferSchemaType<typeof commentSchema>;
export const Comment = model("Comment", commentSchema);
