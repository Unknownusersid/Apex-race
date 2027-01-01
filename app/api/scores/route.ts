import { db } from "@/db";
import { raceTimes } from "@/db/schema";
import { asc, eq } from "drizzle-orm";
import { MAPS } from "@/game/maps";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const map = new URL(req.url).searchParams.get("map") ?? MAPS[0].id;
  const rows = await db.select().from(raceTimes).where(eq(raceTimes.map, map)).orderBy(asc(raceTimes.totalMs)).limit(8);
  return Response.json({ scores: rows });
}

export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  const ms = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 8000 && v < 3_600_000 ? Math.round(v) : null);
  const total = ms(b?.totalMs);
  const lap = ms(b?.bestLapMs);
  if (!total || !lap || !MAPS.some((m) => m.id === b.map)) return Response.json({ error: "Invalid time" }, { status: 400 });
  await db.insert(raceTimes).values({
    map: b.map,
    player: String(b.player || "Driver").slice(0, 20),
    car: String(b.car || "Car").slice(0, 24),
    totalMs: total,
    bestLapMs: lap,
  });
  return Response.json({ ok: true });
}
