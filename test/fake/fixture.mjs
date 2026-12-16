// Synthetic App Platform data: three made-up apps, their deploys and logs. No real data.
// `base` is the fake server's URL, so live URLs and signed log URLs point back at it.

const ids = {
  api: "a1a1a1a1-0000-4000-8000-000000000001",
  worker: "b2b2b2b2-0000-4000-8000-000000000002",
  staging: "c3c3c3c3-0000-4000-8000-000000000003",
};

const t = (h, m, s = 0) => `2026-12-15T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}Z`;

function dep(id, phase, created, updated, cause, steps, commit = "1a2b3c4d5e6f") {
  const done = steps.filter((s) => s.status === "SUCCESS").length;
  return {
    id,
    phase,
    cause,
    created_at: created,
    updated_at: updated,
    progress: { success_steps: done, total_steps: steps.length, error_steps: steps.filter((s) => s.status === "ERROR").length, steps },
    services: [{ name: "web", source_commit_hash: commit }],
  };
}
const ok = (name, a, b) => ({ name, status: "SUCCESS", started_at: a, ended_at: b });

// --- shop-api: live, healthy, logs errors ---
const apiLive = dep("d0000001-0000-4000-8000-0000000000a1", "ACTIVE", t(8, 2), t(8, 10), "commit 1a2b3c4 pushed to github.com/example/shop main", [
  ok("build", t(8, 2), t(8, 6)),
  ok("deploy", t(8, 6), t(8, 10)),
]);

// --- shop-worker: newest deploy failed at deploy, an older one is live ---
const workerLive = dep("e0000001-0000-4000-8000-0000000000b1", "ACTIVE", t(1, 0), t(1, 6), "commit 0f0f0f0 pushed to main", [ok("build", t(1, 0), t(1, 3)), ok("deploy", t(1, 3), t(1, 6))], "0f0f0f0aaaa");
const workerFailed = dep(
  "e0000002-0000-4000-8000-0000000000b2",
  "ERROR",
  t(7, 33),
  t(7, 40, 12),
  "commit 7c7c7c7 pushed to main",
  [
    ok("build", t(7, 33), t(7, 35, 40)),
    {
      name: "deploy",
      status: "ERROR",
      started_at: t(7, 35, 40),
      ended_at: t(7, 40, 12),
      steps: [
        {
          name: "deploy-components",
          status: "ERROR",
          steps: [
            {
              name: "queue-runner",
              component_name: "queue-runner",
              status: "ERROR",
              reason: { code: "HealthChecksFailed", message: "Your component failed its health checks after 12 attempts: dial tcp 10.244.3.7:8080: connect: connection refused" },
            },
          ],
        },
      ],
    },
  ],
  "7c7c7c7bbbb",
);

// --- shop-api-staging: 10 deploys, 3 failed, one building now ---
const stagingDeps = [];
const phases = ["BUILDING", "ERROR", "ACTIVE", "SUPERSEDED", "ERROR", "SUPERSEDED", "SUPERSEDED", "ERROR", "SUPERSEDED", "SUPERSEDED"];
const causes = {
  1: "commit 9e9e9e9 pushed to github.com/example/shop staging",
  4: "manual: redeploy by a team member",
  7: "app spec updated",
};
phases.forEach((phase, i) => {
  const h = 9 - i;
  const steps =
    phase === "ERROR"
      ? [
          {
            name: "build",
            status: "ERROR",
            started_at: t(h, 0),
            ended_at: t(h, 2),
            steps: [{ name: "web", component_name: "web", status: "ERROR", reason: { code: "BuildJobFailed", message: "npm run build exited with code 2" } }],
          },
          { name: "deploy", status: "PENDING" },
        ]
      : phase === "BUILDING"
        ? [{ name: "build", status: "RUNNING", started_at: t(9, 1) }, { name: "deploy", status: "PENDING" }]
        : [ok("build", t(h, 0), t(h, 3)), ok("deploy", t(h, 3), t(h, 5))];
  stagingDeps.push(
    dep(`f00000${String(i).padStart(2, "0")}-0000-4000-8000-0000000000c${i}`, phase, i === 0 ? t(9, 1) : t(h, 0), i === 0 ? t(9, 2) : t(h, 5), causes[i] ?? `commit ${String(i).repeat(7)} pushed to staging`, steps),
  );
});

export function apps(base) {
  return [
    {
      id: ids.api,
      live_url: `${base}/site/shop-api`,
      spec: { name: "shop-api", domains: [{ domain: "api.shop.test" }], services: [{ name: "web", health_check: { http_path: "/api/health" } }] },
      active_deployment: apiLive,
    },
    {
      id: ids.worker,
      spec: { name: "shop-worker", workers: [{ name: "queue-runner" }] },
      active_deployment: workerLive,
    },
    {
      id: ids.staging,
      live_url: `${base}/site/shop-api-staging`,
      spec: { name: "shop-api-staging", domains: [{ domain: "api-staging.shop.test" }], services: [{ name: "web", health_check: { http_path: "/api/health" } }] },
      active_deployment: stagingDeps[2],
      in_progress_deployment: stagingDeps[0],
    },
  ];
}

export function deployments(appId) {
  if (appId === ids.api) return [apiLive];
  if (appId === ids.worker) return [workerFailed, workerLive];
  if (appId === ids.staging) return stagingDeps;
  return null;
}

// --- logs ---
const line = (comp, iso, msg) => `${comp} ${iso.replace("Z", ".123456789Z")} ${msg}`;

function apiRun() {
  const out = [];
  let m = 30;
  for (let i = 0; i < 100; i += 1) {
    const s = i % 60;
    if (i % 8 === 3) {
      out.push(line("web", t(8, m, s), `\u001b[31m[Nest] 1  - 12/15/2026, 8:${m}:00 AM   ERROR\u001b[39m [ExceptionsHandler] QueryFailedError: relation "audit_${i}" does not exist`));
    } else if (i === 41 || i === 77) {
      out.push(line("web", t(8, m, s), `[Nest] 1  - 12/15/2026   ERROR [AuthController] read ECONNRESET on POST /api/auth/login from 203.0.113.${i} user jane.doe${i}@example.com`));
    } else {
      out.push(line("web", t(8, m, s), `[Nest] 1  - 12/15/2026   LOG [HTTP] GET /api/items/${i} 200 ${10 + i}ms`));
    }
    if (s === 59) m += 1;
  }
  return out.join("\n");
}

function apiRestarted() {
  return [
    line("web", t(6, 58, 1), "[Nest] 1   LOG [HTTP] GET /api/reports 200 812ms"),
    line("web", t(6, 58, 30), "[Nest] 1   WARN [Reports] report export took 9.1s"),
    line("web", t(6, 59, 2), "[Nest] 1   ERROR [Reports] export failed: QueryFailedError: canceling statement due to statement timeout"),
    line("web", t(6, 59, 40), "<--- Last few GCs --->"),
    line("web", t(6, 59, 41), "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory"),
  ].join("\n");
}

function workerDeploy() {
  return [
    line("queue-runner", t(7, 35, 50), "starting queue-runner v2.4.0"),
    line("queue-runner", t(7, 35, 52), "connecting to postgres://runner:s3cr3t-pass@db.internal:25060/queue"),
    line("queue-runner", t(7, 36, 1), "ERROR missing env QUEUE_URL, falling back to defaults"),
    line("queue-runner", t(7, 36, 2), "listening on :9090"),
    line("queue-runner", t(7, 40, 10), "ERROR failed health checks after 12 attempts"),
  ].join("\n");
}

function stagingBuild() {
  return [line("web", t(8, 0, 10), "> npm run build"), line("web", t(8, 1, 50), "src/main.ts(12,3): error TS2304: Cannot find name 'cfg'."), line("web", t(8, 1, 59), "npm ERR! code 2")].join("\n");
}

export function logFile(name) {
  return { "api-run": apiRun, "api-restarted": apiRestarted, "worker-deploy": workerDeploy, "staging-build": stagingBuild }[name]?.() ?? "";
}

/** Which log file serves (app, deploy, type). */
export function logFor(appId, depId, type) {
  if (appId === ids.api && type === "RUN") return "api-run";
  if (appId === ids.api && type === "RUN_RESTARTED") return "api-restarted";
  if (appId === ids.worker && depId === workerFailed.id && type === "DEPLOY") return "worker-deploy";
  if (appId === ids.staging && type === "BUILD") return "staging-build";
  return null;
}

export const IDS = ids;
export const WORKER_FAILED = workerFailed;
export const STAGING = stagingDeps;
