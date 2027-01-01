import { V3, clamp, fbm, lerp, rng, smooth } from "./math";
import { Builder } from "./mesh";
import type { Draw, Light, Material, Mesh, Renderer } from "./renderer";
import type { MapDef } from "./maps";
import * as T from "./textures";

export type Sample = { x: number; y: number; z: number; tx: number; tz: number; s: number; curve: number };

export type World = {
  draws: Draw[];
  lamps: Light[];
  samples: Sample[];
  length: number;
  pads: number[];
  meshes: Mesh[];
  textures: WebGLTexture[];
};

export function sampleTrack(map: MapDef): { samples: Sample[]; length: number } {
  const P = map.points;
  const n = P.length;
  const dense: V3[] = [];
  for (let i = 0; i < n; i++) {
    const p = [P[(i + n - 1) % n], P[i], P[(i + 1) % n], P[(i + 2) % n]];
    for (let k = 0; k < 40; k++) {
      const t = k / 40, t2 = t * t, t3 = t2 * t;
      const at = (c: number) =>
        0.5 * (2 * p[1][c] + (-p[0][c] + p[2][c]) * t + (2 * p[0][c] - 5 * p[1][c] + 4 * p[2][c] - p[3][c]) * t2 +
          (-p[0][c] + 3 * p[1][c] - 3 * p[2][c] + p[3][c]) * t3);
      dense.push([at(0), at(2), at(1)]);
    }
  }
  // resample evenly (~2 m)
  const cum = [0];
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1], b = dense[i % dense.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[2] - a[2]));
  }
  const length = cum[cum.length - 1];
  const count = Math.round(length / 2);
  const pts: V3[] = [];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const s = (i / count) * length;
    while (cum[j + 1] < s) j++;
    const a = dense[j], b = dense[(j + 1) % dense.length];
    const t = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
    pts.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]);
  }
  const samples: Sample[] = pts.map((p, i) => {
    const a = pts[(i + count - 1) % count], b = pts[(i + 1) % count];
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    return { x: p[0], y: p[1], z: p[2], tx: (b[0] - a[0]) / l, tz: (b[2] - a[2]) / l, s: (i / count) * length, curve: 0 };
  });
  for (let i = 0; i < count; i++) {
    const a = samples[(i + count - 6) % count], b = samples[(i + 6) % count];
    samples[i].curve = Math.atan2(a.tz * b.tx - a.tx * b.tz, a.tx * b.tx + a.tz * b.tz) / 24;
  }
  return { samples, length };
}

export function buildWorld(r: Renderer, map: MapDef): World {
  const { samples, length } = sampleTrack(map);
  const count = samples.length;
  const w = map.width;
  const rand = rng(map.id.length * 7919 + map.points.length);
  const world: World = { draws: [], lamps: [], samples, length, pads: [], meshes: [], textures: [] };

  const tex = (p: T.Pixels, srgb = false) => {
    const t = r.texture(p, srgb);
    world.textures.push(t);
    return t;
  };
  const gNormal = tex(T.groundNormal());
  const gAlbedo = tex(T.groundAlbedo(), true);
  const concrete = tex(T.concreteAlbedo(), true);
  const panel = tex(T.panelNormal());
  const rough = tex(T.asphaltRough());
  const theme = map.theme;

  const mats: Record<string, Material> = {
    road: {
      albedo: tex(T.roadAlbedo(theme === "canyon", theme === "alpine"), true), normal: tex(T.asphaltNormal()), rough,
      color: [1, 1, 1], metal: 0, roughness: 0.72, detail: [4, 3], mode: 1, normalStrength: 0.45,
    },
    ground: {
      albedo: theme === "city" || theme === "harbor" ? concrete : gAlbedo,
      normal: theme === "city" || theme === "harbor" ? panel : gNormal, color: map.ground, metal: 0,
      roughness: theme === "alpine" ? 0.55 : theme === "city" || theme === "harbor" ? 0.75 : 0.92, normalStrength: theme === "city" || theme === "harbor" ? 0.35 : 0.7,
    },
    concrete: { albedo: concrete, normal: panel, rough, color: [0.8, 0.8, 0.82], metal: 0, roughness: 0.8 },
    plain: { color: [1, 1, 1], metal: 0, roughness: 0.75, normal: gNormal, normalStrength: 0.5 },
    metal: { color: [1, 1, 1], metal: 0.85, roughness: 0.35, rough },
    gloss: { color: [1, 1, 1], metal: 0.35, roughness: 0.3, coat: 0.6, normal: panel, normalStrength: 0.6 },
    glow: { color: [0.02, 0.02, 0.02], metal: 0, roughness: 0.5, emissive: [3.5, 3.5, 3.5] },
    water: { normal: tex(T.waterNormal()), color: [0.01, 0.06, 0.09], metal: 0, roughness: 0.04, mode: 2 },
  };
  if (theme === "city") {
    [3, 11, 29].forEach((seed, i) => {
      const f = T.facade(seed);
      mats["facade" + i] = {
        albedo: tex(f.albedo, true), emissiveMap: tex(f.emissive, true), normal: panel, color: [0.32, 0.34, 0.42],
        metal: 0.3, roughness: 0.3, emissive: [2.2, 2.2, 2.2], normalStrength: 0.5,
      };
    });
  }

  // geometry batched per material and 140 m cell, so frustum culling works
  const cells = new Map<string, { b: Builder; mat: string; shadow: boolean }>();
  const get = (mat: string, x: number, z: number, shadow = true): Builder => {
    const key = `${mat}|${Math.floor(x / 140)}|${Math.floor(z / 140)}|${shadow}`;
    let c = cells.get(key);
    if (!c) cells.set(key, (c = { b: new Builder(), mat, shadow }));
    return c.b;
  };

  const side = (i: number, off: number, lift = 0): V3 => {
    const s = samples[((i % count) + count) % count];
    return [s.x + s.tz * off, s.y + lift, s.z - s.tx * off];
  };

  // ---- road, kerbs, barriers ----
  for (let i = 0; i < count; i++) {
    const a = samples[i];
    const v0 = (i * 2) / 14, v1 = ((i + 1) * 2) / 14;
    get("road", a.x, a.z, false).quad(side(i, w, 0.02), side(i, -w, 0.02), side(i + 1, -w, 0.02), side(i + 1, w, 0.02),
      [1, 1, 1], [0, v0, 1, v0, 1, v1, 0, v1]);
    const curvy = Math.abs(a.curve) > 0.008;
    for (const k of [1, -1]) {
      const kerb: V3 = curvy ? (i % 4 < 2 ? [0.7, 0.03, 0.03] : [0.85, 0.85, 0.85]) : [0.12, 0.12, 0.13];
      const q = (o0: number, o1: number, y0: number, y1: number, b: Builder, c: V3) => {
        const p0 = side(i, o0 * k, y0), p1 = side(i, o1 * k, y1), p2 = side(i + 1, o1 * k, y1), p3 = side(i + 1, o0 * k, y0);
        if (k > 0) b.quad(p1, p0, p3, p2, c);
        else b.quad(p0, p1, p2, p3, c);
      };
      q(w, w + 1.1, 0.07, 0.04, get("plain", a.x, a.z, false), kerb);
      q(w + 1.1, w + 2.6, 0.04, -0.2, get("concrete", a.x, a.z, false), [0.55, 0.55, 0.58]);
      // barrier
      const rail = get(theme === "city" || theme === "harbor" ? "concrete" : "metal", a.x, a.z);
      if (theme === "city" || theme === "harbor") {
        q(w + 2.2, w + 2.2, 0, 0.85, rail, [0.8, 0.8, 0.85]);
        if (i % 6 < 3) q(w + 2.18, w + 2.18, 0.62, 0.72, get("glow", a.x, a.z, false),
          theme === "city" ? (k > 0 ? [1, 0.08, 0.55] : [0.05, 0.7, 1]) : [1, 0.5, 0.05]);
      } else {
        q(w + 2.3, w + 2.3, 0.45, 0.8, rail, [0.75, 0.76, 0.78]);
        if (i % 3 === 0) rail.box(side(i, k * (w + 2.38), 0.4), [0.14, 0.8, 0.14], [0.3, 0.3, 0.32]);
      }
    }
  }

  // ---- terrain ----
  const coarse = samples.filter((_, i) => i % 3 === 0);
  const nearest = (x: number, z: number) => {
    let best = 1e12, y = 0;
    for (const s of coarse) {
      const d = (s.x - x) ** 2 + (s.z - z) ** 2;
      if (d < best) {
        best = d;
        y = s.y;
      }
    }
    return { d: Math.sqrt(best), y };
  };
  const EXT = 440, STEP = 6.5;
  const N = Math.ceil((EXT * 2) / STEP);
  const heights = new Float32Array((N + 1) * (N + 1));
  const relief = { city: 0, harbor: 0, coast: 14, alpine: 70, canyon: 34 }[theme];
  for (let j = 0; j <= N; j++)
    for (let i = 0; i <= N; i++) {
      const x = -EXT + i * STEP, z = -EXT + j * STEP;
      const { d, y } = nearest(x, z);
      let far = relief * smooth(0.3, 0.85, fbm(x * 0.012, z * 0.012, 4));
      if (theme === "canyon") far = Math.round(far / 9) * 9;
      if (theme === "coast") far = x > 40 ? far : lerp(far, -9, smooth(230, 290, -x));
      far += smooth(300, 430, Math.max(Math.abs(x), Math.abs(z))) * relief * 0.8;
      let h = lerp(y - 0.5, far + (theme === "city" || theme === "harbor" ? -0.35 : y * 0.35), smooth(w + 9, w + 55, d));
      if (theme === "coast") h = lerp(h, -9, smooth(250, 330, -x) * smooth(w + 6, w + 30, d));
      heights[j * (N + 1) + i] = h;
    }
  const height = (x: number, z: number) => {
    const fx = clamp((x + EXT) / STEP, 0, N - 0.001), fz = clamp((z + EXT) / STEP, 0, N - 0.001);
    const i = Math.floor(fx), j = Math.floor(fz);
    const at = (a: number, b: number) => heights[b * (N + 1) + a];
    return lerp(lerp(at(i, j), at(i + 1, j), fx - i), lerp(at(i, j + 1), at(i + 1, j + 1), fx - i), fz - j);
  };
  {
    const normalAt = (i: number, j: number): V3 => {
      const at = (a: number, b: number) => heights[clamp(b, 0, N) * (N + 1) + clamp(a, 0, N)];
      const nx = at(i - 1, j) - at(i + 1, j), nz = at(i, j - 1) - at(i, j + 1), ny = 2 * STEP;
      const l = Math.hypot(nx, ny, nz);
      return [nx / l, ny / l, nz / l];
    };
    const CH = 18;
    for (let cj = 0; cj < N; cj += CH)
      for (let ci = 0; ci < N; ci += CH) {
        const b = new Builder();
        const ni = Math.min(CH, N - ci), nj = Math.min(CH, N - cj);
        for (let j = 0; j <= nj; j++)
          for (let i = 0; i <= ni; i++) {
            const gi = ci + i, gj = cj + j;
            const x = -EXT + gi * STEP, z = -EXT + gj * STEP;
            const h = heights[gj * (N + 1) + gi];
            const nor = normalAt(gi, gj);
            let c: V3 = [1, 1, 1];
            const v = 0.8 + fbm(x * 0.05, z * 0.05, 3) * 0.45;
            c = [v, v, v];
            if (theme === "alpine" && nor[1] < 0.8) c = [0.22 * v, 0.22 * v, 0.24 * v];
            if (theme === "canyon") {
              const band = 0.75 + 0.35 * Math.abs(Math.sin(h * 0.45));
              c = [v * band, v * band * (nor[1] < 0.85 ? 0.8 : 1.05), v * band * 0.9];
            }
            if (theme === "coast" && h > 9) c = [0.45 * v, 0.62 * v, 0.35 * v];
            b.vert([x, h, z], nor, x / 9, z / 9, c);
          }
        for (let j = 0; j < nj; j++)
          for (let i = 0; i < ni; i++) {
            const a = j * (ni + 1) + i, d = a + ni + 1;
            b.i.push(a, d, a + 1, a + 1, d, d + 1);
          }
        const mesh = r.mesh(b.data());
        world.meshes.push(mesh);
        world.draws.push({ mesh, mat: mats.ground });
      }
  }
  if (theme === "coast" || theme === "harbor") {
    const b = new Builder();
    const y = theme === "coast" ? -3.5 : -0.2;
    const x0 = theme === "coast" ? -900 : -900, x1 = theme === "coast" ? -200 : 900;
    const z0 = theme === "coast" ? -900 : 205, z1 = 900;
    b.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]);
    const mesh = r.mesh(b.data());
    world.meshes.push(mesh);
    world.draws.push({ mesh, mat: mats.water });
  }

  // ---- lamps ----
  const lampEvery = map.night ? 18 : 44;
  for (let i = 8, k = 1; i < count; i += lampEvery, k = -k) {
    const s = samples[i];
    const base = side(i, k * (w + 3.2));
    const head = side(i, k * (w - 0.4), 7.4);
    const b = get("metal", s.x, s.z);
    b.cone(base, 0.16, 0.11, 7.6, 6, [0.25, 0.26, 0.3]);
    const mid: V3 = [(base[0] + head[0]) / 2, s.y + 7.55, (base[2] + head[2]) / 2];
    b.box(mid, [0.1, 0.1, w * 0 + 3.6], [0.25, 0.26, 0.3], Math.atan2(head[0] - base[0], head[2] - base[2]));
    const tint: V3 = theme === "city" && k < 0 ? [0.1, 0.75, 1] : theme === "city" ? [1, 0.2, 0.7] : [1, 0.75, 0.4];
    get("glow", s.x, s.z, false).box(head, [0.7, 0.16, 0.7], tint, 0, 0, true);
    if (map.night) {
      const c = map.lampColor;
      world.lamps.push({
        p: [head[0], head[1] - 0.6, head[2]], r: 30,
        c: theme === "city" ? [tint[0] * 16, tint[1] * 16, tint[2] * 16] : c,
      });
    }
  }

  // ---- start gantry & checkered line ----
  {
    const s = samples[0];
    const yaw = Math.atan2(s.tx, s.tz);
    for (const k of [1, -1]) get("metal", s.x, s.z).box(side(0, k * (w + 2.8), 3.4), [0.5, 6.8, 0.5], [0.3, 0.32, 0.36], yaw);
    get("metal", s.x, s.z).box([s.x, s.y + 7, s.z], [(w + 3) * 2, 1.1, 0.5], [0.12, 0.12, 0.15], yaw);
    for (let k = -8; k <= 8; k++) {
      const p = side(0, (k * w) / 9, 7);
      get("glow", s.x, s.z, false).box([p[0] - s.tx * 0.3, p[1], p[2] - s.tz * 0.3], [0.45, 0.45, 0.08], k % 2 ? [1, 1, 1] : [1, 0.05, 0.1], yaw);
    }
    const cellsN = 16, cw = (w * 2) / cellsN;
    for (let k = 0; k < cellsN; k++)
      for (let row = 0; row < 2; row++) {
        const o = -w + k * cw;
        const p = (off: number, along: number): V3 => {
          const q = side(0, off, 0.04);
          return [q[0] + s.tx * along, q[1], q[2] + s.tz * along];
        };
        const c: V3 = (k + row) % 2 ? [0.9, 0.9, 0.9] : [0.02, 0.02, 0.02];
        get("plain", s.x, s.z, false).quad(p(o + cw, row * cw), p(o, row * cw), p(o, (row + 1) * cw), p(o + cw, (row + 1) * cw), c);
      }
  }

  // ---- boost pads ----
  for (const f of [0.18, 0.47, 0.76]) {
    const i = Math.floor(count * f);
    world.pads.push(i);
    const s = samples[i];
    for (let k = 0; k < 3; k++) {
      const p = (off: number, along: number): V3 => [
        s.x + s.tz * off + s.tx * (along + k * 2), s.y + 0.06, s.z - s.tx * off + s.tz * (along + k * 2),
      ];
      const b = get("glow", s.x, s.z, false);
      b.quad(p(0, 0.8), p(-2.6, -0.8), p(-2.6, 0), p(0, 1.6), [0.05, 0.9, 1]);
      b.quad(p(2.6, -0.8), p(0, 0.8), p(0, 1.6), p(2.6, 0), [0.05, 0.9, 1]);
    }
  }

  // ---- scenery ----
  const freeSpot = (min: number, max: number) => {
    for (let t = 0; t < 30; t++) {
      const i = Math.floor(rand() * count);
      const k = rand() < 0.5 ? -1 : 1;
      const off = k * (w + min + rand() * (max - min));
      const p = side(i, off);
      if (nearest(p[0], p[2]).d > w + min - 1) return { p, yaw: Math.atan2(samples[i].tx, samples[i].tz) };
    }
    return null;
  };
  const scatter = (n: number, min: number, max: number, fn: (x: number, y: number, z: number, yaw: number) => void) => {
    for (let i = 0; i < n; i++) {
      const s = freeSpot(min, max);
      if (s) fn(s.p[0], height(s.p[0], s.p[2]), s.p[2], s.yaw);
    }
  };
  const rock = (x: number, y: number, z: number, size: number, c: V3) =>
    get("plain", x, z).cone([x, y - size * 0.2, z], size, size * (0.3 + rand() * 0.4), size * (0.6 + rand()), 7, c, rand);

  if (theme === "city") {
    const placed: [number, number, number][] = [];
    const neon: V3[] = [[1, 0.05, 0.55], [0.05, 0.8, 1], [1, 0.6, 0.05], [0.55, 0.1, 1], [0.1, 1, 0.4]];
    for (let t = 0; t < 1400 && placed.length < 210; t++) {
      const x = (rand() - 0.5) * 620, z = (rand() - 0.5) * 620;
      const bw = 12 + rand() * 16, bd = 12 + rand() * 16;
      const rad = Math.hypot(bw, bd) / 2;
      if (nearest(x, z).d < w + 4 + rad || placed.some((p) => Math.hypot(p[0] - x, p[1] - z) < p[2] + rad * 0.8)) continue;
      placed.push([x, z, rad]);
      const h = 14 + rand() * rand() * 70;
      const b = get("facade" + Math.floor(rand() * 3), x, z);
      b.box([x, h / 2 - 0.4, z], [bw, h, bd], [1, 1, 1], 0, 24);
      get("concrete", x, z).box([x, h, z], [bw * 0.6, 1.6, bd * 0.6], [0.2, 0.2, 0.24]);
      if (rand() < 0.55) {
        const c = neon[Math.floor(rand() * neon.length)];
        const g = get("glow", x, z, false);
        if (rand() < 0.5) g.box([x, h - 0.6, z], [bw + 0.3, 0.3, bd + 0.3], c);
        else {
          g.box([x + bw / 2 + 0.15, h * 0.5, z + bd * 0.3], [0.2, h * 0.7, 0.35], c);
          g.box([x - bw / 2 - 0.15, 6 + rand() * 5, z], [0.2, 2.6, bd * 0.6], c);
          g.box([x, 6 + rand() * 5, z + bd / 2 + 0.15], [bw * 0.6, 2, 0.2], neon[Math.floor(rand() * neon.length)]);
        }
      }
    }
  }
  if (theme === "harbor") {
    const cols: V3[] = [[0.55, 0.08, 0.05], [0.05, 0.25, 0.5], [0.7, 0.45, 0.04], [0.06, 0.35, 0.2], [0.4, 0.4, 0.43]];
    scatter(230, 6, 60, (x, y, z, yaw) => {
      const n = 1 + Math.floor(rand() * 3);
      for (let k = 0; k < n; k++)
        get("gloss", x, z).box([x, y + 1.3 + k * 2.65, z], [2.6, 2.6, 8], cols[Math.floor(rand() * cols.length)], yaw, 6);
    });
    for (let i = 0; i < 9; i++) {
      const x = -260 + i * 65, z = 198;
      const b = get("metal", x, z);
      for (const dx of [-7, 7]) b.box([x + dx, 14, z + 6], [1.2, 28, 1.2], [0.75, 0.4, 0.03]);
      b.box([x, 28.5, z - 3], [16, 1.4, 1.4], [0.75, 0.4, 0.03]);
      b.box([x, 29.5, z + 8], [1.4, 1.4, 34], [0.75, 0.4, 0.03]);
      get("glow", x, z, false).box([x, 30.6, z - 8], [0.7, 0.7, 0.7], [1, 0.05, 0.05]);
    }
    scatter(16, 20, 70, (x, y, z) => {
      get("metal", x, z).cone([x, y, z], 6, 6, 9, 14, [0.5, 0.55, 0.6]);
      get("glow", x, z, false).box([x, y + 9.4, z], [0.5, 0.5, 0.5], [0.1, 1, 0.8]);
    });
  }
  if (theme === "coast") {
    scatter(190, 5, 45, (x, y, z) => {
      if (y < -3) return;
      const b = get("plain", x, z);
      let px = x, py = y;
      const lean = (rand() - 0.5) * 0.5, h = 5 + rand() * 4;
      for (let k = 0; k < 4; k++) {
        b.cone([px, py - 0.1, z], 0.3 - k * 0.04, 0.25 - k * 0.04, h / 4 + 0.15, 6, [0.28, 0.17, 0.08]);
        px += lean * (k / 2);
        py += h / 4;
      }
      for (let f = 0; f < 7; f++) {
        const a = (f / 7) * Math.PI * 2 + rand();
        const dx = Math.cos(a), dz = Math.sin(a);
        const root: V3 = [px, py, z];
        const mid: V3 = [px + dx * 1.8, py + 0.7, z + dz * 1.8];
        const tip: V3 = [px + dx * 3.6, py - 0.7, z + dz * 3.6];
        const l: V3 = [mid[0] - dz * 0.55, mid[1] - 0.15, mid[2] + dx * 0.55];
        const rr: V3 = [mid[0] + dz * 0.55, mid[1] - 0.15, mid[2] - dx * 0.55];
        const g: V3 = [0.05, 0.22 + rand() * 0.1, 0.05];
        b.tri(root, l, mid, g);
        b.tri(root, mid, rr, g);
        b.tri(mid, l, tip, g);
        b.tri(mid, tip, rr, g);
      }
    });
    scatter(70, 5, 80, (x, y, z) => rock(x, y, z, 1 + rand() * 3, [0.3, 0.22, 0.17]));
    scatter(28, 16, 60, (x, y, z, yaw) => {
      if (y < -2) return;
      const h = 3.5 + rand() * 3;
      get("concrete", x, z).box([x, y + h / 2, z], [8, h, 6], [1.1, 0.95, 0.82], yaw, 4);
      get("gloss", x, z).box([x, y + h + 0.3, z], [8.8, 0.6, 6.8], [0.55, 0.14, 0.07], yaw);
    });
  }
  if (theme === "alpine") {
    scatter(520, 4.5, 70, (x, y, z) => {
      const h = 5 + rand() * 7;
      const b = get("plain", x, z);
      b.cone([x, y - 0.2, z], 0.3, 0.25, h * 0.25, 5, [0.14, 0.08, 0.04]);
      for (let k = 0; k < 3; k++) {
        const base = y + h * (0.18 + k * 0.24);
        b.cone([x, base, z], h * (0.27 - k * 0.06), 0, h * 0.36, 8, [0.025, 0.11, 0.08]);
        b.cone([x, base + h * 0.2, z], h * (0.13 - k * 0.028), 0, h * 0.165, 8, [0.75, 0.8, 0.9]);
      }
    });
    scatter(80, 4.5, 40, (x, y, z) => rock(x, y, z, 0.8 + rand() * 2.5, [0.25, 0.27, 0.3]));
  }
  if (theme === "canyon") {
    scatter(46, 22, 110, (x, y, z) => {
      const size = 6 + rand() * 14;
      let cy = y - 2;
      for (let k = 0; k < 3; k++) {
        const h = size * (0.35 + rand() * 0.45);
        get("plain", x, z).cone([x, cy, z], size * (1 - k * 0.22), size * (0.85 - k * 0.22), h, 9,
          k % 2 ? [0.66, 0.27, 0.12] : [0.45, 0.14, 0.07], rand);
        cy += h;
      }
    });
    scatter(230, 4.5, 45, (x, y, z) => rock(x, y, z, 0.4 + rand() * 1.8, [0.45, 0.19, 0.09]));
    scatter(110, 5, 35, (x, y, z, yaw) => {
      const h = 2 + rand() * 2.5, c: V3 = [0.08, 0.27, 0.1];
      const b = get("plain", x, z);
      b.cone([x, y - 0.2, z], 0.34, 0.26, h, 8, c);
      const ax = Math.cos(yaw), az = -Math.sin(yaw);
      for (const k of [1, -1]) {
        b.box([x + ax * k * 0.5, y + h * 0.45, z + az * k * 0.5], [0.8, 0.26, 0.26], c, yaw);
        b.cone([x + ax * k * 0.85, y + h * 0.45 - 0.1, z + az * k * 0.85], 0.18, 0.14, h * 0.35, 7, c);
      }
    });
  }

  for (const c of cells.values()) {
    if (c.b.empty) continue;
    const mesh = r.mesh(c.b.data());
    world.meshes.push(mesh);
    world.draws.push({ mesh, mat: mats[c.mat], shadow: c.shadow });
  }
  // sort by material to reduce state changes
  const order = Object.values(mats);
  world.draws.sort((a, b) => order.indexOf(a.mat) - order.indexOf(b.mat));
  return world;
}

export function disposeWorld(r: Renderer, w: World) {
  w.meshes.forEach((m) => r.freeMesh(m));
  w.textures.forEach((t) => r.freeTexture(t));
}
