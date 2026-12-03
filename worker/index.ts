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
}

const noContent = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

export async function collect(request: Request, env: Env, now = new Date()): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
  }

  // Anything we do not record still gets a 204: nothing to learn by probing.
  const hosts = parseHosts(env.ALLOWED_HOSTS);
  const userAgent = request.headers.get("User-Agent");
  if (!originAllowed(request.headers.get("Origin"), hosts) || isBot(userAgent)) return noContent();

  const cf = (request as Request & { cf?: IncomingRequestCfProperties }).cf;
  if (cf?.verifiedBotCategory || cf?.botManagement?.verifiedBot) return noContent();

  const length = Number(request.headers.get("Content-Length") ?? "0");
  if (length > MAX_BODY_BYTES) return noContent();
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return noContent();

  const beacon = parseBeacon(body, hosts);
  if (!beacon) return noContent();

  const ua = userAgent ?? "";
  const ip = request.headers.get("CF-Connecting-IP") ?? "";
  env.STATS.writeDataPoint(
    toDataPoint(beacon, {
      country: typeof cf?.country === "string" ? cf.country : "",
      device: device(ua),
      browser: browser(ua),
      os: os(ua),
      visitor: await visitorId(env.ANALYTICS_SALT, ip, ua, now),
    }),
  );
  return noContent();
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/a/e") return collect(request, env);
    if (pathname.startsWith("/a/")) return new Response("Not Found", { status: 404 });
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
