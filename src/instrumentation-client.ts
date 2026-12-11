// First-party analytics for the blog. Runs once, before hydration, on every
// page (Next.js `instrumentation-client` convention) and sends small hits to the
// Worker at /api/v (worker/metrics.ts), which only keeps daily counters. No
// cookies; nothing is stored in the browser except the opt-out flag. Browsers
// that ask not to be tracked (Do Not Track, Global Privacy Control) send nothing.
//
// What it sends:
// - a pageview for every full page load and every client-side navigation.
// - read: 25/50/75/100 % of an article scrolled through, once per pageview.
// - engaged: seconds the page was visible, when the reader leaves it.
// - clicks on elements marked with data-analytics="<event>" (optional
//   data-analytics-detail), outbound links ("outbound") and code copy buttons.
//   New event names must also be added to worker/metrics.ts.
//
// Opt out on a device (for your own visits): open any page with ?analytics=off.
// ?analytics=on turns it back on.

const ENDPOINT = "/api/v";
const OPT_OUT_KEY = "analytics:off";
const SEND_HOSTS = ["continuousdisintegration.com", "www.continuousdisintegration.com", "localhost", "127.0.0.1"];
const READ_MARKS = [25, 50, 75, 100];
const MAX_ENGAGED_SECONDS = 30 * 60;
const EXTERNAL_HOST = /^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/;
const UTM_VALUE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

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

function send(hit: Record<string, string | number | undefined>) {
  if (!enabled) return;
  if (debug) {
    console.debug("[analytics]", hit);
    return;
  }
  try {
    void fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(hit),
      keepalive: true,
      credentials: "omit",
    }).catch(() => {});
  } catch {
    // Analytics must never break the page.
  }
}

function track(event: string, detail?: string, value?: number) {
  send({ path, event, detail: detail?.slice(0, 160), value });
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
    if (!/^(\/en)?\/posts\/./.test(path)) return;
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
    track("code_copy");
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

function hostOf(url: string): string {
  try {
    const host = new URL(url).hostname;
    return host.length <= 160 && EXTERNAL_HOST.test(host) ? host : "";
  } catch {
    return "";
  }
}

function pageview(url: URL, referrer: string) {
  path = url.pathname;
  readMarks = new Set();
  const language = (navigator.language || "").toLowerCase().split("-")[0];
  const hit: Record<string, string> = {
    path,
    device: matchMedia("(max-width: 767px)").matches ? "mobile" : "desktop",
    language: /^[a-z]{2,3}$/.test(language) ? language : "und",
  };
  const host = hostOf(referrer);
  if (host) hit.referrer = host;
  for (const field of ["utm_source", "utm_medium", "utm_campaign"]) {
    const value = url.searchParams.get(field)?.toLowerCase();
    if (value && UTM_VALUE.test(value)) hit[field] = value;
  }
  send(hit);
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
    pageview(url, location.origin);
  } catch {
    // ignore
  }
}

function start() {
  enabled = true;
  visibleSince = document.visibilityState === "visible" ? performance.now() : 0;
  pageview(new URL(location.href), document.referrer);
  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("click", onClick, { capture: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushEngaged();
    else visibleSince = performance.now();
  });
  addEventListener("pagehide", flushEngaged);
  // Back/forward restores the page from memory without loading it again.
  addEventListener("pageshow", (event) => {
    if (event.persisted) pageview(new URL(location.href), location.origin);
  });
}

try {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  const doc = document as Document & { prerendering?: boolean };
  const excluded = nav.webdriver || nav.globalPrivacyControl || nav.doNotTrack === "1";
  // optedOut() goes first: it also saves the ?analytics=off choice.
  if (!optedOut() && !excluded && SEND_HOSTS.includes(location.hostname)) {
    // A page rendered in advance counts only if the reader opens it.
    if (doc.prerendering) doc.addEventListener("prerenderingchange", start, { once: true });
    else start();
  }
} catch {
  // Analytics must never break the page.
}
