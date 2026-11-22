import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createShutdown } from "../src/shutdown";

const servers: http.Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.closeAllConnections();
});

function listen(handler: http.RequestListener = (_req, res) => res.end("ok")): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    servers.push(server);
    server.listen(0, "127.0.0.1", () => resolve({ server, port: (server.address() as AddressInfo).port }));
  });
}

const get = (port: number, agent?: http.Agent) =>
  new Promise<string>((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, agent }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve(body));
    }).on("error", reject);
  });

const quiet = { log: () => undefined, exit: () => undefined };

describe("graceful shutdown", () => {
  it("stops the server, then closes the stores in order", async () => {
    const { server, port } = await listen();
    const order: string[] = [];
    const shutdown = createShutdown(server, [
      { name: "database", close: async () => void order.push("database") },
      { name: "redis", close: async () => void order.push("redis") },
    ], quiet);

    expect(await get(port)).toBe("ok");
    expect(await shutdown("test")).toBe(true);
    expect(order).toEqual(["database", "redis"]);
    await expect(get(port)).rejects.toMatchObject({ code: "ECONNREFUSED" });
  });

  it("is safe to call more than once", async () => {
    const { server } = await listen();
    let closed = 0;
    const shutdown = createShutdown(server, [{ name: "database", close: async () => void (closed += 1) }], quiet);
    const [a, b] = await Promise.all([shutdown("SIGINT"), shutdown("SIGTERM")]);
    expect([a, b]).toEqual([true, true]);
    expect(await shutdown("again")).toBe(true);
    expect(closed).toBe(1);
  });

  it("keeps closing the other stores when one fails, and reports it", async () => {
    const { server } = await listen();
    const closed: string[] = [];
    const logs: string[] = [];
    const shutdown = createShutdown(server, [
      { name: "database", close: async () => { throw new Error("secret connection string"); } },
      { name: "redis", close: async () => void closed.push("redis") },
    ], { ...quiet, log: (m) => logs.push(m) });

    expect(await shutdown("test")).toBe(false);
    expect(closed).toEqual(["redis"]);
    expect(logs.join("\n")).toContain("Could not close database");
    expect(logs.join("\n")).not.toContain("secret connection string");
  });

  it("drops idle keep-alive connections instead of waiting for them", async () => {
    const { server, port } = await listen();
    const agent = new http.Agent({ keepAlive: true });
    await get(port, agent); // leaves an idle connection open
    const started = Date.now();
    const shutdown = createShutdown(server, [], { ...quiet, graceMs: 5000 });
    expect(await shutdown("test")).toBe(true);
    expect(Date.now() - started).toBeLessThan(1500);
    agent.destroy();
  });

  it("cuts a request that outlives the grace period", async () => {
    const { server, port } = await listen(() => undefined); // never answers
    const hanging = get(port).catch((e: NodeJS.ErrnoException) => e.code);
    await new Promise((r) => setTimeout(r, 50));
    const started = Date.now();
    const shutdown = createShutdown(server, [], { ...quiet, graceMs: 100 });
    expect(await shutdown("test")).toBe(true);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(["ECONNRESET", "socket hang up", undefined]).toContain(await hanging);
  });

  it("forces an exit when a store never closes", async () => {
    const { server } = await listen();
    const exits: number[] = [];
    const shutdown = createShutdown(server, [{ name: "stuck", close: () => new Promise(() => undefined) }], {
      ...quiet, timeoutMs: 100, exit: (code) => void exits.push(code),
    });
    void shutdown("test");
    await new Promise((r) => setTimeout(r, 400));
    expect(exits).toEqual([1]);
  });
});
