import type { Express } from "express";
import { makeClient, makeApp, type Client } from "../../packages/server/test/apiHelpers";
import { makeTestDb, type TestDb } from "../../packages/server/test/helpers";

/** Owner: account 4. A running app on a throwaway database, with one signed-in client per role. */
export interface Harness {
  t: TestDb;
  app: Express;
  admin: Client;
  analyst: Client;
  viewer: Client;
  close: () => Promise<void>;
}

export async function startHarness(options: Parameters<typeof makeApp>[1] = {}): Promise<Harness> {
  const t = await makeTestDb();
  try {
    const app = makeApp(t, options);
    const admin = await makeClient(app, t, "h-admin", "admin");
    const analyst = await makeClient(app, t, "h-analyst", "analyst");
    const viewer = await makeClient(app, t, "h-viewer", "viewer");
    return { t, app, admin, analyst, viewer, close: () => t.close() };
  } catch (err) {
    await t.close();
    throw err;
  }
}

export { PASSWORD } from "../../packages/server/test/apiHelpers";
