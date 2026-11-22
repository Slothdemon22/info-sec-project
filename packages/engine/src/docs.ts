import { CONTROLS } from "./catalogue";
import { DEFAULT_CONFLICT_RULES } from "./controls";
import { RULE_GUIDANCE } from "./explain";
import { RULESET_MANIFEST, rulesetId } from "./manifest";
import { MAX_REDUCTION } from "./residual";
import { DEFAULT_THRESHOLDS, severityBands } from "./risk";

/**
 * Renders docs/engine/RULES.md from the rule set itself, so the documentation cannot drift from
 * the code. A test compares this output with the committed file.
 */

const cell = (value: string) => value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
const row = (...cells: string[]) => `| ${cells.map(cell).join(" | ")} |`;
const percent = (n: number) => `${Math.round(n * 100)}%`;

export async function renderRulesDoc(): Promise<string> {
  const m = RULESET_MANIFEST;
  const id = await rulesetId();
  const lines: string[] = [];
  const add = (...l: string[]) => lines.push(...l);

  add("# Rule catalogue", "", "> Generated from the rule set by `npm run docs -w @policytwin/engine`. Do not edit by hand; a test fails if it is out of date.", "");
  add(`Rule set **${m.version}** (id \`${id}\`). The id is the version plus the start of a SHA-256 hash of every rule and parameter listed below, so a stored result can always be tied to the exact rules that produced it.`, "");

  add("## How a finding is made", "");
  add("1. **Validate** the model structure (dangling references, duplicate ids, orphan components, missing trust boundaries).");
  add("2. **Match rules.** Each rule looks at one data flow or one component and either says nothing or raises a threat with a likelihood, an impact and a reason.");
  add("3. **Score** each threat as likelihood × impact (1 to 25) and give it a severity from the thresholds.");
  add("4. **Reduce** the likelihood for controls already in place to get the residual risk.");
  add("5. **Explain** every threat: the facts, the rule, the score working, what already helps and what to do.", "");

  add("## Rules", "", row("Rule", "STRIDE category", "Looks at", "Fires when", "Controls that address it"), row("---", "---", "---", "---", "---"));
  for (const r of m.rules) add(row(`\`${r.id}\``, r.category, r.scope === "flow" ? "data flow" : "component", r.summary, r.recommendedControls.map((c) => `\`${c}\``).join(", ")));
  add("");

  add("## What each rule means", "", row("Rule", "What could go wrong", "What to do"), row("---", "---", "---"));
  for (const r of m.rules) {
    const g = RULE_GUIDANCE[r.id];
    add(row(`\`${r.id}\``, g?.risk ?? "", (g?.actions ?? []).join(" ")));
  }
  add("");

  add("## Scoring", "");
  add("Impact depends on how sensitive the data is. Attacks on the system itself never rate below medium.", "");
  add(row("Classification", "Impact", "Impact for attacks on the system"), row("---", "---:", "---:"));
  for (const c of ["public", "internal", "confidential", "restricted"]) {
    add(row(c, String(m.parameters.impactByClassification[c] ?? ""), String(m.parameters.impactFloorByClassification[c] ?? "")));
  }
  add("", "Severity bands under the default thresholds (they can be changed by an administrator; every stored result keeps the thresholds it used):", "");
  add(row("Severity", "Score range"), row("---", "---"));
  for (const b of severityBands(DEFAULT_THRESHOLDS)) add(row(b.severity, `${b.min} to ${b.max}`));
  add("");

  add("## Residual risk", "");
  add("A control lowers the **likelihood** of the kinds of threat it addresses, never the impact. Independent controls combine as `1 − (1 − r₁)(1 − r₂)…`, and the total reduction is capped at " + percent(MAX_REDUCTION) + ", so nothing is ever treated as risk-free. The residual likelihood is rounded and never below 1.", "");

  add("## Controls", "", row("Control", "Name", "Lowers the likelihood of", "References"), row("---", "---", "---", "---"));
  for (const c of CONTROLS) {
    add(row(`\`${c.id}\``, c.name, Object.entries(c.effect).map(([k, v]) => `${k} ${percent(v ?? 0)}`).join(", "), c.references.join("; ")));
  }
  add("", "The references are informative pointers, not compliance claims.", "");

  add("## Conflicting controls", "", "Pairs that must not be applied to the same component. The list is configurable and validated.", "", row("Control A", "Control B", "Why"), row("---", "---", "---"));
  for (const r of DEFAULT_CONFLICT_RULES) add(row(`\`${r.a}\``, `\`${r.b}\``, r.reason));
  add("");

  add("## Known limits", "");
  add("- Rules look for the **presence of good controls**, not for harmful ones. A component carrying `allow-all` still counts as having controls (the conflict is reported separately).");
  add("- Controls are matched **by name**. A control with a different name has no effect on the analysis.");
  add("- `encrypted` and `authenticated` on a flow are taken **as stated**; the engine cannot check that they are true.");
  add("- A flow counts as crossing a trust boundary when its ends are in different boundaries **or when either boundary is unknown**.");
  add("- Likelihood values are fixed per rule. They are not derived from threat intelligence or from the age of a system.");
  add("- See [EVALUATION.md](EVALUATION.md) for measured false positives and false negatives.", "");
  return lines.join("\n");
}
