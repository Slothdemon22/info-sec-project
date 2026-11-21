import type { ArchitectureModel } from "@policytwin/shared";
import type { StoredRun } from "./analysis";
import { hashOf } from "./canonical";
import type { ReviewInfo } from "./reviews";

/**
 * Owner: account 1. Builds the exportable report. It is sanitized on purpose: it carries the
 * architecture, the evidence and the review outcome, but no internal ids, no user ids and nothing
 * about accounts beyond the usernames of the people who submitted and decided.
 */

export interface ReportInput {
  modelName: string;
  version: number;
  status: string;
  body: ArchitectureModel;
  run: StoredRun;
  review: ReviewInfo | null;
  /** True when the analysis was run on exactly the content that is being exported. */
  analysisCurrent: boolean;
  generatedAt: string;
}

export function buildReport(input: ReportInput) {
  const { run, review, body } = input;
  const severity = new Map(run.scores.map((s) => [s.threatId, s]));

  const threats = run.threats.map((t) => ({
    id: t.id,
    category: t.category,
    subject: t.subjectId,
    title: t.title,
    likelihood: t.likelihood,
    impact: t.impact,
    score: severity.get(t.id)?.score ?? t.likelihood * t.impact,
    severity: severity.get(t.id)?.severity ?? "low",
    evidence: { ruleId: t.evidence.ruleId, ruleVersion: t.evidence.ruleVersion, reason: t.evidence.reason },
  }));

  const withoutHash = {
    reportVersion: 1,
    model: {
      name: input.modelName,
      version: input.version,
      status: input.status,
      components: body.components,
      boundaries: body.boundaries,
      flows: body.flows,
    },
    review: review && {
      status: review.status,
      submittedBy: review.submittedBy,
      submittedAt: review.submittedAt,
      decidedBy: review.decidedBy,
      decidedAt: review.decidedAt,
      comment: review.comment,
    },
    analysis: {
      performedAt: run.createdAt,
      rulesetVersion: run.rulesetVersion,
      thresholds: run.thresholds,
      disabledRules: run.disabledRules,
      inputHash: run.inputHash,
      durationMs: run.durationMs,
      summary: run.summary,
      issues: run.issues,
      threats,
      conflicts: run.conflicts,
    },
    reproducibility: {
      how: "Run the same rule set version on the model content that has this input hash, with these thresholds and disabled rules.",
      rulesetVersion: run.rulesetVersion,
      inputHash: run.inputHash,
      thresholds: run.thresholds,
      disabledRules: run.disabledRules,
    },
    completeness: {
      hasModel: true,
      hasAnalysis: true,
      hasReview: review !== null,
      analysisCurrent: input.analysisCurrent,
      threatCount: threats.length,
      threatsWithEvidence: threats.filter((t) => t.evidence.reason.length > 0 && t.evidence.ruleId.length > 0).length,
    },
  };

  // The hash covers the content but not the export time, so exporting twice gives the same hash.
  return { ...withoutHash, contentHash: hashOf(withoutHash), generatedAt: input.generatedAt };
}

export type Report = ReturnType<typeof buildReport>;

/** Verifies `contentHash` on a report object (used by tests and by anyone checking a download). */
export function reportHashMatches(report: Report): boolean {
  const { contentHash, generatedAt, ...rest } = report;
  void generatedAt;
  return hashOf(rest) === contentHash;
}

/** Escapes text so model-supplied names cannot add markup, headings or table breaks. */
export function md(value: unknown): string {
  return String(value ?? "")
    .replace(/\r?\n|\r/g, " ")
    .replace(/[\\`*_{}[\]<>#|~]/g, (c) => `\\${c}`);
}

export function renderMarkdown(report: Report): string {
  const lines: string[] = [];
  const m = report.model;
  const a = report.analysis;
  lines.push(`# Security report: ${md(m.name)} (version ${m.version})`, "");
  lines.push(`- Status: ${md(m.status)}`);
  lines.push(`- Exported: ${md(report.generatedAt)}`);
  lines.push(`- Content hash: \`${report.contentHash}\``, "");

  lines.push("## Summary", "");
  lines.push(`- Threats: ${a.summary.threats} (critical ${a.summary.bySeverity.critical}, high ${a.summary.bySeverity.high}, medium ${a.summary.bySeverity.medium}, low ${a.summary.bySeverity.low})`);
  lines.push(`- Structural issues: ${a.summary.issues}`);
  lines.push(`- Conflicting controls: ${a.summary.conflicts}`, "");

  lines.push("## Review", "");
  if (report.review) {
    const r = report.review;
    lines.push(`- Outcome: ${md(r.status)}`, `- Submitted by: ${md(r.submittedBy)}`);
    if (r.decidedBy) lines.push(`- Decided by: ${md(r.decidedBy)}`);
    if (r.comment) lines.push(`- Comment: ${md(r.comment)}`);
  } else {
    lines.push("Not reviewed yet.");
  }
  lines.push("");

  lines.push("## Threats", "");
  if (a.threats.length === 0) lines.push("No threats were found.");
  else {
    lines.push("| ID | Severity | Category | Threat | Evidence (rule) | Why |", "|---|---|---|---|---|---|");
    for (const t of a.threats) {
      lines.push(`| ${md(t.id)} | ${md(t.severity)} (${t.score}) | ${md(t.category)} | ${md(t.title)} | ${md(t.evidence.ruleId)} v${md(t.evidence.ruleVersion)} | ${md(t.evidence.reason)} |`);
    }
  }
  lines.push("");

  lines.push("## Structural issues", "");
  lines.push(...(a.issues.length === 0 ? ["None."] : a.issues.map((i) => `- ${md(i.code)}: ${md(i.message)}`)), "");
  lines.push("## Conflicting controls", "");
  lines.push(...(a.conflicts.length === 0 ? ["None."] : a.conflicts.map((c) => `- ${md(c.componentId)}: ${md(c.controlA)} vs ${md(c.controlB)} (${md(c.reason)})`)), "");

  lines.push("## Reproducibility", "");
  lines.push(`- Rule set version: ${md(a.rulesetVersion)}`, `- Input hash: \`${a.inputHash}\``);
  lines.push(`- Thresholds: medium ${a.thresholds.medium}, high ${a.thresholds.high}, critical ${a.thresholds.critical}`);
  lines.push(`- Disabled rules: ${a.disabledRules.length === 0 ? "none" : a.disabledRules.map(md).join(", ")}`);
  if (!report.completeness.analysisCurrent) lines.push("", "**Warning:** the model changed after this analysis was run.");
  lines.push("");
  return lines.join("\n");
}
