# do-apps-axi spec

Read DigitalOcean App Platform apps as an agent: is the deploy live, why did it fail, what is the app logging, is it healthy. Read-only.

## Input

- Token: `DIGITALOCEAN_TOKEN`, else `DIGITALOCEAN_ACCESS_TOKEN` (doctl's name). A read-only token is enough (`app:read`). Never printed.
- API base: `DO_APPS_AXI_API_URL` (default `https://api.digitalocean.com/v2`). Tests and the benchmark point it at a fake server.
- `<app>` is an app name, one of its domains, or an id (or the first 8 characters of one).

## Commands

| Command | Answers |
| --- | --- |
| (none) | Which apps exist, their live deploy, a deploy in progress, and whether each answers its health check. |
| `deploys <app>` | The recent deploys: phase, cause, when. Counts by phase. `--limit` (default 10). |
| `deploy <app> [<id>]` | One deploy (default: the newest): phase, cause, commit, time taken, steps, the failing step and its reason, and the last lines of the failing step's log. `--full`. |
| `errors <app>` | Error lines in a log, grouped by kind with count, first and last time. `--type run|restarted|deploy|build` (default run), `--component`, `--deployment`. |
| `logs <app>` | The log lines themselves, newest last, redacted. `--type`, `--component`, `--grep`, `--limit` (default 40), `--full`. |
| `health [app]` | GET of each app's domain and health-check path: status code and time. |

Lists cap at 20 rows by default (deploys at 10, log lines at 40) and say how many exist.

## Output (TOON)

Home:
```
bin: ~/.local/bin/do-apps-axi
description: Read DigitalOcean App Platform apps: deploys, why they failed, errors in the logs, health
count: 3 apps
apps[3]{app,domain,deploy,health}:
  shop-api,api.example.com,"ACTIVE, deployed 2026-12-15 08:10 UTC",200 in 140ms
  shop-api-staging,api-staging.example.com,"BUILDING 2/5 (since 09:01 UTC)",unreachable
  shop-worker,-,"ERROR, 2026-12-15 07:40 UTC",-
help[2]:
  Run `do-apps-axi deploy shop-worker` to see why its last deploy failed
  Run `do-apps-axi errors shop-api` for errors in its run log
```

`deploy`:
```
deploy:
  app: shop-worker
  id: 4f07418f-...
  phase: ERROR
  cause: commit 1a2b3c4 pushed to main
  started: 2026-12-15 07:33 UTC
  took: 7m 12s
  steps: 3/5 done, 1 failed
steps[4]{step,status,took}:
  build,SUCCESS,2m 40s
  deploy,ERROR,4m 30s
failed:
  step: deploy
  component: worker
  reason: "health checks failed after 12 attempts: connection refused"
log_tail: |
  (last 15 lines of the deploy log, redacted)
  ... (truncated, 4210 chars total)
help[2]:
  Run `do-apps-axi logs shop-worker --type deploy --deployment 4f07418f --full`
  Run `do-apps-axi errors shop-worker --type restarted` for logs from before the last restart
```

`errors` empty state: `errors: 0 error lines in the run log of shop-api (112 lines read)`.

## Errors

| Case | code | exit |
| --- | --- | --- |
| No token | AUTH_ERROR, help: `export DIGITALOCEAN_TOKEN=<read-only token>` | 1 |
| 401 or 403 from the API | AUTH_ERROR, the token is wrong or lacks `app:read` | 1 |
| App not found | NOT_FOUND, lists the app names that exist | 1 |
| 429 | UPSTREAM_ERROR with the retry-after seconds | 1 |
| 5xx, network, timeout | UPSTREAM_ERROR | 1 |
| Unknown flag, bad value, too many args | VALIDATION_ERROR with usage and valid flags | 2 |

## Redaction

Log lines and step reasons go through `redact.ts`: emails, IPv4 and IPv6, JWTs, bearer tokens, `key=value` pairs whose key looks secret (password, secret, token, key, authorization), credentials in URLs, long hex or base64 strings (32+). The app spec's env values are never read into output: only names.

## No session hook

The home view calls the DigitalOcean API, which is rate limited (5,000 calls per hour per token), so it does not run at every session start. The skill is the way in.

## Benchmark questions

Run against a fake DigitalOcean API with synthetic apps (`test/fake`), so ground truth is known and nothing real is touched. Both conditions get the API base URL and token in env and the same tools (Bash, Read).

1. "The last deploy of the worker app failed. Which step failed, in which component, and why?" Answer: step, component, reason, from the fixture.
2. "Which apps are live right now and which are not?" Answer: the phase of each app's active deploy and any in-progress or failed newest deploy.
3. "What errors did the api app log, and which one happened most?" Answer: the most frequent error kind and its count, computed from the fixture log.

Held out (written now, not used to tune):

4. "The api app restarted. What did it log just before the restart?" Answer: the last error line of the RUN_RESTARTED log.
5. "How many deploys of the staging app failed in its last 10, and what caused the newest failure?" Answer: count of ERROR phases among the last 10 and the cause of the newest ERROR.

Ground truth: `bench/truth.mjs` reads the fixture and computes each answer, separate from the tool's code.
