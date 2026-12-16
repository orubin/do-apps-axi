// A read-only client for the App Platform part of the DigitalOcean API.
import { AxiError } from "axi-sdk-js";

export interface Step {
  name: string;
  status: string;
  component_name?: string;
  started_at?: string;
  ended_at?: string;
  reason?: { code?: string; message?: string };
  message_base?: string;
  steps?: Step[];
}

export interface Deployment {
  id: string;
  phase: string;
  cause?: string;
  created_at?: string;
  updated_at?: string;
  progress?: { success_steps?: number; total_steps?: number; error_steps?: number; steps?: Step[] };
  services?: { name: string; source_commit_hash?: string }[];
  workers?: { name: string; source_commit_hash?: string }[];
  jobs?: { name: string; source_commit_hash?: string }[];
  static_sites?: { name: string; source_commit_hash?: string }[];
}

export interface Component {
  name: string;
  health_check?: { http_path?: string };
  routes?: { path?: string }[];
}

export interface App {
  id: string;
  live_url?: string;
  default_ingress?: string;
  updated_at?: string;
  spec?: {
    name?: string;
    domains?: { domain: string }[];
    services?: Component[];
    workers?: Component[];
    jobs?: Component[];
    static_sites?: Component[];
  };
  active_deployment?: Deployment;
  in_progress_deployment?: Deployment;
  pending_deployment?: Deployment;
}

export const DEFAULT_API = "https://api.digitalocean.com/v2";

export function readToken(env: NodeJS.ProcessEnv = process.env): string {
  const t = env.DIGITALOCEAN_TOKEN || env.DIGITALOCEAN_ACCESS_TOKEN;
  if (!t) {
    throw new AxiError("no DigitalOcean token: set DIGITALOCEAN_TOKEN to a token with app:read scope", "AUTH_ERROR", [
      "export DIGITALOCEAN_TOKEN=<read-only token> (create one at cloud.digitalocean.com/account/api/tokens, scope app:read)",
    ]);
  }
  return t;
}

export class DoApi {
  private readonly base: string;
  constructor(
    private readonly token: string,
    base = process.env.DO_APPS_AXI_API_URL || DEFAULT_API,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.base = base.replace(/\/$/, "");
    let u: URL;
    try {
      u = new URL(this.base);
    } catch {
      throw new AxiError(`DO_APPS_AXI_API_URL is not a URL: ${this.base}`, "VALIDATION_ERROR");
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) {
      // the token goes to this host: never over plain http to another machine
      throw new AxiError("DO_APPS_AXI_API_URL must be https (plain http only for localhost)", "VALIDATION_ERROR", [
        "Unset DO_APPS_AXI_API_URL to use https://api.digitalocean.com/v2",
      ]);
    }
  }

  private async request(url: string, auth: boolean): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        headers: auth ? { Authorization: `Bearer ${this.token}`, Accept: "application/json" } : {},
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      const why = e instanceof Error && e.name === "TimeoutError" ? "timed out after 20s" : "could not connect";
      throw new AxiError(`DigitalOcean API ${why}`, "UPSTREAM_ERROR", ["Check the network, then run the same command again"]);
    }
    if (res.ok) return res;
    if (res.status === 401 || res.status === 403) {
      throw new AxiError(`DigitalOcean refused the token (${res.status}): it is wrong, expired, or lacks app:read`, "AUTH_ERROR", [
        "Set DIGITALOCEAN_TOKEN to a token with the app:read scope",
      ]);
    }
    if (res.status === 404) throw new AxiError("DigitalOcean API: not found (404)", "NOT_FOUND");
    if (res.status === 429) {
      const wait = res.headers.get("retry-after");
      throw new AxiError(`DigitalOcean rate limit reached${wait ? `: retry in ${wait}s` : ""}`, "UPSTREAM_ERROR", [
        "The limit is 5,000 calls per hour per token; wait, then run the same command again",
      ]);
    }
    throw new AxiError(`DigitalOcean API error ${res.status}`, "UPSTREAM_ERROR", ["Run the same command again in a minute"]);
  }

  async get<T>(path: string): Promise<T> {
    const res = await this.request(`${this.base}${path}`, true);
    return (await res.json()) as T;
  }

  /** A signed log URL: fetched without the token. */
  async text(url: string): Promise<string> {
    return (await this.request(url, false)).text();
  }

  async apps(): Promise<App[]> {
    const out: App[] = [];
    for (let page = 1; page <= 5; page += 1) {
      const body = await this.get<{ apps?: App[]; links?: { pages?: { next?: string } } }>(`/apps?per_page=100&page=${page}`);
      out.push(...(body.apps ?? []));
      if (!body.links?.pages?.next) break;
    }
    return out;
  }

  async deployments(appId: string, limit: number): Promise<{ deployments: Deployment[]; total: number }> {
    const body = await this.get<{ deployments?: Deployment[]; meta?: { total?: number } }>(
      `/apps/${appId}/deployments?per_page=${Math.min(limit, 100)}`,
    );
    const deployments = body.deployments ?? [];
    return { deployments, total: body.meta?.total ?? deployments.length };
  }

  async deployment(appId: string, id: string): Promise<Deployment> {
    try {
      return (await this.get<{ deployment: Deployment }>(`/apps/${appId}/deployments/${id}`)).deployment;
    } catch (e) {
      if (e instanceof AxiError && e.code === "NOT_FOUND") throw new AxiError(`no deploy ${id} in this app`, "NOT_FOUND", ["List deploy ids with `do-apps-axi deploys <app>`"]);
      throw e;
    }
  }

  /** One log as App Platform serves it: one line per entry, "<component> <ISO time> <message>". */
  async log(appId: string, deploymentId: string, type: string, component?: string): Promise<string> {
    const path = component
      ? `/apps/${appId}/deployments/${deploymentId}/components/${encodeURIComponent(component)}/logs`
      : `/apps/${appId}/deployments/${deploymentId}/logs`;
    const urls = await this.get<{ live_url?: string; historic_urls?: string[] }>(`${path}?type=${type}&follow=false&tail_lines=1000`);
    const list = urls.historic_urls?.length ? urls.historic_urls : urls.live_url ? [urls.live_url] : [];
    const parts: string[] = [];
    for (const u of list) parts.push(await this.text(u));
    return parts.join("\n");
  }
}

/** The app by name, domain, live URL host, id or id prefix (8+ characters). */
export function findApp(apps: App[], key: string): App {
  const k = key.toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
  const host = (u?: string) => {
    try {
      return u ? new URL(u).host.toLowerCase() : undefined;
    } catch {
      return undefined;
    }
  };
  const hit =
    apps.find((a) => a.spec?.name?.toLowerCase() === k) ??
    apps.find((a) => a.id === key) ??
    apps.find((a) => a.spec?.domains?.some((d) => d.domain.toLowerCase() === k) || host(a.live_url) === k) ??
    (k.length >= 8 ? apps.find((a) => a.id.startsWith(k)) : undefined);
  if (hit) return hit;
  const names = apps.map((a) => a.spec?.name ?? a.id).slice(0, 20);
  throw new AxiError(`no app named "${key}"`, "NOT_FOUND", [
    names.length ? `Apps: ${names.join(", ")}` : "This token sees no apps",
    "Run `do-apps-axi` to list apps",
  ]);
}

export function appName(a: App): string {
  return a.spec?.name ?? a.id.slice(0, 8);
}

export function components(a: App): Component[] {
  const s = a.spec ?? {};
  return [...(s.services ?? []), ...(s.workers ?? []), ...(s.jobs ?? []), ...(s.static_sites ?? [])];
}

export function commitOf(d: Deployment): string | undefined {
  const all = [...(d.services ?? []), ...(d.workers ?? []), ...(d.jobs ?? []), ...(d.static_sites ?? [])];
  const c = all.find((x) => x.source_commit_hash)?.source_commit_hash;
  return c ? c.slice(0, 7) : undefined;
}
