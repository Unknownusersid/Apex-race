import { db } from "@/db";
import { carModels } from "@/db/schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id < 1 || id > 2_000_000_000) return new Response("Not found", { status: 404 });
  const [row] = await db.select().from(carModels).where(eq(carModels.id, id));
  if (!row) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(Buffer.from(row.data, "base64")), {
    headers: {
      "content-type": "model/gltf-binary",
      "x-model-flip": row.flip ? "1" : "0",
      "cache-control": "private, max-age=3600",
    },
  });
}
