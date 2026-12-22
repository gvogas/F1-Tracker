import { customType, integer, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { sessions } from "./calendar.js";
import { drivers } from "./reference.js";

const int2Array = (name: string) =>
  customType<{ data: number[]; driverData: number[] }>({
    dataType: () => "smallint[]",
  })(name);
const int4Array = (name: string) =>
  customType<{ data: number[]; driverData: number[] }>({
    dataType: () => "integer[]",
  })(name);

const keyCols = () => ({
  sessionKey: integer("session_key")
    .notNull()
    .references(() => sessions.sessionKey, { onDelete: "cascade" }),
  driverId: text("driver_id")
    .notNull()
    .references(() => drivers.id),
  t0: timestamp("t0", { withTimezone: true, mode: "date" }).notNull(),
  n: integer("n").notNull(),
});

export const locationChunks = pgTable(
  "location_chunks",
  {
    ...keyCols(),
    xs: int2Array("xs").notNull(),
    ys: int2Array("ys").notNull(),
    dt: int2Array("dt").notNull(),
  },
  (t) => [primaryKey({ columns: [t.sessionKey, t.driverId, t.t0] })],
).enableRLS();

export const carChunks = pgTable(
  "car_chunks",
  {
    ...keyCols(),
    // ms since the previous sample, as in location_chunks: car_data is not evenly spaced.
    dt: int2Array("dt").notNull(),
    speed: int2Array("speed").notNull(),
    throttle: int2Array("throttle").notNull(),
    brake: int2Array("brake").notNull(),
    gear: int2Array("gear").notNull(),
    rpm: int4Array("rpm").notNull(),
    drs: int2Array("drs").notNull(),
  },
  (t) => [primaryKey({ columns: [t.sessionKey, t.driverId, t.t0] })],
).enableRLS();
