import { V3, norm, dot, noise } from "./math";

export type SkyDef = {
  zenith: V3;
  horizon: V3;
  ground: V3;
  cloud: V3;
  clouds: number;
  stars: number;
  sunDir: V3;
  sunColor: V3;
  /** emissive panels baked into the HDRI: [azimuth, elevation, width, height, r, g, b] */
  panels?: number[][];
};

export type Env = {
  levels: { w: number; h: number; data: Float32Array }[];
  sh: Float32Array;
};

function radiance(s: SkyDef, sun: V3, d: V3): V3 {
  const h = Math.max(d[1], 0);
  const t = Math.pow(h, 0.55);
  let c: V3 = [0, 1, 2].map((i) => s.horizon[i] + (s.zenith[i] - s.horizon[i]) * t) as V3;
  if (d[1] < 0) {
    const k = Math.min(-d[1] * 5, 1);
    c = c.map((v, i) => v + (s.ground[i] - v) * k) as V3;
  }
  const sd = Math.max(dot(d, sun), 0);
  const glow = Math.pow(sd, 200) * 4 + Math.pow(sd, 24) * 0.12;
  c = c.map((v, i) => v + s.sunColor[i] * glow) as V3;
  if (d[1] > 0) {
    const n = noise((d[0] / (d[1] + 0.15)) * 1.6, (d[2] / (d[1] + 0.15)) * 1.6);
    const k = Math.max(0, n - (1 - s.clouds)) * Math.min(1, d[1] * 6);
    c = c.map((v, i) => v + (s.cloud[i] - v) * k) as V3;
  }
  if (s.panels) {
    const az = Math.atan2(d[2], d[0]);
    const el = Math.asin(d[1]);
    for (const p of s.panels) {
      let da = Math.abs(az - p[0]);
      if (da > Math.PI) da = Math.PI * 2 - da;
      const fx = Math.min(1, Math.max(0, (p[2] - da) / (p[2] * 0.3)));
      const fy = Math.min(1, Math.max(0, (p[3] - Math.abs(el - p[1])) / (p[3] * 0.3)));
      const k = fx * fy;
      if (k > 0) c = [c[0] + p[4] * k, c[1] + p[5] * k, c[2] + p[6] * k];
    }
  }
  return c;
}

const dirOf = (u: number, v: number): V3 => {
  const az = (u - 0.5) * Math.PI * 2;
  const th = v * Math.PI;
  return [Math.sin(th) * Math.cos(az), Math.cos(th), Math.sin(th) * Math.sin(az)];
};

/** Builds a procedural HDRI (equirect), GGX-ish prefiltered roughness mips and SH9 irradiance. */
export function buildEnv(sky: SkyDef): Env {
  const sun = norm(sky.sunDir);
  const W = 256, H = 128;
  const base = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) base.set(radiance(sky, sun, dirOf((x + 0.5) / W, (y + 0.5) / H)), (y * W + x) * 3);

  // 64x32 box-filtered source used for convolution
  const sw = 64, sh = 32;
  const small: { d: V3; c: V3; a: number }[] = [];
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      const c: V3 = [0, 0, 0];
      for (let j = 0; j < 4; j++)
        for (let i = 0; i < 4; i++) {
          const o = ((y * 4 + j) * W + x * 4 + i) * 3;
          c[0] += base[o] / 16;
          c[1] += base[o + 1] / 16;
          c[2] += base[o + 2] / 16;
        }
      const v = (y + 0.5) / sh;
      small.push({ d: dirOf((x + 0.5) / sw, v), c, a: Math.sin(v * Math.PI) * ((2 * Math.PI * Math.PI) / (sw * sh)) });
    }

  const levels = [{ w: W, h: H, data: base }];
  const sizes = [[128, 64, 90], [64, 32, 24], [32, 16, 7], [16, 8, 2]];
  for (const [w, h, power] of sizes) {
    const data = new Float32Array(w * h * 3);
    const cut = Math.pow(0.004, 1 / power);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const d = dirOf((x + 0.5) / w, (y + 0.5) / h);
        let r = 0, g = 0, b = 0, sum = 0;
        for (const s of small) {
          const c = d[0] * s.d[0] + d[1] * s.d[1] + d[2] * s.d[2];
          if (c < cut) continue;
          const k = Math.pow(c, power) * s.a;
          r += s.c[0] * k;
          g += s.c[1] * k;
          b += s.c[2] * k;
          sum += k;
        }
        const o = (y * w + x) * 3;
        if (sum > 0) data.set([r / sum, g / sum, b / sum], o);
      }
    levels.push({ w, h, data });
  }

  // SH9 (cosine convolved, divided by PI so shader multiplies by albedo directly)
  const coef = new Float32Array(27);
  for (const s of small) {
    const [x, y, z] = s.d;
    const basis = [
      0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z,
      0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y),
    ];
    for (let k = 0; k < 9; k++) for (let c = 0; c < 3; c++) coef[k * 3 + c] += s.c[c] * basis[k] * s.a;
  }
  const A = [1, 2 / 3, 2 / 3, 2 / 3, 0.25, 0.25, 0.25, 0.25, 0.25];
  const K = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274];
  for (let k = 0; k < 9; k++) for (let c = 0; c < 3; c++) coef[k * 3 + c] *= A[k] * K[k];
  return { levels, sh: coef };
}
