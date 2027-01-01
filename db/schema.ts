import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp } from "drizzle-orm/pg-core";

export const cars = pgTable(
  "cars",
  {
    id: serial("id").primaryKey(),
    ownerId: text("owner_id").notNull(),
    config: jsonb("config").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("cars_owner_idx").on(t.ownerId)],
);

export const carModels = pgTable("car_models", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  data: text("data").notNull(), // base64 encoded GLB
  size: integer("size").notNull(),
  flip: boolean("flip").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const raceTimes = pgTable(
  "race_times",
  {
    id: serial("id").primaryKey(),
    map: text("map").notNull(),
    player: text("player").notNull(),
    car: text("car").notNull(),
    totalMs: integer("total_ms").notNull(),
    bestLapMs: integer("best_lap_ms").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("race_times_map_idx").on(t.map, t.totalMs)],
);

export const rooms = pgTable("rooms", {
  code: text("code").primaryKey(),
  map: text("map").notNull(),
  startAt: bigint("start_at", { mode: "number" }).notNull().default(0),
});

export const roomPlayers = pgTable(
  "room_players",
  {
    room: text("room").notNull(),
    playerId: text("player_id").notNull(),
    name: text("name").notNull(),
    car: jsonb("car").notNull(),
    state: jsonb("state"),
    joinedAt: bigint("joined_at", { mode: "number" }).notNull(),
    seenAt: bigint("seen_at", { mode: "number" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.room, t.playerId] })],
);
