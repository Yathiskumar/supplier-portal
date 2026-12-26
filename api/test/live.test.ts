import type { AddressInfo } from "node:net";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { attachLive, publish } from "../src/live/hub";
import { app, connectTestDb, disconnectTestDb, login, resetData, supplierIdByState } from "./helpers";

let server: Server, url: string;
let buyer: string, a: string, b: string, supplierA: string;

beforeAll(async () => {
  await connectTestDb("live");
  await resetData();
  [buyer, a, b] = await Promise.all([login("buyer"), login("approved"), login("active")]);
  supplierA = await supplierIdByState("approved");
  server = createServer(app);
  attachLive(server);
  await new Promise<void>((done) => server.listen(0, done));
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/live`;
});
afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await disconnectTestDb();
});

// Opens a socket, signs in with the token and collects every message after "ready".
async function listen(token: string) {
  const socket = new WebSocket(url);
  const messages: unknown[] = [];
  await new Promise<void>((ready, fail) => {
    socket.on("open", () => socket.send(JSON.stringify({ token })));
    socket.on("message", (data) => {
      const message = JSON.parse(data.toString());
      if (message.type === "ready") ready();
      else messages.push(message);
    });
    socket.on("close", () => fail(new Error("closed before ready")));
  });
  return { socket, messages };
}
const settle = () => new Promise((done) => setTimeout(done, 100));

describe("live updates over WebSocket", () => {
  it("tells staff and the supplier concerned, and no other supplier", async () => {
    const [forBuyer, forA, forB] = await Promise.all([listen(buyer), listen(a), listen(b)]);

    publish({ type: "quote", rfqId: "rfq-1", supplierIds: [supplierA] });
    await settle();

    expect(forBuyer.messages).toEqual([{ type: "quote", rfqId: "rfq-1" }]);
    expect(forA.messages).toEqual([{ type: "quote", rfqId: "rfq-1" }]);
    expect(forB.messages).toEqual([]);
    for (const c of [forBuyer, forA, forB]) c.socket.close();
  });

  it("carries only the kind of change and the RFQ, never the supplier or any figures", async () => {
    const forBuyer = await listen(buyer);
    publish({ type: "comment", rfqId: "rfq-2", supplierIds: [supplierA] });
    await settle();
    expect(Object.keys(forBuyer.messages[0] as object).sort()).toEqual(["rfqId", "type"]);
    forBuyer.socket.close();
  });

  it("closes a socket that sends a bad token, and it receives nothing", async () => {
    const socket = new WebSocket(url);
    const got: string[] = [];
    socket.on("message", (data) => got.push(data.toString()));
    const code = await new Promise<number>((done) => {
      socket.on("open", () => socket.send(JSON.stringify({ token: "not-a-token" })));
      socket.on("close", done);
    });
    publish({ type: "quote", rfqId: "rfq-3", supplierIds: [supplierA] });
    await settle();
    expect(code).toBe(4401);
    expect(got).toEqual([]);
  });
});
