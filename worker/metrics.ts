// First-party metrics, with the same contract as elpejae.com so that the
// private panel (panel-metricas) can read both sites:
//
//   POST /api/v  one pageview or event from the blog (src/instrumentation-client.ts)
//   GET  /api/s?desde=YYYY-MM-DD&hasta=YYYY-MM-DD  daily totals and counts, with a Bearer key
//
// Only validated, aggregated counters are stored: no cookies, IPs or visitor ids.

export const DAY_MS = 86_400_000;
export const RETENTION_DAYS = 90;
const MAX_BODY_BYTES = 1024;
const MAX_PER_MINUTE = 120;
const MAX_RATE_ENTRIES = 4096;
const MAX_ENGAGED_SECONDS = 1800;
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|prerender|preview|facebookexternalhit|curl\/|wget\/|python-requests|go-http-client/i;
const UTM_FIELDS = ["utm_source", "utm_medium", "utm_campaign"] as const;
const READ_MARKS = new Set<unknown>([25, 50, 75, 100]);
/** Events counted per page. */
const PAGE_EVENTS = new Set(["share", "code_copy", "rss_copy", "rss_xml"]);
/** Events counted per detail: the channel, window or link that was clicked. */
export const DETAIL_EVENTS = ["follow", "social", "promo", "outbound", "lang_switch"];
const DETAIL = /^[!-~]{1,160}$/;
const PATH = /^\/(?:[a-z0-9-]+\/)*$/;
const ARTICLE = /^(?:\/en)?\/posts\/[a-z0-9-]+\/$/;
const HOST = /^(?=.{1,160}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const UTM = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const encoder = new TextEncoder();

export type Dimension = "page" | "referrer" | "device" | "country" | "language" | typeof UTM_FIELDS[number];
export type Hit =
  | { kind: "view"; path: string; dimensions: [Dimension, string][] }
  | { kind: "event"; path: string; name: string; value: string; amount: number };

function cleanPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 200) return null;
  const path = value.endsWith("/") ? value : value + "/";
  return PATH.test(path) ? path : null;
}

function cleanEvent(body: Record<string, unknown>, path: string): Hit | null {
  const { event, detail, value } = body;
  if (typeof event !== "string" || Object.keys(body).some(key => !["path", "event", "detail", "value"].includes(key))) return null;
  const hit = (name: string, counted: string, amount = 1): Hit => ({ kind: "event", path, name, value: counted, amount });
  if (event === "read") return READ_MARKS.has(value) && ARTICLE.test(path) ? hit("read_" + value, path) : null;
  if (event === "engaged") {
    return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= MAX_ENGAGED_SECONDS
      ? hit("engaged", path, Number(value)) : null;
  }
  if (PAGE_EVENTS.has(event)) return hit(event, path);
  if (DETAIL_EVENTS.includes(event)) return typeof detail === "string" && DETAIL.test(detail) ? hit(event, detail) : null;
  return null;
}

export function cleanHit(value: unknown, country: unknown, siteHost: string): Hit | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const path = cleanPath(body.path);
  if (path === null) return null;
  if (body.event !== undefined) return cleanEvent(body, path);

  if (Object.keys(body).some(key => !["path", "referrer", "device", "language", ...UTM_FIELDS].includes(key))) return null;
  if (body.device !== "mobile" && body.device !== "desktop") return null;
  if (typeof body.language !== "string" || !/^[a-z]{2,3}$/.test(body.language)) return null;
  const referrer = body.referrer ?? "";
  if (typeof referrer !== "string" || (referrer !== "" && !HOST.test(referrer))) return null;

  const dimensions: [Dimension, string][] = [
    ["page", path],
    ["device", body.device],
    ["country", typeof country === "string" && /^[A-Z]{2}$/.test(country) && country !== "XX" ? country : "--"],
    ["language", body.language],
  ];
  // Moving between pages of the blog says nothing about where a visit comes from.
  const bare = (host: string) => host.replace(/^www\./, "");
  if (!referrer) dimensions.push(["referrer", "(directo)"]);
  else if (bare(referrer) !== bare(siteHost)) dimensions.push(["referrer", bare(referrer)]);
  for (const field of UTM_FIELDS) {
    const raw = body[field];
    if (raw === undefined) continue;
    if (typeof raw !== "string" || !UTM.test(raw)) return null;
    dimensions.push([field, raw]);
  }
  return { kind: "view", path, dimensions };
}

export function utcDay(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

export function dayTime(day: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const time = Date.parse(day + "T00:00:00Z");
  return Number.isFinite(time) && utcDay(time) === day ? time : NaN;
}

export function oldestDay(now: number): string {
  return utcDay(now - (RETENTION_DAYS - 1) * DAY_MS);
}

async function sha256(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

export async function authorized(header: string | null, hash: string): Promise<boolean> {
  const match = header?.match(/^Bearer ([a-f0-9]{64})$/);
  if (!match || !/^[a-f0-9]{64}$/.test(hash)) return false;
  const actual = await sha256(match[1]);
  let difference = 0;
  for (let i = 0; i < actual.length; i++) {
    difference |= actual[i] ^ Number.parseInt(hash.slice(i * 2, i * 2 + 2), 16);
  }
  return difference === 0;
}

type MetricsBindings = {
  ASSETS: { fetch(request: Request): Promise<Response> };
  METRICS: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
  STATS_KEY_SHA256: string;
};

export function response(status: number, body?: unknown, headers?: HeadersInit): Response {
  const resultHeaders = new Headers(headers);
  resultHeaders.set("Cache-Control", "no-store");
  resultHeaders.set("X-Content-Type-Options", "nosniff");
  return body === undefined ? new Response(null, { status, headers: resultHeaders })
    : Response.json(body, { status, headers: resultHeaders });
}

async function readHit(request: Request): Promise<unknown> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d{1,4}$/.test(declared) || Number(declared) > MAX_BODY_BYTES)) {
    throw new RangeError();
  }
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError();
  const bytes = new Uint8Array(MAX_BODY_BYTES);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > MAX_BODY_BYTES) {
      void reader.cancel().catch(() => {});
      throw new RangeError();
    }
    bytes.set(value, length);
    length += value.length;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes.subarray(0, length)));
}

/** Only pages that exist are counted, so nobody can fill the panel with made-up paths. */
async function published(path: string, origin: string, env: MetricsBindings): Promise<boolean> {
  const page = await env.ASSETS.fetch(new Request(origin + path, { method: "HEAD", redirect: "manual" }));
  return page.status === 200;
}

export function createMetricsWorker(now = Date.now) {
  let rateWindow = -1;
  let rateSalt = "";
  const rates = new Map<bigint, number>();

  async function limited(ip: string): Promise<boolean> {
    const minute = Math.floor(now() / 60_000);
    if (rateWindow !== minute) {
      rates.clear();
      rateWindow = minute;
      rateSalt = crypto.randomUUID();
    }
    const digest = await sha256(JSON.stringify([rateSalt, ip]));
    if (rateWindow !== minute) return limited(ip);
    const key = new DataView(digest.buffer).getBigUint64(0);
    const count = rates.get(key) ?? 0;
    if (count >= MAX_PER_MINUTE || (!count && rates.size >= MAX_RATE_ENTRIES)) return true;
    rates.set(key, count + 1);
    return false;
  }

  return {
    async fetch(request: Request, env: MetricsBindings): Promise<Response> {
      const url = new URL(request.url);
      const { pathname } = url;
      if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
      if (pathname !== "/api/v" && pathname !== "/api/s") return response(404);
      const expectedMethod = pathname === "/api/v" ? "POST" : "GET";
      if (request.method !== expectedMethod) return response(405, undefined, { Allow: expectedMethod });

      if (pathname === "/api/s") {
        if (!await authorized(request.headers.get("authorization"), env.STATS_KEY_SHA256)) {
          return response(401, undefined, { "WWW-Authenticate": "Bearer" });
        }
        const from = url.searchParams.get("desde") ?? "";
        const to = url.searchParams.get("hasta") ?? "";
        const time = now();
        if (!Number.isFinite(dayTime(from)) || !Number.isFinite(dayTime(to)) ||
          from > to || from < oldestDay(time) || to > utcDay(time)) return response(400);
        const query = new URLSearchParams({ desde: from, hasta: to });
        return env.METRICS.get(env.METRICS.idFromName("site")).fetch(new Request("https://metrics.internal/s?" + query));
      }

      if (url.search) return response(400);
      const origin = request.headers.get("origin");
      const site = request.headers.get("sec-fetch-site");
      // no-referrer fetches can carry an opaque Origin; Fetch Metadata still identifies same-origin requests.
      if ((origin !== url.origin && !(origin === "null" && site === "same-origin")) ||
        (site !== null && site !== "same-origin")) return response(403);
      const ua = request.headers.get("user-agent") ?? "";
      const purpose = [request.headers.get("sec-purpose"), request.headers.get("purpose"), request.headers.get("x-moz")].join(" ");
      if (!ua || ua.length > 512 || BOT.test(ua) || /prerender|prefetch/i.test(purpose) ||
        request.headers.get("sec-gpc") === "1" || request.headers.get("dnt") === "1") return response(204);
      if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return response(415);
      const ip = request.headers.get("cf-connecting-ip") ?? "";
      if (ip.length > 64 || await limited(ip)) return response(429, undefined, { "Retry-After": "60" });

      let body: unknown;
      try {
        body = await readHit(request);
      } catch (error) {
        return response(error instanceof RangeError ? 413 : 400);
      }
      const hit = cleanHit(body, (request as Request & { cf?: { country?: string } }).cf?.country, url.hostname);
      if (!hit || !await published(hit.path, url.origin, env)) return response(400);
      // The object receives only validated dimensions and a transient digest for page views.
      const visitor = hit.kind === "view" && ip ? Array.from(await sha256(JSON.stringify([ip, ua]))) : undefined;
      return env.METRICS.get(env.METRICS.idFromName("site")).fetch(new Request("https://metrics.internal/v", {
        method: "POST",
        body: JSON.stringify({ hit, visitor }),
      }));
    },
  };
}
