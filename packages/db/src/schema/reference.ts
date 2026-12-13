import { doublePrecision, jsonb, pgTable, text } from "drizzle-orm/pg-core";

export const circuits = pgTable("circuits", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  locality: text("locality"),
  country: text("country"),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  outline: jsonb("outline"),
  outlineLength: doublePrecision("outline_length"),
  openf1Transform: jsonb("openf1_transform"),
}).enableRLS();

export const teams = pgTable("teams", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  colour: text("colour"),
}).enableRLS();

export const drivers = pgTable("drivers", {
  id: text("id").primaryKey(),
  code: text("code"),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  nationality: text("nationality"),
  headshotUrl: text("headshot_url"),
}).enableRLS();
