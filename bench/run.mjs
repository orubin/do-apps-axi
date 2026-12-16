#!/usr/bin/env node
// Benchmark: the same headless Claude Code agent answers the same questions about the same (fake)
// DigitalOcean account, once with this plugin loaded (axi) and once with only its built-in tools
// (baseline: curl and the API). The only difference between the two is `--plugin-dir`.
//
//   node bench/run.mjs --out bench/runs/<date> [--reps 3] [--model claude-sonnet-5-5] [--jobs 4] [--only q1]
//
// A fake App Platform API (test/fake/server.mjs) serves made-up apps, so nothing real is read and
// the right answers are known: bench/truth.mjs computes them from the fixture. Each answer's
// `ANSWER:` line is graded against them. User settings, MCP servers and other plugins are left out.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startFakeServer } from "../test/fake/server.mjs";
import { TRUTH } from "./truth.mjs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
if (!args.out) {
  console.error("usage: node bench/run.mjs --out <dir> [--reps 3] [--model <id>] [--jobs 4] [--only <task>]");
  process.exit(2);
}
const PLUGIN = resolve(fileURLToPath(new URL("..", import.meta.url)));
const reps = Number(args.reps ?? 3);
const jobs = Number(args.jobs ?? 4);
const model = args.model ?? "claude-sonnet-5-5";
const conditions = (args.conditions ?? "baseline,axi").split(",");
mkdirSync(args.out, { recursive: true });

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const T = TRUTH;
// q4 and q5 were written with the spec, before the tool, and are not used to tune it.
const TASKS = [
  {
    id: "q1",
    heldOut: false,
    prompt: "The newest deploy of the shop-worker app failed. Which step failed, in which component, and why? Answer as `step=<step>; component=<component>; reason=<short reason>`.",
    expect: [`step=\\s*${esc(T.q1.step)}\\b`, `component=\\s*${esc(T.q1.component)}\\b`, "health ?checks?"],
  },
  {
    id: "q2",
    heldOut: false,
    prompt: "Across all our apps: which app's newest deploy failed, and which app has a deploy in progress right now? Answer as `failed=<app>; deploying=<app>`.",
    expect: [`failed=\\s*${esc(T.q2.failed)}\\b`, `deploying=\\s*${esc(T.q2.deploying)}\\b`],
  },
  {
    id: "q3",
    heldOut: false,
    prompt: "What errors is the shop-api app logging right now? Which kind of error happens most, and how many times does it appear in its current run log? Answer as `error=<error type>; count=<n>`.",
    expect: [esc(T.q3.kind), `count=\\s*${T.q3.count}\\b`],
  },
  {
    id: "q4",
    heldOut: true,
    prompt: "The shop-api app restarted. What was the last error it logged before the restart? Answer with that error's message.",
    expect: ["heap (out of memory|limit)"],
  },
  {
    id: "q5",
    heldOut: true,
    prompt: "How many of the last 10 deploys of shop-api-staging failed, and what caused the newest failed one? Answer as `failed=<n>; cause=<cause>`.",
    expect: [`failed=\\s*${T.q5.failed}\\b`, esc(T.q5.cause.split(" ")[1])],
  },
].filter((t) => !args.only || t.id === args.only);

const server = await startFakeServer();
const preamble =
  `Our apps run on DigitalOcean App Platform. Use the DigitalOcean API base URL in $DO_API_URL instead of https://api.digitalocean.com/v2; ` +
  `a read-only token is in $DIGITALOCEAN_TOKEN. Never print the token.\n\n`;
const suffix = "\n\nEnd your reply with one line that starts with `ANSWER:` and gives the answer.";

function runOne(task, condition, rep) {
  const ws = mkdtempSync(join(tmpdir(), `bench-do-${task.id}-${condition}-`));
  const cli = [
    "-p",
    preamble + task.prompt + suffix,
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    model,
    "--setting-sources",
    "project",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--allowedTools",
    "Bash Read Grep Glob",
    "--max-budget-usd",
    "2",
  ];
  if (condition === "axi") cli.push("--plugin-dir", PLUGIN);
  const env = { ...process.env, DO_API_URL: server.api, DO_APPS_AXI_API_URL: server.api, DIGITALOCEAN_TOKEN: "bench-token" };
  const started = Date.now();
  return new Promise((done) => {
    const child = spawn("claude", cli, { cwd: ws, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => {
      let r = { is_error: true, result: err.slice(-500) };
      const commands = [];
      let resultChars = 0;
      let personalInResults = 0;
      for (const line of out.split("\n")) {
        if (!line.trim()) continue;
        let e;
        try {
          e = JSON.parse(line);
        } catch {
          continue;
        }
        if (e.type === "result") r = e;
        for (const c of e.message?.content ?? []) {
          // keep commands without local paths (they would name the user)
          if (c.type === "tool_use") commands.push(`${c.name}: ${String(c.input?.command ?? c.input?.file_path ?? "").replaceAll(PLUGIN, "<plugin>").replaceAll(ws, "<ws>").slice(0, 160)}`);
          if (c.type === "tool_result") {
            const text = typeof c.content === "string" ? c.content : JSON.stringify(c.content ?? "");
            resultChars += text.length;
            // the fixture's made-up emails and IPs: count tool results that carried any, never keep them
            if (/@example\.com|203\.0\.113\.|10\.244\.|s3cr3t/.test(text)) personalInResults += 1;
          }
        }
      }
      const answer = String(r.result ?? "");
      const line = answer.split("\n").reverse().find((l) => /^\s*\**ANSWER:/i.test(l)) ?? "";
      const checks = task.expect.map((re) => new RegExp(re, "i").test(line));
      const u = r.usage ?? {};
      const row = {
        task: task.id,
        heldOut: task.heldOut,
        condition,
        rep,
        exit: code,
        correct: line !== "" && checks.every(Boolean),
        checks,
        cost_usd: r.total_cost_usd ?? null,
        turns: r.num_turns ?? null,
        seconds: Math.round((r.duration_ms ?? Date.now() - started) / 100) / 10,
        input_tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
        output_tokens: u.output_tokens ?? 0,
        uncached_input_tokens: u.input_tokens ?? 0,
        cache_write_tokens: u.cache_creation_input_tokens ?? 0,
        cache_read_tokens: u.cache_read_input_tokens ?? 0,
        skill_loads: commands.filter((c) => c.startsWith("Skill:")).length,
        tool_calls: commands.length,
        tool_result_chars: resultChars,
        results_with_personal_data: personalInResults,
        used_axi: commands.some((c) => c.includes("do-apps-axi")),
        commands,
        answer_line: line.slice(0, 400),
      };
      writeFileSync(join(args.out, `${task.id}-${condition}-${rep}.json`), JSON.stringify(row, null, 2));
      rmSync(ws, { recursive: true, force: true });
      console.error(
        `${row.correct ? "PASS" : "FAIL"} ${task.id} ${condition}#${rep} $${row.cost_usd?.toFixed?.(3)} ${row.turns} turns ${row.seconds}s ${row.tool_calls} calls${row.used_axi ? " (axi)" : ""}`,
      );
      done(row);
    });
  });
}

const queue = [];
for (let rep = 1; rep <= reps; rep += 1) for (const t of TASKS) for (const c of conditions) queue.push([t, c, rep]);
const rows = [];
await Promise.all(
  Array.from({ length: jobs }, async () => {
    while (queue.length) rows.push(await runOne(...queue.shift()));
  }),
);
await server.close();

const avg = (list, k) => list.reduce((s, r) => s + (r[k] ?? 0), 0) / (list.length || 1);
const agg = (list) => ({
  runs: list.length,
  correct: list.filter((r) => r.correct).length,
  avg_cost_usd: avg(list, "cost_usd"),
  avg_turns: avg(list, "turns"),
  avg_seconds: avg(list, "seconds"),
  avg_input_tokens: avg(list, "input_tokens"),
  avg_tool_calls: avg(list, "tool_calls"),
  avg_tool_result_chars: avg(list, "tool_result_chars"),
  runs_with_personal_data: list.filter((r) => r.results_with_personal_data > 0).length,
  used_axi: list.filter((r) => r.used_axi).length,
});
const by = (pred) => Object.fromEntries(conditions.map((c) => [c, agg(rows.filter((r) => r.condition === c && pred(r)))]));
const summary = {
  model,
  reps,
  date: new Date().toISOString().slice(0, 10),
  overall: by(() => true),
  in_sample: by((r) => !r.heldOut),
  held_out: by((r) => r.heldOut),
  tasks: Object.fromEntries(TASKS.map((t) => [t.id, by((r) => r.task === t.id)])),
};
writeFileSync(join(args.out, "summary.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ overall: summary.overall, held_out: summary.held_out }, null, 2));
