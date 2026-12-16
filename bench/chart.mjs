// Draws docs/benchmark.svg from benchmark run files: average cost per question, baseline against the tool.
//   node bench/chart.mjs --baseline <runs dir> --axi <runs dir> --label "<baseline label>" [--held q4,q5] [--out docs/benchmark.svg]
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith("--") ? [...a, [v.slice(2), all[i + 1]]] : a), []));
const NAME = JSON.parse(readFileSync("package.json", "utf8")).name;
const held = new Set((args.held ?? "q4,q5").split(","));
const rows = (dir, cond) =>
  readdirSync(dir)
    .filter((f) => /^q\d+-.+\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")))
    .filter((r) => r.condition === cond);
const base = rows(args.baseline, "baseline");
const axi = rows(args.axi, "axi");
const tasks = [...new Set([...base, ...axi].map((r) => r.task))].sort();
const avg = (rs) => rs.reduce((s, r) => s + r.cost_usd, 0) / rs.length;
const ok = (rs) => `${rs.filter((r) => r.correct).length}/${rs.length}`;
const data = tasks.map((t) => {
  const b = base.filter((r) => r.task === t);
  const a = axi.filter((r) => r.task === t);
  return { t, b: avg(b), a: avg(a), ok: `${ok(b)} vs ${ok(a)} correct` };
});
const max = Math.max(...data.flatMap((d) => [d.b, d.a])) * 1.15;
const H = 160;
const step = 780 / data.length;
const bar = (x, v, fill) => {
  const h = (v / max) * H;
  return `<rect x="${x}" y="${(200 - h).toFixed(1)}" width="28" height="${h.toFixed(1)}" fill="${fill}"/><text x="${x + 14}" y="${(194 - h).toFixed(1)}" text-anchor="middle" font-size="12">$${v.toFixed(3)}</text>`;
};
const parts = data.map((d, i) => {
  const x = 70 + i * step;
  return `${bar(x, d.b, "#9aa5b1")}${bar(x + 34, d.a, "#3b7dd8")}<text x="${x + 31}" y="220" text-anchor="middle" font-size="13">${d.t}${held.has(d.t) ? " (held out)" : ""}</text><text x="${x + 31}" y="238" text-anchor="middle" font-size="12" fill="#555">${d.ok}</text>`;
});
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 860 260" font-family="system-ui, -apple-system, Segoe UI, sans-serif"><rect width="860" height="260" fill="#fff"/><text x="70" y="24" font-size="15" font-weight="600">Average cost per question (claude-sonnet-5-5, 3 runs each)</text><rect x="540" y="12" width="12" height="12" fill="#9aa5b1"/><text x="558" y="23" font-size="13">${args.label ?? "baseline"}</text><rect x="720" y="12" width="12" height="12" fill="#3b7dd8"/><text x="738" y="23" font-size="13">${NAME}</text><line x1="60" y1="200" x2="840" y2="200" stroke="#ccc"/>${parts.join("")}</svg>\n`;
writeFileSync(args.out ?? "docs/benchmark.svg", svg);
console.log(data.map((d) => `${d.t} $${d.b.toFixed(4)} vs $${d.a.toFixed(4)} ${d.ok}`).join("\n"));
