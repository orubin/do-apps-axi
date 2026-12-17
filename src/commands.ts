// The commands. Each returns a plain object; runAxiCli turns it into TOON.
import { AxiError } from "axi-sdk-js";
import { type App, type Deployment, type Step, DoApi, appName, commitOf, components, findApp, readToken } from "./api.js";
import { bool, num, parseArgs, str } from "./args.js";
import { cleanMessage, groupErrors, parseLog } from "./logs.js";
import { redact } from "./redact.js";
import { between, clock, formatDuration, formatTime, plural, short, truncate, truncateStart } from "./util.js";

export const BIN = "do-apps-axi";
const LIST_LIMIT = 20;
const DONE = new Set(["ACTIVE", "SUPERSEDED", "ERROR", "CANCELED"]);

let apiFactory: () => DoApi = () => new DoApi(readToken());
/** Tests swap the client. */
export function setApiFactory(f: () => DoApi): void {
  apiFactory = f;
}

const LOG_TYPES: Record<string, string> = { run: "RUN", restarted: "RUN_RESTARTED", deploy: "DEPLOY", build: "BUILD" };

function logType(v: string | undefined): string {
  const t = LOG_TYPES[(v ?? "run").toLowerCase()];
  if (!t) throw new AxiError(`--type must be run, restarted, deploy or build, got "${v}"`, "VALIDATION_ERROR");
  return t;
}

function progressText(d: Deployment): string {
  const p = d.progress;
  if (!p?.total_steps) return "";
  return ` ${p.success_steps ?? 0}/${p.total_steps}`;
}

/** The newest deploy's state in a few words. */
function deployState(app: App, newest: Deployment | undefined): string {
  const live = app.active_deployment;
  const running = app.in_progress_deployment ?? app.pending_deployment;
  if (running) return `${running.phase}${progressText(running)} since ${clock(running.created_at)} UTC`;
  if (newest && live && newest.id !== live.id && newest.phase === "ERROR") {
    return `ERROR ${formatTime(newest.updated_at ?? newest.created_at)} (live: older deploy from ${formatTime(live.created_at)})`;
  }
  if (newest && !live) return `${newest.phase} ${formatTime(newest.updated_at ?? newest.created_at)} (nothing live)`;
  if (live) return `ACTIVE since ${formatTime(live.updated_at ?? live.created_at)}`;
  return "never deployed";
}

function healthPath(app: App): string {
  for (const c of components(app)) if (c.health_check?.http_path) return c.health_check.http_path;
  return "/";
}

interface Health {
  url: string;
  status: string;
}

async function checkHealth(app: App): Promise<Health | undefined> {
  if (!app.live_url) return undefined;
  const url = app.live_url.replace(/\/$/, "") + healthPath(app);
  const started = Date.now();
  try {
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8000) });
    return { url, status: `${res.status} in ${formatDuration(Date.now() - started)}` };
  } catch (e) {
    return { url, status: e instanceof Error && e.name === "TimeoutError" ? "no answer in 8s" : "unreachable" };
  }
}

// ---------- home ----------

export async function home(): Promise<Record<string, unknown>> {
  // no token yet is a state of the home view, not an error (the other commands still fail with AUTH_ERROR)
  if (!process.env.DIGITALOCEAN_TOKEN && !process.env.DIGITALOCEAN_ACCESS_TOKEN) {
    return {
      apps: "not read: no DigitalOcean token in DIGITALOCEAN_TOKEN or DIGITALOCEAN_ACCESS_TOKEN",
      help: ["export DIGITALOCEAN_TOKEN=<read-only token> (create one at cloud.digitalocean.com/account/api/tokens, scope app:read), then run `do-apps-axi` again"],
    };
  }
  const api = apiFactory();
  const apps = await api.apps();
  if (apps.length === 0) {
    return { apps: "0 apps: this token sees no App Platform apps", help: ["Check that DIGITALOCEAN_TOKEN belongs to the team that owns the apps"] };
  }
  const shown = apps.slice(0, LIST_LIMIT);
  const [newest, health] = await Promise.all([
    Promise.all(shown.map((a) => api.deployments(a.id, 1).then((r) => r.deployments[0]).catch(() => undefined))),
    Promise.all(shown.map((a) => checkHealth(a))),
  ]);
  const rows = shown.map((a, i) => ({
    app: appName(a),
    domain: a.spec?.domains?.[0]?.domain ?? (a.live_url ? new URL(a.live_url).host : "-"),
    deploy: deployState(a, newest[i]),
    health: health[i]?.status ?? "-",
  }));
  const failing = rows.filter((r) => r.deploy.startsWith("ERROR")).map((r) => r.app);
  const running = rows.filter((r) => / since \d\d:/.test(r.deploy) && !r.deploy.startsWith("ACTIVE")).map((r) => r.app);
  const unhealthy = rows.filter((r) => r.health !== "-" && !/^2\d\d /.test(r.health)).map((r) => r.app);
  const help: string[] = [];
  for (const a of failing.slice(0, 2)) help.push(`Run \`${BIN} deploy ${a}\` to see why its newest deploy failed`);
  for (const a of running.slice(0, 1)) help.push(`Run \`${BIN} deploy ${a}\` for the deploy in progress`);
  for (const a of unhealthy.slice(0, 1)) help.push(`Run \`${BIN} errors ${a}\` for errors in its run log`);
  if (apps.length > LIST_LIMIT) help.push(`Run \`${BIN} health --limit ${Math.min(apps.length, 100)}\` to see all ${apps.length} apps, or \`${BIN} deploys <app>\` for one`);
  if (help.length === 0) help.push(`Run \`${BIN} errors ${rows[0].app}\` for errors in its run log`, `Run \`${BIN} deploys ${rows[0].app}\` for its recent deploys`);
  return {
    count: `${plural(apps.length, "app")}${apps.length > LIST_LIMIT ? `, showing ${LIST_LIMIT}` : ""}: ${failing.length} failing, ${running.length} deploying, ${unhealthy.length} not healthy`,
    apps: rows,
    help,
  };
}

// ---------- deploys ----------

export async function deploys(args: string[]): Promise<Record<string, unknown>> {
  const p = parseArgs(args, { name: "deploys", flags: { limit: "number" }, maxPositionals: 1, usage: `${BIN} deploys <app> [--limit 10]` });
  const key = needApp(p.positionals, "deploys");
  const api = apiFactory();
  const app = findApp(await api.apps(), key);
  const limit = num(p, "limit", 10);
  const { deployments, total } = await api.deployments(app.id, limit);
  const name = appName(app);
  if (deployments.length === 0) return { deploys: `0 deploys for ${name}`, help: [`Run \`${BIN}\` to list apps`] };
  const byPhase: Record<string, number> = {};
  for (const d of deployments) byPhase[d.phase] = (byPhase[d.phase] ?? 0) + 1;
  const rows = deployments.slice(0, limit).map((d) => ({
    id: short(d.id),
    phase: d.phase + (DONE.has(d.phase) ? "" : progressText(d)),
    when: formatTime(d.created_at),
    cause: truncate(redact(d.cause ?? "-"), 80).text,
  }));
  const failed = deployments.find((d) => d.phase === "ERROR");
  const help = [failed ? `Run \`${BIN} deploy ${name} ${short(failed.id)}\` to see why ${short(failed.id)} failed` : `Run \`${BIN} deploy ${name}\` for the newest deploy`];
  if (total > rows.length) help.push(`Run \`${BIN} deploys ${name} --limit ${Math.min(total, 100)}\` for more (${total} in all)`);
  return {
    count: `${rows.length} of ${total} deploys of ${name}`,
    phases: Object.entries(byPhase).map(([k, v]) => `${v} ${k}`).join(", "),
    deploys: rows,
    help,
  };
}

// ---------- deploy ----------

function findFailed(steps: Step[] = []): { top?: Step; leaf?: Step } {
  const top = steps.find((s) => s.status === "ERROR");
  let leaf: Step | undefined;
  const walk = (list: Step[] = []) => {
    for (const s of list) {
      if (s.status === "ERROR" && (s.reason?.message || s.component_name)) leaf = s;
      walk(s.steps);
    }
  };
  walk(top?.steps);
  return { top, leaf: leaf ?? top };
}

function componentOf(s: Step | undefined): string | undefined {
  if (!s) return undefined;
  if (s.component_name) return s.component_name;
  for (const c of s.steps ?? []) {
    const n = componentOf(c);
    if (n) return n;
  }
  return undefined;
}

export async function deploy(args: string[]): Promise<Record<string, unknown>> {
  const p = parseArgs(args, { name: "deploy", flags: { full: "boolean", lines: "number" }, maxPositionals: 2, usage: `${BIN} deploy <app> [<deploy id>] [--full] [--lines 15]` });
  const key = needApp(p.positionals, "deploy");
  const api = apiFactory();
  const app = findApp(await api.apps(), key);
  const name = appName(app);
  let d: Deployment | undefined;
  const want = p.positionals[1];
  if (want) {
    if (/^[0-9a-f-]{36}$/i.test(want)) d = await api.deployment(app.id, want);
    else {
      const { deployments } = await api.deployments(app.id, 50);
      d = deployments.find((x) => x.id.startsWith(want.toLowerCase()));
      if (!d) throw new AxiError(`no deploy ${want} among the last 50 of ${name}`, "NOT_FOUND", [`Run \`${BIN} deploys ${name}\` for deploy ids`]);
    }
  } else {
    d = (await api.deployments(app.id, 1)).deployments[0];
    if (!d) return { deploy: `0 deploys for ${name}`, help: [`Run \`${BIN}\` to list apps`] };
  }
  const steps = d.progress?.steps ?? [];
  const { top, leaf } = findFailed(steps);
  const full = bool(p, "full");
  let cut = !full && (d.cause ?? "").length > 160;
  const isLive = app.active_deployment?.id === d.id;
  const out: Record<string, unknown> = {
    deploy: {
      app: name,
      id: d.id,
      phase: d.phase + (DONE.has(d.phase) ? "" : progressText(d)) + (isLive ? " (live)" : ""),
      cause: full ? redact(d.cause ?? "-") : truncate(redact(d.cause ?? "-"), 160).text,
      commit: commitOf(d) ?? "-",
      started: formatTime(d.created_at),
      took: DONE.has(d.phase) ? formatDuration(between(d.created_at, d.updated_at)) : `${formatDuration(Date.now() - Date.parse(d.created_at ?? ""))} so far`,
      steps: `${d.progress?.success_steps ?? 0}/${d.progress?.total_steps ?? steps.length} done${d.progress?.error_steps ? `, ${d.progress.error_steps} failed` : ""}`,
    },
  };
  if (steps.length) {
    out.steps = steps.map((s) => ({ step: s.name, status: s.status, took: s.started_at && s.ended_at ? formatDuration(between(s.started_at, s.ended_at)) : "-" }));
  }
  const help: string[] = [];
  if (top) {
    const component = componentOf(leaf) ?? componentOf(top);
    const reason = leaf?.reason?.message ?? top.reason?.message ?? leaf?.message_base ?? "no reason given";
    out.failed = { step: top.name, component: component ?? "-", reason: full ? redact(reason) : truncate(redact(reason), 400).text };
    cut ||= !full && reason.length > 400;
    const type = /build/i.test(top.name) ? "BUILD" : "DEPLOY";
    try {
      const lines = parseLog(await api.log(app.id, d.id, type, component));
      const n = num(p, "lines", 15);
      const tail = lines.slice(-n).map((l) => `${l.time ? clock(l.time) + " " : ""}${cleanMessage(l.message)}`);
      const text = tail.join("\n");
      const t = full ? { text, truncated: false } : truncateStart(text, 1500);
      cut ||= t.truncated;
      out.log_tail = tail.length ? t.text : `(the ${type.toLowerCase()} log is empty)`;
      if (lines.length > n) help.push(`Run \`${BIN} logs ${name} --type ${type.toLowerCase()} --deployment ${short(d.id)}${component ? ` --component ${component}` : ""} --limit 200\` for more of the log (${lines.length} lines)`);
    } catch (e) {
      out.log_tail = `(could not read the ${type.toLowerCase()} log: ${e instanceof Error ? e.message : "error"})`;
    }
    // a failed build never started a container, so there is no pre-restart log to read
    if (type === "DEPLOY") help.push(`Run \`${BIN} errors ${name} --type restarted\` for logs from before the last restart`);
    // always a next step, even when the whole log fit above
    help.push(`Run \`${BIN} deploys ${name}\` to find the last deploy that worked and what changed since`);
  } else if (d.phase === "ACTIVE") {
    help.push(`Run \`${BIN} errors ${name}\` for errors in its run log`, `Run \`${BIN} health ${name}\` to check it answers`);
  } else if (!DONE.has(d.phase)) {
    help.push(`Run \`${BIN} deploy ${name}\` again in a minute to follow it`);
  } else {
    help.push(`Run \`${BIN} deploys ${name}\` for its other deploys`);
  }
  if (cut) help.push(`Run \`${BIN} deploy ${name} ${short(d.id)} --full\` for the text that was cut`);
  if (help.length) out.help = help;
  return out;
}

// ---------- errors / logs ----------

async function readLines(args: string[], name: string, extra: Record<string, "string" | "number" | "boolean">, usage: string) {
  const p = parseArgs(args, { name, flags: { type: "string", component: "string", deployment: "string", ...extra }, maxPositionals: 1, usage });
  const key = needApp(p.positionals, name);
  const type = logType(str(p, "type"));
  const api = apiFactory();
  const app = findApp(await api.apps(), key);
  const appN = appName(app);
  let depId = app.active_deployment?.id;
  const want = str(p, "deployment");
  if (want) {
    const { deployments } = await api.deployments(app.id, 50);
    depId = deployments.find((x) => x.id.startsWith(want.toLowerCase()))?.id;
    if (!depId) throw new AxiError(`no deploy ${want} among the last 50 of ${appN}`, "NOT_FOUND", [`Run \`${BIN} deploys ${appN}\` for deploy ids`]);
  } else if (!depId || type === "BUILD" || type === "DEPLOY") {
    depId = (await api.deployments(app.id, 1)).deployments[0]?.id ?? depId;
  }
  if (!depId) return { p, app, appN, type, depId: undefined, lines: [] as ReturnType<typeof parseLog> };
  const component = str(p, "component");
  if (component && !components(app).some((c) => c.name === component)) {
    throw new AxiError(`${appN} has no component "${component}"`, "NOT_FOUND", [`Components: ${components(app).map((c) => c.name).join(", ") || "(none)"}`]);
  }
  const lines = parseLog(await api.log(app.id, depId, type, component));
  return { p, app, appN, type, depId, lines };
}

function describeLog(type: string, appN: string, depId: string | undefined): string {
  const t = { RUN: "run", RUN_RESTARTED: "pre-restart run", DEPLOY: "deploy", BUILD: "build" }[type] ?? type;
  return `the ${t} log of ${appN}${depId ? ` (deploy ${short(depId)})` : ""}`;
}

function span(lines: { time?: string }[]): string {
  const times = lines.map((l) => l.time).filter(Boolean) as string[];
  if (!times.length) return "";
  return `, ${formatTime(times[0])} to ${clock(times[times.length - 1])} UTC`;
}

export async function errors(args: string[]): Promise<Record<string, unknown>> {
  const { p, appN, type, depId, lines } = await readLines(args, "errors", { limit: "number", full: "boolean" }, `${BIN} errors <app> [--type run|restarted|deploy|build] [--component <name>] [--deployment <id>]`);
  const where = describeLog(type, appN, depId);
  const same = logFlags(p, type);
  if (!lines.length) {
    return {
      errors: `0 error lines: ${where} is empty`,
      help: type === "RUN_RESTARTED" ? [`Run \`${BIN} errors ${appN}\` for the current run log`] : [`Run \`${BIN} errors ${appN} --type restarted\` for logs from before the last restart`],
    };
  }
  const { groups, errorLines } = groupErrors(lines);
  if (!groups.length) {
    return {
      errors: `0 error lines in ${where} (${plural(lines.length, "line")} read${span(lines)})`,
      help: [`Run \`${BIN} logs ${appN}${same}\` for the last lines`],
    };
  }
  const limit = num(p, "limit", LIST_LIMIT);
  const full = bool(p, "full");
  const rows = groups.slice(0, limit).map((g) => ({
    count: g.count,
    first: clock(g.first),
    last: clock(g.last),
    error: full ? g.example : truncate(g.example, 200).text,
  }));
  const help = [`Run \`${BIN} logs ${appN}${same} --grep "<text>"\` for the lines around one error`];
  if (groups.length > limit) help.push(`Run \`${BIN} errors ${appN}${same} --limit ${groups.length}\` for all ${groups.length} kinds`);
  if (!full && groups.slice(0, limit).some((g) => g.example.length > 200)) help.push(`Run \`${BIN} errors ${appN}${same} --full\` for the whole example lines`);
  if (type === "RUN") help.push(`Run \`${BIN} errors ${appN} --type restarted\` for logs from before the last restart`);
  return {
    count: `${plural(errorLines, "error line")} in ${plural(groups.length, "kind")}, from ${plural(lines.length, "line")} of ${where}${span(lines)}`,
    errors: rows,
    help,
  };
}

export async function logs(args: string[]): Promise<Record<string, unknown>> {
  const { p, appN, type, depId, lines } = await readLines(args, "logs", { grep: "string", limit: "number", full: "boolean" }, `${BIN} logs <app> [--type run|restarted|deploy|build] [--grep <text>] [--limit 40] [--full]`);
  const where = describeLog(type, appN, depId);
  const grep = str(p, "grep")?.toLowerCase();
  // match the redacted text, so --grep cannot confirm a hidden email or secret
  const matched = grep ? lines.filter((l) => cleanMessage(l.message).toLowerCase().includes(grep)) : lines;
  if (!matched.length) {
    return { logs: grep ? `0 lines contain "${str(p, "grep")}" in ${where} (${plural(lines.length, "line")} read)` : `0 lines: ${where} is empty` };
  }
  const limit = num(p, "limit", 40);
  const full = bool(p, "full");
  const shown = matched.slice(-limit).map((l) => {
    const msg = cleanMessage(l.message);
    return `${l.time ? clock(l.time) + " " : ""}${l.component ? l.component + " " : ""}${full ? msg : truncate(msg, 300).text}`;
  });
  const out: Record<string, unknown> = {
    count: `${shown.length} of ${matched.length} lines${grep ? ` containing "${str(p, "grep")}"` : ""} in ${where}${span(matched)}, newest last`,
    lines: shown,
  };
  const flags = `${logFlags(p, type)}${grep ? ` --grep "${str(p, "grep")}"` : ""}`;
  const help: string[] = [];
  if (matched.length > shown.length) help.push(`Run \`${BIN} logs ${appN}${flags} --limit ${Math.min(matched.length, 1000)}\` for all ${matched.length} lines`);
  if (!full && matched.slice(-limit).some((l) => cleanMessage(l.message).length > 300)) help.push(`Run \`${BIN} logs ${appN}${flags} --full\` for whole lines`);
  if (help.length) out.help = help;
  return out;
}

// ---------- health ----------

export async function health(args: string[]): Promise<Record<string, unknown>> {
  const p = parseArgs(args, { name: "health", flags: { limit: "number" }, maxPositionals: 1, usage: `${BIN} health [<app>] [--limit 20]` });
  const api = apiFactory();
  const all = await api.apps();
  if (!all.length) return { health: "0 apps: this token sees no App Platform apps" };
  const apps = p.positionals[0] ? [findApp(all, p.positionals[0])] : all.slice(0, num(p, "limit", LIST_LIMIT));
  const results = await Promise.all(apps.map((a) => checkHealth(a)));
  const rows = apps.map((a, i) => ({ app: appName(a), url: results[i]?.url ?? "(no public URL)", status: results[i]?.status ?? "-" }));
  const bad = rows.filter((r) => r.status !== "-" && !/^2\d\d /.test(r.status));
  const out: Record<string, unknown> = {
    count: `${rows.length - bad.length - rows.filter((r) => r.status === "-").length} of ${rows.length} answer with 2xx`,
    health: rows,
  };
  if (bad.length) out.help = bad.slice(0, 2).map((r) => `Run \`${BIN} errors ${r.app}\` to see what ${r.app} is logging`);
  return out;
}

/** The --type/--component/--deployment flags of this call, to repeat them in help lines. */
function logFlags(p: ReturnType<typeof parseArgs>, type: string): string {
  const typeFlag = Object.entries(LOG_TYPES).find(([, v]) => v === type)?.[0] ?? "run";
  const component = str(p, "component");
  const deployment = str(p, "deployment");
  return `${typeFlag !== "run" ? ` --type ${typeFlag}` : ""}${component ? ` --component ${component}` : ""}${deployment ? ` --deployment ${deployment}` : ""}`;
}

function needApp(pos: string[], cmd: string): string {
  if (!pos[0]) throw new AxiError(`\`${cmd}\` needs an app: its name, a domain, or its id`, "VALIDATION_ERROR", [`Usage: ${BIN} ${cmd} <app>`, `Run \`${BIN}\` to list apps`]);
  return pos[0];
}
