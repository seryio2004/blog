---
title: "Cookieless analytics: Cloudflare Workers & Durable Objects"
section: "Infrastructure"
language: "en"
excerpt: "How this blog's first-party cookieless analytics works with a Next.js static export, Cloudflare Workers and a SQLite-backed Durable Object."
coverImage: "/assets/blog/editorial-cover.png"
date: "2026-12-19T18:45:00.000Z"
author:
  name: Sergio Rodriguez
  picture: "/assets/blog/authors/jj.jpeg"
ogImage:
  url: "/assets/blog/social-preview.png"
---

When I deployed this blog as a Next.js static export on Cloudflare, I wanted answers to a few practical questions: which articles people actually read to the end, which domains send traffic, and how often readers copy a code block or switch languages. What I did not want was Google Analytics, third-party tracking scripts or a cookie banner.

The obvious shortcut was **Cloudflare Web Analytics**, but in practice it fell short for a technical blog: its external beacon is frequently blocked by content blockers, its reports can use sampling, and it does not track custom blog interactions like reading depth, visible reading time or code-copy buttons.

Instead, I built a small first-party analytics pipeline on **Cloudflare Workers** and a single **SQLite-backed Durable Object**. It shares the exact same HTTP contract across this blog (`continuousdisintegration.com`) and `elpejae.com`, so both sites feed one private metrics panel running on my [home server](/en/posts/servidor-domestico-t3code-kanvas-tailscale/).

## Overall architecture

The whole system fits into three pieces: a client module in Next.js, a Worker that only intercepts `/api/*`, and a SQLite Durable Object that stores daily aggregated counters.

```text
Browser (src/instrumentation-client.ts)
  │  POST /api/v  (same-origin, credentials: "omit", keepalive: true)
  ▼
Cloudflare Worker (worker/metrics.ts)
  ├─ all other routes ──► Static Assets (HTML/CSS/JS without waking the Worker)
  └─ /api/v           ──► validates origin, bots, DNT/GPC, rate limit & real path
                            │
                            ▼
               SQLite Durable Object (worker/metrics-store.ts)
                 ├─ daily_salt + seen  (daily uniques, wiped at UTC midnight)
                 ├─ totals             (daily views & visitors, 90-day retention)
                 └─ counts             (aggregated dimensions & events, 90 days)
                            ▲
                            │  GET /api/s?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
                            │  Authorization: Bearer <token>
               Private metrics dashboard
```

The important part lives in `wrangler.jsonc`. Setting `run_worker_first: ["/api/*"]` lets Cloudflare serve every static page straight from **Static Assets** without invoking the Worker; only the two metrics endpoints run code:

```jsonc
{
  "main": "./worker/index.ts",
  "assets": {
    "directory": "./out",
    "binding": "ASSETS",
    "html_handling": "force-trailing-slash",
    "run_worker_first": ["/api/*"]
  },
  "durable_objects": {
    "bindings": [
      { "name": "METRICS", "class_name": "Metrics" }
    ]
  },
  "migrations": [
    { "tag": "metrics-v1", "new_sqlite_classes": ["Metrics"] }
  ]
}
```

That keeps Cloudflare usage effectively free: regular page loads never wake the Worker, and the Durable Object only stores daily aggregated rows instead of raw per-visit logs.

## What the client tracks (`instrumentation-client.ts`)

Next.js runs `src/instrumentation-client.ts` once before hydration. Rather than injecting an external `<script>`, the entire tracker lives in that single dependency-free file:

- **Pageviews**: initial page loads plus client-side transitions via `onRouterTransitionStart`. Because Spanish (`/`) and English (`/en/`) use separate root layouts, switching languages triggers a full reload, so the client skips emitting a duplicate transition hit.
- **Reading depth**: `25%`, `50%`, `75%` and `100%` milestones measured against the bounding box of `main article`, emitted at most once per pageview.
- **Engaged time (`engaged`)**: actual seconds the tab spent in `visible` state, flushed on `visibilitychange` and `pagehide`, capped at 30 minutes per flush.
- **UI events**: code-block copies (`code_copy`), outbound link clicks (`outbound`), share actions, RSS links and language switches.

Before sending a single byte, the client checks browser privacy signals and supports a local opt-out switch:

```ts
const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
const doc = document as Document & { prerendering?: boolean };
const excluded = nav.webdriver || nav.globalPrivacyControl || nav.doNotTrack === "1";

if (!optedOut() && !excluded && SEND_HOSTS.includes(location.hostname)) {
  if (doc.prerendering) doc.addEventListener("prerenderingchange", start, { once: true });
  else start();
}
```

- If the browser sets **Do Not Track** (`DNT`), **Global Privacy Control** (`GPC`) or `navigator.webdriver`, tracking never starts.
- If a page is speculatively prerendered, it waits for `prerenderingchange` so prefetched tabs are not counted unless opened.
- To exclude my own visits, opening any page with `?analytics=off` stores a flag in `localStorage` (`?analytics=on` clears it). Nothing else touches browser storage: zero cookies, and every `fetch` goes out with `credentials: "omit"`.

## Validation and abuse guards in the Worker (`worker/metrics.ts`)

A public cookieless `POST /api/v` endpoint is an easy target for spam and bots. The Worker filters requests before anything reaches the Durable Object:

1. **Same-origin enforcement**: requires `Origin` to match the site origin and rejects any `Sec-Fetch-Site` other than `same-origin` (older browsers that omit the header pass if `Origin` matches). `Origin: null` is accepted only when `Sec-Fetch-Site` is `same-origin`, as with `no-referrer` fetches.
2. **Server-side privacy & bot checks**: requests carrying `Sec-GPC: 1`, `DNT: 1`, `prefetch`/`prerender` headers or known bot user agents (`curl/`, `wget/`, crawlers, headless browsers) return `204` without writing anything.
3. **Payload and rate limits**: rejects bodies over `1024` bytes (`413`) and applies an in-memory limit of 120 requests per minute per IP (hashed with a random per-minute salt so raw IPs are never stored).
4. **Published-path verification**: before counting a view or event, the Worker performs an internal `HEAD` request against `env.ASSETS` to confirm the path actually returns `200`:

```ts
async function published(path: string, origin: string, env: MetricsBindings): Promise<boolean> {
  const page = await env.ASSETS.fetch(new Request(origin + path, { method: "HEAD", redirect: "manual" }));
  return page.status === 200;
}
```

That stops anyone from polluting the dashboard with made-up URLs. Referrers are reduced to external hostnames only (ignoring internal navigation across the blog), and country codes come straight from the `request.cf.country` property that Cloudflare adds.

## Daily unique visitors without cookies in SQLite

Persistence lives in a single Durable Object (`worker/metrics-store.ts`) backed by Cloudflare's built-in SQLite storage. The schema has just four tables:

```sql
CREATE TABLE IF NOT EXISTS totals (
  day TEXT PRIMARY KEY, views INTEGER NOT NULL, visitors INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS counts (
  day TEXT NOT NULL, dimension TEXT NOT NULL, value TEXT NOT NULL, count INTEGER NOT NULL,
  PRIMARY KEY (day, dimension, value)
);
CREATE TABLE IF NOT EXISTS daily_salt (
  day TEXT PRIMARY KEY, secret BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS seen (
  digest BLOB PRIMARY KEY
);
```

How do you count daily unique visitors without cookies or stored IPs?

1. The Worker computes a transient `SHA-256([ip, userAgent])` digest and never passes the raw IP or `User-Agent` to the Durable Object.
2. Once per UTC day, the Durable Object generates a random 32-byte secret (`daily_salt`) and signs that digest with **HMAC-SHA-256**.
3. It inserts the result via `INSERT OR IGNORE INTO seen VALUES (?) RETURNING 1`. Every view adds one to `views` in `totals`; `visitors` only goes up when the row is new.
4. At UTC midnight—either lazily on the next request or via a scheduled `storage.setAlarm`—it deletes the old `daily_salt` and wipes `seen` in the same transaction.

The visitor count is an estimate. Two people sharing an IP address and a `User-Agent` count as one, while a reader who switches networks may count twice.

The daily identifiers are discarded at midnight. Both `totals` and `counts` automatically purge data older than 90 days.

To prevent cardinality bombs on browser-supplied dimensions (`referrer`, `utm_*`, `outbound` links), each dynamic dimension is capped at 100 distinct values per day; anything beyond that rolls into `(otros)`.

## Authenticated reads for the private panel

The read endpoint `GET /api/s?desde=YYYY-MM-DD&hasta=YYYY-MM-DD` returns daily totals and grouped dimension counts within the 90-day retention window.

Rather than adding OAuth or session management, the Worker only stores `STATS_KEY_SHA256` in its environment and validates the incoming `Bearer` token with a constant-time byte comparison:

```ts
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
```

My private dashboard—hosted on my home network over Tailscale alongside the services described in [my Nextcloud and Tailscale home server guide](/en/posts/servidor-personal-nextcloud-tailscale/)—queries `/api/s` and displays metrics for both sites side by side.

## Cloudflare Web Analytics vs. this setup

- **Counting.** Cloudflare reports can use sampling. My Worker counts every page view that passes its filters.
- **Collection.** Blockers can stop Cloudflare’s external script. My client sends a same-origin request to `POST /api/v`.
- **Custom events.** Alongside page views, I measure reading depth, visible time, code copies and RSS clicks.
- **Privacy.** Both approaches work without cookies. My Worker also respects DNT and GPC and stores no raw IP addresses.
- **Maintenance.** Cloudflare manages its service. I maintain about 600 lines of code and six automated tests.

The test suite (`worker/metrics.test.ts`) runs in under a second using Node's built-in test runner (`node --import tsx --test`) and in-memory `node:sqlite`, covering daily rollups, midnight unique resets, cardinality caps, bot/invalid-path rejection and `/api/s` authentication without needing Wrangler or network access.

## Trade-offs I deliberately accept

This is not a full-featured analytics suite, and it is not meant to be:

- **No cross-day unique visitors**: wiping `daily_salt` and `seen` at UTC midnight means a reader visiting on two consecutive days counts as one unique visitor per day. That is the direct trade-off for storing zero persistent identifiers.
- **Single Durable Object**: `idFromName("site")` keeps queries and synchronous transactions dead simple. That is plenty for a technical blog, though high-volume sites would need sharding by day or region.
- **Invisible readers**: anyone browsing with DNT/GPC enabled or JavaScript disabled is excluded. I would rather accept that gap than ignore their browser preferences.

For now I keep Cloudflare Web Analytics running in parallel to compare: for 12–18 December it counted 88 page views and my setup 71. Cloudflare's sampling and my Worker's privacy and bot filters may explain part of the gap.

In return, I get unsampled numbers, zero cookies, negligible latency, and a codebase I can read from top to bottom in five minutes.
