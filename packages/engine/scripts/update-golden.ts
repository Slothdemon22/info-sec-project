/**
 * Rewrites test/golden/ruleset.json from the current rules. Run it ONLY after bumping
 * RULESET_VERSION in src/stride.ts, because the golden test exists to make you do that:
 *
 *   npm run golden -w @policytwin/engine
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { RULESET_VERSION, generateThreats, rulesetHash, validateModel } from "../src";
import { behaviourFingerprints } from "../test/behaviour";

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(here, "../../../fixtures");
const out = join(here, "../test/golden/ruleset.json");

const models = readdirSync(fixturesDir)
  .filter((f) => f.endsWith(".json") && f !== "manifest.json")
  .sort()
  .flatMap((file) => {
    const parsed = ArchitectureModelSchema.safeParse(JSON.parse(readFileSync(join(fixturesDir, file), "utf8")));
    return parsed.success ? [{ file, model: parsed.data }] : [];
  });
void generateThreats;
void validateModel;

const golden = { version: RULESET_VERSION, hash: await rulesetHash(), behaviour: await behaviourFingerprints(models) };
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(golden, null, 2) + "\n");
console.log(`Wrote ${out} for rule set ${golden.version}`);
