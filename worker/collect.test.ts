// Run with `npm run test:worker` (Node 22+ runs TypeScript directly).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { browser, device, isBot, originAllowed, os, parseBeacon, parseHosts, toDataPoint, visitorId } from "./collect.ts";
import { collect, type Env } from "./index.ts";

const hosts = parseHosts("continuousdisintegration.com, www.continuousdisintegration.com");
const chromeDesktop =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const safariIphone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

describe("parseBeacon", () => {
  it("reads a landing pageview with campaign and external referrer", () => {
    const beacon = parseBeacon(
      JSON.stringify({ p: "/posts/uv-python/?x=1#top", l: "es", r: "https://www.google.com/", q: "?utm_source=Newsletter&utm_medium=email" }),
      hosts,
    );
    assert.deepEqual(beacon, {
      event: "pageview",
      path: "/posts/uv-python/",
      locale: "es",
      referrerHost: "google.com",
      utmSource: "newsletter",
      utmMedium: "email",
      utmCampaign: "",
      detail: "",
      kind: "load",
      value: 0,
      entry: true,
    });
  });

  it("adds the trailing slash the site uses to page paths", () => {
    assert.equal(parseBeacon(JSON.stringify({ p: "/posts/a" }), hosts)?.path, "/posts/a/");
    assert.equal(parseBeacon(JSON.stringify({ p: "/feed.xml" }), hosts)?.path, "/feed.xml");
  });

  it("treats the blog's own pages as internal referrers", () => {
    const beacon = parseBeacon(JSON.stringify({ p: "/en/", k: "nav", r: "https://continuousdisintegration.com/" }), hosts);
    assert.equal(beacon?.referrerHost, "");
    assert.equal(beacon?.kind, "nav");
    assert.equal(beacon?.entry, false);
  });

  it("keeps custom events with detail and value", () => {
    const beacon = parseBeacon(JSON.stringify({ e: "read", p: "/posts/a/", d: "article", v: 75 }), hosts);
    assert.equal(beacon?.event, "read");
    assert.equal(beacon?.value, 75);
    assert.equal(beacon?.kind, "");
    assert.equal(beacon?.entry, false);
  });

  it("rejects malformed input", () => {
    for (const body of ["", "nope", "[]", "null", '{"p":"https://evil.example/"}', '{"p":"//evil"}', '{"e":"Bad Name","p":"/"}']) {
      assert.equal(parseBeacon(body, hosts), null, body);
    }
  });

  it("clamps values and strips control characters", () => {
    const beacon = parseBeacon(JSON.stringify({ e: "click", p: "/", d: "a\u0000b\nc", v: 1e12, l: "fr" }), hosts);
    assert.equal(beacon?.detail, "abc");
    assert.equal(beacon?.value, 1e6);
    assert.equal(beacon?.locale, "");
  });
});

describe("client detection", () => {
  it("classifies user agents", () => {
    assert.deepEqual([device(chromeDesktop), browser(chromeDesktop), os(chromeDesktop)], ["desktop", "Chrome", "Linux"]);
    assert.deepEqual([device(safariIphone), browser(safariIphone), os(safariIphone)], ["mobile", "Safari", "iOS"]);
  });

  it("flags bots and empty user agents", () => {
    assert.equal(isBot(null), true);
    assert.equal(isBot("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"), true);
    assert.equal(isBot("Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/142.0.0.0 Safari/537.36"), true);
    assert.equal(isBot(chromeDesktop), false);
  });

  it("checks the Origin header", () => {
    assert.equal(originAllowed("https://www.continuousdisintegration.com", hosts), true);
    assert.equal(originAllowed("https://evil.example", hosts), false);
    assert.equal(originAllowed(null, hosts), false);
  });
});

describe("visitorId", () => {
  const day = new Date("2026-12-03T10:00:00Z");
  it("is stable within a day and rotates the next one", async () => {
    const a = await visitorId("salt", "203.0.113.7", chromeDesktop, day);
    assert.match(a, /^[0-9a-f]{24}$/);
    assert.equal(await visitorId("salt", "203.0.113.7", chromeDesktop, new Date("2026-12-03T23:59:00Z")), a);
    assert.notEqual(await visitorId("salt", "203.0.113.7", chromeDesktop, new Date("2026-12-04T00:00:00Z")), a);
    assert.notEqual(await visitorId("other", "203.0.113.7", chromeDesktop, day), a);
  });
  it("is empty without a salt", async () => {
    assert.equal(await visitorId(undefined, "203.0.113.7", chromeDesktop, day), "");
  });
});

describe("collect", () => {
  function env(points: unknown[]): Env {
    return {
      ASSETS: {} as Env["ASSETS"],
      STATS: { writeDataPoint: (point: unknown) => points.push(point) } as Env["STATS"],
      ALLOWED_HOSTS: "continuousdisintegration.com",
      ANALYTICS_SALT: "salt",
    };
  }
  function beacon(headers: Record<string, string>, body = JSON.stringify({ p: "/", l: "es" })) {
    return new Request("https://continuousdisintegration.com/a/e", {
      method: "POST",
      headers: { Origin: "https://continuousdisintegration.com", "User-Agent": chromeDesktop, "CF-Connecting-IP": "203.0.113.7", ...headers },
      body,
    });
  }

  it("writes one data point in the documented layout", async () => {
    const points: unknown[] = [];
    const response = await collect(beacon({}), env(points));
    assert.equal(response.status, 204);
    assert.equal(points.length, 1);
    const point = points[0] as ReturnType<typeof toDataPoint>;
    assert.deepEqual(point.indexes, ["pageview"]);
    assert.equal(point.blobs.length, 14);
    assert.deepEqual(point.blobs.slice(0, 8), ["pageview", "/", "es", "", "", "desktop", "Chrome", "Linux"]);
    assert.match(point.blobs[8], /^[0-9a-f]{24}$/);
    assert.deepEqual(point.doubles, [1, 0, 1]);
  });

  it("drops foreign origins and bots without telling them", async () => {
    const points: unknown[] = [];
    assert.equal((await collect(beacon({ Origin: "https://evil.example" }), env(points))).status, 204);
    assert.equal((await collect(beacon({ "User-Agent": "curl/8.5.0" }), env(points))).status, 204);
    assert.equal((await collect(beacon({}, "x".repeat(5000)), env(points))).status, 204);
    assert.equal(points.length, 0);
  });

  it("only accepts POST", async () => {
    const response = await collect(new Request("https://continuousdisintegration.com/a/e"), env([]));
    assert.equal(response.status, 405);
  });
});
