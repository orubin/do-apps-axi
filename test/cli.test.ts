import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error plain JS test helper
import { startFakeServer } from "./fake/server.mjs";

// Runs the built files like an agent would: `npm test` builds first.
const BIN = fileURLToPath(new URL("../dist/bin/do-apps-axi.js", import.meta.url));
const BUNDLE = fileURLToPath(new URL("../plugin/do-apps-axi.mjs", import.meta.url));

let server: { api: string; close: () => Promise<void> };
beforeAll(async () => {
  server = await startFakeServer();
});
afterAll(() => server.close());

function run(args: string[], env: Record<string, string | undefined> = {}, bin = BIN): Promise<{ out: string; err: string; code: number | null }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...args], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, DO_APPS_AXI_API_URL: server.api, DIGITALOCEAN_TOKEN: "test-token", ...env } as NodeJS.ProcessEnv,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => resolve({ out, err, code }));
  });
}

describe("home view", () => {
  it("lists every app with its deploy and health, then next steps", async () => {
    const r = await run([]);
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(r.out).toMatch(/^bin: /);
    expect(r.out).toContain('count: "3 apps: 1 failing, 1 deploying, 1 not healthy"');
    expect(r.out).toMatch(/apps\[3\]\{app,domain,deploy,health\}:/);
    expect(r.out).toContain('shop-worker,"-","ERROR 2026-12-15 07:40 UTC (live: older deploy from 2026-12-15 01:00 UTC)"');
    expect(r.out).toMatch(/shop-api-staging,api-staging\.shop\.test,"BUILDING 0\/2 since 09:01:00 UTC",503 in \d+ms/);
    expect(r.out).toContain("Run `do-apps-axi deploy shop-worker` to see why its newest deploy failed");
  });

  it("follows pagination", async () => {
    const r = await run([], { DIGITALOCEAN_TOKEN: "paged" });
    expect(r.out).toContain("count: \"3 apps:");
  });

  it("the bundled plugin file gives the same answer", async () => {
    const a = await run(["deploy", "shop-worker"]);
    const b = await run(["deploy", "shop-worker"], {}, BUNDLE);
    expect(b.code).toBe(0);
    expect(b.out).toBe(a.out);
  });
});

describe("deploy", () => {
  it("names the failing step, its component and reason, and the end of its log, redacted", async () => {
    const r = await run(["deploy", "shop-worker"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("phase: ERROR");
    expect(r.out).toContain("took: 7m 12s");
    expect(r.out).toContain("step: deploy");
    expect(r.out).toContain("component: queue-runner");
    expect(r.out).toContain("failed its health checks after 12 attempts: dial tcp <ip>:8080");
    expect(r.out).toContain("ERROR missing env QUEUE_URL");
    expect(r.out).toContain("runner:<hidden>@db.internal");
    expect(r.out).not.toContain("s3cr3t");
    expect(r.out).not.toContain("10.244.3.7");
  });

  it("takes a deploy id prefix and says when the build failed", async () => {
    const r = await run(["deploy", "shop-api-staging", "f0000001"]);
    expect(r.out).toContain("step: build");
    expect(r.out).toContain("component: web");
    expect(r.out).toContain("npm run build exited with code 2");
    expect(r.out).toContain("error TS2304: Cannot find name 'cfg'.");
  });

  it("shows a live deploy without a failure section", async () => {
    const r = await run(["deploy", "shop-api"]);
    expect(r.out).toContain("phase: ACTIVE (live)");
    expect(r.out).not.toContain("failed:");
    expect(r.out).toContain("Run `do-apps-axi errors shop-api` for errors in its run log");
  });

  it("an unknown deploy id is NOT_FOUND", async () => {
    const r = await run(["deploy", "shop-api", "deadbeef"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("code: NOT_FOUND");
  });
});

describe("deploys", () => {
  it("counts phases and points at the newest failure", async () => {
    const r = await run(["deploys", "shop-api-staging"]);
    expect(r.out).toContain('phases: "1 BUILDING, 3 ERROR, 1 ACTIVE, 5 SUPERSEDED"');
    expect(r.out).toMatch(/deploys\[10\]\{id,phase,when,cause\}:/);
    expect(r.out).toContain("Run `do-apps-axi deploy shop-api-staging f0000001` to see why f0000001 failed");
  });

  it("respects --limit and says how many exist", async () => {
    const r = await run(["deploys", "shop-api-staging", "--limit", "3"]);
    expect(r.out).toContain("count: 3 of 10 deploys of shop-api-staging");
    expect(r.out).toContain("--limit 10` for more (10 in all)");
  });
});

describe("errors", () => {
  it("groups the run log's errors by kind, with counts and times, and hides personal data", async () => {
    const r = await run(["errors", "shop-api"]);
    expect(r.out).toContain("15 error lines in 2 kinds, from 100 lines of the run log of shop-api");
    expect(r.out).toMatch(/errors\[2\]\{count,first,last,error\}:\n {2}13,"08:30:03","08:31:39",.*QueryFailedError/);
    expect(r.out).toContain("from <ip> user <email>");
    expect(r.out).not.toMatch(/example\.com|203\.0\.113/);
  });

  it("reads the log from before the last restart", async () => {
    const r = await run(["errors", "api.shop.test", "--type", "restarted"]);
    expect(r.out).toContain("pre-restart run log");
    expect(r.out).toContain("JavaScript heap out of memory");
  });

  it("says so plainly when there are no error lines", async () => {
    const r = await run(["errors", "shop-worker", "--type", "deploy", "--deployment", "e0000001"]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^errors: "0 error lines: the deploy log of shop-worker \(deploy e0000001\) is empty"/);
  });

  it("rejects a bad --type and an unknown component", async () => {
    const a = await run(["errors", "shop-api", "--type", "nope"]);
    expect(a.code).toBe(2);
    expect(a.out).toContain("code: VALIDATION_ERROR");
    const b = await run(["errors", "shop-api", "--component", "nope"]);
    expect(b.code).toBe(1);
    expect(b.out).toContain("Components: web");
  });
});

describe("logs", () => {
  it("filters with --grep and caps with --limit", async () => {
    const r = await run(["logs", "shop-api", "--grep", "econnreset"]);
    expect(r.out).toContain('2 of 2 lines containing \\"econnreset\\"');
    const l = await run(["logs", "shop-api", "--limit", "5"]);
    expect(l.out).toContain("5 of 100 lines");
    expect(l.out).toContain("--limit 100` for all 100 lines");
  });

  it("an empty match is explicit", async () => {
    const r = await run(["logs", "shop-api", "--grep", "no-such-text"]);
    expect(r.out).toContain('0 lines contain \\"no-such-text\\" in the run log of shop-api');
  });
});

describe("help lines keep the flags of the call", () => {
  it("errors and logs repeat --type, --deployment and --component", async () => {
    const e = await run(["errors", "api.shop.test", "--type", "restarted", "--limit", "1"]);
    expect(e.out).toContain("errors shop-api --type restarted --limit 2");
    const l = await run(["logs", "shop-worker", "--type", "deploy", "--deployment", "e0000002", "--limit", "2"]);
    expect(l.out).toContain("logs shop-worker --type deploy --deployment e0000002 --limit 5");
  });

  it("--grep matches redacted text, so it cannot confirm a hidden email", async () => {
    const r = await run(["logs", "shop-api", "--grep", "jane.doe41@example.com"]);
    expect(r.out).toContain("0 lines contain");
    expect((await run(["logs", "shop-api", "--grep", "<email>"])).out).toContain("2 of 2 lines");
  });

  it("a failed build does not suggest the pre-restart log; a full unknown id says what to do", async () => {
    const b = await run(["deploy", "shop-api-staging", "f0000001"]);
    expect(b.out).not.toContain("--type restarted");
    expect(b.out).toContain("Run `do-apps-axi deploys shop-api-staging` to find the last deploy that worked");
    const n = await run(["deploy", "shop-api", "00000000-0000-4000-8000-000000000000"]);
    expect(n.code).toBe(1);
    expect(n.out).toContain("do-apps-axi deploys <app>");
  });

  it("refuses to send the token over plain http to another host", async () => {
    const r = await run([], { DO_APPS_AXI_API_URL: "http://example.com/v2" });
    expect(r.code).toBe(2);
    expect(r.out).toContain("must be https");
  });
});

describe("health", () => {
  it("checks each app's health path", async () => {
    const r = await run(["health"]);
    expect(r.out).toContain("count: 1 of 3 answer with 2xx");
    expect(r.out).toMatch(/shop-api,"http:\/\/127\.0\.0\.1:\d+\/site\/shop-api\/api\/health",200 in \d+ms/);
    expect(r.out).toContain("shop-worker,(no public URL)");
  });
});

describe("errors and help", () => {
  it("no token: the home view says how to set one (exit 0); commands fail with AUTH_ERROR (exit 1)", async () => {
    const none = { DIGITALOCEAN_TOKEN: undefined, DIGITALOCEAN_ACCESS_TOKEN: undefined };
    const h = await run([], none);
    expect(h.code).toBe(0);
    expect(h.out).toContain("apps: \"not read: no DigitalOcean token");
    const r = await run(["errors", "api"], none);
    expect(r.code).toBe(1);
    expect(r.out).toContain("code: AUTH_ERROR");
  });

  it("a refused token, a rate limit and a server error are structured", async () => {
    const a = await run([], { DIGITALOCEAN_TOKEN: "bad" });
    expect(a.out).toContain("code: AUTH_ERROR");
    expect(a.out).not.toContain("bad");
    const b = await run([], { DIGITALOCEAN_TOKEN: "slow-down" });
    expect(b.out).toContain("retry in 17s");
    expect(b.out).toContain("code: UPSTREAM_ERROR");
    const c = await run([], { DIGITALOCEAN_TOKEN: "boom" });
    expect(c.out).toContain("DigitalOcean API error 500");
  });

  it("an unreachable API is UPSTREAM_ERROR", async () => {
    const r = await run([], { DO_APPS_AXI_API_URL: "http://127.0.0.1:9/v2" });
    expect(r.code).toBe(1);
    expect(r.out).toContain("code: UPSTREAM_ERROR");
  });

  it("an unknown flag, a missing app and too many args fail with usage", async () => {
    for (const args of [["deploy", "shop-api", "--nope"], ["errors"], ["health", "a", "b"]]) {
      const r = await run(args);
      expect(r.code).toBe(2);
      expect(r.out).toContain("code: VALIDATION_ERROR");
    }
  });

  it("an unknown app is NOT_FOUND and lists the apps", async () => {
    const r = await run(["errors", "nope"]);
    expect(r.out).toContain("Apps: shop-api, shop-worker, shop-api-staging");
  });

  it("--help and per-command help, --version", async () => {
    expect((await run(["--help"])).out).toContain("commands[6]{command,description}:");
    expect((await run(["errors", "--help"])).out).toContain("--type <t>");
    expect((await run(["--version"])).out.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe("0.1.1 review fixes", () => {
  it("update never installs from npm, and the skill never says npx", async () => {
    const r = await run(["update"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("is not published to npm, so it does not update itself");
    expect(r.out).toContain("git pull && npm install && npm run build");
    const skill = readFileSync(fileURLToPath(new URL("../skills/do-apps-axi/SKILL.md", import.meta.url)), "utf8");
    expect(skill).not.toMatch(/npx -y do-apps-axi/);
  });
});
