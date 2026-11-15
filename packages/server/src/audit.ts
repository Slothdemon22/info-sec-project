import { createHash } from "node:crypto";
import { redact, type AuditAction } from "@policytwin/shared";
import type { Db } from "./db";

const GENESIS = "0".repeat(64);
const CHAIN_LOCK = 727274; // advisory lock key so concurrent appends keep the chain linear

export interface AuditInput {
  actorId: string | null;
  action: AuditAction;
  target?: string | null;
  outcome: "success" | "denied" | "failure";
  details?: Record<string, unknown>;
}

interface Row {
  timestamp: string;
  actorId: string | null;
  action: string;
  target: string | null;
  outcome: string;
  details: string;
}

function digest(prevHash: string, r: Row): string {
  return createHash("sha256")
    .update([prevHash, r.timestamp, r.actorId ?? "", r.action, r.target ?? "", r.outcome, r.details].join("|"))
    .digest("hex");
}

/** Owner: account 1. Appends a hash-chained, redacted audit event inside a transaction. */
export async function appendAudit(db: Db, input: AuditInput): Promise<void> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [CHAIN_LOCK]);
    const prev = await client.query<{ hash: string }>(
      "SELECT hash FROM audit_events ORDER BY id DESC LIMIT 1",
    );
    const prevHash = prev.rows[0]?.hash ?? GENESIS;
    const row: Row = {
      timestamp: new Date().toISOString(),
      actorId: input.actorId,
      action: input.action,
      target: input.target ?? null,
      outcome: input.outcome,
      details: JSON.stringify(redact(input.details ?? {})),
    };
    await client.query(
      `INSERT INTO audit_events (timestamp, actor_id, action, target, outcome, details, prev_hash, hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [row.timestamp, row.actorId, row.action, row.target, row.outcome, row.details, prevHash, digest(prevHash, row)],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Recomputes the chain. Returns the id of the first broken event, or null if intact. */
export async function verifyAuditChain(db: Db): Promise<number | null> {
  const { rows } = await db.query<{
    id: number; timestamp: string; actor_id: string | null; action: string;
    target: string | null; outcome: string; details: string; prev_hash: string; hash: string;
  }>("SELECT * FROM audit_events ORDER BY id");
  let prev = GENESIS;
  for (const r of rows) {
    const expected = digest(prev, {
      timestamp: r.timestamp, actorId: r.actor_id, action: r.action,
      target: r.target, outcome: r.outcome, details: r.details,
    });
    if (r.prev_hash !== prev || r.hash !== expected) return r.id;
    prev = r.hash;
  }
  return null;
}
