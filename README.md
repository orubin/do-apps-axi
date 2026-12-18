<h1 align="center">do-apps-axi</h1>

<h3 align="center">Ask why the deploy failed, get the failing step and the end of its log</h3>

<p align="center">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" />
  <img alt="AXI validate: 12/12" src="https://img.shields.io/badge/axi--axi%20validate-12%2F12-brightgreen?style=flat-square" />
  <img alt="Node 20+" src="https://img.shields.io/badge/node-%3E%3D20-339933?style=flat-square" />
</p>

DigitalOcean App Platform for coding agents, designed with [AXI](https://axi.md) (Agent eXperience Interface). Read-only.

When an App Platform deploy fails or an app starts throwing errors, an agent today pulls a deployment object (thousands of characters of spec and progress), digs the failing step out of nested `progress.steps`, asks for a log URL, fetches it, and pipes it through `tail` and `grep`, often several times. The app's log goes into the transcript as is, with the emails, IPs and connection strings it holds.

`do-apps-axi` answers those questions in a few lines of [TOON](https://toonformat.dev):

- **Which app needs attention.** With no arguments: every app, its newest deploy (live, failing, in progress) and whether its health path answers.
- **Why a deploy failed.** The failing step, its component, the reason App Platform gave, and the last 15 lines of the build or deploy log.
- **What an app is logging.** Error lines grouped by kind (ids and numbers normalized) with counts and first and last time, from the run log or from the container before its last restart.
- **Less personal data in the transcript.** Emails, IPs, phone numbers, JWTs, bearer tokens, secret `key=value` pairs and passwords in URLs are replaced before printing. Pattern matching is never complete: treat it as a filter, not a guarantee.

Outputs end with the next command to run, with the app name and flags already filled in.

<p align="center"><img src="docs/architecture.svg" alt="The DigitalOcean API goes into do-apps-axi, which returns a few lines of TOON to the agent" width="860"></p>

## Benchmark

The same headless Claude Code agent (`claude -p`, `claude-sonnet-5-5`) answered 5 questions about the same DigitalOcean account, 3 times each, once with only its built-in tools (it used `curl` against the API, with Python and `tail` to filter) and once with this plugin loaded. Nothing else differed: same prompt, same tools (`Bash Read Grep Glob`), no user settings, no MCP servers. The account is a fake App Platform API (`test/fake/server.mjs`) with three made-up apps, so the right answers are known: `bench/truth.mjs` computes them from the fixture without using the tool, and each `ANSWER:` line is graded by pattern.

<p align="center"><img src="docs/benchmark.svg" alt="Average cost per question, baseline against do-apps-axi" width="860"></p>

| | baseline (curl + API) | do-apps-axi |
| --- | --- | --- |
| Correct (strict grader) | 13/15 | 15/15 |
| Correct on the 3 tuning questions | 9/9 | 9/9 |
| Correct on the 2 held-out questions (strict) | 4/6 | 6/6 |
| Average cost per question | $0.057 | **$0.045** (21% less) |
| Average time | 12.8 s | **9.2 s** (28% less) |
| Tool calls | 3.9 | **2.1** |
| Characters of tool output read | 2,686 | **1,389** (48% less) |
| Runs where a (fake) email, IP or password reached the agent | 7 of 15 | **0 of 15** |

Measured on 2026-12-16, after the review fixes and the session-start hook (`bench/runs/2026-12-16`; raw run files stay local).

Questions (q4 and q5 were written with the spec, before the tool, and not used to tune it):

1. Why did the newest deploy of the worker fail: step, component, reason.
2. Which app's newest deploy failed, and which app is deploying now.
3. Which error the API app logs most, and how many times.
4. (held out) The last error before the API app restarted.
5. (held out) How many of the staging app's last 10 deploys failed, and what caused the newest failure.

### What the numbers say

- **Cheaper and faster on 4 of 5 questions.** The largest gap is q3 (grouping errors): the baseline wrote Python to group log lines ($0.077, 19.5 s); the tool did it in one call ($0.042, 9.8 s).
- **q4 is a real win**: 3/3 against 1/3. The baseline answered with the last `ERROR` line before the restart and missed the `FATAL` heap-out-of-memory line after it. The tool lists both kinds, with times.
- **q5 was a loss, then in-sample.** In this run the agent with the tool still curled the API for the last 10 deploys ($0.062 against $0.054), because the session-start line did not name the `deploys` command. After adding it, a rerun of q5 (3 runs, `bench/runs/2026-12-16-q5hook`) cost $0.043 in 8.8 s with 2 tool calls. q5 is in-sample since that change.
- **q5's grader is strict.** "What caused the newest failed deploy" has two fair readings: the trigger (`commit 9e9e9e9`) or the failure (`npm run build` exited with code 2, a TypeScript error). The grader accepts only the commit. The rerun's 3 answers all gave the build error, so they score 0/3 strict; accepting either reading, they are 3/3. The table above counts the main run, where the answers named both.
- **Personal data.** In 7 of the baseline's 15 runs, a raw log or API response with the fixture's made-up emails, IPs or database password reached the agent. With the tool: none.
- **The hook changed little here.** The first version (2026-12-15) loaded the skill in every run and cost $0.0449 per question; with the hook it is $0.0447. Times are not comparable across the two days: the baseline also went from 22.2 s to 12.8 s.

### Limits of this benchmark

- The fake API's responses are small. A real deployment object is several thousand characters (an average of 4.9K in the sessions this tool was built from), so the baseline here reads less than it would on a real account. The real gap is likely larger; it is not measured.
- Every `claude -p` run carries about 55K tokens of Claude Code's own context, which is the same in both conditions. The cost difference comes from the rest.
- Cost is `total_cost_usd` from `claude -p`. Tokens were not measured separately.
- 3 runs per question is a small sample. Times vary by several seconds from run to run.

Run it yourself: `node bench/run.mjs --out bench/runs/<date> --reps 3`, then `node bench/chart.mjs --baseline <dir> --axi <dir> --label "baseline (curl + API)"`.

## Install

As a Claude Code plugin (bundled, no npm install):

```bash
git clone https://github.com/orubin/do-apps-axi
claude --plugin-dir ./do-apps-axi
```

Or as a CLI (Node 20+), from a clone: `npm install && npm run build && npm link`. It is not on npm, so do not run it with `npx`: that would run whatever package later takes the name. `do-apps-axi update` prints how to update a clone.

It needs `DIGITALOCEAN_TOKEN` (or doctl's `DIGITALOCEAN_ACCESS_TOKEN`): a token with the `app:read` scope is enough. The token is sent only to the API base URL (the DigitalOcean API unless `DO_APPS_AXI_API_URL` is set, and then only over https, or http to localhost for tests), never printed. Signed log URLs and health checks are fetched without it. `--grep` matches the redacted text, so it cannot be used to confirm a hidden value.

The session-start hook only echoes one line naming the commands, so the agent can call the CLI without loading the skill first. It makes no API call: the DigitalOcean API is rate limited (5,000 calls per hour per token), so the home view runs only when the agent asks.

## Commands

| Command | What it answers |
| --- | --- |
| `do-apps-axi` | Every app: newest deploy (live, failing, in progress), health check |
| `do-apps-axi deploys <app> [--limit 10]` | Recent deploys: phase, when, cause; counts by phase |
| `do-apps-axi deploy <app> [<id>] [--full]` | One deploy: steps, the failing step, component and reason, the end of its log |
| `do-apps-axi errors <app> [--type run\|restarted\|deploy\|build]` | Error lines grouped by kind, with counts and first and last time |
| `do-apps-axi logs <app> [--grep <text>] [--limit 40]` | The log lines, redacted, newest last |
| `do-apps-axi health [<app>]` | GET of each app's health-check path: status and time |

`<app>` is an app name, one of its domains, or its id. Exit codes: 0 when the command ran, 1 when it could not (`AUTH_ERROR`, `NOT_FOUND`, `UPSTREAM_ERROR`), 2 for a usage error (`VALIDATION_ERROR`).

## Example

```
$ do-apps-axi deploy shop-worker
deploy:
  app: shop-worker
  id: e0000002-0000-4000-8000-0000000000b2
  phase: ERROR
  cause: commit 7c7c7c7 pushed to main
  commit: 7c7c7c7
  started: "2026-12-15 07:33 UTC"
  took: 7m 12s
  steps: "1/2 done, 1 failed"
steps[2]{step,status,took}:
  build,SUCCESS,2m 40s
  deploy,ERROR,4m 32s
failed:
  step: deploy
  component: queue-runner
  reason: "Your component failed its health checks after 12 attempts: dial tcp <ip>:8080: connect: connection refused"
log_tail: "07:35:50 starting queue-runner v2.4.0\n07:35:52 connecting to postgres://runner:<hidden>@db.internal:25060/queue\n07:36:01 ERROR missing env QUEUE_URL, falling back to defaults\n07:36:02 listening on :9090\n07:40:10 ERROR failed health checks after 12 attempts"
help[1]: Run `do-apps-axi errors shop-worker --type restarted` for logs from before the last restart
```

```
$ do-apps-axi errors shop-api
count: "15 error lines in 2 kinds, from 100 lines of the run log of shop-api (deploy d0000001), 2026-12-15 08:30 UTC to 08:31:39 UTC"
errors[2]{count,first,last,error}:
  13,"08:30:03","08:31:39","ERROR [ExceptionsHandler] QueryFailedError: relation \"audit_3\" does not exist"
  2,"08:30:41","08:31:17","ERROR [AuthController] read ECONNRESET on POST /api/auth/login from <ip> user <email>"
help[2]: ...
```

(Synthetic data from the test fixture.)

## Limits

- **Read-only.** No redeploy, rollback or setting changes.
- **Only the newest part of a run log.** App Platform serves the tail of a running app's log (about the last 100 lines for a busy app), so `errors` sees minutes, not hours. For older logs, forward them to a log service.
- **Grouping is by text.** Two different errors with the same message shape group together, and one error whose message embeds changing words may split into several kinds.
- **Health checks** use the app's first public URL plus the first component health path in its spec, with an 8 second timeout. Apps without a public URL show `-`.
- **Redaction is by pattern** and is never complete. It covers emails, IPv4 and IPv6, international and local phone numbers, JWTs, bearer and basic auth, secret-looking `key=value` pairs (quoted or not), passwords in URLs, AWS, Stripe and GitHub key formats, and long hex or base64 strings. A log line over 4,000 characters is cut at a space before it is redacted, and the rest is never printed; that keeps redaction fast (a 50,000-character line takes about 1 ms). With no space near the cut, the cut word is dropped, and a quoted secret that the cut leaves open is hidden to the end of the kept text; a test slides each kind of secret across the cut.

## Development

```bash
npm install
npm run check    # build, SKILL.md and plugin bundle up to date, all tests
node test/fake/server.mjs 8099   # a fake API to try commands against
DO_APPS_AXI_API_URL=http://127.0.0.1:8099/v2 DIGITALOCEAN_TOKEN=x node plugin/do-apps-axi.mjs
```

AXI validator (`npx -y axi-axi@0.1.0 validate "node dist/bin/do-apps-axi.js" --dir .`, 2026-12-16): 12 pass, 0 fail, 0 warn, 4 advisory.

## License

MIT
