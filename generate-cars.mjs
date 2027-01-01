// Generates the built-in car models as standard binary glTF files in public/models.
import { mkdirSync, writeFileSync } from "node:fs";

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => {
  const l = Math.hypot(...a) || 1;
  return a.map((v) => v / l);
};

const MATS = {
  paint: { c: [0.8, 0.03, 0.04], m: 0.55, r: 0.32, coat: 1 },
  glass: { c: [0.015, 0.025, 0.035], m: 0.3, r: 0.05, coat: 1 },
  trim: { c: [0.02, 0.02, 0.024], m: 0.2, r: 0.55 },
  rubber: { c: [0.012, 0.012, 0.012], m: 0, r: 0.9 },
  rim: { c: [0.65, 0.67, 0.7], m: 1, r: 0.25 },
  chrome: { c: [0.8, 0.8, 0.82], m: 1, r: 0.12 },
  headlight: { c: [0.9, 0.9, 1], m: 0, r: 0.1, e: [5, 4.6, 3.8] },
  taillight: { c: [0.5, 0.01, 0.01], m: 0, r: 0.2, e: [3.5, 0.05, 0.03] },
};

class Node {
  constructor(name, pos = [0, 0, 0]) {
    this.name = name;
    this.pos = pos;
    this.tris = {};
  }
  tri(mat, a, b, c, out) {
    const n = cross(sub(b, a), sub(c, a));
    if (Math.hypot(...n) < 1e-7) return;
    if (out && dot(n, out) < 0) [b, c] = [c, b];
    (this.tris[mat] ||= []).push([a, b, c]);
  }
  quad(mat, a, b, c, d, out) {
    this.tri(mat, a, b, c, out);
    this.tri(mat, a, c, d, out);
  }
  box(mat, [x, y, z], [w, h, l]) {
    const p = (i, j, k) => [x + (i * w) / 2, y + (j * h) / 2, z + (k * l) / 2];
    this.quad(mat, p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1), [0, 0, 1]);
    this.quad(mat, p(-1, -1, -1), p(1, -1, -1), p(1, 1, -1), p(-1, 1, -1), [0, 0, -1]);
    this.quad(mat, p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1), [1, 0, 0]);
    this.quad(mat, p(-1, -1, -1), p(-1, 1, -1), p(-1, 1, 1), p(-1, -1, 1), [-1, 0, 0]);
    this.quad(mat, p(-1, 1, -1), p(1, 1, -1), p(1, 1, 1), p(-1, 1, 1), [0, 1, 0]);
    this.quad(mat, p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1), [0, -1, 0]);
  }
}

/** smooth interpolation of keyframes [z, ...values] */
function sample(keys, z) {
  let i = 0;
  while (i < keys.length - 2 && z > keys[i + 1][0]) i++;
  const a = keys[i], b = keys[i + 1];
  let t = Math.min(1, Math.max(0, (z - a[0]) / (b[0] - a[0])));
  return a.slice(1).map((v, k) => v + (b[k + 1] - v) * t);
}

function wheel(name, pos, R, W, side, spokes) {
  const n = new Node(name, pos);
  const SEG = 22;
  const rr = R * 0.7;
  const prof = [[-W / 2, rr], [-W / 2, R - 0.05], [-W * 0.34, R], [W * 0.34, R], [W / 2, R - 0.05], [W / 2, rr]];
  const P = (x, r, a) => [x, Math.cos(a) * r, Math.sin(a) * r];
  for (let s = 0; s < SEG; s++) {
    const a = (s / SEG) * Math.PI * 2, b = ((s + 1) / SEG) * Math.PI * 2, m = (a + b) / 2;
    for (let k = 0; k < prof.length - 1; k++) {
      const [x0, r0] = prof[k], [x1, r1] = prof[k + 1];
      const out = k === 0 ? [-1, 0, 0] : k === 4 ? [1, 0, 0] : [(x0 + x1) * 2, Math.cos(m), Math.sin(m)];
      n.quad("rubber", P(x0, r0, a), P(x0, r0, b), P(x1, r1, b), P(x1, r1, a), out);
    }
    // rim lip, barrel, inner disc
    const o = side * W * 0.5;
    n.quad("rim", P(o, rr, a), P(o, rr, b), P(o, rr * 0.86, b), P(o, rr * 0.86, a), [side, 0, 0]);
    n.tri("trim", [side * W * 0.18, 0, 0], P(side * W * 0.18, rr, a), P(side * W * 0.18, rr, b), [side, 0, 0]);
    n.tri("chrome", [side * W * 0.56, 0, 0], P(o, rr * 0.2, a), P(o, rr * 0.2, b), [side, 0, 0]);
  }
  for (let s = 0; s < spokes; s++) {
    const a = (s / spokes) * Math.PI * 2;
    const d = 0.13;
    n.quad("rim", P(side * W * 0.47, rr * 0.12, a - 0.6), P(side * W * 0.45, rr * 0.9, a - d * 0.7),
      P(side * W * 0.45, rr * 0.9, a + d * 0.7), P(side * W * 0.47, rr * 0.12, a + 0.6), [side, 0, 0]);
  }
  return n;
}

function car(spec) {
  const body = new Node("body");
  const { L, lower, cabin, R, track, wb, clear } = spec;
  const N = 56;
  const zs = Array.from({ length: N + 1 }, (_, i) => -L / 2 + (L * i) / N);
  const ring = (z) => {
    const [w, top] = sample(lower, z);
    let yb = clear;
    for (const zw of wb) {
      const ra = R + 0.08, dz = Math.abs(z - zw);
      if (dz < ra) yb = Math.max(yb, R + Math.sqrt(ra * ra - dz * dz));
    }
    yb = Math.min(yb, top - 0.12);
    const belt = top - 0.07;
    const h = belt - yb;
    return [[0, yb], [w * 0.86, yb], [w * 0.985, yb + h * 0.22], [w, yb + h * 0.7], [w * 0.94, belt], [w * 0.7, top], [0, top + 0.025]];
  };
  const loft = (node, zlist, ringFn, matFn) => {
    for (let i = 0; i < zlist.length - 1; i++) {
      const z0 = zlist[i], z1 = zlist[i + 1];
      const a = ringFn(z0), b = ringFn(z1);
      for (let k = 0; k < a.length - 1; k++)
        for (const s of [1, -1]) {
          const mx = (a[k][0] + a[k + 1][0]) / 2, my = (a[k][1] + a[k + 1][1]) / 2;
          const cy = (a[0][1] + a[a.length - 1][1]) / 2;
          node.quad(matFn(k, (z0 + z1) / 2),
            [a[k][0] * s, a[k][1], z0], [a[k + 1][0] * s, a[k + 1][1], z0],
            [b[k + 1][0] * s, b[k + 1][1], z1], [b[k][0] * s, b[k][1], z1],
            [mx * s * 0.6, (my - cy) * 1.4, 0]);
        }
    }
    for (const [z, dir] of [[zlist[0], -1], [zlist.at(-1), 1]]) {
      const r = ringFn(z);
      const c = [0, (r[0][1] + r.at(-1)[1]) / 2, z];
      for (let k = 0; k < r.length - 1; k++)
        for (const s of [1, -1]) node.tri(matFn(k, z), c, [r[k][0] * s, r[k][1], z], [r[k + 1][0] * s, r[k + 1][1], z], [0, 0, dir]);
    }
  };
  loft(body, zs, ring, (k) => (k < 2 ? "trim" : "paint"));

  if (cabin) {
    const c0 = cabin[0][0], c1 = cabin.at(-1)[0];
    const czs = Array.from({ length: 29 }, (_, i) => c0 + ((c1 - c0) * i) / 28);
    const cring = (z) => {
      const [roof, bw, rw] = sample(cabin, z);
      const base = sample(lower, z)[1] - 0.04;
      const top = Math.max(roof, base + 0.01);
      return [[bw, base], [(bw + rw) / 2 + 0.02, base + (top - base) * 0.55], [rw, top - 0.04], [rw * 0.6, top], [0, top + 0.012]];
    };
    const [r0, r1] = spec.roof;
    loft(body, czs, cring, (k, z) => (z > r0 && z < r1 && k >= 1 ? "paint" : "glass"));
  }
  const [fw, ft] = sample(lower, L / 2 - 0.02);
  const [bw, bt] = sample(lower, -L / 2 + 0.02);
  for (const s of [1, -1]) {
    body.box("headlight", [s * fw * 0.66, ft - 0.13, L / 2 + 0.005], [fw * 0.36, 0.07, 0.04]);
    body.box("taillight", [s * bw * 0.62, bt - 0.16, -L / 2 - 0.005], [bw * 0.46, 0.08, 0.04]);
    body.box("chrome", [s * bw * 0.45, clear + 0.14, -L / 2 - 0.03], [0.16, 0.11, 0.1]);
    if (spec.mirrorZ !== undefined) {
      const [w, t] = sample(lower, spec.mirrorZ);
      body.box("trim", [s * (w + 0.04), t, spec.mirrorZ], [0.16, 0.04, 0.06]);
      body.box("paint", [s * (w + 0.14), t + 0.06, spec.mirrorZ], [0.14, 0.11, 0.18]);
    }
  }
  body.box("trim", [0, clear + 0.17, L / 2 + 0.01], [fw * 1.2, 0.18, 0.05]);
  body.box("trim", [0, clear + 0.03, L / 2 - 0.08], [fw * 1.85, 0.05, 0.3]);
  body.box("trim", [0, clear + 0.06, -L / 2 + 0.1], [bw * 1.7, 0.12, 0.3]);
  spec.extra?.(body);

  const wheels = [];
  const W = spec.tireW;
  [["wheel_fl", 1, wb[1]], ["wheel_fr", -1, wb[1]], ["wheel_rl", 1, wb[0]], ["wheel_rr", -1, wb[0]]].forEach(([name, s, z]) =>
    wheels.push(wheel(name, [s * track, R, z], R, W, s, spec.spokes)));
  return [body, ...wheels];
}

const SPECS = {
  apex: {
    L: 4.5, R: 0.36, tireW: 0.34, track: 0.86, wb: [-1.45, 1.4], clear: 0.16, spokes: 7, mirrorZ: 0.55,
    lower: [[-2.25, 0.9, 0.82], [-1.5, 1.02, 0.92], [-0.6, 0.9, 0.8], [0.6, 0.94, 0.74], [1.45, 0.99, 0.72], [2.25, 0.72, 0.44]],
    cabin: [[-1.6, 0.86, 0.66, 0.4], [-0.55, 1.14, 0.76, 0.52], [0.15, 1.13, 0.76, 0.52], [1.15, 0.7, 0.66, 0.42]],
    roof: [-0.65, 0.2],
    extra: (b) => {
      for (const s of [1, -1]) b.box("trim", [s * 0.93, 0.55, -0.55], [0.06, 0.26, 0.6]);
      b.box("trim", [0, 0.9, -1.7], [1.0, 0.03, 0.5]);
    },
  },
  coupe: {
    L: 4.4, R: 0.37, tireW: 0.3, track: 0.81, wb: [-1.35, 1.38], clear: 0.2, spokes: 5, mirrorZ: 0.55,
    lower: [[-2.2, 0.82, 0.84], [-1.4, 0.93, 0.93], [-0.4, 0.88, 0.86], [0.8, 0.9, 0.84], [1.6, 0.9, 0.77], [2.2, 0.76, 0.6]],
    cabin: [[-1.7, 0.9, 0.7, 0.45], [-0.75, 1.3, 0.77, 0.58], [0.1, 1.31, 0.77, 0.58], [1.0, 0.82, 0.73, 0.5]],
    roof: [-0.8, 0.18],
  },
  muscle: {
    L: 4.7, R: 0.39, tireW: 0.34, track: 0.83, wb: [-1.45, 1.5], clear: 0.23, spokes: 5, mirrorZ: 0.65,
    lower: [[-2.35, 0.9, 0.95], [-1.5, 0.96, 0.98], [0, 0.93, 0.93], [1.4, 0.95, 0.93], [2.35, 0.9, 0.82]],
    cabin: [[-1.45, 0.97, 0.74, 0.5], [-0.95, 1.38, 0.8, 0.62], [0.05, 1.4, 0.8, 0.62], [0.65, 0.93, 0.76, 0.52]],
    roof: [-1.0, 0.1],
    extra: (b) => {
      b.box("trim", [0, 0.99, 1.35], [0.55, 0.12, 0.8]);
      for (const s of [1, -1]) {
        b.box("trim", [s * 0.2, 1.425, -0.45], [0.16, 0.012, 0.95]);
        b.box("chrome", [s * 0.95, 0.27, 0], [0.09, 0.09, 1.8]);
      }
    },
  },
  rally: {
    L: 4.0, R: 0.38, tireW: 0.28, track: 0.82, wb: [-1.27, 1.27], clear: 0.27, spokes: 8, mirrorZ: 0.55,
    lower: [[-2.0, 0.86, 1.0], [-1.3, 0.93, 1.02], [0, 0.89, 0.95], [1.2, 0.91, 0.92], [2.0, 0.8, 0.72]],
    cabin: [[-1.98, 1.2, 0.76, 0.6], [-1.6, 1.52, 0.8, 0.66], [0.1, 1.52, 0.8, 0.66], [1.0, 0.94, 0.76, 0.52]],
    roof: [-1.55, 0.18],
    extra: (b) => {
      b.box("trim", [0, 1.57, -0.2], [0.5, 0.09, 0.45]);
      b.box("paint", [0, 1.53, -1.85], [1.3, 0.05, 0.4]);
      for (let i = -2; i <= 2; i++) b.box("headlight", [i * 0.2, 0.82, 1.99], [0.13, 0.13, 0.05]);
      for (const s of [1, -1]) for (const z of [-1.75, 0.8]) b.box("trim", [s * 0.93, 0.35, z], [0.06, 0.4, 0.06]);
    },
  },
  truck: {
    L: 4.8, R: 0.47, tireW: 0.38, track: 0.93, wb: [-1.55, 1.55], clear: 0.42, spokes: 6, mirrorZ: 0.9,
    lower: [[-2.4, 0.95, 1.18], [-0.6, 0.97, 1.18], [1.3, 0.96, 1.22], [2.4, 0.9, 1.06]],
    cabin: [[-0.5, 1.82, 0.85, 0.74], [-0.3, 1.95, 0.87, 0.76], [0.75, 1.94, 0.87, 0.74], [1.4, 1.22, 0.83, 0.62]],
    roof: [-0.45, 0.8],
    extra: (b) => {
      for (const s of [1, -1]) {
        b.box("paint", [s * 0.91, 1.32, -1.5], [0.11, 0.3, 1.75]);
        b.box("chrome", [s * 0.99, 0.46, 0], [0.14, 0.07, 1.9]);
      }
      b.box("paint", [0, 1.32, -2.34], [1.75, 0.3, 0.1]);
      b.box("trim", [0, 1.19, -1.5], [1.7, 0.03, 1.7]);
      b.box("chrome", [0, 2.04, 0.55], [1.2, 0.07, 0.1]);
      for (let i = -2; i <= 2; i++) b.box("headlight", [i * 0.23, 2.05, 0.61], [0.14, 0.08, 0.03]);
    },
  },
  formula: {
    L: 4.6, R: 0.36, tireW: 0.4, track: 0.92, wb: [-1.6, 1.55], clear: 0.12, spokes: 6,
    lower: [[-2.0, 0.28, 0.5], [-1.0, 0.55, 0.62], [-0.1, 0.6, 0.6], [0.5, 0.34, 0.62], [1.6, 0.22, 0.46], [2.3, 0.1, 0.26]],
    cabin: [[-1.6, 0.6, 0.18, 0.08], [-0.5, 1.02, 0.24, 0.1], [-0.3, 0.74, 0.26, 0.16], [0.5, 0.62, 0.2, 0.12]],
    roof: [-1.7, -0.3],
    extra: (b) => {
      b.box("paint", [0, 0.18, 2.22], [1.9, 0.05, 0.42]);
      b.box("trim", [0, 0.9, -2.12], [1.4, 0.05, 0.45]);
      b.box("paint", [0, 1.02, -2.28], [1.4, 0.04, 0.2]);
      for (const s of [1, -1]) {
        b.box("trim", [s * 0.93, 0.26, 2.22], [0.05, 0.24, 0.5]);
        b.box("paint", [s * 0.72, 0.8, -2.15], [0.05, 0.45, 0.55]);
        b.box("trim", [s * 0.5, 0.36, 1.55], [0.75, 0.035, 0.06]);
        b.box("trim", [s * 0.55, 0.36, -1.6], [0.7, 0.05, 0.08]);
        b.box("trim", [s * 0.27, 0.92, 0.0], [0.05, 0.05, 0.75]);
      }
      b.box("trim", [0, 0.8, 0.38], [0.05, 0.28, 0.05]);
      b.box("trim", [0, 0.94, 0.38], [0.6, 0.05, 0.05]);
    },
  },
};

function writeGLB(nodes, path) {
  const json = {
    asset: { version: "2.0", generator: "apex-rush" },
    extensionsUsed: ["KHR_materials_clearcoat", "KHR_materials_emissive_strength"],
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes: [], meshes: [], accessors: [], bufferViews: [], materials: [], buffers: [],
  };
  const names = Object.keys(MATS);
  for (const n of names) {
    const m = MATS[n];
    const mat = { name: n, pbrMetallicRoughness: { baseColorFactor: [...m.c, 1], metallicFactor: m.m, roughnessFactor: m.r }, extensions: {} };
    if (m.coat) mat.extensions.KHR_materials_clearcoat = { clearcoatFactor: m.coat };
    if (m.e) {
      const k = Math.max(...m.e);
      mat.emissiveFactor = m.e.map((v) => v / k);
      mat.extensions.KHR_materials_emissive_strength = { emissiveStrength: k };
    }
    json.materials.push(mat);
  }
  const chunks = [];
  let offset = 0;
  const view = (typed, target) => {
    const buf = Buffer.from(typed.buffer);
    json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, target });
    chunks.push(buf);
    const pad = (4 - (buf.length % 4)) % 4;
    if (pad) chunks.push(Buffer.alloc(pad));
    offset += buf.length + pad;
    return json.bufferViews.length - 1;
  };
  for (const node of nodes) {
    // crease-angle smoothing across the whole node
    const key = (p) => p.map((v) => v.toFixed(3)).join();
    const adj = new Map();
    for (const list of Object.values(node.tris))
      for (const t of list) {
        const fn = norm(cross(sub(t[1], t[0]), sub(t[2], t[0])));
        for (const p of t) {
          const k = key(p);
          if (!adj.has(k)) adj.set(k, []);
          adj.get(k).push(fn);
        }
      }
    const primitives = [];
    for (const [mat, list] of Object.entries(node.tris)) {
      const pos = [], nor = [], idx = [], seen = new Map();
      for (const t of list) {
        const fn = norm(cross(sub(t[1], t[0]), sub(t[2], t[0])));
        for (const p of t) {
          const sum = [0, 0, 0];
          for (const o of adj.get(key(p))) if (dot(o, fn) > 0.72) o.forEach((v, i) => (sum[i] += v));
          const n = norm(sum);
          const k = key(p) + "|" + n.map((v) => v.toFixed(2)).join();
          if (!seen.has(k)) {
            seen.set(k, pos.length / 3);
            pos.push(...p);
            nor.push(...n);
          }
          idx.push(seen.get(k));
        }
      }
      const min = [0, 1, 2].map((c) => Math.min(...pos.filter((_, i) => i % 3 === c)));
      const max = [0, 1, 2].map((c) => Math.max(...pos.filter((_, i) => i % 3 === c)));
      const acc = (bv, componentType, count, type, extra = {}) => {
        json.accessors.push({ bufferView: bv, componentType, count, type, ...extra });
        return json.accessors.length - 1;
      };
      primitives.push({
        attributes: {
          POSITION: acc(view(new Float32Array(pos), 34962), 5126, pos.length / 3, "VEC3", { min, max }),
          NORMAL: acc(view(new Float32Array(nor), 34962), 5126, nor.length / 3, "VEC3"),
        },
        indices: acc(view(new Uint16Array(idx), 34963), 5123, idx.length, "SCALAR"),
        material: names.indexOf(mat),
      });
    }
    json.meshes.push({ name: node.name, primitives });
    json.nodes.push({ name: node.name, mesh: json.meshes.length - 1, translation: node.pos });
  }
  json.buffers.push({ byteLength: offset });
  let text = JSON.stringify(json);
  while (Buffer.byteLength(text) % 4) text += " ";
  const jb = Buffer.from(text);
  const bin = Buffer.concat(chunks);
  const head = (a, b) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(a, 0);
    h.writeUInt32LE(b, 4);
    return h;
  };
  const top = Buffer.alloc(12);
  top.writeUInt32LE(0x46546c67, 0);
  top.writeUInt32LE(2, 4);
  top.writeUInt32LE(12 + 8 + jb.length + 8 + bin.length, 8);
  writeFileSync(path, Buffer.concat([top, head(jb.length, 0x4e4f534a), jb, head(bin.length, 0x004e4942), bin]));
}

mkdirSync("public/models", { recursive: true });
for (const [name, spec] of Object.entries(SPECS)) {
  writeGLB(car(spec), `public/models/${name}.glb`);
  console.log("wrote", name);
}
