import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMigrations, runMigrations } from "../src/migrate";
import { makeTestDb, type TestDb } from "./helpers";

describe("loadMigrations", () => {
  it("loads the shipped migrations in order with checksums", () => {
    const m = loadMigrations();
    expect(m.map((x) => x.version)).toEqual(m.map((_, i) => i + 1));
    expect(m.length).toBeGreaterThanOrEqual(2);
    expect(m.every((x) => /^[0-9a-f]{64}$/.test(x.checksum))).toBe(true);
  });

  it("rejects gaps, bad names and ignores non-sql files", () => {
    const dir = mkdtempSync(join(tmpdir(), "pt-mig-"));
    try {
      writeFileSync(join(dir, "001_a.sql"), "SELECT 1;");
      writeFileSync(join(dir, "003_c.sql"), "SELECT 1;");
      writeFileSync(join(dir, "notes.txt"), "ignored");
      expect(() => loadMigrations(dir)).toThrow(/contiguous/);
      writeFileSync(join(dir, "bad name.sql"), "SELECT 1;");
      expect(() => loadMigrations(dir)).toThrow(/Invalid migration file name/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("runMigrations", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await makeTestDb({ migrate: false });
  });
  afterAll(async () => {
    await t.close();
  });

  it("applies everything once, then is a no-op", async () => {
    const total = loadMigrations().length;
    const first = await runMigrations(t.db);
    expect(first.applied).toHaveLength(total);
    const second = await runMigrations(t.db);
    expect(second.applied).toEqual([]);
    expect(second.alreadyApplied).toBe(total);
  });

  it("creates the full schema", async () => {
    const { rows } = await t.db.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()",
    );
    const names = rows.map((r) => r.table_name);
    for (const table of ["users", "models", "model_versions", "reviews", "config", "audit_events", "schema_migrations"]) {
      expect(names).toContain(table);
    }
  });

  it("seeds default risk thresholds", async () => {
    const { rows } = await t.db.query<{ value: { medium: number; high: number; critical: number } }>(
      "SELECT value FROM config WHERE key = $1",
      ["risk.thresholds"],
    );
    expect(rows[0]?.value).toEqual({ medium: 6, high: 12, critical: 20 });
  });

  it("detects an applied migration that was edited afterwards", async () => {
    await t.db.query("UPDATE schema_migrations SET checksum = $1 WHERE version = 1", ["0".repeat(64)]);
    await expect(runMigrations(t.db)).rejects.toThrow(/modified after being applied/);
  });

  it("rolls back a failing migration and reports it", async () => {
    const bad = { version: 99, name: "bad", sql: "CREATE TABLE half_done (id int); SELECT 1/0;", checksum: "x" };
    await t.db.query("DELETE FROM schema_migrations WHERE version = 99");
    const real = loadMigrations();
    await t.db.query("UPDATE schema_migrations SET checksum = $1 WHERE version = 1", [real[0]?.checksum]);
    await expect(runMigrations(t.db, [...real, bad])).rejects.toThrow(/Migration 99 \(bad\) failed/);
    const { rows } = await t.db.query(
      "SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'half_done'",
    );
    expect(rows).toHaveLength(0);
  });
});

describe("schema constraints", () => {
  let t: TestDb;
  const now = () => new Date().toISOString();
  beforeAll(async () => {
    t = await makeTestDb();
    await t.db.query("INSERT INTO users (id, username, password_hash, role) VALUES ($1,$2,$3,$4)", ["u1", "Alice", "h", "analyst"]);
    await t.db.query("INSERT INTO users (id, username, password_hash, role) VALUES ($1,$2,$3,$4)", ["u2", "boss", "h", "admin"]);
    await t.db.query("INSERT INTO models (id, owner_id, name) VALUES ($1,$2,$3)", ["m1", "u1", "Model"]);
    await t.db.query("INSERT INTO model_versions (id, model_id, version, body, created_by) VALUES ($1,$2,$3,$4,$5)", ["v1", "m1", 1, "{}", "u1"]);
  });
  afterAll(async () => {
    await t.close();
  });

  it("rejects unknown roles", async () => {
    await expect(
      t.db.query("INSERT INTO users (id, username, password_hash, role) VALUES ('x','nobody','h','root')"),
    ).rejects.toThrow();
  });

  it("treats usernames as unique ignoring case", async () => {
    await expect(
      t.db.query("INSERT INTO users (id, username, password_hash, role) VALUES ('x','ALICE','h','viewer')"),
    ).rejects.toThrow(/users_username_lower_idx/);
  });

  it("enforces foreign keys and unique version numbers", async () => {
    await expect(
      t.db.query("INSERT INTO models (id, owner_id, name) VALUES ('m2','ghost','x')"),
    ).rejects.toThrow();
    await expect(
      t.db.query("INSERT INTO model_versions (id, model_id, version, body, created_by) VALUES ('v2','m1',1,'{}','u1')"),
    ).rejects.toThrow();
  });

  it("limits a version to one open review and keeps decisions consistent", async () => {
    await t.db.query("INSERT INTO reviews (id, model_version_id, submitted_by) VALUES ('r1','v1','u1')");
    await expect(
      t.db.query("INSERT INTO reviews (id, model_version_id, submitted_by) VALUES ('r2','v1','u1')"),
    ).rejects.toThrow(/reviews_one_open_per_version_idx/);
    // Approving without recording who decided is refused.
    await expect(t.db.query("UPDATE reviews SET status = 'approved' WHERE id = 'r1'")).rejects.toThrow(/reviews_decision_consistent/);
    await t.db.query("UPDATE reviews SET status='approved', decided_by='u2', decided_at=$1 WHERE id='r1'", [now()]);
    // Once decided, a new review can be opened.
    await t.db.query("INSERT INTO reviews (id, model_version_id, submitted_by) VALUES ('r3','v1','u1')");
  });

  it("validates config keys and keeps the audit log append-only", async () => {
    await expect(t.db.query("INSERT INTO config (key, value) VALUES ('Bad Key', '{}')")).rejects.toThrow();
    await t.db.query(
      "INSERT INTO audit_events (timestamp, action, outcome, details, prev_hash, hash) VALUES ($1,'login','success','{}','p','h')",
      [now()],
    );
    await expect(t.db.query("UPDATE audit_events SET outcome = 'failure'")).rejects.toThrow(/append-only/);
    await expect(
      t.db.query("INSERT INTO audit_events (timestamp, action, outcome, details, prev_hash, hash) VALUES ($1,'x','maybe','{}','p','h')", [now()]),
    ).rejects.toThrow();
  });
});
