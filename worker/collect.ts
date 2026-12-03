// Turns a tracking beacon from the blog into one Analytics Engine data point.
//
// Kept free of Workers-only APIs so it can be tested with `node --test`.
// The column layout below is the contract with the Grafana dashboard
// (analytics/grafana): add new fields at the end, never reorder them.
//
// index1    event name
// blob1     event name ("pageview", "share", "read", ...)
// blob2     page path, without query string or hash
// blob3     page locale ("es" | "en")
// blob4     referrer host ("" for direct or internal traffic)
// blob5     country (ISO code from Cloudflare)
// blob6     device ("mobile" | "tablet" | "desktop")
// blob7     browser family
// blob8     operating system family
// blob9     anonymous visitor id, rotates every day (UTC)
// blob10-12 utm_source, utm_medium, utm_campaign
// blob13    event detail (link target, language switched to, ...)
// blob14    pageview kind ("load" for a full page load, "nav" for client navigation)
// double1   1, so SUM(_sample_interval * double1) counts events
// double2   event value (reading depth in %, ...)
// double3   1 when the pageview is the entry page of a visit

export type Beacon = {
  event: string;
  path: string;
  locale: string;
  referrerHost: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  detail: string;
  kind: string;
  value: number;
  entry: boolean;
};

export type Client = {
  country: string;
  device: string;
  browser: string;
  os: string;
  visitor: string;
};

export type DataPoint = {
  indexes: [string];
  blobs: string[];
  doubles: number[];
};

export const MAX_BODY_BYTES = 4096;

const EVENT_NAME = /^[a-z][a-z0-9_-]{0,31}$/;

// Crawlers, link previews, monitors and headless browsers. Most of them never
// run the tracking script, this catches the ones that do.
const BOT_UA =
  /bot\b|bot\/|crawl|spider|slurp|archiver|headless|lighthouse|pagespeed|pingdom|uptime|monitor|preview|facebookexternalhit|embedly|whatsapp|telegram|discord|skype|python|curl|wget|httpclient|axios|node-fetch|undici|go-http|java\/|okhttp|phantom|selenium|playwright|puppeteer|cypress/i;

export function isBot(userAgent: string | null): boolean {
  return !userAgent || userAgent.length < 20 || BOT_UA.test(userAgent);
}

/** Hostnames allowed to send beacons, from a comma separated list. */
export function parseHosts(list: string | undefined): Set<string> {
  return new Set(
    (list ?? "")
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function originAllowed(origin: string | null, hosts: Set<string>): boolean {
  if (!origin) return false;
  try {
    return hosts.has(new URL(origin).hostname.toLowerCase());
  } catch {
    return false;
  }
}

function text(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  // Drop control characters so nothing odd reaches the dashboard.
  return value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max);
}

function hostOf(url: string): string {
  try {
    const parsed = new URL(url);
    // android-app://com.google.android.gm/ has the app id as hostname.
    return parsed.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * Validates the JSON sent by the browser. Returns null for anything that is
 * not a well formed beacon from one of `hosts`.
 *
 * Wire format (short keys keep the beacon small):
 *   e event name, p path, l locale, r document.referrer, q location.search,
 *   d detail, v value, k "load" | "nav"
 */
export function parseBeacon(body: string, hosts: Set<string>): Beacon | null {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;

  const event = text(input.e, 32) || "pageview";
  if (!EVENT_NAME.test(event)) return null;

  const rawPath = text(input.p, 300);
  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) return null;
  // The site uses trailing slashes; client navigations may report pages without one.
  let path = rawPath.split(/[?#]/, 1)[0] || "/";
  if (!path.endsWith("/") && !/\.[a-z0-9]+$/i.test(path)) path += "/";

  const locale = input.l === "es" || input.l === "en" ? input.l : "";

  const referrer = text(input.r, 500);
  const referrerHost = hostOf(referrer);
  const internal = referrerHost !== "" && [...hosts].some((host) => host.replace(/^www\./, "") === referrerHost);

  const params = new URLSearchParams(text(input.q, 500));
  const utm = (name: string) => text(params.get(name), 100).toLowerCase();

  const value = typeof input.v === "number" && Number.isFinite(input.v) ? Math.min(Math.max(input.v, 0), 1e6) : 0;
  const kind = event === "pageview" ? (input.k === "nav" ? "nav" : "load") : "";

  return {
    event,
    path,
    locale,
    referrerHost: internal ? "" : referrerHost,
    utmSource: utm("utm_source") || utm("ref"),
    utmMedium: utm("utm_medium"),
    utmCampaign: utm("utm_campaign"),
    detail: text(input.d, 200),
    kind,
    value,
    // A visit starts on a full page load that does not come from the blog itself.
    entry: kind === "load" && !internal,
  };
}

export function device(userAgent: string): string {
  if (/iPad|Tablet|PlayBook|Silk|Android(?!.*Mobile)/i.test(userAgent)) return "tablet";
  if (/Mobi|iPhone|iPod|Android|Windows Phone/i.test(userAgent)) return "mobile";
  return "desktop";
}

export function browser(userAgent: string): string {
  if (/Edg(e|A|iOS)?\//.test(userAgent)) return "Edge";
  if (/OPR\/|Opera/.test(userAgent)) return "Opera";
  if (/SamsungBrowser\//.test(userAgent)) return "Samsung Internet";
  if (/Firefox\/|FxiOS\//.test(userAgent)) return "Firefox";
  if (/Chrome\/|CriOS\//.test(userAgent)) return "Chrome";
  if (/Safari\//.test(userAgent)) return "Safari";
  return "Other";
}

export function os(userAgent: string): string {
  if (/iPhone|iPad|iPod/.test(userAgent)) return "iOS";
  if (/Android/.test(userAgent)) return "Android";
  if (/Windows/.test(userAgent)) return "Windows";
  if (/CrOS/.test(userAgent)) return "ChromeOS";
  if (/Mac OS X|Macintosh/.test(userAgent)) return "macOS";
  if (/Linux/.test(userAgent)) return "Linux";
  return "Other";
}

/**
 * Anonymous id for "unique visitors": a hash of a secret salt, the UTC day,
 * the IP and the user agent. It changes every day and cannot be turned back
 * into an IP without the salt. Without a salt no id is stored.
 */
export async function visitorId(salt: string | undefined, ip: string, userAgent: string, now: Date): Promise<string> {
  if (!salt) return "";
  const day = now.toISOString().slice(0, 10);
  const data = new TextEncoder().encode(`${salt}|${day}|${ip}|${userAgent}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest.slice(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function toDataPoint(beacon: Beacon, client: Client): DataPoint {
  return {
    indexes: [beacon.event],
    blobs: [
      beacon.event,
      beacon.path,
      beacon.locale,
      beacon.referrerHost,
      client.country,
      client.device,
      client.browser,
      client.os,
      client.visitor,
      beacon.utmSource,
      beacon.utmMedium,
      beacon.utmCampaign,
      beacon.detail,
      beacon.kind,
    ],
    doubles: [1, beacon.value, beacon.entry ? 1 : 0],
  };
}
