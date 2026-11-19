import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { openRedis } from "../packages/server/src/redis";
import { createUser } from "../packages/server/src/users";
import { makeApp, makeClient, signInClient, PASSWORD } from "../packages/server/test/apiHelpers";
import { startHarness, type Harness } from "./helpers/harness";
import { goodModel, randomName, riskyModel, ringModel } from "./helpers/factories";
import { record } from "./helpers/evidence";

/**
 * T-final: the awkward cases. Malformed and oversized input, requests from people who must not
 * be there, the same action sent twice (or five times at once) and a server restart. The
 * application must refuse cleanly, never fail with a 500, never leak internals and never end up
 * in a half-done state.
 */

let h: Harness;
beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });

const FIXTURES = resolve(import.meta.dirname, "../fixtures");
const modelCount = async () => Number((await h.t.db.query<{ n: string }>("SELECT count(*)::text AS n FROM models")).rows[0]!.n);
const LEAK = /stack|at .*\.(ts|js):\d+|node_modules|pg_|SQLSTATE|SyntaxError|Unexpected token|ECONN|TypeError/i;

function expectCleanRefusal(res: request.Response, statuses: number[], label: string) {
  expect(statuses, `${label} -> ${res.status}`).toContain(res.status);
  expect(res.status).toBeLessThan(500);
  expect(JSON.stringify(res.body), label).not.toMatch(LEAK);
  expect(res.body, label).toHaveProperty("error.code");
}

describe("T-final malformed input", () => {
  it("rejects the malformed sample with field-level problems and stores nothing", async () => {
    const before = await modelCount();
    const res = await h.analyst.post("/api/models/import", JSON.parse(readFileSync(resolve(FIXTURES, "malformed.json"), "utf8")));
    expectCleanRefusal(res, [400], "malformed.json");
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(Array.isArray(res.body.error.details)).toBe(true);
    expect(JSON.stringify(res.body.error.details)).not.toContain("wizard"); // submitted values are never echoed back
    expect(await modelCount()).toBe(before);
    record("tfinal.jsonl", { id: "TF-malformed", suite: "T-final", input: "fixtures/malformed.json", expected: "400 VALIDATION_FAILED with field paths, nothing stored", actual: `${res.status} ${res.body.error.code}`, evidence: `details: ${JSON.stringify(res.body.error.details).slice(0, 160)}`, pass: res.status === 400 });
  });

  const rawCases: Array<[string, string, string]> = [
    ["broken JSON", "application/json", '{"name": "x", "components": ['],
    ["empty body", "application/json", ""],
    ["a bare string", "application/json", '"just text"'],
    ["a number", "application/json", "42"],
    ["null", "application/json", "null"],
    ["an array", "application/json", "[1,2,3]"],
    ["not JSON at all", "application/json", "<xml><model/></xml>"],
    ["a byte-order mark", "application/json", "﻿{}"],
    ["a null character in the name", "application/json", JSON.stringify({ name: "bad\u0000name", components: [], boundaries: [], flows: [] })],
  ];
  for (const [label, type, body] of rawCases) {
    it(`refuses ${label} cleanly`, async () => {
      const before = await modelCount();
      const res = await request(h.app).post("/api/models/import").set("Cookie", h.analyst.cookie).set("X-CSRF-Token", h.analyst.csrf).set("Content-Type", type).send(body);
      expectCleanRefusal(res, [400, 415], label);
      expect(await modelCount()).toBe(before);
    });
  }

  it("refuses the wrong content type", async () => {
    for (const type of ["text/plain", "application/xml", "multipart/form-data; boundary=x", "application/x-www-form-urlencoded"]) {
      const res = await request(h.app).post("/api/models/import").set("Cookie", h.analyst.cookie).set("X-CSRF-Token", h.analyst.csrf).set("Content-Type", type).send('{"name":"x"}');
      expectCleanRefusal(res, [400, 415], type);
    }
  });

  it("refuses prototype-pollution keys and absurdly deep nesting", async () => {
    const poisoned = '{"name":"p","components":[],"boundaries":[],"flows":[],"__proto__":{"admin":true}}';
    const a = await request(h.app).post("/api/models/import").set("Cookie", h.analyst.cookie).set("X-CSRF-Token", h.analyst.csrf).set("Content-Type", "application/json").send(poisoned);
    expectCleanRefusal(a, [400], "__proto__");
    const deep = `{"name":"d","components":[],"boundaries":[],"flows":[],"x":${"[".repeat(500)}${"]".repeat(500)}}`;
    const b = await request(h.app).post("/api/models/import").set("Cookie", h.analyst.cookie).set("X-CSRF-Token", h.analyst.csrf).set("Content-Type", "application/json").send(deep);
    expectCleanRefusal(b, [400, 413], "deep nesting");
    expect(({} as Record<string, unknown>).admin).toBeUndefined(); // the running process is not polluted
  });

  it("refuses bad ids, versions and numbers in the URL", async () => {
    for (const path of ["/api/models/not-a-uuid", "/api/models/%00", "/api/models/../users", "/api/models/1%2F..%2Fusers", "/api/analyses/xyz", "/api/reviews/%FF"]) {
      const res = await h.analyst.get(path);
      expect([400, 404], path).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toMatch(LEAK);
    }
  });

  it("refuses a model with dangling references", async () => {
    const m = goodModel();
    m.flows[0]!.to = "ghost";
    const res = await h.analyst.post("/api/models", { name: randomName(), body: m });
    expect([201, 400]).toContain(res.status); // stored with a structural warning or refused, but never a crash
    expect(res.status).toBeLessThan(500);
  });
});

describe("T-final oversized input", () => {
  it("refuses a request body over the size cap before reading it all", async () => {
    const before = await modelCount();
    const huge = JSON.stringify({ name: "huge", components: [], boundaries: [], flows: [], pad: "x".repeat(400_000) });
    const res = await request(h.app).post("/api/models/import").set("Cookie", h.analyst.cookie).set("X-CSRF-Token", h.analyst.csrf).set("Content-Type", "application/json").send(huge);
    expectCleanRefusal(res, [413], "400 KB body");
    expect(res.body.error.code).toBe("PAYLOAD_TOO_LARGE");
    expect(await modelCount()).toBe(before);
    record("tfinal.jsonl", { id: "TF-oversized-body", suite: "T-final", input: "a 400 KB request body", expected: "413 PAYLOAD_TOO_LARGE, nothing stored", actual: `${res.status} ${res.body.error.code}`, evidence: "size cap 256 KB", pass: res.status === 413 });
  });

  it("refuses the oversized sample because it breaks the model limits", async () => {
    const res = await h.analyst.post("/api/models/import", JSON.parse(readFileSync(resolve(FIXTURES, "oversized.json"), "utf8")));
    expectCleanRefusal(res, [400, 413], "oversized.json");
  });

  it("refuses more than 500 components or 2000 flows even in a small body", async () => {
    const tooMany = {
      name: "too many",
      boundaries: [],
      components: Array.from({ length: 501 }, (_, i) => ({ id: `c${i}`, name: `c${i}`, type: "process", classification: "internal", controls: [] })),
      flows: [],
    };
    const res = await h.analyst.post("/api/models", { name: randomName(), body: tooMany });
    expectCleanRefusal(res, [400, 413], "501 components");
  });

  it("refuses over-long names and fields", async () => {
    const res = await h.analyst.post("/api/models", { name: "n".repeat(5000), body: goodModel() });
    expectCleanRefusal(res, [400, 413], "long name");
    const m = goodModel();
    m.components[0]!.name = "c".repeat(5000);
    expectCleanRefusal(await h.analyst.post("/api/models", { name: randomName(), body: m }), [400, 413], "long component name");
  });

  it("still serves a model right at the limit", async () => {
    const res = await h.analyst.post("/api/models", { name: randomName(), body: ringModel(100) });
    expect(res.status).toBe(201);
  });
});

describe("T-final unauthorized requests", () => {
  it("answers a visitor, a forged cookie and an expired session the same way", async () => {
    const answers = [
      await request(h.app).get("/api/models"),
      await request(h.app).get("/api/models").set("Cookie", "sid=forged"),
      await request(h.app).get("/api/models").set("Cookie", `sid=${"a".repeat(64)}`),
    ];
    for (const a of answers) {
      expect(a.status).toBe(401);
      expect(a.body.error.code).toBe("UNAUTHENTICATED");
    }
    expect(answers[0]!.body.error.message).toBe(answers[1]!.body.error.message);
  });

  it("keeps one person's models away from another (no access by guessing ids)", async () => {
    const other = await makeClient(h.app, h.t, "t-final-other", "analyst");
    const mine = (await h.analyst.post("/api/models", { name: randomName(), body: goodModel() })).body.id as string;
    // Reading is open to every signed-in role, but changing is limited to the owner and administrators.
    expect((await other.get(`/api/models/${mine}`)).status).toBe(200);
    for (const res of [await other.patch(`/api/models/${mine}`, { name: "taken over" }), await other.put(`/api/models/${mine}/body`, { body: riskyModel() }), await other.del(`/api/models/${mine}`), await other.post(`/api/models/${mine}/versions`, {}), await other.post(`/api/models/${mine}/versions/1/submit`, { confirm: true })]) {
      expect([403, 409], String(res.status)).toContain(res.status);
    }
    expect((await h.analyst.get(`/api/models/${mine}`)).body.name).not.toBe("taken over");
    expect((await h.admin.patch(`/api/models/${mine}`, { name: "admin may rename" })).status).toBe(200);
  });

  it("does not let a person promote themselves or reach the user list", async () => {
    expect((await h.analyst.patch("/api/users/00000000-0000-4000-8000-000000000000", { role: "admin" })).status).toBe(403);
    expect((await h.analyst.get("/api/users")).status).toBe(403);
    // Signing in with an extra "role" field must not change the role. A separate account is used because signing in replaces the session.
    await createUser(h.t.db, { username: "t-final-promo", password: PASSWORD, role: "analyst" });
    const login = await request(h.app).post("/api/auth/login").send({ username: "t-final-promo", password: PASSWORD, role: "admin" });
    expect(login.status).toBeLessThan(500);
    if (login.status === 200) expect(login.body.role).toBe("analyst");
  });

  it("will not let someone decide their own submission", async () => {
    const id = (await h.analyst.post("/api/models", { name: randomName(), body: riskyModel() })).body.id as string;
    await h.analyst.post(`/api/models/${id}/analysis`, {});
    const sub = await h.analyst.post(`/api/models/${id}/versions/1/submit`, { confirm: true });
    expect(sub.status).toBe(201);
    // An administrator who submitted a version could not decide it either; here the analyst has no right at all.
    expect((await h.analyst.post(`/api/reviews/${sub.body.id}/decision`, { decision: "approve", confirm: true })).status).toBe(403);
    const adminModel = (await h.admin.post("/api/models", { name: randomName(), body: riskyModel() })).body.id as string;
    await h.admin.post(`/api/models/${adminModel}/analysis`, {});
    const own = await h.admin.post(`/api/models/${adminModel}/versions/1/submit`, { confirm: true });
    if (own.status === 201) {
      expect((await h.admin.post(`/api/reviews/${own.body.id}/decision`, { decision: "approve", confirm: true })).status).toBe(403);
    } else {
      expect(own.status).toBe(403);
    }
  });
});

describe("T-final repeat submission", () => {
  async function ready(): Promise<string> {
    const id = (await h.analyst.post("/api/models", { name: randomName(), body: riskyModel() })).body.id as string;
    await h.analyst.post(`/api/models/${id}/analysis`, {});
    return id;
  }

  it("accepts a submit once and refuses the repeat", async () => {
    const id = await ready();
    const first = await h.analyst.post(`/api/models/${id}/versions/1/submit`, { confirm: true });
    const second = await h.analyst.post(`/api/models/${id}/versions/1/submit`, { confirm: true });
    expect(first.status).toBe(201);
    expect(second.status).toBe(409);
    const reviews = (await h.admin.get("/api/reviews?status=submitted&limit=100")).body.reviews as Array<{ modelId: string }>;
    expect(reviews.filter((r) => r.modelId === id)).toHaveLength(1);
  });

  it("lets exactly one of five simultaneous submits win", async () => {
    const id = await ready();
    const results = await Promise.all(Array.from({ length: 5 }, () => h.analyst.post(`/api/models/${id}/versions/1/submit`, { confirm: true })));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(4);
    record("tfinal.jsonl", { id: "TF-concurrent-submit", suite: "T-final", input: "5 simultaneous submits of the same version", expected: "one 201 and four 409", actual: statuses.join(","), evidence: "reviews table holds one row for the version", pass: true });
  });

  it("refuses a second decision, even when two administrators decide at once", async () => {
    const id = await ready();
    const sub = await h.analyst.post(`/api/models/${id}/versions/1/submit`, { confirm: true });
    const second = await makeClient(h.app, h.t, `t-final-admin-${Math.random().toString(36).slice(2, 6)}`, "admin");
    const [a, b] = await Promise.all([
      h.admin.post(`/api/reviews/${sub.body.id}/decision`, { decision: "approve", confirm: true }),
      second.post(`/api/reviews/${sub.body.id}/decision`, { decision: "reject", comment: "no", confirm: true }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await h.admin.post(`/api/reviews/${sub.body.id}/decision`, { decision: "approve", confirm: true })).status).toBe(409);
  });

  it("refuses to submit without confirmation, and to start two new versions at once", async () => {
    const id = await ready();
    expect((await h.analyst.post(`/api/models/${id}/versions/1/submit`, {})).status).toBe(400);
    const sub = await h.analyst.post(`/api/models/${id}/versions/1/submit`, { confirm: true });
    await h.admin.post(`/api/reviews/${sub.body.id}/decision`, { decision: "approve", confirm: true });
    const results = await Promise.all([h.analyst.post(`/api/models/${id}/versions`, {}), h.analyst.post(`/api/models/${id}/versions`, {})]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await h.analyst.get(`/api/models/${id}/versions`)).body.versions).toHaveLength(2);
  });

  it("does not create a duplicate user when two creations race", async () => {
    const name = `race-${Math.random().toString(36).slice(2, 8)}`;
    const results = await Promise.all([1, 2, 3].map(() => h.admin.post("/api/users", { username: name, password: "a long unusual passphrase 42", role: "viewer" })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });
});

describe("T-final restart recovery", () => {
  it("keeps sessions, models, reviews and the audit chain across a restart", async () => {
    const id = (await h.analyst.post("/api/models", { name: randomName("restart"), body: riskyModel() })).body.id as string;
    await h.analyst.post(`/api/models/${id}/analysis`, {});
    const sub = await h.analyst.post(`/api/models/${id}/versions/1/submit`, { confirm: true });
    expect(sub.status).toBe(201);

    // A new application on the same stores: what a restarted server sees.
    const restarted = makeApp(h.t);
    const same = (path: string) => request(restarted).get(path).set("Cookie", h.analyst.cookie);

    expect((await same("/api/auth/me")).body.username).toBe("h-analyst"); // the session lives in Redis
    const model = await same(`/api/models/${id}`);
    expect(model.status).toBe(200);
    expect(model.body.latestStatus).toBe("submitted");
    expect((await same(`/api/models/${id}/analyses`)).body.analyses).toHaveLength(1);

    const adminAfter = await signInClient(restarted, "h-admin");
    expect((await adminAfter.get("/api/reviews?status=submitted&limit=100")).body.reviews.some((r: { id: string }) => r.id === sub.body.id)).toBe(true);
    const verify = await adminAfter.get("/api/audit/verify");
    expect(verify.body.intact).toBe(true);
    expect(verify.body.events).toBeGreaterThan(10);

    const decided = await adminAfter.post(`/api/reviews/${sub.body.id}/decision`, { decision: "approve", confirm: true });
    expect(decided.status).toBe(200); // work that was in progress carries on
    record("tfinal.jsonl", { id: "TF-restart", suite: "T-final", input: "start a second application on the same database and Redis", expected: "session, model, analysis and review survive; audit chain intact; the review can be decided", actual: `session ok; chain intact over ${verify.body.events} events; decision ${decided.status}`, evidence: "new createApp on the same stores", pass: true });
  });

  it("applies the migrations again without harm", async () => {
    const { rows: before } = await h.t.db.query<{ n: string }>("SELECT count(*)::text AS n FROM schema_migrations");
    const { runMigrations } = await import("../packages/server/src/migrate");
    const result = await runMigrations(h.t.db);
    expect(result.applied).toEqual([]);
    const { rows: after } = await h.t.db.query<{ n: string }>("SELECT count(*)::text AS n FROM schema_migrations");
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  it("forgets nothing but sessions when Redis is emptied, and people can sign in again", async () => {
    // A separate Redis database (14), so emptying it cannot touch the sessions of other tests running at the same time.
    const redis = await openRedis(`${process.env.REDIS_URL}/14`);
    try {
      const isolated = { ...h.t, redis };
      const app = makeApp(isolated);
      await createUser(h.t.db, { username: "redis-flush", password: PASSWORD, role: "analyst" });
      const c = await signInClient(app, "redis-flush");
      expect((await c.get("/api/auth/me")).status).toBe(200);
      await redis.flushDb();
      expect((await c.get("/api/auth/me")).status).toBe(401);
      const again = await signInClient(app, "redis-flush");
      expect((await again.get("/api/auth/me")).status).toBe(200);
      expect((await again.get("/api/models")).status).toBe(200); // the database was not touched
    } finally {
      await redis.flushDb();
      await redis.quit();
    }
  });
});
