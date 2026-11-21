/**
 * Decision-latency benchmark. Prints a Markdown table of how long a full analysis takes for models
 * of increasing size (min, median, 95th percentile, max over many runs).
 *
 *   npm run benchmark -w @policytwin/engine
 */
import { analyzeModel, explainModel } from "../src";
import { syntheticModel } from "../test/synthetic";

const SIZES = [
  { components: 10, flows: 20, runs: 200 },
  { components: 50, flows: 200, runs: 100 },
  { components: 100, flows: 400, runs: 60 },
  { components: 250, flows: 1000, runs: 30 },
  { components: 500, flows: 2000, runs: 20 },
];

const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
const fmt = (n: number) => (n < 10 ? n.toFixed(2) : n.toFixed(1));

function measure(run: () => unknown, runs: number) {
  for (let i = 0; i < 3; i++) run(); // warm up
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    run();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { min: times[0] ?? 0, median: percentile(times, 50), p95: percentile(times, 95), max: times[times.length - 1] ?? 0 };
}

console.log("| Components | Flows | Threats | Analyse: median ms | p95 ms | max ms | Analyse + explain: median ms |");
console.log("|---:|---:|---:|---:|---:|---:|---:|");
for (const s of SIZES) {
  const model = syntheticModel(42, { components: s.components, flows: s.flows, boundaries: Math.max(2, Math.ceil(s.components / 25)) });
  const threats = analyzeModel(model).threats.length;
  const a = measure(() => analyzeModel(model), s.runs);
  const e = measure(() => explainModel(model), Math.max(5, Math.floor(s.runs / 4)));
  console.log(`| ${s.components} | ${s.flows} | ${threats} | ${fmt(a.median)} | ${fmt(a.p95)} | ${fmt(a.max)} | ${fmt(e.median)} |`);
}
