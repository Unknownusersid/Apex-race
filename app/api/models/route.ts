import { db } from "@/db";
import { carModels } from "@/db/schema";
import { count, desc } from "drizzle-orm";

export const dynamic = "force-dynamic";

const MAX_BYTES = 4 * 1024 * 1024;

export async function GET() {
  const rows = await db
    .select({ id: carModels.id, name: carModels.name, size: carModels.size })
    .from(carModels)
    .orderBy(desc(carModels.id))
    .limit(60);
  return Response.json({ models: rows });
}

export async function POST(req: Request) {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES + 64 * 1024)
    return Response.json({ error: "Model must be under 4 MB" }, { status: 413 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return Response.json({ error: "No file uploaded" }, { status: 400 });
  if (file.size > MAX_BYTES) return Response.json({ error: "Model must be under 4 MB" }, { status: 413 });
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.length < 20 || buf.toString("ascii", 0, 4) !== "glTF")
    return Response.json({ error: "Only binary .glb files are accepted" }, { status: 400 });
  const [{ n }] = await db.select({ n: count() }).from(carModels);
  if (n >= 100) return Response.json({ error: "Model library is full" }, { status: 400 });
  const name = String(form?.get("name") || file.name.replace(/\.glb$/i, "")).slice(0, 32);
  const [row] = await db
    .insert(carModels)
    .values({ name, data: buf.toString("base64"), size: buf.length, flip: form?.get("flip") === "1" })
    .returning({ id: carModels.id });
  return Response.json({ id: row.id });
}
