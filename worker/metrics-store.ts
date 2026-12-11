import { DAY_MS, DETAIL_EVENTS, dayTime, oldestDay, response, utcDay, type Hit } from "./metrics.ts";

type SqlValue = string | number | Uint8Array;
type Storage = {
  sql: { exec(query: string, ...args: SqlValue[]): Iterable<Record<string, unknown>> };
  transactionSync<T>(callback: () => T): T;
  getAlarm(): Promise<number | null>;
  setAlarm(time: number): Promise<void>;
};

const MAX_VALUES_PER_DAY = 100;
// Values chosen by the browser. Page paths are checked against the published site instead.
const DYNAMIC_DIMENSIONS = new Set([
  "referrer", "utm_source", "utm_medium", "utm_campaign", ...DETAIL_EVENTS,
]);

/** One SQLite-backed Durable Object for the whole site: daily counters, no individual visits. */
export class Metrics {
  private readonly storage: Storage;
  private lastPurge = "";

  constructor(state: { storage: Storage }) {
    this.storage = state.storage;
    this.storage.sql.exec(`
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
    `);
  }

  private purge(day: string, now: number) {
    if (this.lastPurge === day) return;
    const { sql } = this.storage;
    this.storage.transactionSync(() => {
      if ([...sql.exec("DELETE FROM daily_salt WHERE day < ? RETURNING day", day)].length) {
        sql.exec("DELETE FROM seen");
      }
      sql.exec("DELETE FROM totals WHERE day < ?", oldestDay(now));
      sql.exec("DELETE FROM counts WHERE day < ?", oldestDay(now));
    });
    this.lastPurge = day;
  }

  private async scheduleCleanup(day: string, now: number) {
    const next = dayTime(day) + DAY_MS;
    const pending = await this.storage.getAlarm();
    if (pending === null || pending <= now) await this.storage.setAlarm(next);
  }

  private increment(day: string, dimension: string, value: string, amount = 1) {
    const { sql } = this.storage;
    if (DYNAMIC_DIMENSIONS.has(dimension) &&
      ![...sql.exec("SELECT 1 FROM counts WHERE day = ? AND dimension = ? AND value = ?", day, dimension, value)].length) {
      const [row] = sql.exec("SELECT COUNT(*) AS size FROM counts WHERE day = ? AND dimension = ?", day, dimension);
      if (Number(row.size) >= MAX_VALUES_PER_DAY) value = "(otros)";
    }
    sql.exec(`INSERT INTO counts VALUES (?, ?, ?, ?)
      ON CONFLICT(day, dimension, value) DO UPDATE SET count = count + excluded.count`, day, dimension, value, amount);
  }

  private async visitorDigest(day: string, visitor: number[]) {
    const { sql } = this.storage;
    let [row] = sql.exec("SELECT secret FROM daily_salt WHERE day = ?", day);
    if (!row) {
      sql.exec("INSERT INTO daily_salt VALUES (?, ?)", day, crypto.getRandomValues(new Uint8Array(32)));
      [row] = sql.exec("SELECT secret FROM daily_salt WHERE day = ?", day);
    }
    const key = await crypto.subtle.importKey("raw", row.secret as ArrayBuffer, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", key, Uint8Array.from(visitor)));
  }

  private async record(hit: Hit, visitor: number[] | undefined) {
    const { sql } = this.storage;
    // Recheck the day after the async hash; a request spanning midnight must use the new salt.
    for (;;) {
      const now = Date.now();
      const day = utcDay(now);
      this.purge(day, now);
      await this.scheduleCleanup(day, now);
      if (utcDay(Date.now()) !== day) continue;
      const digest = hit.kind === "view" && visitor ? await this.visitorDigest(day, visitor) : null;
      if (utcDay(Date.now()) !== day) continue;
      this.storage.transactionSync(() => {
        if (hit.kind === "event") {
          this.increment(day, hit.name, hit.value, hit.amount);
          return;
        }
        const unique = digest ? [...sql.exec("INSERT OR IGNORE INTO seen VALUES (?) RETURNING 1", digest)].length : 0;
        sql.exec(`INSERT INTO totals VALUES (?, 1, ?)
          ON CONFLICT(day) DO UPDATE SET views = views + 1, visitors = visitors + excluded.visitors`, day, unique);
        for (const [dimension, value] of hit.dimensions) this.increment(day, dimension, value);
      });
      return;
    }
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method === "POST") {
      const { hit, visitor } = await request.json() as { hit: Hit; visitor?: number[] };
      await this.record(hit, visitor);
      return response(204);
    }
    const { searchParams } = new URL(request.url);
    const from = searchParams.get("desde")!;
    const to = searchParams.get("hasta")!;
    const { sql } = this.storage;
    const now = Date.now();
    this.purge(utcDay(now), now);
    const days = [...sql.exec("SELECT * FROM totals WHERE day BETWEEN ? AND ? ORDER BY day", from, to)];
    const counts = [...sql.exec(`SELECT dimension, value, SUM(count) AS count FROM counts
      WHERE day BETWEEN ? AND ? GROUP BY dimension, value ORDER BY dimension, count DESC, value`, from, to)];
    return response(200, { from, to, days, counts });
  }

  async alarm() {
    const now = Date.now();
    const day = utcDay(now);
    this.purge(day, now);
    const { sql } = this.storage;
    if ([...sql.exec("SELECT 1 FROM counts LIMIT 1")].length) {
      await this.storage.setAlarm(dayTime(day) + DAY_MS);
    }
  }
}
