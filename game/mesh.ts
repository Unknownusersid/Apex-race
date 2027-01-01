import { V3, cross, norm, sub } from "./math";

/** interleaved: position(3) normal(3) uv(2) color(3) */
export const STRIDE = 11;

export type MeshData = { v: Float32Array; i: Uint32Array };

export class Builder {
  v: number[] = [];
  i: number[] = [];

  vert(p: V3, n: V3, u: number, v: number, c: V3): number {
    this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], u, v, c[0], c[1], c[2]);
    return this.v.length / STRIDE - 1;
  }
  tri(a: V3, b: V3, c: V3, col: V3 = [1, 1, 1]) {
    const n = norm(cross(sub(b, a), sub(c, a)));
    const i0 = this.vert(a, n, 0, 0, col);
    const i1 = this.vert(b, n, 1, 0, col);
    const i2 = this.vert(c, n, 0.5, 1, col);
    this.i.push(i0, i1, i2);
  }
  /** counter-clockwise a,b,c,d */
  quad(a: V3, b: V3, c: V3, d: V3, col: V3 = [1, 1, 1], uv: number[] = [0, 0, 1, 0, 1, 1, 0, 1]) {
    const n = norm(cross(sub(b, a), sub(d, a)));
    const s = this.vert(a, n, uv[0], uv[1], col);
    this.vert(b, n, uv[2], uv[3], col);
    this.vert(c, n, uv[4], uv[5], col);
    this.vert(d, n, uv[6], uv[7], col);
    this.i.push(s, s + 1, s + 2, s, s + 2, s + 3);
  }
  box(c: V3, size: V3, col: V3 = [1, 1, 1], yaw = 0, uvScale = 0, bottom = false) {
    const [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2];
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const p = (x: number, y: number, z: number): V3 => [c[0] + x * cs + z * sn, c[1] + y, c[2] - x * sn + z * cs];
    const uv = (w: number, h: number) =>
      uvScale ? [0, 0, w / uvScale, 0, w / uvScale, h / uvScale, 0, h / uvScale] : undefined;
    this.quad(p(-hx, -hy, hz), p(hx, -hy, hz), p(hx, hy, hz), p(-hx, hy, hz), col, uv(size[0], size[1]));
    this.quad(p(hx, -hy, -hz), p(-hx, -hy, -hz), p(-hx, hy, -hz), p(hx, hy, -hz), col, uv(size[0], size[1]));
    this.quad(p(hx, -hy, hz), p(hx, -hy, -hz), p(hx, hy, -hz), p(hx, hy, hz), col, uv(size[2], size[1]));
    this.quad(p(-hx, -hy, -hz), p(-hx, -hy, hz), p(-hx, hy, hz), p(-hx, hy, -hz), col, uv(size[2], size[1]));
    this.quad(p(-hx, hy, hz), p(hx, hy, hz), p(hx, hy, -hz), p(-hx, hy, -hz), col, uvScale ? [0, 0, 0.01, 0, 0.01, 0.01, 0, 0.01] : undefined);
    if (bottom) this.quad(p(-hx, -hy, -hz), p(hx, -hy, -hz), p(hx, -hy, hz), p(-hx, -hy, hz), col);
  }
  /** vertical frustum */
  cone(base: V3, r0: number, r1: number, h: number, seg: number, col: V3 = [1, 1, 1], jitter?: () => number) {
    const ring = (r: number, y: number) =>
      Array.from({ length: seg }, (_, k): V3 => {
        const a = (k / seg) * Math.PI * 2;
        const j = jitter ? 0.8 + jitter() * 0.4 : 1;
        return [base[0] + Math.cos(a) * r * j, base[1] + y, base[2] - Math.sin(a) * r * j];
      });
    const a = ring(r0, 0);
    const b = ring(r1, h);
    for (let k = 0; k < seg; k++) {
      const n = (k + 1) % seg;
      if (r1 <= 0) this.tri(a[k], a[n], [base[0], base[1] + h, base[2]], col);
      else {
        this.quad(a[k], a[n], b[n], b[k], col, [k / seg, 0, (k + 1) / seg, 0, (k + 1) / seg, h / 3, k / seg, h / 3]);
        this.tri([base[0], base[1] + h, base[2]], b[k], b[n], col);
      }
    }
  }
  data(): MeshData {
    return { v: new Float32Array(this.v), i: new Uint32Array(this.i) };
  }
  get empty() {
    return this.i.length === 0;
  }
}
