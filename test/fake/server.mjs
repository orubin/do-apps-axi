// A tiny fake of the App Platform API for tests and the benchmark. Serves the synthetic fixture.
// Special tokens: "bad" -> 401, "slow-down" -> 429 with retry-after, "boom" -> 500.
//   node test/fake/server.mjs [port]   prints the base URL and keeps running
import http from "node:http";
import { apps, deployments, logFile, logFor } from "./fixture.mjs";

export function startFakeServer(port = 0) {
  let base = "";
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const send = (code, body, headers = {}) => {
      res.writeHead(code, { "content-type": typeof body === "string" ? "text/plain" : "application/json", ...headers });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    const p = url.pathname;
    // public, unauthenticated: the apps' own health URLs and signed log URLs
    if (p === "/site/shop-api/api/health") return send(200, { status: "ok" });
    if (p === "/site/shop-api-staging/api/health") return send(503, "Service Unavailable");
    if (p.startsWith("/signed-logs/")) return send(200, logFile(p.split("/")[2]));
    if (!p.startsWith("/v2/")) return send(404, { id: "not_found", message: "not found" });

    const auth = req.headers.authorization ?? "";
    if (!auth.startsWith("Bearer ") || auth === "Bearer bad") return send(401, { id: "Unauthorized", message: "Unable to authenticate you" });
    if (auth === "Bearer slow-down") return send(429, { id: "too_many_requests", message: "API Rate limit exceeded." }, { "retry-after": "17" });
    if (auth === "Bearer boom") return send(500, { id: "server_error", message: "Server Error" });

    const all = apps(base);
    if (p === "/v2/apps") {
      const page = Number(url.searchParams.get("page") ?? 1);
      if (auth === "Bearer paged") {
        // two pages of one app each, to test pagination
        const one = all[page - 1];
        return send(200, { apps: one ? [one] : [], links: { pages: page < all.length ? { next: `${base}/v2/apps?page=${page + 1}` } : {} }, meta: { total: all.length } });
      }
      return send(200, { apps: all, links: {}, meta: { total: all.length } });
    }
    let m = p.match(/^\/v2\/apps\/([^/]+)\/deployments$/);
    if (m) {
      const list = deployments(m[1]);
      if (!list) return send(404, { id: "not_found", message: "app not found" });
      const n = Number(url.searchParams.get("per_page") ?? 20);
      return send(200, { deployments: list.slice(0, n), meta: { total: list.length } });
    }
    m = p.match(/^\/v2\/apps\/([^/]+)\/deployments\/([^/]+)$/);
    if (m) {
      const d = (deployments(m[1]) ?? []).find((x) => x.id === m[2]);
      return d ? send(200, { deployment: d }) : send(404, { id: "not_found", message: "deployment not found" });
    }
    m = p.match(/^\/v2\/apps\/([^/]+)\/deployments\/([^/]+)(?:\/components\/[^/]+)?\/logs$/);
    if (m) {
      const file = logFor(m[1], m[2], url.searchParams.get("type"));
      // App Platform answers a running app with live_url, a finished one with historic_urls
      if (!file) return send(200, { historic_urls: [] });
      const signed = `${base}/signed-logs/${file}?X-Amz-Signature=abc`;
      return send(200, url.searchParams.get("type") === "RUN" ? { live_url: signed } : { historic_urls: [signed] });
    }
    return send(404, { id: "not_found", message: "not found" });
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve({ base, api: `${base}/v2`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const s = await startFakeServer(Number(process.argv[2] ?? 0));
  console.log(s.api);
}
