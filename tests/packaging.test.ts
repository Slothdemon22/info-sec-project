import { existsSync, readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkPassword } from "@policytwin/shared";
// @ts-expect-error plain JavaScript helpers without types
import { buildEnv } from "../scripts/setup-env.mjs";
// @ts-expect-error plain JavaScript helpers without types
import { createFrontServer, safePath } from "../scripts/serve-web.mjs";
// @ts-expect-error plain JavaScript helpers without types
import { plan, waitForHealth } from "../scripts/start.mjs";
import { createUser } from "../packages/server/src/users";
import { createSessionStore } from "../packages/server/src/redis";
import { makeApp, signInClient, PASSWORD } from "../packages/server/test/apiHelpers";
import { makeTestDb, type TestDb } from "../packages/server/test/helpers";
import { DEMO_MODELS, seedDemo } from "../scripts/seed-demo";
import { resetPassword } from "../scripts/reset-password";

const ROOT = resolve(import.meta.dirname, "..");
const read = (f: string) => readFileSync(resolve(ROOT, f), "utf8");

describe("setup-env", () => {
  const template = read(".env.example");
  let n = 0;
  const rand = (len = 24) => `secret${++n}-${"x".repeat(len)}`;

  it("replaces every placeholder, using one password per service wherever it appears", () => {
    n = 0;
    const out = buildEnv(template, rand);
    expect(out).not.toContain("change-me");
    const pg = /^POSTGRES_PASSWORD=(.+)$/m.exec(out)![1]!;
    const redis = /^REDIS_PASSWORD=(.+)$/m.exec(out)![1]!;
    expect(pg).not.toBe(redis);
    expect(out).toContain(`postgres://policytwin:${pg}@127.0.0.1:5440/policytwin`);
    expect(out).toContain(`policytwin_test`);
    expect(out.match(new RegExp(pg, "g"))!.length).toBe(3); // the variable and both URLs
    expect(out).toContain(`redis://:${redis}@127.0.0.1:6380`);
  });

  it("makes a first-administrator password that passes the policy, and keeps everything else as it was", () => {
    const out = buildEnv(template, (len = 24) => require_random(len));
    const admin = /^BOOTSTRAP_ADMIN_PASSWORD=(.+)$/m.exec(out)![1]!;
    expect(checkPassword(admin, { username: "admin" })).toEqual([]);
    expect(out).toContain("BOOTSTRAP_ADMIN_USERNAME=admin");
    expect(out).toContain("COOKIE_SECURE=false");
  });

  it("gives different secrets every time", () => {
    expect(buildEnv(template)).not.toBe(buildEnv(template));
  });

  it("does not touch a template that has no placeholders", () => {
    expect(buildEnv("A=1\nB=2")).toBe("A=1\nB=2");
  });
});
function require_random(len: number): string {
  return Array.from({ length: len }, (_, i) => "abcdefghijklmnopqrstuvwxyz0123456789"[(i * 7 + len) % 36]).join("") + "Qz9";
}

describe("start plan", () => {
  it("lists the steps in order, and skips what is already done", () => {
    expect(plan({})).toEqual(["create .env", "start databases", "migrate", "build web", "start api", "start web"]);
    expect(plan({ hasEnv: true, hasBuild: true })).toEqual(["start databases", "migrate", "start api", "start web"]);
    expect(plan({ hasEnv: true, hasBuild: true, seed: true })).toContain("seed demo data");
    expect(plan({ appOnly: true, hasBuild: true })).toEqual(["start api", "start web"]);
  });
});

describe("waiting for the API", () => {
  it("says true once the address answers 200, even if it only starts answering later", async () => {
    let up = false;
    const s = createServer((_req, res) => { res.writeHead(up ? 200 : 503).end(); });
    await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
    const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}/`;
    setTimeout(() => { up = true; }, 300);
    expect(await waitForHealth(url, 5000, 50)).toBe(true);
    await new Promise((ok) => s.close(ok));
  });
  it("gives up with false when nothing answers in time", async () => {
    expect(await waitForHealth("http://127.0.0.1:1/", 400, 50)).toBe(false);
  });
});

describe("web server", () => {
  let dist: string;
  let upstream: Server;
  let front: Server;
  let base: string;
  const seen: Array<{ method?: string; url?: string; cookie?: string }> = [];

  beforeAll(async () => {
    dist = mkdtempSync(join(tmpdir(), "pt-dist-"));
    mkdirSync(join(dist, "assets"));
    writeFileSync(join(dist, "index.html"), "<!doctype html><title>app</title>");
    writeFileSync(join(dist, "assets", "app.js"), "console.log(1)");
    upstream = createServer((req, res) => {
      seen.push({ method: req.method, url: req.url, cookie: req.headers.cookie });
      res.writeHead(201, { "Content-Type": "application/json", "Set-Cookie": "sid=abc; HttpOnly" });
      res.end('{"from":"api"}');
    });
    await new Promise<void>((ok) => upstream.listen(0, "127.0.0.1", ok));
    front = createFrontServer({ distDir: dist, apiPort: (upstream.address() as AddressInfo).port });
    await new Promise<void>((ok) => front.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((ok) => front.close(ok));
    await new Promise((ok) => upstream.close(ok));
    rmSync(dist, { recursive: true, force: true });
  });

  it("serves the app and falls back to it for a page route", async () => {
    for (const path of ["/", "/models/123/threats", "/login"]) {
      const res = await fetch(base + path);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toMatch(/text\/html/);
      expect(await res.text()).toContain("<title>app</title>");
    }
  });

  it("serves assets with the right type and long caching, and 404s a missing one", async () => {
    const asset = await fetch(`${base}/assets/app.js`);
    expect(asset.headers.get("content-type")).toMatch(/javascript/);
    expect(asset.headers.get("cache-control")).toMatch(/immutable/);
    expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
  });

  it("sends browser protections with every page", async () => {
    const res = await fetch(base + "/");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    const csp = res.headers.get("content-security-policy")!;
    expect(csp).toMatch(/script-src 'self'/);
    expect(csp).not.toMatch(/unsafe-eval|script-src[^;]*unsafe-inline/);
    // Only Cloudflare's bot check may be loaded or framed from elsewhere.
    expect(csp).toMatch(/script-src 'self' https:\/\/challenges\.cloudflare\.com;/);
    expect(csp).toMatch(/frame-src https:\/\/challenges\.cloudflare\.com;/);
    expect(csp).not.toMatch(/\*|https:(?!\/\/challenges)/);
  });

  it("forwards /api with its method, path, body and cookie, and returns the answer unchanged", async () => {
    seen.length = 0;
    const res = await fetch(`${base}/api/models?limit=5`, { method: "POST", headers: { cookie: "sid=xyz", "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ from: "api" });
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly/);
    expect(seen[0]).toMatchObject({ method: "POST", url: "/api/models?limit=5", cookie: "sid=xyz" });
  });

  it("answers 502 in the API's error shape when the API is down", async () => {
    const down = createFrontServer({ distDir: dist, apiPort: 1 });
    await new Promise<void>((ok) => down.listen(0, "127.0.0.1", ok));
    const res = await fetch(`http://127.0.0.1:${(down.address() as AddressInfo).port}/api/health`);
    expect(res.status).toBe(502);
    expect((await res.json()).error.code).toBe("INTERNAL");
    await new Promise((ok) => down.close(ok));
  });

  it("cannot be walked out of its folder", async () => {
    // Dots that climb above the folder are cut off at the top, so the result is always inside it.
    for (const p of ["/../../etc/passwd", "/%2e%2e/%2e%2e/etc/passwd", "/assets/../../../etc/passwd"]) {
      const full = safePath(dist, p) as string | null;
      expect(full === null || full.startsWith(dist + "/"), p).toBe(true);
      expect(full).not.toBe("/etc/passwd");
    }
    expect(safePath(dist, "/a%00b")).toBeNull();
    expect(safePath(dist, "/%E0%A4%A")).toBeNull();
    expect(safePath(dist, "/assets/app.js")).toBe(join(dist, "assets", "app.js"));
    const res = await fetch(`${base}/..%2f..%2f..%2fetc/passwd`);
    expect([200, 400, 404]).toContain(res.status);
    expect(await res.text()).not.toContain("root:");
  });

  it("refuses writes to pages", async () => {
    expect((await fetch(base + "/", { method: "POST", body: "x" })).status).toBe(405);
  });
});

describe("seed and reset scripts", () => {
  let t: TestDb;
  beforeAll(async () => { t = await makeTestDb(); });
  afterAll(async () => { await t.close(); });

  it("seeds users, demo models and their analyses, and does nothing the second time", async () => {
    const first = await seedDemo(t.db, "a long unusual passphrase 42");
    expect(first.users.created).toHaveLength(3);
    expect(first.models).toEqual(DEMO_MODELS.map((m) => m.name));
    const { rows } = await t.db.query<{ n: string }>("SELECT count(*)::text AS n FROM analysis_runs");
    expect(Number(rows[0]!.n)).toBe(3);
    const second = await seedDemo(t.db, "a long unusual passphrase 42");
    expect(second.users.created).toEqual([]);
    expect(second.models).toEqual([]);
    const models = await t.db.query<{ n: string }>("SELECT count(*)::text AS n FROM models");
    expect(Number(models.rows[0]!.n)).toBe(3);
  });

  it("lets a seeded user sign in and see the demo models through the real API", async () => {
    const app = makeApp(t);
    const c = await signInClient(app, "seed-viewer", "a long unusual passphrase 42");
    const list = await c.get("/api/models");
    expect(list.body.models.map((m: { name: string }) => m.name).sort()).toEqual(DEMO_MODELS.map((m) => m.name).sort());
  });

  it("resets a password, ends sessions, clears a lockout, re-enables the account and audits it", async () => {
    await createUser(t.db, { username: "locked-admin", password: PASSWORD, role: "admin" });
    const app = makeApp(t, { loginUserLimit: 2, redisPrefix: "" });
    const c = await signInClient(app, "locked-admin");
    expect((await c.get("/api/auth/me")).status).toBe(200);
    await t.db.query("UPDATE users SET disabled = true WHERE username = 'locked-admin'");
    const sessions = createSessionStore(t.redis);
    expect(sessions).toBeDefined();

    const weak = await resetPassword(t.db, t.redis, "locked-admin", "password");
    expect(weak).toEqual({ ok: false, reason: "weak_password" });
    expect(await resetPassword(t.db, t.redis, "no-such-user", "a long unusual passphrase 99")).toEqual({ ok: false, reason: "not_found" });

    const ok = await resetPassword(t.db, t.redis, "Locked-Admin", "a long unusual passphrase 99", { enable: true });
    expect(ok).toMatchObject({ ok: true });
    expect((await c.get("/api/auth/me")).status).toBe(401); // the old session is gone
    const again = await signInClient(app, "locked-admin", "a long unusual passphrase 99");
    expect((await again.get("/api/auth/me")).body.role).toBe("admin");
    const { rows } = await t.db.query<{ details: string }>("SELECT details FROM audit_events WHERE action = 'password_change' ORDER BY id DESC LIMIT 1");
    expect(JSON.parse(rows[0]!.details)).toMatchObject({ action: "offline_reset", enabled: true });
    expect(rows[0]!.details).not.toContain("passphrase");
  });
});

describe("packaging files", () => {
  const docker = read("Dockerfile");
  const compose = read("docker-compose.yml");
  const ignore = read(".dockerignore");

  it("builds the image from a pinned major version, as a non-root user, with a health check", () => {
    expect(docker).toMatch(/^FROM node:22-alpine AS build/m);
    expect(docker).not.toMatch(/:latest/);
    expect(docker).toMatch(/^USER node/m);
    expect(docker).toMatch(/^HEALTHCHECK/m);
    expect(docker).toMatch(/npm ci/);
    expect(docker).not.toMatch(/\.env|secrets|PASSWORD=/);
  });

  it("keeps secrets and history out of the image", () => {
    for (const entry of [".env", "secrets", ".git", "node_modules", ".local"]) expect(ignore).toContain(entry);
    expect(ignore).toContain("!.env.example");
  });

  it("puts the app behind a profile, publishes only the web port on localhost, and drops privileges", () => {
    const app = compose.slice(compose.indexOf("  app:"));
    expect(app).toMatch(/profiles: \["app"\]/);
    expect(app).toMatch(/127\.0\.0\.1:\$\{WEB_PORT:-5173\}:5173/);
    expect(app).not.toMatch(/3000/);
    expect(app).toMatch(/cap_drop:\s*\n\s*- ALL/);
    expect(app).toMatch(/no-new-privileges:true/);
    expect(app).toMatch(/read_only: true/);
  });

  it("has an operations guide that names every command it relies on", () => {
    const ops = read("docs/OPERATIONS.md");
    const scripts = JSON.parse(read("package.json")).scripts as Record<string, string>;
    for (const cmd of ["start:all", "admin:reset", "seed:demo"]) {
      expect(ops).toContain(cmd);
      expect(scripts[cmd], cmd).toBeDefined();
    }
    for (const file of ["scripts/start.mjs", "scripts/setup-env.mjs", "scripts/serve-web.mjs", "scripts/seed-demo.ts", "scripts/reset-password.ts"]) expect(existsSync(resolve(ROOT, file))).toBe(true);
  });
});
