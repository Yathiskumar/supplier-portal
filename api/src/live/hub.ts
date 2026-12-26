import type { Server } from "node:http";
import jwt from "jsonwebtoken";
import { type WebSocket, WebSocketServer } from "ws";
import { type AuthUser, verifyToken } from "../auth/token";

// Something changed. A message carries no business data at all, only which
// RFQ to look at again: the browser then reads the new data through the normal
// API routes, so the visibility rules stay in one place.
export interface LiveEvent {
  type: "quote" | "comment" | "rfq";
  rfqId: string;
  // The suppliers this change belongs to. Nobody else's supplier users are told.
  supplierIds: string[];
}

// Who is told about an event: staff always, a supplier only about its own.
export function canReceive(user: AuthUser, event: LiveEvent): boolean {
  if (user.role !== "supplier") return true;
  return !!user.supplierId && event.supplierIds.includes(user.supplierId);
}

const AUTH_WITHIN_MS = 5_000;
const PING_EVERY_MS = 30_000;

// The signed-in sockets and who each one belongs to.
const clients = new Map<WebSocket, AuthUser>();

export function publish(event: LiveEvent): void {
  const message = JSON.stringify({ type: event.type, rfqId: event.rfqId });
  for (const [socket, user] of clients) {
    if (socket.readyState === socket.OPEN && canReceive(user, event)) socket.send(message);
  }
}

// Adds the WebSocket endpoint /live to the HTTP server.
export function attachLive(server: Server): WebSocketServer {
  const wss = new WebSocketServer({ server, path: "/live", maxPayload: 4096 });
  const alive = new WeakSet<WebSocket>();

  wss.on("connection", (socket) => {
    alive.add(socket);
    socket.on("pong", () => alive.add(socket));
    socket.on("error", () => socket.terminate());

    // The first message must be the sign-in token. It is sent as a message and
    // not in the URL, because URLs end up in server logs.
    const tooLate = setTimeout(() => socket.close(4401, "Sign in first"), AUTH_WITHIN_MS);
    let expires: NodeJS.Timeout | undefined;

    socket.on("message", (data) => {
      if (clients.has(socket)) return; // after sign-in the server only talks, it does not listen
      try {
        const { token } = JSON.parse(data.toString()) as { token?: string };
        const user = verifyToken(String(token));
        clearTimeout(tooLate);
        clients.set(socket, user);
        // The socket must not outlive the token it was opened with.
        const { exp } = jwt.decode(String(token)) as { exp: number };
        expires = setTimeout(() => socket.close(4401, "Sign-in expired"), Math.max(exp * 1000 - Date.now(), 0));
        socket.send(JSON.stringify({ type: "ready" }));
      } catch {
        socket.close(4401, "Invalid sign-in");
      }
    });
    socket.on("close", () => {
      clearTimeout(tooLate);
      clearTimeout(expires);
      clients.delete(socket);
    });
  });

  // A browser that vanished without closing (closed laptop, lost network)
  // never answers the ping and is dropped on the next round.
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!alive.has(socket)) {
        socket.terminate();
        continue;
      }
      alive.delete(socket);
      socket.ping();
    }
  }, PING_EVERY_MS);
  wss.on("close", () => clearInterval(heartbeat));
  return wss;
}
