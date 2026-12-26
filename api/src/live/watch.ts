import type { Model } from "mongoose";
import { Comment } from "../models/comment";
import { Quote } from "../models/quote";
import { Rfq } from "../models/rfq";
import { type LiveEvent, publish } from "./hub";

// MongoDB reports every committed write on a collection through a "change
// stream". Listening there, and not calling publish() inside each route, has
// two benefits: no route or background job can forget to announce a change,
// and it keeps working when several copies of the API run side by side,
// because every copy hears every write.
function watch<T>(model: Model<T>, toEvent: (doc: Record<string, any>) => LiveEvent): void {
  const stream = model.watch([], { fullDocument: "updateLookup" });
  stream.on("change", (change) => {
    const doc = (change as { fullDocument?: Record<string, any> }).fullDocument;
    if (doc) publish(toEvent(doc));
  });
  // A broken stream (database restart) is reopened after a short wait.
  stream.on("error", (err) => {
    console.error(`Change stream for ${model.modelName} failed:`, err.message);
    void stream.close().catch(() => {});
    setTimeout(() => watch(model, toEvent), 5_000);
  });
}

export function watchChanges(): void {
  watch(Quote, (q) => ({ type: "quote", rfqId: String(q.rfqId), supplierIds: [String(q.supplierId)] }));
  watch(Comment, (c) => ({ type: "comment", rfqId: String(c.rfqId), supplierIds: [String(c.supplierId)] }));
  // An RFQ concerns its invited suppliers only once it has been sent.
  watch(Rfq, (r) => ({
    type: "rfq",
    rfqId: String(r._id),
    supplierIds:
      r.status === "sent" || r.status === "closed"
        ? (r.bidList as { supplierId: unknown }[]).map((b) => String(b.supplierId))
        : [],
  }));
}
