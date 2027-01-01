import { db } from "@/db";
import { roomPlayers, rooms } from "@/db/schema";
import { and, asc, eq, lt } from "drizzle-orm";
import { sanitizeCar } from "@/game/config";
import { MAPS } from "@/game/maps";

export const dynamic = "force-dynamic";

const STALE_MS = 6000;
const MAX_PLAYERS = 8;

function cleanState(s: unknown) {
  if (!s || typeof s !== "object") return null;
  const o = s as Record<string, unknown>;
  const out: Record<string, number | null> = {};
  for (const k of ["x", "y", "z", "h", "v", "prog", "race"]) {
    if (typeof o[k] !== "number" || !Number.isFinite(o[k])) return null;
    out[k] = o[k] as number;
  }
  out.finish = typeof o.finish === "number" ? o.finish : null;
  return out;
}

/** One polling endpoint: heartbeat + state upload, returns everyone else in the room. */
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  const code = String(b?.room ?? "").toUpperCase();
  const id = String(b?.id ?? "");
  if (!/^[A-Z0-9]{3,8}$/.test(code) || !/^[\w-]{8,64}$/.test(id))
    return Response.json({ error: "Invalid room or player" }, { status: 400 });
  const now = Date.now();
  const mapId = MAPS.some((m) => m.id === b.map) ? (b.map as string) : MAPS[0].id;

  if (b.action === "leave") {
    await db.delete(roomPlayers).where(and(eq(roomPlayers.room, code), eq(roomPlayers.playerId, id)));
    return Response.json({ ok: true });
  }

  await db.delete(roomPlayers).where(lt(roomPlayers.seenAt, now - STALE_MS));
  await db.insert(rooms).values({ code, map: mapId }).onConflictDoNothing();

  let players = await db.select().from(roomPlayers).where(eq(roomPlayers.room, code)).orderBy(asc(roomPlayers.joinedAt), asc(roomPlayers.playerId));
  const mine = players.find((p) => p.playerId === id);
  if (!mine && players.length >= MAX_PLAYERS) return Response.json({ error: "Room is full" }, { status: 409 });
  if (!mine && players.length === 0) await db.update(rooms).set({ map: mapId, startAt: 0 }).where(eq(rooms.code, code));

  const values = {
    name: String(b.name || "Driver").slice(0, 20),
    car: sanitizeCar(b.car),
    state: cleanState(b.state),
    seenAt: now,
  };
  await db
    .insert(roomPlayers)
    .values({ room: code, playerId: id, joinedAt: now, ...values })
    .onConflictDoUpdate({ target: [roomPlayers.room, roomPlayers.playerId], set: values });
  if (!mine) players = [...players, { room: code, playerId: id, joinedAt: now, ...values }];

  const isHost = players[0]?.playerId === id;
  if (isHost && (b.action === "start" || b.action === "map")) {
    await db
      .update(rooms)
      .set(b.action === "start" ? { map: mapId, startAt: now + 5000 } : { map: mapId })
      .where(eq(rooms.code, code));
  }
  const [room] = await db.select().from(rooms).where(eq(rooms.code, code));

  return Response.json({
    now: Date.now(),
    map: room.map,
    startAt: room.startAt,
    host: isHost,
    slot: Math.max(0, players.findIndex((p) => p.playerId === id)),
    players: players
      .filter((p) => p.playerId !== id)
      .map((p) => ({ id: p.playerId, name: p.name, car: p.car, state: p.state })),
  });
}
