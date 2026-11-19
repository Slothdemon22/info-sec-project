import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { resolve } from "node:path";
import express from "express";
import { chromium, type Browser } from "playwright-core";
import { createUser } from "../../packages/server/src/users";
import { makeApp, PASSWORD } from "../../packages/server/test/apiHelpers";
import { makeTestDb, type TestDb } from "../../packages/server/test/helpers";

/**
 * Owner: account 4. The whole product on one local address for browser tests: the real API on a
 * throwaway database, the built web app in front of it (as one origin, the way it is deployed)
 * and a headless browser. Nothing here touches the development database.
 */

const ROOT = resolve(import.meta.dirname, "../..");
const DIST = resolve(ROOT, "packages/web/dist");

export interface Stack {
  url: string;
  t: TestDb;
  browser: Browser;
  password: string;
  stop: () => Promise<void>;
}

const BROWSERS = [process.env.E2E_BROWSER, "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"];

export function findBrowser(): string | undefined {
  return BROWSERS.find((p): p is string => !!p && existsSync(p));
}

export async function startStack(users: Array<{ username: string; role: "admin" | "analyst" | "viewer" }>): Promise<Stack> {
  const executablePath = findBrowser();
  if (!executablePath) throw new Error("No Chrome or Chromium found. Set E2E_BROWSER to its path.");
  if (!existsSync(resolve(DIST, "index.html"))) execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "ignore" });

  const t = await makeTestDb();
  for (const u of users) await createUser(t.db, { ...u, password: PASSWORD });
  const api = makeApp(t);

  const front = express();
  front.use((req, res, next) => (req.path.startsWith("/api") ? api(req, res, next) : next()));
  front.use(express.static(DIST));
  front.use((_req, res) => res.sendFile(resolve(DIST, "index.html")));

  const server: Server = await new Promise((ok) => {
    const s = front.listen(0, "127.0.0.1", () => ok(s));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });

  return {
    url, t, browser, password: PASSWORD,
    stop: async () => {
      await browser.close();
      await new Promise((ok) => server.close(ok));
      await t.close();
    },
  };
}
