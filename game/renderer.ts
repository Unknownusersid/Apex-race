import { M4, V3, identity, invert, lookAt, mul, norm, ortho, perspective } from "./math";
import * as S from "./shaders";
import { MeshData, STRIDE } from "./mesh";
import type { Pixels } from "./textures";
import { noiseTex, solid } from "./textures";
import type { Env, SkyDef } from "./env";

export type Mesh = { vao: WebGLVertexArrayObject; count: number; center: V3; radius: number; buffers: WebGLBuffer[] };

export type Material = {
  albedo?: WebGLTexture;
  normal?: WebGLTexture;
  rough?: WebGLTexture;
  emissiveMap?: WebGLTexture;
  color: V3;
  metal: number;
  roughness: number;
  coat?: number;
  emissive?: V3;
  normalStrength?: number;
  detail?: [number, number];
  /** 0 standard, 1 road (puddles), 2 water */
  mode?: number;
};

export type Draw = { mesh: Mesh; mat: Material; model?: M4; flag?: number; shadow?: boolean };

export type Light = { p: V3; r: number; c: V3 };

export type Settings = {
  scale: number;
  shadows: boolean;
  hdri: boolean;
  clearcoat: boolean;
  normalMap: boolean;
  roughMap: boolean;
  ssr: boolean;
  ssao: boolean;
  volumetric: boolean;
  bloom: boolean;
  raindrops: boolean;
  motionBlur: boolean;
  aces: boolean;
  fxaa: boolean;
  autoScale: boolean;
  quality: "potato" | "balanced" | "high";
};

export function preset(q: Settings["quality"]): Settings {
  const all = {
    hdri: true, clearcoat: true, normalMap: true, roughMap: true, bloom: true, aces: true, autoScale: true, quality: q,
  };
  if (q === "potato")
    return { ...all, scale: 0.5, shadows: false, ssr: false, ssao: false, volumetric: false, raindrops: true, motionBlur: false, fxaa: false };
  const on = { shadows: true, ssr: true, ssao: true, volumetric: true, raindrops: true, motionBlur: true, fxaa: true };
  return { ...all, ...on, scale: q === "high" ? 1 : 0.6 };
}

export type Frame = {
  eye: V3;
  target: V3;
  fov: number;
  draws: Draw[];
  lights: Light[];
  head?: { p: V3; d: V3; on: number };
  focus: V3;
  time: number;
  sky: SkyDef;
  fogColor: V3;
  fogDensity: number;
  fogHeight: number;
  exposure: number;
  wet: number;
  rain: number;
  blur: number;
  nitro: number;
  particles?: { vel: V3; color: V3; len: number; count: number };
};

type Target = { fbo: WebGLFramebuffer; tex: WebGLTexture[]; depth?: WebGLTexture; w: number; h: number };

type Program = { p: WebGLProgram; u: (name: string) => WebGLUniformLocation | null };

const SHADOW_SIZE = 1024;

export class Renderer {
  gl: WebGL2RenderingContext;
  settings: Settings;
  private programs = new Map<string, Program>();
  private white: WebGLTexture;
  private flatNormal: WebGLTexture;
  private noise: WebGLTexture;
  private env: WebGLTexture | null = null;
  private sh: Float32Array = new Float32Array(27);
  private scene?: Target;
  private half?: Target;
  private hdr?: Target;
  private ldr?: Target;
  private bloom: Target[] = [];
  private shadow: Target;
  private quadVao: WebGLVertexArrayObject;
  private particleVao: WebGLVertexArrayObject;
  private prevViewProj = identity();
  private hasPrev = false;

  constructor(private canvas: HTMLCanvasElement, settings: Settings) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL2 is not available in this browser.");
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("This GPU/browser lacks float render targets (EXT_color_buffer_float).");
    this.gl = gl;
    this.settings = settings;
    this.white = this.texture(solid(255, 255, 255), false);
    this.flatNormal = this.texture(solid(128, 128, 255), false);
    this.noise = this.texture(noiseTex(), false);
    this.quadVao = gl.createVertexArray()!;

    const seeds = new Float32Array(2400 * 2 * 4);
    for (let i = 0; i < 2400; i++) {
      const x = Math.random(), y = Math.random(), z = Math.random();
      seeds.set([x, y, z, 0, x, y, z, 1], i * 8);
    }
    this.particleVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.particleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
    gl.bindVertexArray(null);

    // shadow map (always allocated so the sampler is valid)
    const depth = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, depth);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE);
    this.params(gl.LINEAR, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    this.shadow = { fbo, tex: [], depth, w: SHADOW_SIZE, h: SHADOW_SIZE };
  }

  private params(filter: number, wrap: number) {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  }

  texture(src: Pixels | ImageBitmap, srgb: boolean): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    const fmt = srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
    if ("data" in src && src.data instanceof Uint8Array)
      gl.texImage2D(gl.TEXTURE_2D, 0, fmt, src.w, (src as Pixels).h, 0, gl.RGBA, gl.UNSIGNED_BYTE, src.data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, fmt, gl.RGBA, gl.UNSIGNED_BYTE, src as ImageBitmap);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.params(gl.LINEAR, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    return t;
  }

  mesh(data: MeshData): Mesh {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, data.v, gl.STATIC_DRAW);
    const sizes = [3, 3, 2, 3];
    let off = 0;
    sizes.forEach((n, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, gl.FLOAT, false, STRIDE * 4, off * 4);
      off += n;
    });
    const ib = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.i, gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    const lo: V3 = [Infinity, Infinity, Infinity];
    const hi: V3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < data.v.length; i += STRIDE)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], data.v[i + k]);
        hi[k] = Math.max(hi[k], data.v[i + k]);
      }
    const center: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    const radius = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
    return { vao, count: data.i.length, center, radius, buffers: [vb, ib] };
  }

  freeMesh(m: Mesh) {
    this.gl.deleteVertexArray(m.vao);
    m.buffers.forEach((b) => this.gl.deleteBuffer(b));
  }
  freeTexture(t: WebGLTexture) {
    this.gl.deleteTexture(t);
  }

  setEnvironment(env: Env) {
    const gl = this.gl;
    if (this.env) gl.deleteTexture(this.env);
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    env.levels.forEach((l, i) => gl.texImage2D(gl.TEXTURE_2D, i, gl.RGB16F, l.w, l.h, 0, gl.RGB, gl.FLOAT, l.data));
    this.params(gl.LINEAR, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, env.levels.length - 1);
    this.env = t;
    this.sh = env.sh;
    this.hasPrev = false;
  }

  private program(key: string, vs: string, fs: string, defines: string[] = []): Program {
    const id = key + defines.join();
    let prog = this.programs.get(id);
    if (prog) return prog;
    const gl = this.gl;
    const p = gl.createProgram()!;
    for (const [type, code] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, S.src(code, defines));
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`${key}: ${gl.getShaderInfoLog(sh)}`);
      gl.attachShader(p, sh);
      gl.deleteShader(sh);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${key}: ${gl.getProgramInfoLog(p)}`);
    const cache = new Map<string, WebGLUniformLocation | null>();
    prog = {
      p,
      u: (n: string) => {
        if (!cache.has(n)) cache.set(n, gl.getUniformLocation(p, n));
        return cache.get(n)!;
      },
    };
    this.programs.set(id, prog);
    return prog;
  }

  private target(w: number, h: number, formats: number[], withDepth = false, filter?: number): Target {
    const gl = this.gl;
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const tex = formats.map((f, i) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, f, w, h);
      this.params(filter ?? gl.LINEAR, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
      return t;
    });
    gl.drawBuffers(formats.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    let depth: WebGLTexture | undefined;
    if (withDepth) {
      depth = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, depth);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, w, h);
      this.params(gl.NEAREST, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    }
    return { fbo, tex, depth, w, h };
  }

  private free(t?: Target) {
    if (!t) return;
    this.gl.deleteFramebuffer(t.fbo);
    t.tex.forEach((x) => this.gl.deleteTexture(x));
    if (t.depth) this.gl.deleteTexture(t.depth);
  }

  private resize(w: number, h: number) {
    if (this.scene && this.scene.w === w && this.scene.h === h) return;
    const gl = this.gl;
    [this.scene, this.half, this.hdr, this.ldr, ...this.bloom].forEach((t) => this.free(t));
    const hw = Math.max(2, w >> 1), hh = Math.max(2, h >> 1);
    this.scene = this.target(w, h, [gl.RGBA16F, gl.RGBA8], true);
    this.half = this.target(hw, hh, [gl.RGBA16F, gl.RGBA16F, gl.RGBA8]);
    this.hdr = this.target(w, h, [gl.R11F_G11F_B10F]);
    this.ldr = this.target(w, h, [gl.RGBA8]);
    this.bloom = [1, 2, 3, 4].map((i) => this.target(Math.max(1, hw >> i), Math.max(1, hh >> i), [gl.R11F_G11F_B10F]));
    this.hasPrev = false;
  }

  private bind(prog: Program, name: string, unit: number, tex: WebGLTexture) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(prog.u(name), unit);
  }

  private pass(t: Target | null) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fbo : null);
    gl.viewport(0, 0, t ? t.w : this.canvas.width, t ? t.h : this.canvas.height);
  }

  private quad() {
    this.gl.bindVertexArray(this.quadVao);
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  render(f: Frame) {
    const gl = this.gl;
    const st = this.settings;
    if (!this.env) return;
    const cw = this.canvas.clientWidth || 1280, ch = this.canvas.clientHeight || 720;
    const outScale = Math.min(1, 1600 / cw);
    const ow = Math.round(cw * outScale), oh = Math.round(ch * outScale);
    if (this.canvas.width !== ow || this.canvas.height !== oh) {
      this.canvas.width = ow;
      this.canvas.height = oh;
    }
    // internal resolution, capped near 720p worth of width
    const base = Math.min(cw, 1366);
    const w = Math.max(320, Math.round((base * st.scale) / 8) * 8);
    const h = Math.max(180, Math.round((w * ch) / cw / 2) * 2);
    this.resize(w, h);
    const scene = this.scene!, half = this.half!, hdr = this.hdr!, ldr = this.ldr!;

    const proj = perspective(f.fov, cw / ch, 0.4, 900);
    const view = lookAt(f.eye, f.target);
    const viewProj = mul(proj, view);
    const invViewProj = invert(viewProj);
    const invProj = invert(proj);
    const invView = invert(view);
    const sunDir = norm(f.sky.sunDir);

    // frustum planes
    const planes: number[][] = [];
    for (let i = 0; i < 6; i++) {
      const axis = i >> 1, s = i & 1 ? -1 : 1;
      const p = [0, 1, 2, 3].map((c) => viewProj[c * 4 + 3] + s * viewProj[c * 4 + axis]);
      const l = Math.hypot(p[0], p[1], p[2]);
      planes.push(p.map((v) => v / l));
    }
    const visible = (d: Draw) => {
      if (d.model) return true;
      const c = d.mesh.center;
      return planes.every((p) => p[0] * c[0] + p[1] * c[1] + p[2] * c[2] + p[3] > -d.mesh.radius);
    };
    const ident = identity();

    // ---- shadow map ----
    const half_ = 45;
    const snap = (half_ * 2) / SHADOW_SIZE;
    const fc: V3 = f.focus.map((v) => Math.round(v / (snap * 8)) * snap * 8) as V3;
    const lightView = lookAt([fc[0] + sunDir[0] * 100, fc[1] + sunDir[1] * 100, fc[2] + sunDir[2] * 100], fc);
    const shadowMat = mul(ortho(half_, half_, 1, 220), lightView);
    this.pass(this.shadow);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    if (st.shadows) {
      const dp = this.program("depth", S.DEPTH_VS, S.DEPTH_FS);
      gl.useProgram(dp.p);
      gl.uniformMatrix4fv(dp.u("uViewProj"), false, shadowMat);
      gl.disable(gl.CULL_FACE);
      for (const d of f.draws) {
        if (!d.shadow) continue;
        if (!d.model && Math.hypot(d.mesh.center[0] - fc[0], d.mesh.center[2] - fc[2]) > d.mesh.radius + half_) continue;
        gl.uniformMatrix4fv(dp.u("uModel"), false, d.model ?? ident);
        gl.bindVertexArray(d.mesh.vao);
        gl.drawElements(gl.TRIANGLES, d.mesh.count, gl.UNSIGNED_INT, 0);
      }
    }

    // ---- scene ----
    this.pass(scene);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const defs = [`LIGHTS ${st.quality === "potato" ? 4 : 8}`];
    if (st.shadows) defs.push("SHADOWS");
    if (st.normalMap) defs.push("NORMALMAP");
    if (st.hdri) defs.push("HDRI");
    const sp = this.program("scene", S.SCENE_VS, S.SCENE_FS, defs);
    gl.useProgram(sp.p);
    gl.uniformMatrix4fv(sp.u("uViewProj"), false, viewProj);
    gl.uniformMatrix4fv(sp.u("uShadowMat"), false, shadowMat);
    gl.uniform3fv(sp.u("uCam"), f.eye);
    gl.uniform3fv(sp.u("uSunDir"), sunDir);
    gl.uniform3fv(sp.u("uSunColor"), f.sky.sunColor);
    const sh = st.hdri ? this.sh : new Float32Array(27).fill(0);
    if (!st.hdri) sh.set(f.sky.horizon.map((v) => v * 1.5), 0);
    gl.uniform3fv(sp.u("uSH[0]"), sh);
    gl.uniform1f(sp.u("uTime"), f.time);
    gl.uniform1f(sp.u("uWet"), f.wet);
    const lp = new Float32Array(32), lc = new Float32Array(24);
    f.lights.slice(0, 8).forEach((l, i) => {
      lp.set([...l.p, l.r], i * 4);
      lc.set(l.c, i * 3);
    });
    gl.uniform4fv(sp.u("uLightPos[0]"), lp);
    gl.uniform3fv(sp.u("uLightCol[0]"), lc);
    gl.uniform3fv(sp.u("uHeadPos"), f.head?.p ?? [0, 0, 0]);
    gl.uniform3fv(sp.u("uHeadDir"), f.head?.d ?? [0, 0, 1]);
    gl.uniform1f(sp.u("uHeadOn"), f.head?.on ?? 0);
    this.bind(sp, "uEnv", 4, this.env);
    this.bind(sp, "uShadow", 5, this.shadow.depth!);
    gl.disable(gl.CULL_FACE);
    let last: Material | null = null;
    for (const d of f.draws) {
      if (!visible(d)) continue;
      const m = d.mat;
      if (m !== last) {
        last = m;
        this.bind(sp, "uAlbedo", 0, m.albedo ?? this.white);
        this.bind(sp, "uNormalMap", 1, m.normal ?? this.flatNormal);
        this.bind(sp, "uRoughMap", 2, st.roughMap && m.rough ? m.rough : this.white);
        this.bind(sp, "uEmissiveMap", 3, m.emissiveMap ?? this.white);
        gl.uniform3fv(sp.u("uColor"), m.color);
        gl.uniform3fv(sp.u("uEmissive"), m.emissive ?? [0, 0, 0]);
        gl.uniform1f(sp.u("uMetal"), m.metal);
        gl.uniform1f(sp.u("uRough"), m.roughness);
        gl.uniform1f(sp.u("uCoat"), st.clearcoat ? m.coat ?? 0 : 0);
        gl.uniform1f(sp.u("uNormalStrength"), m.normal ? m.normalStrength ?? 1 : 0);
        gl.uniform2fv(sp.u("uDetail"), m.detail ?? [1, 1]);
        gl.uniform1i(sp.u("uMode"), m.mode ?? 0);
      }
      gl.uniform1f(sp.u("uFlag"), d.flag ?? 0);
      gl.uniformMatrix4fv(sp.u("uModel"), false, d.model ?? ident);
      gl.bindVertexArray(d.mesh.vao);
      gl.drawElements(gl.TRIANGLES, d.mesh.count, gl.UNSIGNED_INT, 0);
    }

    // sky, only where nothing was drawn
    const sky = this.program("sky", S.QUAD_VS, S.SKY_FS);
    gl.useProgram(sky.p);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    gl.uniformMatrix4fv(sky.u("uInvViewProj"), false, invViewProj);
    gl.uniform3fv(sky.u("uCam"), f.eye);
    gl.uniform3fv(sky.u("uSunDir"), sunDir);
    gl.uniform3fv(sky.u("uSunColor"), f.sky.sunColor);
    gl.uniform3fv(sky.u("uZenith"), f.sky.zenith);
    gl.uniform3fv(sky.u("uHorizon"), f.sky.horizon);
    gl.uniform3fv(sky.u("uGround"), f.sky.ground);
    gl.uniform3fv(sky.u("uCloudCol"), f.sky.cloud);
    gl.uniform1f(sky.u("uStars"), f.sky.stars);
    gl.uniform1f(sky.u("uClouds"), f.sky.clouds);
    gl.uniform1f(sky.u("uTime"), f.time);
    this.quad();

    if (f.particles && f.particles.count > 0) {
      const pp = this.program("particles", S.PARTICLE_VS, S.PARTICLE_FS);
      gl.useProgram(pp.p);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniformMatrix4fv(pp.u("uViewProj"), false, viewProj);
      gl.uniform3fv(pp.u("uCam"), f.eye);
      gl.uniform3fv(pp.u("uVel"), f.particles.vel);
      gl.uniform3fv(pp.u("uColor"), f.particles.color);
      gl.uniform1f(pp.u("uLen"), f.particles.len);
      gl.uniform1f(pp.u("uTime"), f.time % 600);
      gl.bindVertexArray(this.particleVao);
      gl.drawArrays(gl.LINES, 0, Math.min(2400, f.particles.count) * 2);
      gl.disable(gl.BLEND);
    }
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.disable(gl.DEPTH_TEST);

    const common = (p: Program) => {
      this.bind(p, "uDepth", 0, scene.depth!);
      this.bind(p, "uNormal", 1, scene.tex[1]);
      gl.uniformMatrix4fv(p.u("uProj"), false, proj);
      gl.uniformMatrix4fv(p.u("uInvProj"), false, invProj);
      gl.uniformMatrix4fv(p.u("uInvView"), false, invView);
    };

    // ---- half res: SSR + AO + volumetric fog ----
    const hi = st.quality === "high";
    const edefs = [`AO_N ${hi ? 12 : 8}`, `SSR_N ${hi ? 28 : 18}`, `FOG_N ${hi ? 20 : 10}`];
    if (st.ssao) edefs.push("SSAO");
    if (st.ssr) edefs.push("SSR");
    if (st.volumetric) edefs.push("VOLUMETRIC");
    const ep = this.program("effects", S.QUAD_VS, S.EFFECTS_FS, edefs);
    this.pass(half);
    gl.useProgram(ep.p);
    common(ep);
    this.bind(ep, "uColorTex", 2, scene.tex[0]);
    this.bind(ep, "uShadow", 5, this.shadow.depth!);
    this.bind(ep, "uNoise", 3, this.noise);
    gl.uniformMatrix4fv(ep.u("uShadowMat"), false, shadowMat);
    gl.uniformMatrix4fv(ep.u("uView"), false, view);
    gl.uniform3fv(ep.u("uCam"), f.eye);
    gl.uniform3fv(ep.u("uSunDir"), sunDir);
    gl.uniform3fv(ep.u("uSunColor"), f.sky.sunColor);
    gl.uniform3fv(ep.u("uFogColor"), f.fogColor);
    gl.uniform1f(ep.u("uFogDensity"), f.fogDensity);
    gl.uniform1f(ep.u("uFogHeight"), f.fogHeight);
    gl.uniform1f(ep.u("uTime"), f.time);
    gl.uniform4fv(ep.u("uLightPos[0]"), lp);
    gl.uniform3fv(ep.u("uLightCol[0]"), lc);
    this.quad();

    // ---- composite ----
    const cp = this.program("composite", S.QUAD_VS, S.COMPOSITE_FS);
    this.pass(hdr);
    gl.useProgram(cp.p);
    common(cp);
    this.bind(cp, "uColorTex", 2, scene.tex[0]);
    this.bind(cp, "uSSRTex", 3, half.tex[0]);
    this.bind(cp, "uFogTex", 4, half.tex[1]);
    this.bind(cp, "uAOTex", 6, half.tex[2]);
    gl.uniform2f(cp.u("uTexel"), 1 / half.w, 1 / half.h);
    this.quad();

    // ---- bloom ----
    if (st.bloom) {
      const dn = this.program("down", S.QUAD_VS, S.DOWN_FS);
      gl.useProgram(dn.p);
      let from = hdr;
      this.bloom.forEach((t, i) => {
        this.pass(t);
        this.bind(dn, "uTex", 0, from.tex[0]);
        gl.uniform2f(dn.u("uTexel"), 1 / from.w, 1 / from.h);
        gl.uniform1f(dn.u("uThreshold"), i === 0 ? 1.1 : 0);
        this.quad();
        from = t;
      });
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniform1f(dn.u("uThreshold"), 0);
      for (let i = this.bloom.length - 1; i > 0; i--) {
        this.pass(this.bloom[i - 1]);
        this.bind(dn, "uTex", 0, this.bloom[i].tex[0]);
        gl.uniform2f(dn.u("uTexel"), 1 / this.bloom[i].w, 1 / this.bloom[i].h);
        this.quad();
      }
      gl.disable(gl.BLEND);
    }

    // ---- final ----
    const fdefs: string[] = [];
    if (st.motionBlur) fdefs.push("MOTIONBLUR");
    if (st.raindrops) fdefs.push("RAINDROPS");
    if (st.bloom) fdefs.push("BLOOM");
    const fp = this.program("final", S.QUAD_VS, S.FINAL_FS, fdefs);
    this.pass(st.fxaa ? ldr : null);
    gl.useProgram(fp.p);
    common(fp);
    this.bind(fp, "uHdr", 2, hdr.tex[0]);
    this.bind(fp, "uBloom", 3, this.bloom[0].tex[0]);
    gl.uniformMatrix4fv(fp.u("uPrevViewProj"), false, this.hasPrev ? this.prevViewProj : viewProj);
    gl.uniformMatrix4fv(fp.u("uInvViewProj"), false, invViewProj);
    gl.uniform1f(fp.u("uBlur"), f.blur);
    gl.uniform1f(fp.u("uRain"), f.rain);
    gl.uniform1f(fp.u("uTime"), f.time % 600);
    gl.uniform1f(fp.u("uExposure"), f.exposure);
    gl.uniform1f(fp.u("uBloomAmt"), 0.3);
    gl.uniform1f(fp.u("uNitro"), f.nitro);
    gl.uniform1f(fp.u("uAces"), st.aces ? 1 : 0);
    gl.uniform2f(fp.u("uRes"), w, h);
    this.quad();

    if (st.fxaa) {
      const xp = this.program("fxaa", S.QUAD_VS, S.FXAA_FS);
      this.pass(null);
      gl.useProgram(xp.p);
      this.bind(xp, "uTex", 0, ldr.tex[0]);
      gl.uniform2f(xp.u("uTexel"), 1 / ldr.w, 1 / ldr.h);
      this.quad();
    }
    gl.bindVertexArray(null);
    this.prevViewProj = viewProj;
    this.hasPrev = true;
  }

  dispose() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
