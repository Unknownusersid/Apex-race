import { M4, V3, mul, transform } from "./math";
import { Builder, STRIDE } from "./mesh";
import type { Draw, Material, Mesh, Renderer } from "./renderer";
import { CarModel, ModelMaterial, parseGLB } from "./glb";
import type { CarConfig } from "./config";

type Loaded = { model: CarModel; meshes: Mesh[]; textures: (WebGLTexture | undefined)[] };

export const linear = (hex: string): V3 => [1, 3, 5].map((i) => Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 2.2)) as V3;

export class CarLibrary {
  private cache = new Map<string, Promise<Loaded>>();
  constructor(private r: Renderer) {}

  load(ref: string): Promise<Loaded> {
    let p = this.cache.get(ref);
    if (!p) {
      p = this.fetchModel(ref);
      this.cache.set(ref, p);
      p.catch(() => this.cache.delete(ref));
    }
    return p;
  }

  private async fetchModel(ref: string): Promise<Loaded> {
    const custom = ref.startsWith("custom:");
    const res = await fetch(custom ? `/api/models/${ref.slice(7)}` : `/models/${ref}.glb`);
    if (!res.ok) throw new Error(`Could not load car model (${res.status})`);
    const model = await parseGLB(await res.arrayBuffer(), res.headers.get("x-model-flip") === "1");
    const meshes = model.parts.map((p) => this.r.mesh(p.data));
    const texCache = new Map<ImageBitmap, WebGLTexture>();
    const textures = model.parts.map((p) => {
      const img = p.material.image;
      if (!img) return undefined;
      if (!texCache.has(img)) texCache.set(img, this.r.texture(img, true));
      return texCache.get(img);
    });
    return { model, meshes, textures };
  }

  async create(cfg: CarConfig): Promise<CarVisual> {
    let loaded: Loaded;
    try {
      loaded = await this.load(cfg.model);
    } catch (e) {
      if (!cfg.model.startsWith("custom:")) throw e;
      loaded = await this.load("apex");
    }
    return new CarVisual(this.r, loaded, cfg);
  }
}

export class CarVisual {
  private mats: Material[];
  private extras: { mesh: Mesh; mat: Material }[] = [];
  glow: V3 | null = null;
  height: number;

  constructor(private r: Renderer, private l: Loaded, cfg: CarConfig) {
    const paint = linear(cfg.paint);
    const isPaint = (m: ModelMaterial) => /paint|body|exterior|chassis/i.test(m.name);
    let painted = l.model.parts.map((p) => p.wheel < 0 && isPaint(p.material));
    if (!painted.some(Boolean)) {
      // unnamed materials: repaint the biggest body part
      let best = -1;
      l.model.parts.forEach((p, i) => {
        if (p.wheel < 0 && !p.material.image && (best < 0 || p.data.i.length > l.model.parts[best].data.i.length)) best = i;
      });
      painted = l.model.parts.map((_, i) => i === best);
    }
    const paintMat: Material = { color: paint, metal: cfg.metallic, roughness: cfg.roughness, coat: cfg.clearcoat };
    this.mats = l.model.parts.map((p, i) => {
      const m = p.material;
      if (painted[i]) return { ...paintMat, albedo: l.textures[i] };
      let color = m.color;
      if (/^rim|alloy/i.test(m.name)) color = linear(cfg.rim);
      if (/glass|window/i.test(m.name)) color = linear(cfg.glass);
      return {
        color, albedo: l.textures[i], metal: m.metal, roughness: Math.max(0.05, m.rough), coat: m.coat,
        emissive: m.emissive,
      };
    });

    const { min, max } = l.model;
    this.height = max[1];
    if (cfg.spoiler !== "none") {
      // find deck height near the tail
      let deck = 0.5;
      const zr = min[2] + 0.35;
      for (const p of l.model.parts)
        if (p.wheel < 0)
          for (let i = 0; i < p.data.v.length; i += STRIDE)
            if (Math.abs(p.data.v[i + 2] - zr) < 0.3) deck = Math.max(deck, p.data.v[i + 1]);
      const half = (max[0] - min[0]) * 0.42;
      const wing = new Builder();
      const posts = new Builder();
      if (cfg.spoiler === "lip") wing.box([0, deck + 0.04, min[2] + 0.22], [half * 1.8, 0.06, 0.28]);
      else {
        wing.box([0, deck + 0.4, min[2] + 0.2], [half * 2.3, 0.05, 0.42]);
        for (const s of [1, -1]) {
          posts.box([s * half * 0.7, deck + 0.18, min[2] + 0.25], [0.07, 0.46, 0.12]);
          posts.box([s * half * 1.15, deck + 0.38, min[2] + 0.2], [0.04, 0.2, 0.48]);
        }
      }
      this.extras.push({ mesh: r.mesh(wing.data()), mat: paintMat });
      if (!posts.empty) this.extras.push({ mesh: r.mesh(posts.data()), mat: { color: [0.02, 0.02, 0.02], metal: 0.3, roughness: 0.4 } });
    }
    if (cfg.underglow) {
      const c = linear(cfg.underglow);
      this.glow = c;
      const b = new Builder();
      for (const s of [1, -1]) b.box([s * (max[0] - 0.22), 0.14, 0], [0.07, 0.04, 2.2], [1, 1, 1], 0, 0, true);
      this.extras.push({ mesh: r.mesh(b.data()), mat: { color: [0, 0, 0], metal: 0, roughness: 1, emissive: [c[0] * 6, c[1] * 6, c[2] * 6] } });
    }
  }

  draws(base: M4, body: M4, steer: number, spin: number, flag: number): Draw[] {
    const out: Draw[] = [];
    const wheelM = this.l.model.wheels.map((w) => (w ? mul(base, transform(w.pivot, w.front ? steer : 0, spin)) : base));
    this.l.model.parts.forEach((p, i) => {
      out.push({ mesh: this.l.meshes[i], mat: this.mats[i], model: p.wheel >= 0 ? wheelM[p.wheel] : body, flag, shadow: true });
    });
    for (const e of this.extras) out.push({ mesh: e.mesh, mat: e.mat, model: body, flag, shadow: true });
    return out;
  }

  dispose() {
    this.extras.forEach((e) => this.r.freeMesh(e.mesh));
  }
}
