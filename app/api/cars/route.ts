import { db } from "@/db";
import { cars } from "@/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { sanitizeCar } from "@/game/config";

export const dynamic = "force-dynamic";

const validOwner = (v: unknown): v is string => typeof v === "string" && /^[\w-]{8,64}$/.test(v);

export async function GET(req: Request) {
  const owner = new URL(req.url).searchParams.get("owner");
  if (!validOwner(owner)) return Response.json({ error: "Invalid owner" }, { status: 400 });
  const rows = await db.select().from(cars).where(eq(cars.ownerId, owner)).orderBy(desc(cars.id)).limit(30);
  return Response.json({ cars: rows.map((r) => ({ id: r.id, config: sanitizeCar(r.config) })) });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!validOwner(body?.owner)) return Response.json({ error: "Invalid owner" }, { status: 400 });
  const owned = await db.select({ id: cars.id }).from(cars).where(eq(cars.ownerId, body.owner));
  if (owned.length >= 30) return Response.json({ error: "Garage is full (30 cars). Delete one first." }, { status: 400 });
  const [row] = await db.insert(cars).values({ ownerId: body.owner, config: sanitizeCar(body.config) }).returning();
  return Response.json({ id: row.id });
}

export async function DELETE(req: Request) {
  const q = new URL(req.url).searchParams;
  const owner = q.get("owner");
  const id = Number(q.get("id"));
  if (!validOwner(owner) || !Number.isInteger(id)) return Response.json({ error: "Invalid request" }, { status: 400 });
  await db.delete(cars).where(and(eq(cars.id, id), eq(cars.ownerId, owner)));
  return Response.json({ ok: true });
}
