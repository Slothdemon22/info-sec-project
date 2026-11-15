import { createApp } from "./app";
import { migrate, openDb } from "./db";
import { loadEnv } from "./env";
import { openRedis } from "./redis";

loadEnv();
const db = openDb();
await migrate(db);
const redis = await openRedis();
const port = Number(process.env.PORT ?? 3000);

// Bind to localhost only: this is a local demonstration system.
createApp(db, redis).listen(port, "127.0.0.1", () => {
  console.log(`PolicyTwin API listening on http://127.0.0.1:${port}`);
});
