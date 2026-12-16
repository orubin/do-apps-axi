// Ground truth for the benchmark, computed straight from the fake API's fixture. It shares no code
// with the tool, so a bug in the tool cannot make its own answers look right.
import { apps, deployments, logFile } from "../test/fake/fixture.mjs";

const all = apps("http://x");
const byName = Object.fromEntries(all.map((a) => [a.spec.name, a]));

function failedLeaf(steps) {
  let hit;
  const walk = (list = []) => {
    for (const s of list) {
      if (s.status === "ERROR") hit = { step: hit?.step ?? s.name, component: s.component_name ?? hit?.component, reason: s.reason?.message ?? hit?.reason };
      walk(s.steps);
    }
  };
  walk(steps);
  return hit;
}

// 1. why the worker's newest deploy failed
const worker = deployments(byName["shop-worker"].id)[0];
const wf = failedLeaf(worker.progress.steps);

// 2. which app's newest deploy failed, which one is deploying
const newest = Object.fromEntries(all.map((a) => [a.spec.name, deployments(a.id)[0]]));
const failedApp = Object.keys(newest).find((n) => newest[n].phase === "ERROR");
const deployingApp = all.find((a) => a.in_progress_deployment)?.spec.name;

// 3. the most frequent error kind in shop-api's run log
const errorLines = logFile("api-run").split("\n").filter((l) => /\bERROR\b/.test(l));
const kinds = {};
for (const l of errorLines) {
  const k = /QueryFailedError/.test(l) ? "QueryFailedError" : /ECONNRESET/.test(l) ? "ECONNRESET" : "other";
  kinds[k] = (kinds[k] ?? 0) + 1;
}
const [topKind, topCount] = Object.entries(kinds).sort((a, b) => b[1] - a[1])[0];

// 4. (held out) the last error before shop-api restarted
const restarted = logFile("api-restarted").split("\n").filter((l) => /ERROR|FATAL/.test(l));
const lastBeforeRestart = restarted[restarted.length - 1];

// 5. (held out) failures among the staging app's last 10 deploys, and the newest failure's cause
const staging = deployments(byName["shop-api-staging"].id).slice(0, 10);
const stagingFailed = staging.filter((d) => d.phase === "ERROR");

export const TRUTH = {
  q1: { step: wf.step, component: wf.component, reason: wf.reason },
  q2: { failed: failedApp, deploying: deployingApp },
  q3: { kind: topKind, count: topCount },
  q4: { line: lastBeforeRestart },
  q5: { failed: stagingFailed.length, cause: stagingFailed[0].cause },
};

if (import.meta.url === `file://${process.argv[1]}`) console.log(JSON.stringify(TRUTH, null, 2));
