import { describe, expect, it, vi } from "vitest";
import { ApiClient, ApiRequestError, assertSafePath, createEndpoints, formatDuration, friendlyMessage, type FetchLike } from "../src/api";

interface Call { url: string; init: RequestInit & { headers: Record<string, string> } }

/** A fake server: each call takes the next prepared answer. */
function fakeFetch(answers: Array<Response | Error | ((call: Call) => Response | Promise<Response>)>) {
  const calls: Call[] = [];
  const queue = [...answers];
  const fetchImpl: FetchLike = async (url, init) => {
    const call = { url, init: init as Call["init"] };
    calls.push(call);
    const next = queue.shift();
    if (!next) throw new Error(`unexpected call ${init?.method} ${url}`);
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(call) : next;
  };
  return { fetchImpl, calls };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const errorBody = (code: string, extra: Record<string, unknown> = {}) => ({ error: { code, message: "generic", requestId: "req-1", ...extra } });

describe("path safety", () => {
  it("accepts only relative /api/ paths", () => {
    expect(() => assertSafePath("/api/models")).not.toThrow();
    for (const bad of ["https://evil.example/api/x", "//evil.example/api/x", "api/models", "/other", "/api//x", "/api/x\r\nHost: evil", "/api\\x", ""]) {
      expect(() => assertSafePath(bad), bad).toThrow(TypeError);
    }
  });

  it("never sends a request to a refused path", async () => {
    const { fetchImpl, calls } = fakeFetch([]);
    const client = new ApiClient({ fetchImpl });
    await expect(client.request("GET", "https://evil.example/api/x")).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(0);
  });
});

describe("requests", () => {
  it("sends reads without a body, content type or CSRF token", async () => {
    const { fetchImpl, calls } = fakeFetch([json({ ok: true })]);
    await new ApiClient({ fetchImpl }).request("GET", "/api/models");
    expect(calls[0]?.init).toMatchObject({ method: "GET", credentials: "same-origin" });
    expect(calls[0]?.init.headers).toEqual({ Accept: "application/json" });
    expect(calls[0]?.init.body).toBeUndefined();
  });

  it("sends JSON bodies with a content type", async () => {
    const { fetchImpl, calls } = fakeFetch([json({})]);
    await new ApiClient({ fetchImpl }).request("POST", "/api/models", { name: "x" });
    expect(calls[0]?.init.headers["Content-Type"]).toBe("application/json");
    expect(calls[0]?.init.body).toBe('{"name":"x"}');
  });

  it("learns the CSRF token at sign-in and sends it only on state-changing requests", async () => {
    const { fetchImpl, calls } = fakeFetch([json({ username: "a", role: "admin", csrfToken: "TOKEN1" }), json({}), json({}), json({}), json({}), json({})]);
    const client = new ApiClient({ fetchImpl });
    await client.request("POST", "/api/auth/login", { username: "a", password: "p" });
    expect(client.csrfToken).toBe("TOKEN1");
    await client.request("GET", "/api/models");
    await client.request("POST", "/api/models", {});
    await client.request("PUT", "/api/models/x/body", {});
    await client.request("PATCH", "/api/models/x", {});
    await client.request("DELETE", "/api/models/x");
    const sent = calls.slice(1).map((c) => `${c.init.method}:${c.init.headers["X-CSRF-Token"] ?? "-"}`);
    expect(sent).toEqual(["GET:-", "POST:TOKEN1", "PUT:TOKEN1", "PATCH:TOKEN1", "DELETE:TOKEN1"]);
  });

  it("updates the token from /me and forgets it on logout", async () => {
    const { fetchImpl } = fakeFetch([json({ username: "a", role: "admin", csrfToken: "T2" }), json({ status: "ok" })]);
    const client = new ApiClient({ fetchImpl });
    await client.request("GET", "/api/auth/me");
    expect(client.csrfToken).toBe("T2");
    await client.request("POST", "/api/auth/logout");
    expect(client.csrfToken).toBeNull();
  });

  it("returns undefined for 204 and reports an unreadable success body", async () => {
    const { fetchImpl } = fakeFetch([new Response(null, { status: 204 }), new Response("not json", { status: 200 })]);
    const client = new ApiClient({ fetchImpl });
    expect(await client.request("DELETE", "/api/models/x")).toBeUndefined();
    await expect(client.request("GET", "/api/models")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
});

describe("errors", () => {
  const cases: Array<[number, string, string]> = [
    [400, "VALIDATION_FAILED", "VALIDATION_FAILED"], [401, "UNAUTHENTICATED", "UNAUTHENTICATED"], [403, "FORBIDDEN", "FORBIDDEN"],
    [404, "NOT_FOUND", "NOT_FOUND"], [409, "CONFLICT", "CONFLICT"], [413, "PAYLOAD_TOO_LARGE", "PAYLOAD_TOO_LARGE"],
    [415, "UNSUPPORTED_MEDIA", "UNSUPPORTED_MEDIA"], [429, "RATE_LIMITED", "RATE_LIMITED"], [500, "INTERNAL", "INTERNAL"],
  ];
  for (const [status, code] of cases) {
    it(`maps ${status} to ${code}, keeping the request id`, async () => {
      const { fetchImpl } = fakeFetch([json(errorBody(code), status)]);
      const err = await new ApiClient({ fetchImpl }).request("GET", "/api/models/x").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiRequestError);
      expect(err).toMatchObject({ code, status, requestId: "req-1" });
    });
  }

  it("chooses a code from the status when the body is not JSON", async () => {
    const { fetchImpl } = fakeFetch([new Response("<html>bad gateway</html>", { status: 502, headers: { "X-Request-Id": "gw-9" } }), new Response("nope", { status: 404 })]);
    const client = new ApiClient({ fetchImpl });
    expect(await client.request("GET", "/api/a").catch((e: unknown) => e)).toMatchObject({ code: "INTERNAL", status: 502, requestId: "gw-9" });
    expect(await client.request("GET", "/api/b").catch((e: unknown) => e)).toMatchObject({ code: "NOT_FOUND", status: 404 });
  });

  it("passes validation details through and ignores malformed ones", async () => {
    const { fetchImpl } = fakeFetch([json(errorBody("VALIDATION_FAILED", { details: ["name: too short", 5, null, "body: bad"] }), 400)]);
    const err = (await new ApiClient({ fetchImpl }).request("POST", "/api/models", {}).catch((e: unknown) => e)) as ApiRequestError;
    expect(err.details).toEqual(["name: too short", "body: bad"]);
  });

  it("reads Retry-After from a 429", async () => {
    const { fetchImpl } = fakeFetch([json(errorBody("RATE_LIMITED"), 429, { "Retry-After": "42" }), json(errorBody("RATE_LIMITED"), 429, { "Retry-After": "abc" })]);
    const client = new ApiClient({ fetchImpl });
    expect(await client.request("GET", "/api/x").catch((e: unknown) => e)).toMatchObject({ retryAfter: 42 });
    expect(await client.request("GET", "/api/y").catch((e: unknown) => e)).toMatchObject({ retryAfter: undefined });
  });

  it("reports a network failure and a timeout", async () => {
    const hang: FetchLike = (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    expect(await new ApiClient({ fetchImpl: fakeFetch([new TypeError("Failed to fetch")]).fetchImpl }).request("GET", "/api/x").catch((e: unknown) => e)).toMatchObject({ code: "NETWORK", status: 0 });
    expect(await new ApiClient({ fetchImpl: hang, timeoutMs: 20 }).request("GET", "/api/x").catch((e: unknown) => e)).toMatchObject({ code: "TIMEOUT", status: 0 });
  });

  it("reports a request the caller cancelled", async () => {
    const hang: FetchLike = (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    const controller = new AbortController();
    const pending = new ApiClient({ fetchImpl: hang }).request("GET", "/api/x", undefined, controller.signal).catch((e: unknown) => e);
    controller.abort();
    expect(await pending).toMatchObject({ code: "ABORTED" });
  });
});

describe("session expiry", () => {
  it("calls the handler for a 401 on ordinary requests and forgets the token", async () => {
    const onUnauthenticated = vi.fn();
    const { fetchImpl } = fakeFetch([json({ username: "a", role: "admin", csrfToken: "T" }), json(errorBody("UNAUTHENTICATED"), 401)]);
    const client = new ApiClient({ fetchImpl, onUnauthenticated });
    await client.request("GET", "/api/auth/me");
    await client.request("GET", "/api/models").catch(() => undefined);
    expect(onUnauthenticated).toHaveBeenCalledTimes(1);
    expect(client.csrfToken).toBeNull();
  });

  it("does not treat a failed sign-in or a missing session as an expiry", async () => {
    const onUnauthenticated = vi.fn();
    const { fetchImpl } = fakeFetch([json(errorBody("UNAUTHENTICATED"), 401), json(errorBody("UNAUTHENTICATED"), 401), json(errorBody("UNAUTHENTICATED"), 401)]);
    const client = new ApiClient({ fetchImpl, onUnauthenticated });
    await client.request("POST", "/api/auth/login", {}).catch(() => undefined);
    await client.request("GET", "/api/auth/me").catch(() => undefined);
    await client.request("POST", "/api/auth/logout").catch(() => undefined);
    expect(onUnauthenticated).not.toHaveBeenCalled();
  });
});

describe("stale CSRF token", () => {
  it("refreshes it once and retries a refused write", async () => {
    const { fetchImpl, calls } = fakeFetch([
      json({ username: "a", role: "admin", csrfToken: "OLD" }),
      json(errorBody("FORBIDDEN"), 403),
      json({ username: "a", role: "admin", csrfToken: "NEW" }),
      json({ id: "m1" }, 201),
    ]);
    const client = new ApiClient({ fetchImpl });
    await client.request("POST", "/api/auth/login", {});
    const result = await client.request<{ id: string }>("POST", "/api/models", { name: "x" });
    expect(result.id).toBe("m1");
    expect(calls.map((c) => `${c.init.method} ${c.url} ${c.init.headers["X-CSRF-Token"] ?? "-"}`)).toEqual([
      "POST /api/auth/login -", "POST /api/models OLD", "GET /api/auth/me -", "POST /api/models NEW",
    ]);
  });

  it("gives up when the token did not change, and never retries more than once", async () => {
    const { fetchImpl, calls } = fakeFetch([
      json({ username: "a", role: "admin", csrfToken: "SAME" }), json(errorBody("FORBIDDEN"), 403), json({ username: "a", role: "admin", csrfToken: "SAME" }),
    ]);
    const client = new ApiClient({ fetchImpl });
    await client.request("POST", "/api/auth/login", {});
    await expect(client.request("POST", "/api/models", {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(calls).toHaveLength(3);
  });

  it("does not retry reads or requests made without a token", async () => {
    const { fetchImpl, calls } = fakeFetch([json(errorBody("FORBIDDEN"), 403), json(errorBody("FORBIDDEN"), 403)]);
    const client = new ApiClient({ fetchImpl });
    await expect(client.request("GET", "/api/audit")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(client.request("POST", "/api/models", {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(calls).toHaveLength(2);
  });
});

describe("download", () => {
  it("returns the file and a safe suggested name", async () => {
    const { fetchImpl } = fakeFetch([
      new Response("{}", { headers: { "Content-Disposition": 'attachment; filename="policytwin-report-abcd1234-v1.json"' } }),
      new Response("x", { headers: { "Content-Disposition": 'attachment; filename="../../etc/passwd"' } }),
    ]);
    const client = new ApiClient({ fetchImpl });
    const ok = await client.download("/api/models/m/versions/1/report?format=json");
    expect(ok.filename).toBe("policytwin-report-abcd1234-v1.json");
    expect(await ok.blob.text()).toBe("{}");
    expect((await client.download("/api/models/m/versions/1/report")).filename).toBeNull();
  });

  it("reports errors like any other request", async () => {
    const { fetchImpl } = fakeFetch([json(errorBody("CONFLICT"), 409)]);
    await expect(new ApiClient({ fetchImpl }).download("/api/models/m/versions/1/report")).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("friendly messages", () => {
  const err = (code: string, extra: Partial<{ requestId: string; retryAfter: number }> = {}) => new ApiRequestError(code, 0, extra.requestId, [], extra.retryAfter);

  it("explains each code in plain language", () => {
    const expected: Record<string, RegExp> = {
      VALIDATION_FAILED: /not valid/, UNAUTHENTICATED: /sign in/, FORBIDDEN: /not allowed/, NOT_FOUND: /no longer exists/,
      CONFLICT: /clashes/, PAYLOAD_TOO_LARGE: /too large/, UNSUPPORTED_MEDIA: /not supported/, NETWORK: /Cannot reach/,
      TIMEOUT: /too long/, ABORTED: /cancelled/, INVALID_RESPONSE: /went wrong/, INTERNAL: /went wrong/,
    };
    for (const [code, pattern] of Object.entries(expected)) expect(friendlyMessage(err(code)), code).toMatch(pattern);
  });

  it("says how long to wait after rate limiting", () => {
    expect(friendlyMessage(err("RATE_LIMITED", { retryAfter: 30 }))).toBe("Too many attempts. Try again in 30 seconds.");
    expect(friendlyMessage(err("RATE_LIMITED", { retryAfter: 600 }))).toBe("Too many attempts. Try again in 10 minutes.");
    expect(friendlyMessage(err("RATE_LIMITED"))).toBe("Too many attempts. Try again shortly.");
  });

  it("offers the request id for server faults only, and never raw server text", () => {
    expect(friendlyMessage(err("INTERNAL", { requestId: "abc-123" }))).toContain("abc-123");
    expect(friendlyMessage(err("FORBIDDEN", { requestId: "abc-123" }))).not.toContain("abc-123");
    expect(friendlyMessage(new Error("SELECT * FROM users"))).toBe("Something unexpected happened. Please try again.");
    expect(friendlyMessage("boom")).toBe("Something unexpected happened. Please try again.");
  });

  it("formats durations", () => {
    expect([formatDuration(1), formatDuration(45), formatDuration(89), formatDuration(90), formatDuration(900)]).toEqual(["1 second", "45 seconds", "89 seconds", "2 minutes", "15 minutes"]);
  });
});

describe("endpoints", () => {
  async function call(run: (e: ReturnType<typeof createEndpoints>) => Promise<unknown>) {
    const { fetchImpl, calls } = fakeFetch([json({})]);
    await run(createEndpoints(new ApiClient({ fetchImpl })));
    return `${calls[0]?.init.method} ${calls[0]?.url}${calls[0]?.init.body ? " " + calls[0].init.body : ""}`;
  }

  it("builds the documented URLs", async () => {
    expect(await call((e) => e.models.list(20, 40))).toBe("GET /api/models?limit=20&offset=40");
    expect(await call((e) => e.models.get("abc"))).toBe("GET /api/models/abc");
    expect(await call((e) => e.versions.compare("m1", 1, 3))).toBe("GET /api/models/m1/compare?from=1&to=3");
    expect(await call((e) => e.analysis.run("m1"))).toBe("POST /api/models/m1/analysis {}");
    expect(await call((e) => e.analysis.run("m1", 2))).toBe('POST /api/models/m1/analysis {"version":2}');
    expect(await call((e) => e.reviews.submit("m1", 2))).toBe('POST /api/models/m1/versions/2/submit {"confirm":true}');
    expect(await call((e) => e.reviews.decide("r1", "reject", "no"))).toBe('POST /api/reviews/r1/decision {"decision":"reject","comment":"no","confirm":true}');
    expect(await call((e) => e.audit.list({ limit: 10, action: "login", actor: "" }))).toBe("GET /api/audit?limit=10&action=login");
    expect(await call((e) => e.config.setDisabledRules(["A-1"]))).toBe('PUT /api/config/disabled-rules {"rules":["A-1"]}');
  });

  it("encodes ids so they cannot change the path", async () => {
    expect(await call((e) => e.models.get("a/b?x=1#frag"))).toBe("GET /api/models/a%2Fb%3Fx%3D1%23frag");
    expect(await call((e) => e.users.update("../x", { disabled: true }))).toBe('PATCH /api/users/..%2Fx {"disabled":true}');
  });

  it("sends the file name when importing", async () => {
    expect(await call((e) => e.models.import({ name: "m" }, { filename: "my model.json", name: "New" }))).toBe('POST /api/models/import?filename=my%20model.json&name=New {"name":"m"}');
  });
});
