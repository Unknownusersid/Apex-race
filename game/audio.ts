/** tiny synthesised engine / wind / skid sound, no asset downloads */
export class Audio {
  private ctx: AudioContext | null = null;
  private osc: OscillatorNode[] = [];
  private filter!: BiquadFilterNode;
  private engine!: GainNode;
  private noise!: GainNode;
  muted = false;

  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    try {
      const ctx = new AudioContext();
      this.ctx = ctx;
      this.filter = ctx.createBiquadFilter();
      this.filter.type = "lowpass";
      this.engine = ctx.createGain();
      this.engine.gain.value = 0;
      this.filter.connect(this.engine).connect(ctx.destination);
      for (const type of ["sawtooth", "square"] as const) {
        const o = ctx.createOscillator();
        o.type = type;
        o.connect(this.filter);
        o.start();
        this.osc.push(o);
      }
      const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 900;
      this.noise = ctx.createGain();
      this.noise.gain.value = 0;
      src.connect(bp).connect(this.noise).connect(ctx.destination);
      src.start();
    } catch {
      this.ctx = null;
    }
  }

  update(rpm: number, throttle: number, speed: number, skid: number, active: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const on = active && !this.muted ? 1 : 0;
    const f = 45 + rpm * 130;
    this.osc[0].frequency.setTargetAtTime(f, t, 0.04);
    this.osc[1].frequency.setTargetAtTime(f * 0.501, t, 0.04);
    this.filter.frequency.setTargetAtTime(300 + rpm * 900 + throttle * 600, t, 0.05);
    this.engine.gain.setTargetAtTime(on * (0.035 + throttle * 0.03), t, 0.08);
    this.noise.gain.setTargetAtTime(on * (Math.min(speed / 90, 1) * 0.04 + skid * 0.07), t, 0.1);
  }

  stop() {
    void this.ctx?.close();
    this.ctx = null;
    this.osc = [];
  }
}
