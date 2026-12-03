// Cloudflare Worker in front of the static blog.
//
// wrangler.jsonc sends only /a/* here first (`run_worker_first`); every other
// request is served by Static Assets as before. Requests that match no asset
// also end up here, and are handed back to Static Assets for the usual 404.

import {
  MAX_BODY_BYTES,
  browser,
  device,
  isBot,
  originAllowed,
  os,
  parseBeacon,
  parseHosts,
  toDataPoint,
  visitorId,
} from "./collect.ts";

export interface Env {
  ASSETS: Fetcher;
  STATS: AnalyticsEngineDataset;
  /** Comma separated hostnames allowed to send beacons. */
  ALLOWED_HOSTS: string;
  /** Secret (wrangler secret / GitHub Actions) for the daily visitor id. */
  ANALYTICS_SALT?: string;
  /** "1" logs every data point (local `npm run preview` only). */
  ANALYTICS_DEBUG?: string;
}

// Anything we do not record still gets a 204: nothing to learn by probing.
// With ANALYTICS_DEBUG=1 (local preview only) the X-Analytics header says why.
function noContent(env: Env, debug: string) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (env.ANALYTICS_DEBUG === "1") headers.set("X-Analytics", debug);
  return new Response(null, { status: 204, headers });
}

export async function collect(request: Request, env: Env, now = new Date()): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
  }

  const hosts = parseHosts(env.ALLOWED_HOSTS);
  const userAgent = request.headers.get("User-Agent");
  if (!originAllowed(request.headers.get("Origin"), hosts)) return noContent(env, "dropped: origin");
  if (isBot(userAgent)) return noContent(env, "dropped: bot user agent");

  const cf = (request as Request & { cf?: IncomingRequestCfProperties }).cf;
  if (cf?.verifiedBotCategory || cf?.botManagement?.verifiedBot) return noContent(env, "dropped: verified bot");

  const length = Number(request.headers.get("Content-Length") ?? "0");
  if (length > MAX_BODY_BYTES) return noContent(env, "dropped: too large");
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return noContent(env, "dropped: too large");

  const beacon = parseBeacon(body, hosts);
  if (!beacon) return noContent(env, "dropped: invalid beacon");

  const ua = userAgent ?? "";
  const ip = request.headers.get("CF-Connecting-IP") ?? "";
  const point = toDataPoint(beacon, {
    country: typeof cf?.country === "string" ? cf.country : "",
    device: device(ua),
    browser: browser(ua),
    os: os(ua),
    visitor: await visitorId(env.ANALYTICS_SALT, ip, ua, now),
  });
  env.STATS.writeDataPoint(point);
  return noContent(env, `recorded: ${JSON.stringify(point)}`);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/a/e") return collect(request, env);
    if (pathname.startsWith("/a/")) return new Response("Not Found", { status: 404 });
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
