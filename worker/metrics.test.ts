// Run with `npm run test:worker`.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { DAY_MS, createMetricsWorker, utcDay } from "./metrics.ts";
import { Metrics } from "./metrics-store.ts";

// SQLite comes with Node 22; the project still uses the Node 20 type declarations.
type TestDatabase = {
  exec(sql: string): void;
  prepare(sql: string): { all(...args: (string | number | Uint8Array)[]): Record<string, unknown>[] };
  close(): void;
};
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (path: string) => TestDatabase;
};

const base = "https://continuousdisintegration.com";
const article = "/posts/uv-python/";
const pages = new Set(["/", "/en/", article, "/en/posts/uv-python/"]);
const key = "a".repeat(64);
const bearer = "Bearer " + key;
const view = { path: article, referrer: "www.google.com", utm_source: "tiktok", language: "es", device: "mobile" };
const browser = {
  origin: base,
  "sec-fetch-site": "same-origin",
  "user-agent": "Mozilla/5.0 (Android 13) Chrome/131.0 Mobile Safari/537.36",
  "cf-connecting-ip": "192.0.2.1",
  "content-type": "application/json",
};
type Count = { dimension: string; value: string; count: number };

function fixture() {
  const db = new DatabaseSync(":memory:");
  let alarm: number | null = null;
  const store = new Metrics({
    storage: {
      sql: {
        exec(query, ...args) {
          if (!args.length && query.trimStart().startsWith("CREATE TABLE")) {
            db.exec(query);
            return [];
          }
          return db.prepare(query).all(...args);
        },
      },
      transactionSync(callback) {
        db.exec("BEGIN");
        try {
          const result = callback();
          db.exec("COMMIT");
          return result;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
      getAlarm: async () => alarm,
      setAlarm: async time => { alarm = time; },
    },
  });
  const worker = createMetricsWorker();
  const env = {
    METRICS: { idFromName: () => "site", get: () => store },
    ASSETS: { fetch: async (request: Request) => new Response(null, { status: pages.has(new URL(request.url).pathname) ? 200 : 404 }) },
    STATS_KEY_SHA256: createHash("sha256").update(key).digest("hex"),
  };
  const get = (path: string, authorization?: string) =>
    worker.fetch(new Request(base + path, { headers: authorization ? { authorization } : {} }), env);
  return {
    db, store, get,
    async post(data: unknown, headers: Record<string, string> = {}) {
      const request = new Request(base + "/api/v", {
        method: "POST",
        headers: { ...browser, ...headers },
        body: typeof data === "string" ? data : JSON.stringify(data),
      });
      return (await worker.fetch(Object.assign(request, { cf: { country: "ES" } }), env)).status;
    },
    async stats(from = day(), to = day()) {
      const result = await (await get(query(from, to), bearer)).json() as { days: unknown[]; counts: Count[] };
      const count = (dimension: string) => Object.fromEntries(
        result.counts.filter(row => row.dimension === dimension).map(row => [row.value, row.count]));
      return { ...result, count };
    },
  };
}

const day = () => utcDay(Date.now());
const query = (from = day(), to = day()) => "/api/s?desde=" + from + "&hasta=" + to;

test("groups views by day, counts daily uniques and forgets them the next day", async t => {
  const first = Date.parse("2026-12-03T11:00:00Z");
  const clock = t.mock.method(Date, "now", () => first);
  const { db, store, post, stats } = fixture();
  t.after(() => db.close());
  assert.deepEqual(await Promise.all([
    post(view), post(view), post({ ...view, path: "/posts/uv-python" }, { "cf-connecting-ip": "192.0.2.2" }),
  ]), [204, 204, 204]);
  const today = await stats();
  assert.deepEqual(today.days, [{ day: "2026-12-03", views: 3, visitors: 2 }]);
  assert.deepEqual(Object.fromEntries(today.counts.map(row => [row.dimension, [row.value, row.count]])), {
    country: ["ES", 3], device: ["mobile", 3], language: ["es", 3], page: [article, 3],
    referrer: ["google.com", 3], utm_source: ["tiktok", 3],
  });

  clock.mock.mockImplementation(() => first + DAY_MS);
  await store.alarm();
  assert.equal(db.prepare("SELECT * FROM seen").all().length, 0);
  assert.equal(db.prepare("SELECT * FROM daily_salt").all().length, 0);

  clock.mock.mockImplementation(() => first + 90 * DAY_MS);
  await store.alarm();
  assert.equal(db.prepare("SELECT * FROM totals").all().length, 0);
  assert.equal(db.prepare("SELECT * FROM counts").all().length, 0);
});

test("counts a referrer only when the visit comes from outside the blog", async t => {
  const { db, post, stats } = fixture();
  t.after(() => db.close());
  await post({ ...view, referrer: undefined });
  await post({ ...view, referrer: "continuousdisintegration.com" });
  await post({ ...view, referrer: "www.continuousdisintegration.com" });
  const { count } = await stats();
  assert.deepEqual(count("page"), { [article]: 3 });
  assert.deepEqual(count("referrer"), { "(directo)": 1 });
});

test("counts reading, time and clicks without adding views", async t => {
  const { db, post, stats } = fixture();
  t.after(() => db.close());
  for (const event of [
    { event: "read", value: 25 }, { event: "read", value: 100 }, { event: "read", value: 100 },
    { event: "engaged", value: 40 }, { event: "engaged", value: 25 },
    { event: "share" }, { event: "code_copy" }, { event: "rss_copy" },
    { event: "follow", detail: "rss" }, { event: "promo", detail: "articles:/posts/uv-python/" },
    { event: "outbound", detail: "github.com/astral-sh/uv" }, { event: "lang_switch", detail: "en" },
  ]) assert.equal(await post({ path: article, ...event }), 204, JSON.stringify(event));
  const { days, count } = await stats();
  assert.deepEqual(days, []);
  assert.deepEqual(count("read_25"), { [article]: 1 });
  assert.deepEqual(count("read_100"), { [article]: 2 });
  assert.deepEqual(count("engaged"), { [article]: 65 });
  assert.deepEqual(count("share"), { [article]: 1 });
  assert.deepEqual(count("follow"), { rss: 1 });
  assert.deepEqual(count("outbound"), { "github.com/astral-sh/uv": 1 });
  assert.deepEqual(count("lang_switch"), { en: 1 });
});

test("rejects malformed, oversized, foreign and bot traffic", async t => {
  const { db, post, stats } = fixture();
  t.after(() => db.close());
  for (const bad of [
    null, [], "bad json", { ...view, path: "/posts/inventado/" }, { ...view, path: "/?id=private" }, { ...view, path: "//evil/" },
    { ...view, referrer: "https://google.com/?email=x" }, { ...view, utm_source: "someone@example.com" },
    { ...view, device: "tablet" }, { ...view, country: "FR" },
    { path: article, event: "inventado" }, { path: article, event: "page" }, { path: article, event: "follow" },
    { path: article, event: "read", value: 60 }, { path: "/", event: "read", value: 50 },
    { path: article, event: "engaged", value: 5000 }, { path: article, event: "outbound", detail: "con espacios" },
    { path: article, event: "share", extra: 1 },
  ]) assert.equal(await post(bad), 400, JSON.stringify(bad));
  assert.equal(await post("x".repeat(1025)), 413);
  assert.equal(await post(view, { "content-type": "text/plain" }), 415);
  assert.equal(await post(view, { origin: "https://otra.test" }), 403);
  const ignored: Record<string, string>[] = [
    { "user-agent": "Googlebot/2.1" }, { "sec-purpose": "prefetch;prerender" }, { "sec-gpc": "1" }, { dnt: "1" },
  ];
  for (const headers of ignored) assert.equal(await post(view, headers), 204);
  const { days, counts } = await stats();
  assert.deepEqual([days, counts], [[], []]);
});

test("limits requests per IP and distinct values per day", async t => {
  const clock = t.mock.method(Date, "now", () => Date.parse("2026-12-03T11:00:00Z"));
  const { db, post, stats } = fixture();
  t.after(() => db.close());
  for (let i = 0; i < 120; i++) {
    assert.equal(await post({ path: article, event: "outbound", detail: "sitio-" + i + ".example" }), 204);
  }
  assert.equal(await post(view), 429);
  assert.equal(await post(view, { "cf-connecting-ip": "192.0.2.2" }), 204);
  const { count } = await stats();
  assert.equal(Object.keys(count("outbound")).length, 101);
  assert.equal(count("outbound")["(otros)"], 20);
  clock.mock.mockImplementation(() => Date.parse("2026-12-03T11:01:00Z"));
  assert.equal(await post(view), 204);
});

test("stats need the key and a valid range; everything else goes to static assets", async t => {
  const { db, get } = fixture();
  t.after(() => db.close());
  assert.equal((await get(query())).status, 401);
  assert.equal((await get(query(), "Bearer " + "b".repeat(64))).status, 401);
  assert.equal((await get(query("2026-02-30"), bearer)).status, 400);
  assert.equal((await get(query(day(), utcDay(Date.now() + DAY_MS)), bearer)).status, 400);
  assert.equal((await get(query(utcDay(Date.now() - 90 * DAY_MS)), bearer)).status, 400);
  assert.equal((await get(query(), bearer)).status, 200);
  assert.equal((await get("/api/otra", bearer)).status, 404);
  assert.equal((await get("/api/v")).status, 405);
  assert.equal((await get(article)).status, 200);
  assert.equal((await get("/no-existe/")).status, 404);
});
