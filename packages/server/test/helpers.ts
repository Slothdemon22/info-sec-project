import { randomBytes } from "node:crypto";
import pg from "pg";
import { loadEnv } from "../src/env";
import { migrate, openDb, type Db } from "../src/db";
import { openRedis, type Redis } from "../src/redis";

loadEnv();
// Tests never run the bot check or send email, even when a developer's .env holds the real keys.
for (const key of ["TURNSTILE_SECRET_KEY", "TURNSTILE_SITE_KEY", "TURNSTILE_HOSTNAMES", "RESEND_API_KEY", "MAIL_FROM", "PUBLIC_URL", "ALLOW_SIGNUP", "SIGNUP_CODE", "SIGNUP_CODE_ROLE"]) delete process.env[key];

export interface TestDb {
  db: Db;
  redis: Redis;
  /** Unique prefix so tests never collide on Redis keys. */
  prefix: string;
  close: () => Promise<void>;
}

/** Creates an isolated Postgres schema and a Redis connection (test DB index 15). */
export async function makeTestDb(opts: { migrate?: boolean } = {}): Promise<TestDb> {
  const url = process.env.TEST_DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  if (!url || !redisUrl) {
    throw new Error("TEST_DATABASE_URL / REDIS_URL not set. Run `docker compose up -d` and copy .env.example to .env.");
  }
  const schema = `t_${randomBytes(6).toString("hex")}`;
  const admin = new pg.Pool({ connectionString: url, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const db = openDb(url, { options: `-c search_path=${schema}` });
  if (opts.migrate !== false) await migrate(db);
  const redis = await openRedis(`${redisUrl}/15`);
  const prefix = `test-${randomBytes(4).toString("hex")}`;
  return {
    db,
    redis,
    prefix,
    close: async () => {
      const keys = await redis.keys(`*${prefix}*`);
      if (keys.length > 0) await redis.del(keys);
      await redis.quit();
      await db.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    },
  };
}
