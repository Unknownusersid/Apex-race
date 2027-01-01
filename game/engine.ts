import { M4, V3, add, clamp, lerp, norm, scale, transform } from "./math";
import { Builder } from "./mesh";
import { Draw, Light, Renderer, Settings, preset } from "./renderer";
import { buildEnv, SkyDef } from "./env";
import { getMap, MapDef } from "./maps";
import { buildWorld, disposeWorld, Sample, World } from "./world";
import { CarLibrary, CarVisual } from "./car";
import { CarConfig, DEFAULT_CAR, sanitizeCar } from "./config";
import { Audio } from "./audio";

export type Hud = {
  speed: number;
  gear: string;
  lap: number;
  laps: number;
  time: number;
  lapTime: number;
  best: number | null;
  position: number;
  total: number;
  nitro: number;
  countdown: number | null;
  finished: number | null;
  wrongWay: boolean;
  fps: number;
  res: string;
  standings: { name: string; me: boolean }[];
};

export type NetState = { x: number; y: number; z: number; h: number; v: number; prog: number; finish: number | null };
export type RemotePlayer = NetState & { id: string; name: string; car: unknown };

type Racer = {
  name: string;
  visual: CarVisual | null;
  x: number; y: number; z: number; h: number; pitch: number;
  v: number;
  spin: number;
  idx: number;
  prog: number;
  finish: number | null;
  // AI
  s?: number; off?: number; skill?: number;
  // remote
  net?: { s: RemotePlayer; at: number; car: string };
};

export type Keys = { up: boolean; down: boolean; left: boolean; right: boolean; brake: boolean; nitro: boolean };

const SHOWROOM_SKY: SkyDef = {
  zenith: [0.03, 0.035, 0.05], horizon: [0.09, 0.09, 0.12], ground: [0.015, 0.015, 0.02], cloud: [0, 0, 0],
  clouds: 0, stars: 0, sunDir: [0.4, 0.8, 0.35], sunColor: [1.6, 1.55, 1.5],
  panels: [[0.6, 0.55, 0.5, 0.16, 5, 5, 5.5], [2.6, 0.35, 0.16, 0.45, 3.5, 3.8, 4.5], [-1.2, 0.3, 0.7, 0.07, 4.5, 4, 3.5], [-2.6, 0.6, 0.3, 0.2, 2, 0.4, 2.8], [1.6, 1.15, 1.6, 0.25, 1.6, 1.6, 1.7]],
};

export class Engine {
  renderer: Renderer;
  keys: Keys = { up: false, down: false, left: false, right: false, brake: false, nitro: false };
  audio = new Audio();
  onHud: (h: Hud) => void = () => {};
  onFinish: (totalMs: number, bestLapMs: number, map: string) => void = () => {};
  onError: (msg: string) => void = () => {};
  minimap: HTMLCanvasElement | null = null;
  orbit = { yaw: 0.7, pitch: 0.2, auto: true };

  private lib: CarLibrary;
  private base: Settings;
  private raf = 0;
  private last = performance.now();
  private time = 0;
  private disposed = false;
  private mode: "garage" | "race" = "garage";
  private showroom: Draw[];
  private world: World | null = null;
  private map: MapDef | null = null;
  private config: CarConfig = DEFAULT_CAR;
  private garageCar: CarVisual | null = null;
  private player: Racer = this.racer("You");
  private others: Racer[] = [];
  private remotes = new Map<string, Racer>();
  private multi = false;
  private vx = 0;
  private vz = 0;
  private steer = 0;
  private yawRate = 0;
  private nitro = 1;
  private lap = 0;
  private maxLap = 0;
  private startAt = 0;
  private lapStart = 0;
  private best: number | null = null;
  private skid = 0;
  private camPos: V3 = [0, 5, -10];
  private camYaw = 0;
  camMode = 0;
  private hudAt = 0;
  private frames = 0;
  private frameSum = 0;
  private fps = 60;
  private envKey = "";
  private slowStreak = 0;
  private shed = 0;
  private carToken = 0;
  private raceToken = 0;

  constructor(private canvas: HTMLCanvasElement, settings: Settings = preset("balanced")) {
    this.base = settings;
    this.renderer = new Renderer(canvas, { ...settings });
    this.lib = new CarLibrary(this.renderer);
    this.showroom = this.buildShowroom();
    this.setEnv("showroom", SHOWROOM_SKY);
    this.raf = requestAnimationFrame(this.loop);
  }

  private racer(name: string): Racer {
    return { name, visual: null, x: 0, y: 0, z: 0, h: 0, pitch: 0, v: 0, spin: 0, idx: 0, prog: 0, finish: null };
  }

  private setEnv(key: string, sky: SkyDef) {
    if (this.envKey === key) return;
    this.envKey = key;
    this.renderer.setEnvironment(buildEnv(sky));
  }

  setSettings(s: Settings) {
    this.base = s;
    this.shed = 0;
    this.renderer.settings = { ...s };
  }

  private buildShowroom(): Draw[] {
    const r = this.renderer;
    const floor = new Builder(), ring = new Builder(), wall = new Builder(), glow = new Builder();
    const SEG = 48;
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * Math.PI * 2, b = ((i + 1) / SEG) * Math.PI * 2;
      const p = (rad: number, t: number, y: number): V3 => [Math.cos(t) * rad, y, -Math.sin(t) * rad];
      floor.tri([0, -0.01, 0], p(16, a, -0.01), p(16, b, -0.01), [1, 1, 1]);
      ring.quad(p(3.4, a, 0.005), p(3.55, a, 0.005), p(3.55, b, 0.005), p(3.4, b, 0.005), i % 2 ? [0.05, 0.8, 1] : [1, 0.1, 0.6]);
      wall.quad(p(16, b, 0), p(16, a, 0), p(16, a, 7), p(16, b, 7), i % 2 ? [1, 1, 1] : [0.55, 0.55, 0.6]);
      if (i % 4 === 0) glow.box(p(15.8, a, 3), [0.12, 5, 0.12], i % 8 ? [1, 0.15, 0.6] : [0.1, 0.7, 1]);
    }
    const panel = r.texture({ w: 1, h: 1, data: new Uint8Array([255, 255, 255, 255]) }, false);
    return [
      { mesh: r.mesh(floor.data()), mat: { color: [0.012, 0.013, 0.018], metal: 0.15, roughness: 0.2, rough: panel } },
      { mesh: r.mesh(ring.data()), mat: { color: [0, 0, 0], metal: 0, roughness: 1, emissive: [3, 3, 3] } },
      { mesh: r.mesh(wall.data()), mat: { color: [0.03, 0.033, 0.042], metal: 0.2, roughness: 0.55 } },
      { mesh: r.mesh(glow.data()), mat: { color: [0, 0, 0], metal: 0, roughness: 1, emissive: [4, 4, 4] } },
    ];
  }

  async setCar(cfg: CarConfig) {
    this.config = cfg;
    const token = ++this.carToken;
    try {
      const visual = await this.lib.create(cfg);
      if (token !== this.carToken || this.disposed) return visual.dispose();
      this.garageCar?.dispose();
      this.garageCar = visual;
      this.player.visual = visual;
    } catch (e) {
      this.onError((e as Error).message);
    }
  }

  showGarage() {
    this.raceToken++;
    this.mode = "garage";
    this.clearOpponents();
    this.setEnv("showroom", SHOWROOM_SKY);
  }

  startRace(mapId: string, opts: { multi: boolean; slot?: number; countdownMs?: number }) {
    const map = getMap(mapId);
    this.raceToken++;
    if (this.map?.id !== map.id || !this.world) {
      if (this.world) disposeWorld(this.renderer, this.world);
      this.world = buildWorld(this.renderer, map);
      this.map = map;
    }
    this.setEnv(map.id, map.sky);
    this.mode = "race";
    this.multi = opts.multi;
    this.clearOpponents();
    const slot = opts.multi ? opts.slot ?? 0 : 4;
    this.placeAtGrid(this.player, slot);
    this.player.finish = null;
    this.vx = this.vz = this.steer = this.yawRate = 0;
    this.nitro = 1;
    this.lap = this.maxLap = 0;
    this.best = null;
    this.startAt = performance.now() + (opts.countdownMs ?? 3500);
    this.lapStart = this.startAt;
    this.camYaw = this.player.h;
    this.camPos = [this.player.x - Math.sin(this.player.h) * 8, this.player.y + 3, this.player.z - Math.cos(this.player.h) * 8];

    if (!opts.multi) {
      const token = this.raceToken;
      const names = ["Vega", "Rook", "Nyx", "Blaze"];
      const paints = ["#1155ee", "#f2b705", "#10b85a", "#8a2be2"];
      const models = ["coupe", "muscle", "rally", "apex"];
      names.forEach((name, i) => {
        const bot = this.racer(name);
        this.placeAtGrid(bot, i);
        bot.skill = 0.86 + i * 0.035;
        bot.off = i % 2 ? -3 : 3;
        this.others.push(bot);
        void this.lib.create({ ...DEFAULT_CAR, model: models[i], paint: paints[i], underglow: "", spoiler: i === 2 ? "gt" : "none" })
          .then((v) => { if (token === this.raceToken) bot.visual = v; else v.dispose(); })
          .catch(() => {});
      });
    }
  }

  private placeAtGrid(r: Racer, slot: number) {
    const w = this.world!;
    const n = w.samples.length;
    const i = (n - 4 - Math.floor(slot / 2) * 4 + n) % n;
    const s = w.samples[i];
    const off = slot % 2 ? -3 : 3;
    r.x = s.x + s.tz * off;
    r.z = s.z - s.tx * off;
    r.y = s.y;
    r.h = Math.atan2(s.tx, s.tz);
    r.idx = i;
    r.s = s.s - w.length;
    r.prog = r.s;
    r.v = 0;
    r.pitch = 0;
  }

  resetCar() {
    if (this.mode !== "race" || !this.world) return;
    const p = this.player;
    const s = this.world.samples[p.idx];
    p.x = s.x;
    p.z = s.z;
    p.h = Math.atan2(s.tx, s.tz);
    this.vx = this.vz = 0;
  }

  netState(): NetState | null {
    if (this.mode !== "race") return null;
    const p = this.player;
    return { x: p.x, y: p.y, z: p.z, h: p.h, v: p.v, prog: p.prog, finish: p.finish };
  }

  setRemotePlayers(list: RemotePlayer[]) {
    if (!this.multi) return;
    const now = performance.now();
    const seen = new Set<string>();
    for (const s of list) {
      seen.add(s.id);
      let r = this.remotes.get(s.id);
      const car = JSON.stringify(s.car);
      if (!r) {
        r = this.racer(s.name);
        r.x = s.x; r.y = s.y; r.z = s.z; r.h = s.h;
        this.remotes.set(s.id, r);
      }
      if (!r.net || r.net.car !== car) {
        const target = r;
        void this.lib.create(sanitizeCar(s.car)).then((v) => {
          target.visual?.dispose();
          target.visual = v;
        }).catch(() => {});
      }
      r.net = { s, at: now, car };
      r.prog = s.prog;
      r.finish = s.finish;
    }
    for (const id of this.remotes.keys()) if (!seen.has(id)) {
      this.remotes.get(id)?.visual?.dispose();
      this.remotes.delete(id);
    }
  }

  private nearestIndex(x: number, z: number, from: number) {
    const s = this.world!.samples;
    const n = s.length;
    let best = from, bd = 1e12;
    for (let k = -20; k <= 20; k++) {
      const i = (from + k + n) % n;
      const d = (s[i].x - x) ** 2 + (s[i].z - z) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  private heightAt(x: number, z: number, i: number): { y: number; slope: number } {
    const s = this.world!.samples;
    const a = s[i];
    const along = (x - a.x) * a.tx + (z - a.z) * a.tz;
    const b = s[(i + (along >= 0 ? 1 : s.length - 1)) % s.length];
    const slope = ((b.y - a.y) / 2) * (along >= 0 ? 1 : -1);
    return { y: a.y + slope * clamp(along, -2, 2), slope };
  }

  private stepPlayer(dt: number, now: number) {
    const w = this.world!, map = this.map!, p = this.player, k = this.keys, c = this.config;
    const racing = now >= this.startAt;
    const autopilot = p.finish !== null;
    const throttle = racing && !autopilot && k.up ? 1 : 0;
    const brake = racing && !autopilot && k.down ? 1 : 0;
    const hand = racing && (k.brake || autopilot);
    const fx = Math.sin(p.h), fz = Math.cos(p.h);
    const lx = fz, lz = -fx;
    let vf = this.vx * fx + this.vz * fz;
    let vl = this.vx * lx + this.vz * lz;

    const boosting = racing && !autopilot && k.nitro && this.nitro > 0.02 && vf > 3;
    this.nitro = clamp(this.nitro + (boosting ? -dt * 0.33 : dt * 0.035 + (Math.abs(vl) > 4 ? dt * 0.14 : 0)), 0, 1);
    const top = 46 + c.speed * 3 + (boosting ? 18 : 0);
    if (throttle) vf += (10 + c.accel * 1.5) * Math.max(0, 1 - (vf / top) ** 2) * dt;
    if (boosting) vf += 16 * Math.max(0, 1 - (vf / top) ** 2) * dt;
    if (brake) vf += vf > 0.5 ? -32 * dt : vf > -14 ? -9 * dt : 0;
    vf -= vf * (throttle ? 0.02 : 0.22) * dt;
    if (vf > top) vf -= (vf - top) * dt * 1.5;
    if (hand) vf -= vf * (autopilot ? 1.2 : 0.35) * dt;

    const input = autopilot || !racing ? 0 : (k.left ? 1 : 0) - (k.right ? 1 : 0);
    this.steer += (input - this.steer) * Math.min(1, dt * (input ? 7 : 11));
    const speed = Math.abs(vf);
    const turn = (1.7 + c.grip * 0.07) * Math.min(speed / 9, 1) * (1 - 0.52 * Math.min(speed / 75, 1)) * (hand ? 1.45 : 1);
    this.yawRate = this.steer * turn * Math.sign(vf);
    p.h += this.yawRate * dt;
    const grip = (hand ? 1.7 : 4.5 + c.grip * 0.85) * map.grip;
    vl *= Math.exp(-grip * dt);
    this.skid = clamp((Math.abs(vl) - 2.5) / 8, 0, 1);

    this.vx = fx * vf + lx * vl;
    this.vz = fz * vf + lz * vl;
    p.x += this.vx * dt;
    p.z += this.vz * dt;

    const n = w.samples.length;
    const prev = p.idx;
    p.idx = this.nearestIndex(p.x, p.z, p.idx);
    const s = w.samples[p.idx];
    const off = (p.x - s.x) * s.tz - (p.z - s.z) * s.tx;
    const limit = map.width + 1.1;
    if (Math.abs(off) > limit) {
      const sign = Math.sign(off);
      const nx = s.tz * sign, nz = -s.tx * sign;
      p.x -= nx * (Math.abs(off) - limit);
      p.z -= nz * (Math.abs(off) - limit);
      const out = this.vx * nx + this.vz * nz;
      if (out > 0) {
        this.vx -= nx * out * 1.25;
        this.vz -= nz * out * 1.25;
        const loss = 1 - Math.min(0.3, out * 0.012);
        this.vx *= loss;
        this.vz *= loss;
        // nudge the nose back along the track
        const along = Math.atan2(s.tx, s.tz);
        let d = along - p.h;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        if (Math.abs(d) < 1.6) p.h += d * Math.min(1, out * 0.02);
      }
    }
    // boost pads
    for (const pad of w.pads)
      if (Math.abs(p.idx - pad - 1) <= 2 && Math.abs(off) < 3 && vf > 5 && vf < 90) {
        this.vx += fx * 40 * dt;
        this.vz += fz * 40 * dt;
        this.nitro = Math.min(1, this.nitro + dt);
      }

    const hgt = this.heightAt(p.x, p.z, p.idx);
    p.y = hgt.y;
    p.pitch = -Math.atan(hgt.slope * (fx * s.tx + fz * s.tz));
    p.v = vf;
    p.spin += (vf * dt) / 0.37;

    if (prev > n * 0.75 && p.idx < n * 0.25) this.crossLine(1, now);
    else if (prev < n * 0.25 && p.idx > n * 0.75) this.crossLine(-1, now);
    const along = s.s + clamp((p.x - s.x) * s.tx + (p.z - s.z) * s.tz, -2, 2);
    p.prog = (this.lap - 1) * w.length + along;
  }

  private crossLine(dir: number, now: number) {
    this.lap += dir;
    if (this.lap <= this.maxLap) return;
    this.maxLap = this.lap;
    if (this.lap > 1) {
      const t = now - this.lapStart;
      this.best = this.best === null ? t : Math.min(this.best, t);
      this.lapStart = now;
    }
    if (this.lap > this.map!.laps && this.player.finish === null) {
      this.player.finish = now - this.startAt;
      this.onFinish(this.player.finish, this.best ?? this.player.finish, this.map!.id);
    }
  }

  private stepBots(dt: number, now: number) {
    const w = this.world!, n = w.samples.length;
    const racing = now >= this.startAt;
    for (const b of this.others) {
      const i = Math.floor((((b.s! % w.length) + w.length) % w.length) / w.length * n) % n;
      let curve = 0;
      for (let k = 0; k < 28; k += 4) curve = Math.max(curve, Math.abs(w.samples[(i + k) % n].curve));
      const gap = clamp((this.player.prog - b.prog) / 200, -1, 1);
      let target = Math.min(64 * b.skill!, Math.sqrt((21 * b.skill!) / Math.max(curve, 1e-4))) * (1 + gap * 0.08);
      if (!racing) target = 0;
      if (b.finish !== null) target = 16;
      b.v += clamp(target - b.v, -28 * dt, (15 * b.skill!) * (1 - b.v / 90) * dt);
      b.s! += b.v * dt;
      b.prog = b.s!;
      if (b.finish === null && b.s! >= this.map!.laps * w.length) b.finish = now - this.startAt;
      const u = (((b.s! % w.length) + w.length) % w.length) / w.length * n;
      const a = w.samples[Math.floor(u) % n], c = w.samples[(Math.floor(u) + 1) % n];
      const t = u % 1;
      const off = b.off! + Math.sin(b.s! * 0.013 + b.skill! * 20) * 1.2;
      const tx = lerp(a.tx, c.tx, t), tz = lerp(a.tz, c.tz, t);
      b.x = lerp(a.x, c.x, t) + tz * off;
      b.z = lerp(a.z, c.z, t) - tx * off;
      b.y = lerp(a.y, c.y, t);
      b.pitch = -Math.atan((c.y - a.y) / 2);
      b.h = Math.atan2(tx, tz);
      b.spin += (b.v * dt) / 0.37;
    }
  }

  private stepRemotes(dt: number, now: number) {
    for (const r of this.remotes.values()) {
      const { s, at } = r.net!;
      const age = Math.min(0.4, (now - at) / 1000);
      const tx = s.x + Math.sin(s.h) * s.v * age, tz = s.z + Math.cos(s.h) * s.v * age;
      const f = Math.min(1, dt * 9);
      if (Math.hypot(tx - r.x, tz - r.z) > 30) {
        r.x = tx;
        r.z = tz;
      }
      r.x += Math.sin(s.h) * s.v * dt * (1 - f);
      r.z += Math.cos(s.h) * s.v * dt * (1 - f);
      r.x += (tx - r.x) * f;
      r.z += (tz - r.z) * f;
      r.y += (s.y - r.y) * f;
      r.h += Math.atan2(Math.sin(s.h - r.h), Math.cos(s.h - r.h)) * f;
      r.v = s.v;
      r.spin += (r.v * dt) / 0.37;
    }
  }

  private collide() {
    const p = this.player;
    for (const o of [...this.others, ...this.remotes.values()]) {
      const fx = Math.sin(p.h), fz = Math.cos(p.h);
      // two circles per car
      for (const a of [1.2, -1.2])
        for (const b of [1.2, -1.2]) {
          const dx = p.x + fx * a - (o.x + Math.sin(o.h) * b), dz = p.z + fz * a - (o.z + Math.cos(o.h) * b);
          const d = Math.hypot(dx, dz);
          if (d >= 2 || d < 1e-4 || Math.abs(p.y - o.y) > 3) continue;
          const nx = dx / d, nz = dz / d, push = 2 - d;
          p.x += nx * push * 0.6;
          p.z += nz * push * 0.6;
          const rel = (this.vx - Math.sin(o.h) * o.v) * nx + (this.vz - Math.cos(o.h) * o.v) * nz;
          if (rel < 0) {
            this.vx -= nx * rel * 0.7;
            this.vz -= nz * rel * 0.7;
          }
          if (o.off !== undefined) o.off = clamp(o.off - (nx * Math.cos(o.h) - nz * Math.sin(o.h)) * push * 0.5, -5, 5);
        }
    }
  }

  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const raw = (now - this.last) / 1000;
    this.last = now;
    const dt = Math.min(raw, 0.05);
    this.time += dt;
    this.autoScale(raw);
    try {
      if (this.mode === "garage") this.renderGarage(dt);
      else this.renderRace(dt, performance.now());
    } catch (e) {
      this.onError((e as Error).message);
      this.disposed = true;
    }
  };

  private autoScale(raw: number) {
    if (raw > 0.5) return;
    this.frames++;
    this.frameSum += raw;
    if (this.frameSum < 1.2) return;
    const avg = this.frameSum / this.frames;
    this.fps = Math.round(1 / avg);
    this.frames = 0;
    this.frameSum = 0;
    const s = this.renderer.settings;
    if (!s.autoScale) return;
    // last resort on very weak GPUs: once resolution bottoms out, shed the costliest effects one by one
    if (avg > 0.06 && s.scale <= 0.36 && this.mode === "race") {
      if (++this.slowStreak >= 3) {
        this.slowStreak = 0;
        const costly = (["volumetric", "ssr", "ssao", "shadows"] as const).find((k) => s[k]);
        if (costly) {
          s[costly] = false;
          this.shed++;
        }
      }
    } else this.slowStreak = 0;
    if (avg > 0.036) s.scale = Math.max(0.35, s.scale - (avg > 0.06 ? 0.12 : 0.06));
    else if (avg < 0.019) s.scale = Math.min(this.base.scale, s.scale + 0.04);
  }

  private carMatrices(r: Racer, roll: number): [M4, M4] {
    const pos: V3 = [r.x, r.y + 0.03, r.z];
    return [transform(pos, r.h, r.pitch), transform(pos, r.h, r.pitch, roll)];
  }

  private renderGarage(dt: number) {
    if (this.orbit.auto) this.orbit.yaw += dt * 0.25;
    const { yaw, pitch } = this.orbit;
    const wide = this.canvas.clientWidth > 900;
    const dist = wide ? 7.6 : 10.5;
    const eye: V3 = [Math.sin(yaw) * Math.cos(pitch) * dist, 0.5 + Math.sin(pitch) * dist, Math.cos(yaw) * Math.cos(pitch) * dist];
    const right: V3 = [Math.cos(yaw), 0, -Math.sin(yaw)];
    // shift the view so the car sits beside the menu panel
    const shift = wide ? 1.7 : 0;
    const target = add([0, wide ? 0.55 : -0.9, 0], scale(right, shift));
    const draws = [...this.showroom];
    if (this.garageCar) {
      const m = transform([0, 0.01, 0], 0);
      draws.push(...this.garageCar.draws(m, m, 0.35, 0, 1));
    }
    const lights: Light[] = [
      { p: [4, 3.5, 3], r: 14, c: [7, 7, 8] },
      { p: [-4.5, 2.5, -2], r: 12, c: [1, 4, 8] },
      { p: [1, 2, -5], r: 12, c: [8, 1, 4] },
    ];
    if (this.garageCar?.glow) lights.unshift({ p: [0, 0.3, 0], r: 4.5, c: scale(this.garageCar.glow, 5) });
    this.renderer.render({
      eye: add(eye, scale(right, shift)), target, fov: 0.7, draws, lights, focus: [0, 0, 0], time: this.time,
      sky: SHOWROOM_SKY, fogColor: [0.02, 0.022, 0.035], fogDensity: 0.0025, fogHeight: 1, exposure: 0.82,
      wet: 0, rain: 0, blur: 0, nitro: 0,
    });
    this.audio.update(0, 0, 0, 0, false);
  }

  private renderRace(dt: number, now: number) {
    const w = this.world!, map = this.map!, p = this.player;
    const steps = Math.max(1, Math.ceil(dt * 90));
    for (let i = 0; i < steps; i++) {
      this.stepPlayer(dt / steps, now);
      this.stepBots(dt / steps, now);
      this.collide();
    }
    this.stepRemotes(dt, now);

    // camera
    const speed = Math.abs(p.v);
    const velYaw = speed > 4 && p.v > 0 ? Math.atan2(this.vx, this.vz) : p.h;
    const want = p.h + Math.atan2(Math.sin(velYaw - p.h), Math.cos(velYaw - p.h)) * 0.45;
    this.camYaw += Math.atan2(Math.sin(want - this.camYaw), Math.cos(want - this.camYaw)) * Math.min(1, dt * 5.5);
    const cf: V3 = [Math.sin(this.camYaw), 0, Math.cos(this.camYaw)];
    const car: V3 = [p.x, p.y, p.z];
    let eye: V3, target: V3;
    if (this.camMode === 2) {
      const f: V3 = [Math.sin(p.h), 0, Math.cos(p.h)];
      const hy = Math.max(1.05, (p.visual?.height ?? 1.2) + 0.12);
      eye = add(car, [f[0] * 0.3, hy, f[2] * 0.3]);
      target = add(eye, [f[0] * 10, -Math.sin(p.pitch) * 10 - 0.7, f[2] * 10]);
    } else {
      const dist = this.camMode === 0 ? 7.4 : 5.6;
      const ideal = add(car, [-cf[0] * dist, this.camMode === 0 ? 2.7 : 1.9, -cf[2] * dist]);
      ideal[1] += Math.sin(p.pitch) * dist;
      this.camPos = [ideal[0], lerp(this.camPos[1], ideal[1], Math.min(1, dt * 10)), ideal[2]];
      eye = this.camPos;
      target = add(car, [cf[0] * 3.5, 1.05, cf[2] * 3.5]);
    }
    const boosting = this.keys.nitro && this.nitro > 0.02 && p.v > 3 && p.finish === null && now >= this.startAt;
    const fov = 1.0 + Math.min(speed / 80, 1) * 0.16 + (boosting ? 0.1 : 0);

    // draws
    const draws: Draw[] = [...w.draws];
    const roll = clamp(this.yawRate * p.v * 0.0012, -0.06, 0.06);
    if (p.visual) {
      const [base, body] = this.carMatrices(p, roll);
      draws.push(...p.visual.draws(base, body, this.steer * 0.42, p.spin, 1));
    }
    for (const o of [...this.others, ...this.remotes.values()]) {
      if (!o.visual || Math.hypot(o.x - p.x, o.z - p.z) > 260) continue;
      const [base] = this.carMatrices(o, 0);
      draws.push(...o.visual.draws(base, base, 0, o.spin, 0));
    }

    const ahead: V3 = [p.x + cf[0] * 18, p.y, p.z + cf[2] * 18];
    const near = w.lamps
      .map((l) => [l, (l.p[0] - ahead[0]) ** 2 + (l.p[2] - ahead[2]) ** 2] as const)
      .sort((a, b) => a[1] - b[1]);
    const lights: Light[] = [];
    if (p.visual?.glow) lights.push({ p: [p.x, p.y + 0.3, p.z], r: 6, c: scale(p.visual.glow, 6) });
    if (this.keys.down || this.keys.brake)
      lights.push({ p: [p.x - Math.sin(p.h) * 2.8, p.y + 0.7, p.z - Math.cos(p.h) * 2.8], r: 7, c: [5, 0.1, 0.05] });
    for (const [l] of near) {
      if (lights.length >= (this.renderer.settings.quality === "potato" ? 4 : 8)) break;
      lights.push(l);
    }

    const fwd: V3 = [Math.sin(p.h), 0, Math.cos(p.h)];
    const particles =
      map.rain > 0 ? { vel: [3, -24, 2] as V3, color: [0.09, 0.11, 0.17] as V3, len: 0.8, count: Math.round(1500 * map.rain) }
      : map.theme === "alpine" ? { vel: [1.4, -2.4, 0.9] as V3, color: [0.5, 0.55, 0.65] as V3, len: 0.07, count: 2000 }
      : map.theme === "canyon" ? { vel: [9, -0.3, 3] as V3, color: [0.12, 0.07, 0.04] as V3, len: 0.12, count: 350 }
      : undefined;

    this.renderer.render({
      eye, target, fov, draws, lights, focus: [p.x + cf[0] * 20, p.y, p.z + cf[2] * 20], time: this.time,
      head: { p: add([p.x, p.y + 0.75, p.z], scale(fwd, 2.3)), d: norm([fwd[0], -Math.sin(p.pitch) - 0.09, fwd[2]]), on: map.night ? 1 : 0 },
      sky: map.sky, fogColor: map.fogColor, fogDensity: map.fogDensity, fogHeight: map.fogHeight + p.y * 0.8,
      exposure: map.exposure, wet: map.wet, rain: map.rain,
      blur: clamp((speed - 12) / 55, 0, 1) * (boosting ? 1.2 : 0.8), nitro: boosting ? 1 : 0, particles,
    });

    const gearN = Math.min(6, 1 + Math.floor(speed / 13));
    const rpm = speed < 1 ? (this.keys.up ? 0.5 : 0.1) : 0.25 + ((speed % 13) / 13) * 0.6 + gearN * 0.03;
    this.audio.update(rpm, this.keys.up ? 1 : 0, speed, this.skid, true);

    if (now - this.hudAt > 90) {
      this.hudAt = now;
      this.emitHud(now);
      this.drawMinimap(w.samples);
    }
  }

  private emitHud(now: number) {
    const p = this.player, map = this.map!;
    const all = [p, ...this.others, ...this.remotes.values()].sort((a, b) => {
      if (a.finish !== null || b.finish !== null) return (a.finish ?? 1e12) - (b.finish ?? 1e12);
      return b.prog - a.prog;
    });
    const cd = (this.startAt - now) / 1000;
    const s = this.world!.samples[p.idx];
    const speed = Math.abs(p.v);
    this.onHud({
      speed: Math.round(speed * 3.6),
      gear: p.v < -0.5 ? "R" : speed < 0.5 ? "N" : String(Math.min(6, 1 + Math.floor(speed / 13))),
      lap: clamp(this.lap, 1, map.laps),
      laps: map.laps,
      time: p.finish ?? Math.max(0, now - this.startAt),
      lapTime: p.finish !== null ? 0 : Math.max(0, now - this.lapStart),
      best: this.best,
      position: all.indexOf(p) + 1,
      total: all.length,
      nitro: this.nitro,
      countdown: cd > -0.9 ? Math.max(0, Math.ceil(cd)) : null,
      finished: p.finish,
      wrongWay: speed > 6 && p.finish === null && (this.vx * s.tx + this.vz * s.tz) < -5,
      fps: this.fps,
      res: `${Math.round(this.renderer.settings.scale * 100)}%${this.shed ? ` · ${this.shed} heavy effects auto-off` : ""}`,
      standings: all.map((r) => ({ name: r.name, me: r === p })),
    });
  }

  private drawMinimap(samples: Sample[]) {
    const cv = this.minimap;
    const g = cv?.getContext("2d");
    if (!cv || !g) return;
    let ext = 0;
    for (const s of samples) ext = Math.max(ext, Math.abs(s.x), Math.abs(s.z));
    const k = cv.width / 2 / (ext + 20);
    const X = (x: number) => cv.width / 2 - x * k, Y = (z: number) => cv.height / 2 - z * k;
    g.clearRect(0, 0, cv.width, cv.height);
    g.beginPath();
    samples.forEach((s, i) => (i ? g.lineTo(X(s.x), Y(s.z)) : g.moveTo(X(s.x), Y(s.z))));
    g.closePath();
    g.lineWidth = 7;
    g.strokeStyle = "rgba(255,255,255,0.35)";
    g.stroke();
    const dot = (r: Racer, c: string, size: number) => {
      g.fillStyle = c;
      g.beginPath();
      g.arc(X(r.x), Y(r.z), size, 0, 7);
      g.fill();
    };
    this.others.forEach((o) => dot(o, "#fbbf24", 4));
    this.remotes.forEach((o) => dot(o, "#f472b6", 4.5));
    dot(this.player, "#22d3ee", 5.5);
  }

  private clearOpponents() {
    this.others.forEach((o) => o.visual?.dispose());
    this.remotes.forEach((o) => o.visual?.dispose());
    this.others = [];
    this.remotes.clear();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.audio.stop();
  }
}
