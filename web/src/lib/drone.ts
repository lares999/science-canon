// ♪ Drone – a tanpura-like D drone for the 3D Cosmos, synthesised with the Web Audio API (0 KB of audio files).
// Four "strings" tuned Pa – Sa – Sa – low Sa (A3 · D4 · D4 · D3) are plucked in the tanpura's cycle over a soft D2
// bed; each string is a pair of slightly detuned oscillators with a rich, buzzy harmonic series (a stand-in for the
// jawārī bridge), all through a gentle low-pass whose cutoff breathes with a slow LFO. Fades in and out over 1.5 s.
// The AudioContext is created only on the user's click (autoplay rules) and closed when the drone is released.

const FADE = 1.5;
const LEVEL = 0.16;
/** one tanpura cycle (seconds per pluck); Pa, then the two Sa, then the low Sa */
const CYCLE = [
  { f: 220.0, at: 0, gain: 0.75 }, // Pa  (A3)
  { f: 293.66, at: 1.05, gain: 0.62 }, // Sa  (D4)
  { f: 293.66, at: 2.1, gain: 0.62 }, // Sa  (D4)
  { f: 146.83, at: 3.15, gain: 0.9 }, // low Sa (D3)
];
const PERIOD = 4.6;

function richWave(ctx: AudioContext): PeriodicWave {
  // harmonics falling off gently, the 2nd–5th strengthened as the jawārī does
  const n = 24;
  const real = new Float32Array(n), imag = new Float32Array(n);
  for (let h = 1; h < n; h++) imag[h] = (h <= 5 ? 1 : 0.7) / Math.pow(h, 0.95) * (h % 2 === 0 ? 0.85 : 1);
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

export class Drone {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private nodes: AudioScheduledSourceNode[] = [];
  private strings: { gain: GainNode; f: number }[] = [];
  private timer: number | null = null;
  private nextCycle = 0;
  private stopTimer: number | null = null;
  on = false;

  /** start (or keep) the drone; must be called from a user gesture the first time */
  start(): void {
    if (this.on) return;
    this.on = true;
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    if (!this.ctx) this.build(new AC());
    const ctx = this.ctx!;
    void ctx.resume();
    const g = this.master!.gain;
    g.cancelScheduledValues(ctx.currentTime);
    g.setValueAtTime(Math.max(0.0001, g.value), ctx.currentTime);
    g.linearRampToValueAtTime(LEVEL, ctx.currentTime + FADE);
    this.nextCycle = ctx.currentTime + 0.05;
    this.schedule();
    this.timer = window.setInterval(() => this.schedule(), 500);
  }

  /** fade out over 1.5 s, then release every node and the AudioContext */
  stop(): void {
    if (!this.on && !this.ctx) return;
    this.on = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const g = this.master.gain;
    g.cancelScheduledValues(ctx.currentTime);
    g.setValueAtTime(g.value, ctx.currentTime);
    g.linearRampToValueAtTime(0.0001, ctx.currentTime + FADE);
    this.stopTimer = window.setTimeout(() => this.release(), FADE * 1000 + 120);
  }

  /** immediate teardown (route exit after the fade had no chance to finish) */
  release(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.timer = this.stopTimer = null;
    for (const n of this.nodes) {
      try { n.stop(); } catch { /* already stopped */ }
      n.disconnect();
    }
    this.nodes = [];
    this.strings = [];
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.on = false;
    void ctx?.close().catch(() => {});
  }

  private build(ctx: AudioContext): void {
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0.0001;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1700;
    lp.Q.value = 0.6;
    lp.connect(master).connect(ctx.destination);
    this.master = master;
    // the slow breath of the cutoff (the shimmer), and a faint chorus wobble on the detune
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.11;
    const lfoAmt = ctx.createGain();
    lfoAmt.gain.value = 420;
    lfo.connect(lfoAmt).connect(lp.frequency);
    lfo.start();
    this.nodes.push(lfo);
    const wob = ctx.createOscillator();
    wob.frequency.value = 0.27;
    const wobAmt = ctx.createGain();
    wobAmt.gain.value = 3.5; // cents
    wob.connect(wobAmt);
    wob.start();
    this.nodes.push(wob);
    const wave = richWave(ctx);
    const voice = (f: number, level: number, out: AudioNode) => {
      for (const cents of [-4, 4]) {
        const o = ctx.createOscillator();
        o.setPeriodicWave(wave);
        o.frequency.value = f;
        o.detune.value = cents;
        wobAmt.connect(o.detune);
        const g = ctx.createGain();
        g.gain.value = level / 2;
        o.connect(g).connect(out);
        o.start();
        this.nodes.push(o);
      }
    };
    // the bed: a low D2 that never stops sounding
    const bed = ctx.createGain();
    bed.gain.value = 0.22;
    bed.connect(lp);
    voice(73.42, 1, bed);
    // the four strings, each with its own pluck envelope
    for (const c of CYCLE) {
      const g = ctx.createGain();
      g.gain.value = 0.0001;
      g.connect(lp);
      voice(c.f, 0.5, g);
      this.strings.push({ gain: g, f: c.f });
    }
  }

  /** schedule plucks up to ~2 cycles ahead */
  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || !this.on) return;
    while (this.nextCycle < ctx.currentTime + 2 * PERIOD) {
      CYCLE.forEach((c, i) => {
        const t = this.nextCycle + c.at;
        const g = this.strings[i]?.gain.gain;
        if (!g) return;
        // a soft re-pluck from wherever the string still rings (no jump, so no click), then the long ringing decay
        g.setTargetAtTime(c.gain, t, 0.014);
        g.setTargetAtTime(c.gain * 0.26, t + 0.06, 1.15);
      });
      this.nextCycle += PERIOD;
    }
  }
}
