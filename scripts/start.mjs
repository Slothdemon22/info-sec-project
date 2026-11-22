#!/usr/bin/env node
// Owner: account 4. One command to run PolicyTwin: npm run start:all
//   1. creates .env with random passwords if there is none
//   2. starts PostgreSQL and Redis in Docker and waits until they are healthy
//   3. applies the database migrations (and seeds demo data when SEED_PASSWORD is set)
//   4. builds the web app if needed, then starts the API and the web server
// With --app-only it skips steps 1 to 3 (used inside the app container, where the stores are other containers).
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { request } from "node:http";

const appOnly = process.argv.includes("--app-only");
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: "inherit", ...opts }).status === 0;
const step = (n, text) => console.log(`\n[${n}] ${text}`);

/** The steps a start will take, in order. Pure, so tests can check them without starting anything. */
export function plan({ appOnly = false, hasEnv = false, seed = false, hasBuild = false } = {}) {
  const steps = [];
  if (!appOnly) {
    if (!hasEnv) steps.push("create .env");
    steps.push("start databases", "migrate");
    if (seed) steps.push("seed demo data");
  }
  if (!hasBuild) steps.push("build web");
  steps.push("start api", "start web");
  return steps;
}

/** Resolves true once `url` answers 200, or false after `timeoutMs`. Used so "ready" is only said when it is true. */
export function waitForHealth(url, timeoutMs = 60_000, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs;
  const once = () =>
    new Promise((ok) => {
      const req = request(url, { timeout: 2000 }, (res) => {
        res.resume();
        ok(res.statusCode === 200);
      });
      req.on("error", () => ok(false));
      req.on("timeout", () => { req.destroy(); ok(false); });
      req.end();
    });
  return (async () => {
    while (Date.now() < deadline) {
      if (await once()) return true;
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    return false;
  })();
}

function main() {
  const hasBuild = existsSync("packages/web/dist/index.html");
  const steps = plan({ appOnly, hasEnv: existsSync(".env"), seed: Boolean(process.env.SEED_PASSWORD), hasBuild });
  console.log(`PolicyTwin start: ${steps.join(" → ")}`);

  if (!appOnly) {
    if (steps.includes("create .env") && !run("node", ["scripts/setup-env.mjs"])) return 1;
    step(1, "Databases");
    if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0) {
      console.error("Docker is not running. Start Docker, then run this again.");
      return 1;
    }
    if (!run("docker", ["compose", "up", "-d", "--wait", "db", "redis"])) return 1;
    step(2, "Migrations");
    if (!run("npm", ["run", "migrate", "-w", "@policytwin/server"])) return 1;
    if (steps.includes("seed demo data")) {
      step(3, "Demo data");
      if (!run("npx", ["tsx", "scripts/seed-demo.ts"])) return 1;
    }
  }
  if (steps.includes("build web")) {
    step(4, "Building the web app");
    if (!run("npm", ["run", "build"])) return 1;
  }

  step(5, "Starting");
  const api = spawn("npx", ["tsx", "packages/server/src/index.ts"], { stdio: "inherit" });
  const web = spawn("node", ["scripts/serve-web.mjs"], { stdio: "inherit" });
  const stop = () => { api.kill("SIGTERM"); web.kill("SIGTERM"); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  api.once("exit", (code) => { web.kill("SIGTERM"); process.exitCode ||= code ?? 0; });
  web.once("exit", () => api.kill("SIGTERM"));
  const webUrl = `http://${process.env.WEB_HOST ?? "127.0.0.1"}:${process.env.WEB_PORT ?? 5173}`;
  void waitForHealth(`${webUrl}/api/health`).then((ready) => {
    if (ready) console.log(`\nReady. Open ${webUrl}  (stop with Ctrl+C)`);
    else console.error("\nThe API did not become healthy within 60 seconds. Check the messages above.");
  });
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const code = main();
  if (code !== null) process.exit(code);
}
