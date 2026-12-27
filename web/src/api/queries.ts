import { isLive } from "./live";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
import type { Anchor, AuditEntry, Clock, Escalation, Notice, PinnedComment, Part, Quote, Rfq, Supplier, SupplierState } from "./types";

// One hook per piece of server data. TanStack Query keeps the result in a
// cache under the queryKey, so two screens asking for the same data share it.

export const useRfqs = () =>
  useQuery({ queryKey: ["rfqs"], queryFn: async () => (await api<{ rfqs: Rfq[] }>("/rfqs")).rfqs });

export const useParts = () =>
  useQuery({ queryKey: ["parts"], queryFn: async () => (await api<{ parts: Part[] }>("/parts")).parts });

// The portal's own time. It can differ from the computer's time when the
// manager has moved the test clock, so deadlines are always compared to this.
export const useClock = () => useQuery({ queryKey: ["clock"], queryFn: () => api<Clock>("/clock") });

export const useRfq = (id: string) =>
  useQuery({ queryKey: ["rfqs", id], queryFn: async () => (await api<{ rfq: Rfq }>(`/rfqs/${id}`)).rfq });

export interface NewRfq {
  title: string;
  partId: string;
  currency: string;
  deadline: string; // ISO date and time
}

// A mutation is a change on the server. After it succeeds the cached RFQ list
// is marked out of date, so the list page fetches it again.
export function useCreateRfq() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: NewRfq) => (await api<{ rfq: Rfq }>("/rfqs", { method: "POST", body })).rfq,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["rfqs"] }),
  });
}

// Staff only: the API refuses this for a supplier, so it is not even asked then.
export const useSuppliers = (enabled: boolean) =>
  useQuery({
    queryKey: ["suppliers"],
    queryFn: async () => (await api<{ suppliers: Supplier[] }>("/suppliers")).suppliers,
    enabled,
  });

// Adds or removes one supplier on a draft RFQ's bid list. The API answers with
// the updated RFQ, which goes straight into the cache, so the page shows it at once.
export function useEditBidList(rfqId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ supplierId, invite }: { supplierId: string; invite: boolean }) =>
      invite
        ? (await api<{ rfq: Rfq }>(`/rfqs/${rfqId}/bid-list`, { method: "POST", body: { supplierId } })).rfq
        : (await api<{ rfq: Rfq }>(`/rfqs/${rfqId}/bid-list/${supplierId}`, { method: "DELETE" })).rfq,
    onSuccess: (rfq) => {
      queryClient.setQueryData(["rfqs", rfqId], rfq);
      queryClient.invalidateQueries({ queryKey: ["rfqs"], exact: true });
    },
  });
}

export type RfqAction = "submit" | "approve" | "reject" | "send";

// Moves an RFQ to its next stage. Which user may do which action, and from
// which status, is decided by the API.
export function useRfqAction(rfqId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ action, comment }: { action: RfqAction; comment?: string }) =>
      (await api<{ rfq: Rfq }>(`/rfqs/${rfqId}/${action}`, { method: "POST", body: comment ? { comment } : {} })).rfq,
    onSuccess: (rfq) => {
      queryClient.setQueryData(["rfqs", rfqId], rfq);
      queryClient.invalidateQueries({ queryKey: ["rfqs"], exact: true });
    },
  });
}

// A workbook that has been uploaded but not read yet.
const isBeingRead = (quote: Quote) =>
  quote.extraction?.status === "queued" || quote.extraction?.status === "processing";

// Every quote version for an RFQ that this user may see: a supplier gets its
// own, staff get all. While a workbook is still being read the list is fetched
// again every two seconds, which is how the status changes on screen by itself.
export const useQuotes = (rfqId: string) =>
  useQuery({
    queryKey: ["quotes", rfqId],
    queryFn: async () => (await api<{ quotes: Quote[] }>(`/rfqs/${rfqId}/quotes`)).quotes,
    // Changes normally arrive over the live connection (api/live.ts). Asking
    // again on a timer is the fallback: every 2 seconds while a workbook is
    // being read and the live connection is down, otherwise every 15.
    refetchInterval: (query) => (!isLive() && query.state.data?.some(isBeingRead) ? 2000 : 15000),
    // Keep checking even when the browser tab is not in front.
    refetchIntervalInBackground: true,
  });

// Supplier: upload a workbook as a new quote version. The API answers at once
// with status "queued"; the reading happens in the background.
export function useUploadQuote(rfqId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return (await api<{ quote: Quote }>(`/rfqs/${rfqId}/quotes/upload`, { form })).quote;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["quotes", rfqId] }),
  });
}

// Buyer: the two review actions on a quote. Both answer with the updated
// quote, which replaces the old one in the cached list.
export function useReviewQuote(rfqId: string) {
  const queryClient = useQueryClient();
  const store = (quote: Quote) =>
    queryClient.setQueryData<Quote[]>(["quotes", rfqId], (old) =>
      old?.map((q) => (q._id === quote._id ? quote : q)),
    );

  // Sets the buyer's value for one figure. The supplier's own value is kept by the API.
  const correct = useMutation({
    mutationFn: async (input: { quoteId: string; field: string; value: number | string }) =>
      (
        await api<{ quote: Quote }>(`/quotes/${input.quoteId}/fields/${input.field}`, {
          method: "PATCH",
          body: { value: input.value },
        })
      ).quote,
    onSuccess: store,
  });
  // Refused by the API while any flagged figure has not been checked.
  const confirm = useMutation({
    mutationFn: async (quoteId: string) =>
      (await api<{ quote: Quote }>(`/quotes/${quoteId}/confirm`, { method: "POST" })).quote,
    onSuccess: (quote) => {
      store(quote);
      // A confirmed quote is no longer overdue.
      void queryClient.invalidateQueries({ queryKey: ["escalations"] });
    },
  });
  return { correct, confirm };
}

// Manager: move a supplier to another state. The API checks that the move is
// allowed and writes it to the audit log. The supplier list is fetched again
// afterwards, so bid lists also show the new state.
export function useChangeSupplierState() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { supplierId: string; to: SupplierState; reason?: string }) =>
      (
        await api<{ supplier: Supplier }>(`/suppliers/${input.supplierId}/state`, {
          method: "POST",
          body: { to: input.to, ...(input.reason ? { reason: input.reason } : {}) },
        })
      ).supplier,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["suppliers"] }),
  });
}

// Supplier: the signed-in user's own company, with its state.
export const useMySupplier = (enabled: boolean) =>
  useQuery({
    queryKey: ["suppliers", "me"],
    queryFn: async () => (await api<{ supplier: Supplier }>("/suppliers/me")).supplier,
    enabled,
  });

export type AuditFilter = "all" | "supplier" | "rfq" | "quote";

// Manager: the audit log, newest first. `names` maps every ID in the entries
// to what it is called (a user, a supplier, an RFQ or a quote).
export const useAudit = (filter: AuditFilter) =>
  useQuery({
    queryKey: ["audit", filter],
    queryFn: () =>
      api<{ entries: AuditEntry[]; names: Record<string, string> }>(
        `/audit?limit=200${filter === "all" ? "" : `&entityType=${filter}`}`,
      ),
  });

export interface AuditChain {
  ok: boolean;
  entries: number;
  unchained: number;
  brokenAt?: number;
  reason?: string;
}

// Manager: the result of checking the audit log's hash chain. It is asked
// again whenever the log itself is loaded.
export const useAuditChain = () =>
  useQuery({ queryKey: ["audit", "chain"], queryFn: () => api<AuditChain>("/audit/verify") });

// Supplier: its reminders.
export const useNotices = (enabled: boolean) =>
  useQuery({
    queryKey: ["notices"],
    queryFn: async () => (await api<{ notifications: Notice[] }>("/notifications")).notifications,
    enabled,
  });

// Manager, test builds only: move the portal's clock forward, or back to real
// time. Moving it can close RFQs and send reminders, so afterwards everything
// on screen is fetched again.
export function useMoveClock() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (step: { days?: number; hours?: number } | "reset") =>
      step === "reset"
        ? api<Clock & { jobsRun?: number }>("/clock/reset", { method: "POST" })
        : api<Clock & { jobsRun?: number }>("/clock/advance", { method: "POST", body: step }),
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

// The comments pinned to an RFQ's 3D model. A supplier gets its own thread,
// staff get every supplier's. Asked for only once the RFQ has been sent.
export const useComments = (rfqId: string, enabled: boolean) =>
  useQuery({
    queryKey: ["comments", rfqId],
    queryFn: async () => (await api<{ comments: PinnedComment[] }>(`/rfqs/${rfqId}/comments`)).comments,
    enabled,
    refetchInterval: 15000,
    refetchIntervalInBackground: true,
  });

// Pin a new comment, or reply on an existing pin. Both answer with the whole
// pin, which is put into the cached list so it shows at once.
export function useWriteComment(rfqId: string) {
  const queryClient = useQueryClient();
  const store = (comment: PinnedComment) =>
    queryClient.setQueryData<PinnedComment[]>(["comments", rfqId], (old = []) =>
      old.some((c) => c._id === comment._id)
        ? old.map((c) => (c._id === comment._id ? comment : c))
        : [...old, comment],
    );
  const pin = useMutation({
    // `supplierId` is sent by the buyer to say whose thread. The API ignores it from a supplier.
    mutationFn: async (input: { anchor: Anchor; text: string; supplierId?: string }) =>
      (await api<{ comment: PinnedComment }>(`/rfqs/${rfqId}/comments`, { method: "POST", body: input })).comment,
    onSuccess: store,
  });
  const reply = useMutation({
    mutationFn: async (input: { commentId: string; text: string }) =>
      (
        await api<{ comment: PinnedComment }>(`/comments/${input.commentId}/replies`, {
          method: "POST",
          body: { text: input.text },
        })
      ).comment,
    onSuccess: store,
  });
  return { pin, reply };
}

// Staff: quotes that waited too long for the buyer's review.
export const useEscalations = (enabled: boolean) =>
  useQuery({
    queryKey: ["escalations"],
    queryFn: async () => (await api<{ escalations: Escalation[] }>("/quotes/escalated")).escalations,
    enabled,
  });
