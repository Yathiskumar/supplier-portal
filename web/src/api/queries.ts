import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
import type { Clock, Part, Rfq } from "./types";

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
