import { createDb } from "@slipstream/db";
import { startLive } from "./live/supervisor.js";

// Only the live channel, playing the latest stored race on a loop. It calls no upstream service,
// which suits working on the web app, and the end-to-end tests.

const url = process.env["DATABASE_URL"];
if (!url) {
  console.error("DATABASE_URL is required but not set");
  process.exit(1);
}
const client = createDb(url);
const live = await startLive({ db: client.db, sql: client.sql, feedUrl: null });

const shutdown = (): void => {
  void live
    .stop()
    .then(() => client.close())
    .finally(() => process.exit(0));
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
