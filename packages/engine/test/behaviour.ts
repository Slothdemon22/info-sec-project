import type { ArchitectureModel } from "@policytwin/shared";
import { canonicalJson, generateThreats, sha256Hex, validateModel } from "../src";

/**
 * A fingerprint of what the rules actually produce for each model: every threat (rule, element,
 * likelihood, impact) and every validation issue. If a rule's code changes behaviour, the
 * fingerprint changes even when the manifest does not.
 */
export async function behaviourFingerprints(models: Array<{ file: string; model: ArchitectureModel }>): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const { file, model } of models) {
    const threats = generateThreats(model).map((t) => [t.evidence.ruleId, t.subjectId, t.likelihood, t.impact, t.category]);
    const issues = validateModel(model).map((i) => [i.code, i.subjectId ?? "", i.severity ?? ""]);
    result[file] = (await sha256Hex(canonicalJson({ threats, issues }))).slice(0, 16);
  }
  return result;
}
