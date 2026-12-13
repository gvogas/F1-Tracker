import { pgTable, text, uuid } from "drizzle-orm/pg-core";
import { drivers, teams } from "./reference.js";

// user_id mirrors Supabase auth.users.id; that table is outside our schema, so no FK.
export const userFavourites = pgTable("user_favourites", {
  userId: uuid("user_id").primaryKey(),
  driverId: text("driver_id").references(() => drivers.id),
  teamId: text("team_id").references(() => teams.id),
}).enableRLS();
