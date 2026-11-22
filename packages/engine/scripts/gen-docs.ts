/**
 * Writes docs/engine/RULES.md from the rule set.
 *
 *   npm run docs -w @policytwin/engine
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderRulesDoc } from "../src";

const out = join(dirname(fileURLToPath(import.meta.url)), "../../../docs/engine/RULES.md");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, (await renderRulesDoc()) + "\n");
console.log(`Wrote ${out}`);
