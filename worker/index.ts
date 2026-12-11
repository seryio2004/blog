// Cloudflare Worker in front of the static blog.
//
// wrangler.jsonc sends only /api/* here first (`run_worker_first`); every other
// request is served by Static Assets as before. Requests that match no asset
// also end up here, and are handed back to Static Assets for the usual 404.

import { createMetricsWorker } from "./metrics.ts";

export { Metrics } from "./metrics-store.ts";

export default createMetricsWorker();
