import { M4, V3, identity, mul, norm } from "./math";
import { MeshData, STRIDE } from "./mesh";

export type ModelMaterial = {
  name: string;
  color: V3;
  metal: number;
  rough: number;
  coat: number;
  emissive: V3;
  image?: ImageBitmap;
};
export type ModelPart = { data: MeshData; material: ModelMaterial; wheel: number };
export type CarModel = {
  parts: ModelPart[];
  wheels: ({ pivot: V3; front: boolean } | null)[];
  min: V3;
  max: V3;
  triangles: number;
};

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

export async function parseGLB(buffer: ArrayBuffer, flip = false): Promise<CarModel> {
  const dv = new DataView(buffer);
  if (buffer.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error("Not a binary .glb file");
  let off = 12;
  let json: any;
  let bin: ArrayBuffer | undefined;
  while (off + 8 <= buffer.byteLength) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const chunk = buffer.slice(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    else if (type === 0x004e4942) bin = chunk;
    off += 8 + len;
  }
  if (!json || !bin) throw new Error("GLB is missing its JSON or binary chunk");
  const req: string[] = json.extensionsRequired ?? [];
  if (req.some((e) => /draco|meshopt|basisu/i.test(e)))
    throw new Error("Compressed GLB (Draco / Meshopt / KTX2) is not supported — export without compression.");
  const bytes = new DataView(bin);

  const read = (index: number): { a: number[]; n: number } => {
    const acc = json.accessors[index];
    const n = COMPONENTS[acc.type];
    const out: number[] = new Array(acc.count * n).fill(0);
    if (acc.bufferView === undefined) return { a: out, n };
    const bv = json.bufferViews[acc.bufferView];
    const size = ({ 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 } as any)[acc.componentType];
    const stride = bv.byteStride || size * n;
    const start = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    for (let i = 0; i < acc.count; i++)
      for (let c = 0; c < n; c++) {
        const p = start + i * stride + c * size;
        let v: number;
        switch (acc.componentType) {
          case 5126: v = bytes.getFloat32(p, true); break;
          case 5125: v = bytes.getUint32(p, true); break;
          case 5123: v = bytes.getUint16(p, true); if (acc.normalized) v /= 65535; break;
          case 5122: v = bytes.getInt16(p, true); if (acc.normalized) v = Math.max(v / 32767, -1); break;
          case 5121: v = bytes.getUint8(p); if (acc.normalized) v /= 255; break;
          default: v = bytes.getInt8(p); if (acc.normalized) v = Math.max(v / 127, -1);
        }
        out[i * n + c] = v;
      }
    return { a: out, n };
  };

  const images = new Map<number, Promise<ImageBitmap | undefined>>();
  const image = (tex: number): Promise<ImageBitmap | undefined> => {
    const src = json.textures?.[tex]?.source;
    if (src === undefined) return Promise.resolve(undefined);
    if (!images.has(src)) {
      const img = json.images[src];
      if (img.bufferView === undefined) images.set(src, Promise.resolve(undefined));
      else {
        const bv = json.bufferViews[img.bufferView];
        const blob = new Blob([bin!.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength)], { type: img.mimeType });
        images.set(src, createImageBitmap(blob, { resizeWidth: 512, resizeHeight: 512 }).catch(() => undefined));
      }
    }
    return images.get(src)!;
  };

  type Raw = { pos: number[]; nor: number[]; uv: number[]; col: number[]; idx: number[]; mat: number; wheelNode: boolean };
  const raws: Raw[] = [];
  let triangles = 0;

  const local = (node: any): M4 => {
    if (node.matrix) return new Float32Array(node.matrix);
    const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
    const [sx, sy, sz] = node.scale ?? [1, 1, 1];
    const [tx, ty, tz] = node.translation ?? [0, 0, 0];
    return new Float32Array([
      (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
      tx, ty, tz, 1,
    ]);
  };

  const visit = (id: number, parent: M4, inWheel: boolean, depth: number) => {
    if (depth > 64) return;
    const node = json.nodes[id];
    const m = mul(parent, local(node));
    const label = `${node.name ?? ""} ${json.meshes?.[node.mesh]?.name ?? ""}`;
    const wheelNode = inWheel || (/wheel|tire|tyre|(^|[^a-z])rim/i.test(label) && !/steer|arch|well|spare/i.test(label));
    if (node.mesh !== undefined) {
      for (const prim of json.meshes[node.mesh].primitives) {
        if ((prim.mode ?? 4) !== 4 || prim.attributes.POSITION === undefined) continue;
        const P = read(prim.attributes.POSITION).a;
        const count = P.length / 3;
        const idx = prim.indices !== undefined ? read(prim.indices).a : Array.from({ length: count }, (_, i) => i);
        triangles += idx.length / 3;
        if (triangles > 350000) throw new Error("Model is too heavy for low-end PCs (over 350k triangles).");
        const det =
          m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
        if (det < 0) for (let i = 0; i + 2 < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
        const pos: number[] = new Array(P.length);
        for (let i = 0; i < count; i++) {
          const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
          for (let k = 0; k < 3; k++) pos[i * 3 + k] = m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
        }
        let nor: number[];
        if (prim.attributes.NORMAL !== undefined) {
          const N = read(prim.attributes.NORMAL).a;
          // inverse-transpose via cofactors
          const c = [
            m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8],
            m[2] * m[9] - m[1] * m[10], m[0] * m[10] - m[2] * m[8], m[1] * m[8] - m[0] * m[9],
            m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4],
          ];
          const s = det < 0 ? -1 : 1;
          nor = new Array(N.length);
          for (let i = 0; i < count; i++) {
            const x = N[i * 3], y = N[i * 3 + 1], z = N[i * 3 + 2];
            const n = norm([
              s * (c[0] * x + c[3] * y + c[6] * z),
              s * (c[1] * x + c[4] * y + c[7] * z),
              s * (c[2] * x + c[5] * y + c[8] * z),
            ]);
            nor[i * 3] = n[0];
            nor[i * 3 + 1] = n[1];
            nor[i * 3 + 2] = n[2];
          }
        } else {
          nor = new Array(P.length).fill(0);
          for (let i = 0; i + 2 < idx.length; i += 3) {
            const [a, b, d] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3];
            const u = [0, 1, 2].map((k) => pos[b + k] - pos[a + k]);
            const v = [0, 1, 2].map((k) => pos[d + k] - pos[a + k]);
            const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
            for (const q of [a, b, d]) for (let k = 0; k < 3; k++) nor[q + k] += n[k];
          }
        }
        const uv = prim.attributes.TEXCOORD_0 !== undefined ? read(prim.attributes.TEXCOORD_0).a : new Array(count * 2).fill(0);
        let col: number[] = new Array(count * 3).fill(1);
        if (prim.attributes.COLOR_0 !== undefined) {
          const c = read(prim.attributes.COLOR_0);
          col = col.map((_, i) => c.a[Math.floor(i / 3) * c.n + (i % 3)]);
        }
        raws.push({ pos, nor, uv, col, idx, mat: prim.material ?? -1, wheelNode });
      }
    }
    for (const child of node.children ?? []) visit(child, m, wheelNode, depth + 1);
  };
  const roots: number[] = json.scenes?.[json.scene ?? 0]?.nodes ?? json.nodes.map((_: any, i: number) => i);
  roots.forEach((r) => visit(r, identity(), false, 0));
  if (!raws.length) throw new Error("No triangle meshes found in this GLB");

  // normalise: length along Z = 4.4 m, centred, sitting on the ground
  const bounds = () => {
    const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
    for (const r of raws)
      for (let i = 0; i < r.pos.length; i++) {
        const k = i % 3;
        if (r.pos[i] < lo[k]) lo[k] = r.pos[i];
        if (r.pos[i] > hi[k]) hi[k] = r.pos[i];
      }
    return { lo, hi };
  };
  let b = bounds();
  const sideways = b.hi[0] - b.lo[0] > b.hi[2] - b.lo[2];
  const turn = (a: number[]) => {
    for (let i = 0; i < a.length; i += 3) {
      let x = a[i], z = a[i + 2];
      if (sideways) [x, z] = [-z, x];
      if (flip) [x, z] = [-x, -z];
      a[i] = x;
      a[i + 2] = z;
    }
  };
  raws.forEach((r) => {
    turn(r.pos);
    turn(r.nor);
  });
  b = bounds();
  const s = 4.4 / Math.max(1e-6, b.hi[2] - b.lo[2]);
  const off3 = [(b.lo[0] + b.hi[0]) / 2, b.lo[1], (b.lo[2] + b.hi[2]) / 2];
  raws.forEach((r) => {
    for (let i = 0; i < r.pos.length; i++) r.pos[i] = (r.pos[i] - off3[i % 3]) * s;
  });
  b = bounds();
  const width = b.hi[0] - b.lo[0];

  // group wheels into four corners
  const corner = (r: Raw) => {
    if (!r.wheelNode) return -1;
    const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (let i = 0; i < r.pos.length; i += 3) {
      lo[0] = Math.min(lo[0], r.pos[i]);
      hi[0] = Math.max(hi[0], r.pos[i]);
      lo[1] = Math.min(lo[1], r.pos[i + 2]);
      hi[1] = Math.max(hi[1], r.pos[i + 2]);
    }
    if (hi[0] - lo[0] > width * 0.6 || hi[1] - lo[1] > 1.6) return -1;
    return ((lo[1] + hi[1]) / 2 > 0 ? 0 : 2) + ((lo[0] + hi[0]) / 2 > 0 ? 0 : 1);
  };
  const corners = raws.map(corner);
  const wheels = [0, 1, 2, 3].map((w) => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    raws.forEach((r, j) => {
      if (corners[j] !== w) return;
      for (let i = 0; i < r.pos.length; i++) {
        lo[i % 3] = Math.min(lo[i % 3], r.pos[i]);
        hi[i % 3] = Math.max(hi[i % 3], r.pos[i]);
      }
    });
    if (lo[0] === Infinity) return null;
    return { pivot: [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2) as V3, front: w < 2 };
  });

  const material = async (i: number): Promise<ModelMaterial> => {
    const m = json.materials?.[i] ?? {};
    const pbr = m.pbrMetallicRoughness ?? {};
    const base = pbr.baseColorFactor ?? [0.8, 0.8, 0.8, 1];
    const strength = m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
    const blend = m.alphaMode === "BLEND";
    return {
      name: m.name ?? "",
      color: blend ? [base[0] * 0.15, base[1] * 0.15, base[2] * 0.18] : [base[0], base[1], base[2]],
      metal: pbr.metallicFactor ?? 1,
      rough: blend ? 0.05 : pbr.roughnessFactor ?? 1,
      coat: m.extensions?.KHR_materials_clearcoat?.clearcoatFactor ?? (blend ? 1 : 0),
      emissive: ((m.emissiveFactor ?? [0, 0, 0]) as number[]).map((v) => v * strength) as V3,
      image: pbr.baseColorTexture ? await image(pbr.baseColorTexture.index) : undefined,
    };
  };

  // merge primitives sharing material + wheel to keep draw calls low
  const groups = new Map<string, { raws: Raw[]; wheel: number; mat: number }>();
  raws.forEach((r, j) => {
    const key = `${r.mat}:${corners[j]}`;
    if (!groups.has(key)) groups.set(key, { raws: [], wheel: corners[j], mat: r.mat });
    groups.get(key)!.raws.push(r);
  });
  const parts: ModelPart[] = [];
  for (const g of groups.values()) {
    const nv = g.raws.reduce((n, r) => n + r.pos.length / 3, 0);
    const ni = g.raws.reduce((n, r) => n + r.idx.length, 0);
    const v = new Float32Array(nv * STRIDE);
    const idx = new Uint32Array(ni);
    const pivot = g.wheel >= 0 ? wheels[g.wheel]!.pivot : [0, 0, 0];
    let base = 0, at = 0;
    for (const r of g.raws) {
      const n = r.pos.length / 3;
      for (let i = 0; i < n; i++)
        v.set(
          [
            r.pos[i * 3] - pivot[0], r.pos[i * 3 + 1] - pivot[1], r.pos[i * 3 + 2] - pivot[2],
            r.nor[i * 3], r.nor[i * 3 + 1], r.nor[i * 3 + 2],
            r.uv[i * 2], r.uv[i * 2 + 1],
            r.col[i * 3], r.col[i * 3 + 1], r.col[i * 3 + 2],
          ],
          (base + i) * STRIDE,
        );
      for (const q of r.idx) idx[at++] = q + base;
      base += n;
    }
    parts.push({ data: { v, i: idx }, material: await material(g.mat), wheel: g.wheel });
  }
  return { parts, wheels, min: b.lo, max: b.hi, triangles };
}
