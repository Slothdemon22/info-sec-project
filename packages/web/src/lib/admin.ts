import { RULES, parseThresholds } from "@policytwin/engine";
import { PASSWORD_ISSUE_TEXT, checkPassword, type RiskThresholds } from "@policytwin/shared";

/** Small pure helpers for the admin screens. */

export function detailsText(details: Record<string, unknown>, max = 140): string {
  const text = Object.entries(details)
    .map(([k, v]) => `${k}: ${typeof v === "object" && v !== null ? "[object]" : String(v)}`)
    .join(", ");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export const OUTCOME_COLOR: Record<string, string> = { success: "teal", denied: "orange", failure: "red" };

/** "config_change" becomes "Config change". */
export const actionLabel = (a: string): string => a.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export interface ThresholdForm { medium: string; high: string; critical: string }
export const toForm = (t: RiskThresholds): ThresholdForm => ({ medium: String(t.medium), high: String(t.high), critical: String(t.critical) });

/** Turns the three text fields into thresholds, or says what is wrong in words. */
export function parseThresholdForm(f: ThresholdForm): { ok: true; thresholds: RiskThresholds } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const num = (label: string, text: string) => {
    const n = Number(text);
    if (text.trim() === "" || !Number.isInteger(n) || n < 1 || n > 25) errors.push(`${label} must be a whole number from 1 to 25.`);
    return n;
  };
  const medium = num("Medium", f.medium), high = num("High", f.high), critical = num("Critical", f.critical);
  if (errors.length > 0) return { ok: false, errors };
  if (!(medium < high && high < critical)) return { ok: false, errors: ["Each level must start above the one before: medium < high < critical."] };
  const checked = parseThresholds({ medium, high, critical });
  return checked.ok ? { ok: true, thresholds: checked.thresholds } : { ok: false, errors: checked.errors };
}

export const sameThresholds = (a: RiskThresholds, b: RiskThresholds): boolean => a.medium === b.medium && a.high === b.high && a.critical === b.critical;

export const RULE_LIST: ReadonlyArray<{ id: string; category: string; scope: string }> = RULES.map((r) => ({ id: r.id, category: r.category, scope: r.scope }));

export const MAX_DISABLED_RULES = 100;
export const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

export const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,40}$/;
export function newUserProblems(username: string, password: string): { username?: string; password?: string } {
  const out: { username?: string; password?: string } = {};
  if (!USERNAME_PATTERN.test(username)) out.username = "Use 3 to 40 letters, digits, dots, dashes or underscores.";
  const issues = checkPassword(password, { username });
  if (issues.length > 0) out.password = issues.map((i) => PASSWORD_ISSUE_TEXT[i]).join(" ");
  return out;
}
