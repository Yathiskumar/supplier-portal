import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { readSession } from "./client";

// Whether the live connection is up. Kept outside React so that any query can
// read it: while it is up, the fast polling is not needed.
let connected = false;
const listeners = new Set<() => void>();
function setConnected(value: boolean) {
  if (connected === value) return;
  connected = value;
  listeners.forEach((notify) => notify());
}
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => listeners.delete(notify);
};
export const isLive = () => connected;
export const useIsLive = () => useSyncExternalStore(subscribe, isLive);

// Keeps one WebSocket open while someone is signed in. A message only says
// "something about this RFQ changed": the hook then marks the matching cached
// data as out of date, and React Query fetches it again through the normal API.
export function useLiveUpdates(signedIn: boolean) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!signedIn) return;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let stopped = false;

    function open() {
      const scheme = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${scheme}://${location.host}/api/live`);
      socket.onopen = () => {
        socket?.send(JSON.stringify({ token: readSession<{ token: string }>()?.token }));
      };
      socket.onmessage = (event) => {
        const message = JSON.parse(String(event.data)) as { type: string; rfqId?: string };
        if (message.type === "ready") {
          // Changes may have been missed while the connection was down.
          if (attempt > 0) void queryClient.invalidateQueries();
          attempt = 0;
          setConnected(true);
        } else if (message.type === "quote") {
          void queryClient.invalidateQueries({ queryKey: ["quotes", message.rfqId] });
          void queryClient.invalidateQueries({ queryKey: ["escalations"] });
        } else if (message.type === "comment") {
          void queryClient.invalidateQueries({ queryKey: ["comments", message.rfqId] });
        } else if (message.type === "rfq") {
          void queryClient.invalidateQueries({ queryKey: ["rfqs"] });
        }
      };
      socket.onclose = () => {
        setConnected(false);
        if (stopped) return;
        // Try again after 1, 2, 4 ... seconds, at most every 30.
        attempt += 1;
        retry = setTimeout(open, Math.min(1000 * 2 ** (attempt - 1), 30_000));
      };
    }
    open();

    return () => {
      stopped = true;
      clearTimeout(retry);
      socket?.close();
      setConnected(false);
    };
  }, [signedIn, queryClient]);
}
