// First-party analytics for the blog. Runs once, before hydration, on every
// page (Next.js `instrumentation-client` convention) and sends small beacons to
// the Worker at /a/e (worker/index.ts), which stores them in Workers Analytics
// Engine. No cookies; nothing is stored in the browser except the opt-out flag.
//
// What it sends:
// - pageview: every full page load and every client-side navigation.
// - read: 25/50/75/100 % of an article scrolled through, once per pageview.
// - engaged: seconds the page was visible, when the reader leaves it.
// - clicks on elements marked with data-analytics="<event>" (optional
//   data-analytics-detail), outbound links ("outbound") and code copy buttons.
//
// Opt out on a device (for your own visits): open any page with ?analytics=off.
// ?analytics=on turns it back on.

const ENDPOINT = "/a/e";
const OPT_OUT_KEY = "analytics:off";
const SEND_HOSTS = ["continuousdisintegration.com", "www.continuousdisintegration.com", "localhost", "127.0.0.1"];
const READ_MARKS = [25, 50, 75, 100];
const MAX_ENGAGED_SECONDS = 30 * 60;

type Payload = { e?: string; p?: string; l?: string; r?: string; q?: string; d?: string; v?: number; k?: "load" | "nav" };

const debug = process.env.NODE_ENV !== "production";
let enabled = false;
let path = "";
let readMarks = new Set<number>();
let visibleSince = 0;
let visibleMs = 0;

function optedOut(): boolean {
  try {
    const choice = new URLSearchParams(location.search).get("analytics");
    if (choice === "off") localStorage.setItem(OPT_OUT_KEY, "1");
    if (choice === "on") localStorage.removeItem(OPT_OUT_KEY);
    return localStorage.getItem(OPT_OUT_KEY) === "1";
  } catch {
    return false;
  }
}

function trimSlash(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

function localeOf(pathname: string): string {
  return pathname === "/en" || pathname.startsWith("/en/") ? "en" : "es";
}

function send(payload: Payload) {
  if (!enabled) return;
  const body = JSON.stringify({ p: path, l: localeOf(path), ...payload });
  if (debug) {
    console.debug("[analytics]", JSON.parse(body));
    return;
  }
  try {
    if (navigator.sendBeacon?.(ENDPOINT, body)) return;
    void fetch(ENDPOINT, { method: "POST", body, keepalive: true, credentials: "omit" }).catch(() => {});
  } catch {
    // Analytics must never break the page.
  }
}

function track(event: string, detail?: string, value?: number) {
  send({ e: event, d: detail, v: value });
}

// Time on page -------------------------------------------------------------

function flushEngaged() {
  if (visibleSince) visibleMs += performance.now() - visibleSince;
  visibleSince = document.visibilityState === "visible" ? performance.now() : 0;
  const seconds = Math.round(visibleMs / 1000);
  visibleMs = 0;
  if (seconds >= 1) track("engaged", undefined, Math.min(seconds, MAX_ENGAGED_SECONDS));
}

// Reading depth ------------------------------------------------------------

let scrollQueued = false;
function onScroll() {
  if (scrollQueued || readMarks.size === READ_MARKS.length) return;
  scrollQueued = true;
  requestAnimationFrame(() => {
    scrollQueued = false;
    // During a client-side navigation the old page is still on screen.
    if (trimSlash(location.pathname) !== trimSlash(path)) return;
    const article = document.querySelector<HTMLElement>("main article");
    if (!article) return;
    const box = article.getBoundingClientRect();
    if (box.height <= 0) return;
    const seen = Math.min(Math.max((innerHeight - box.top) / box.height, 0), 1) * 100;
    for (const mark of READ_MARKS) {
      if (seen >= mark && !readMarks.has(mark)) {
        readMarks.add(mark);
        track("read", undefined, mark);
      }
    }
  });
}

// Clicks -------------------------------------------------------------------

function linkTarget(link: HTMLAnchorElement): string {
  if (link.protocol === "mailto:") return "mailto";
  if (link.origin !== location.origin) return `${link.hostname.replace(/^www\./, "")}${link.pathname === "/" ? "" : link.pathname}`;
  return link.pathname;
}

function onClick(event: MouseEvent) {
  if (!(event.target instanceof Element)) return;
  const control = event.target.closest<HTMLElement>("a[href], button");
  if (!control) return;

  if (control.matches("[data-code-copy]")) {
    const label = control.closest("[data-code-block]")?.querySelector("[data-code-language]")?.textContent?.trim().toLowerCase();
    track("code_copy", label === "código" ? "code" : label === "texto" ? "text" : label);
    return;
  }

  const marked = control.closest<HTMLElement>("[data-analytics]");
  const link = control instanceof HTMLAnchorElement ? control : null;
  if (marked?.dataset.analytics) {
    const own = control !== marked ? control.dataset.analyticsDetail ?? (link ? linkTarget(link) : undefined) : undefined;
    track(marked.dataset.analytics, [marked.dataset.analyticsDetail, own].filter(Boolean).join(":") || undefined);
    return;
  }

  if (link && (link.protocol === "mailto:" || (/^https?:$/.test(link.protocol) && link.origin !== location.origin))) {
    track("outbound", linkTarget(link));
  }
}

// Pageviews ----------------------------------------------------------------

function pageview(url: URL, kind: "load" | "nav", referrer: string) {
  path = url.pathname;
  readMarks = new Set();
  send({ q: url.search, r: referrer, k: kind });
  // Measure the new article once it is on screen (client navigations render later).
  for (const delay of [0, 500, 1500, 4000]) setTimeout(onScroll, delay);
}

/** Called by Next.js when a client-side navigation starts. */
export function onRouterTransitionStart(href: string) {
  try {
    const url = new URL(href, location.href);
    if (!enabled || trimSlash(url.pathname) === trimSlash(path)) return;
    flushEngaged();
    // Spanish and English have separate root layouts: switching language is a
    // full page load, which counts its own pageview.
    if (localeOf(url.pathname) !== localeOf(path)) return;
    pageview(url, "nav", location.origin + path);
  } catch {
    // ignore
  }
}

try {
  enabled = SEND_HOSTS.includes(location.hostname) && !optedOut();
  if (enabled) {
    visibleSince = document.visibilityState === "visible" ? performance.now() : 0;
    pageview(new URL(location.href), "load", document.referrer);
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("click", onClick, { capture: true });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushEngaged();
      else visibleSince = performance.now();
    });
    addEventListener("pagehide", flushEngaged);
  }
} catch {
  // Analytics must never break the page.
}
