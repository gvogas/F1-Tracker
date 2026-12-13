export { createDb, type DbClient } from "./client.js";
export type Db = import("./client.js").DbClient["db"];
export * as schema from "./schema/index.js";
