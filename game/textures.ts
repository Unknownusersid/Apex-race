import { fbm, noise, rng, clamp } from "./math";

export type Pixels = { w: number; h: number; data: Uint8Array };

function make(w: number, h: number, fn: (x: number, y: number) => [number, number, number]): Pixels {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = fn(x, y);
      const o = (y * w + x) * 4;
      data[o] = clamp(c[0], 0, 255);
      data[o + 1] = clamp(c[1], 0, 255);
      data[o + 2] = clamp(c[2], 0, 255);
      data[o + 3] = 255;
    }
  return { w, h, data };
}

/** tangent space normal map from a tiling height function on [0,1)^2 */
function normalFrom(size: number, height: (u: number, v: number) => number, strength: number): Pixels {
  const hs = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) hs[y * size + x] = height(x / size, y / size);
  const at = (x: number, y: number) => hs[((y + size) % size) * size + ((x + size) % size)];
  return make(size, size, (x, y) => {
    const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
    const dy = (at(x, y - 1) - at(x, y + 1)) * strength;
    const l = Math.hypot(dx, dy, 1);
    return [(dx / l) * 127 + 128, (dy / l) * 127 + 128, (1 / l) * 127 + 128];
  });
}

const tn = (u: number, v: number, f: number, oct = 3) => fbm(u * f, v * f, oct, f);

export function roadAlbedo(dirt = false, snow = false): Pixels {
  const r = rng(7);
  return make(256, 512, (x, y) => {
    const u = x / 256;
    const v = y / 512;
    let g = 52 + tn(u, v * 2, 24) * 30 + (r() - 0.5) * 26;
    // tyre rubber lanes
    g -= Math.exp(-(((u - 0.28) * 16) ** 2)) * 9 + Math.exp(-(((u - 0.72) * 16) ** 2)) * 9;
    let c: [number, number, number] = [g, g, g * 1.05];
    if (dirt) c = [g * 1.55, g * 1.2, g * 0.9];
    if ((u > 0.035 && u < 0.06) || (u > 0.94 && u < 0.965)) c = [215, 215, 205];
    if (Math.abs(u - 0.5) < 0.011 && v % 0.5 < 0.27) c = [235, 185, 40];
    if (snow && (u < 0.14 || u > 0.86) && tn(u * 2, v * 4, 8) > 0.42) c = [225, 232, 242];
    return c;
  });
}
export const asphaltNormal = () => normalFrom(256, (u, v) => tn(u, v, 48, 3), 5);
export const asphaltRough = () =>
  make(256, 256, (x, y) => {
    const u = x / 256, v = y / 256;
    return [190 + tn(u, v, 32) * 90, fbm(u * 6, v * 6, 4, 6) * 270, 0];
  });
export const groundNormal = () => normalFrom(256, (u, v) => tn(u, v, 8, 5), 9);
export const groundAlbedo = () =>
  make(256, 256, (x, y) => {
    const u = x / 256, v = y / 256;
    const g = 150 + tn(u, v, 6, 5) * 170 - 40 + (noise(x * 0.9, y * 0.9) - 0.5) * 30;
    return [g, g, g];
  });
export const concreteAlbedo = () =>
  make(256, 256, (x, y) => {
    const u = x / 256, v = y / 256;
    let g = 185 + tn(u, v, 5, 5) * 90 - 20;
    if (x % 128 < 2 || y % 128 < 2) g *= 0.65;
    return [g, g, g];
  });
export const panelNormal = () =>
  normalFrom(256, (u, v) => {
    const gx = Math.min((u * 4) % 1, 1 - ((u * 4) % 1));
    const gy = Math.min((v * 4) % 1, 1 - ((v * 4) % 1));
    return Math.min(1, Math.min(gx, gy) * 14) * 0.5 + tn(u, v, 16) * 0.3;
  }, 4);
export const waterNormal = () => normalFrom(256, (u, v) => tn(u, v, 7, 5), 14);
export const noiseTex = () =>
  make(128, 128, (x, y) => {
    const n = fbm((x / 128) * 8, (y / 128) * 8, 4, 8) * 255;
    return [n, n, n];
  });

/** facade atlas: albedo + emissive windows */
export function facade(seed: number): { albedo: Pixels; emissive: Pixels } {
  const r = rng(seed);
  const lit: [number, number, number][] = [];
  const palette: [number, number, number][] = [[255, 205, 130], [150, 215, 255], [255, 120, 200], [230, 240, 255]];
  for (let k = 0; k < 64; k++) {
    const p = palette[Math.floor(r() * r() * 4)];
    const on = r() < 0.42 ? 0.35 + r() * 0.65 : 0;
    lit.push([p[0] * on, p[1] * on, p[2] * on]);
  }
  const isWin = (x: number, y: number) => x % 32 > 5 && x % 32 < 27 && y % 32 > 7 && y % 32 < 25;
  return {
    albedo: make(256, 256, (x, y) => (isWin(x, y) ? [30, 38, 52] : [150, 150, 158])),
    emissive: make(256, 256, (x, y) => {
      if (!isWin(x, y)) return [0, 0, 0];
      const c = lit[Math.floor(y / 32) * 8 + Math.floor(x / 32)];
      const k = 0.7 + 0.3 * noise(x * 0.2, y * 0.2);
      return [c[0] * k, c[1] * k, c[2] * k];
    }),
  };
}

export const solid = (r: number, g: number, b: number): Pixels => make(1, 1, () => [r, g, b]);
