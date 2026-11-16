import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

/**
 * Owner: account 4. Every test of the evidence suites records what it did: the input, what was
 * expected, what happened, the proof and pass or fail. The files land in tests/evidence/out, which
 * git ignores; the evidence collector turns them into the results table.
 */
export interface EvidenceRecord {
  /** Short id such as "T4-viewer-DELETE-models". */
  id: string;
  /** Which required test it belongs to: T1 to T6 or T-final, or a suite name. */
  suite: string;
  input: string;
  expected: string;
  actual: string;
  evidence: string;
  pass: boolean;
}

const OUT = resolve(import.meta.dirname, "../evidence/out");

export function record(file: string, rec: EvidenceRecord): void {
  const path = resolve(OUT, file);
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify({ ...rec, at: new Date().toISOString() })}\n`);
}
