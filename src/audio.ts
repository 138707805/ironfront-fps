import type { WeaponId } from './core/weapons';

type Curve = [time: number, value: number][];

/** 모든 소리를 오실레이터와 노이즈로 실시간 합성한다. 파일을 쓰지 않는다. */
export class Sound {
  muted = false;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private bus!: GainNode;
  private verb!: GainNode;
  private noise!: AudioBuffer;
  private voices = 0;

  /** 브라우저 정책상 첫 사용자 입력 안에서 호출해야 한다. */
  start(): void {
    if (this.ctx) {
      if (this.ctx.state !== 'running') void this.ctx.resume();
      return;
    }
    if (typeof AudioContext === 'undefined') return;
    const c = (this.ctx = new AudioContext({ latencyHint: 'interactive' }));
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    comp.attack.value = 0.002;
    comp.release.value = 0.16;
    this.bus = c.createGain();
    this.bus.connect(comp).connect(this.master).connect(c.destination);

    // 야외 잔향: 감쇠 노이즈로 임펄스 응답을 만든다
    const ir = c.createBuffer(2, c.sampleRate * 1.5, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const b = ir.getChannelData(ch);
      for (let i = 0; i < b.length; i++) b[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / b.length, 4.5);
    }
    const conv = c.createConvolver();
    conv.buffer = ir;
    this.verb = c.createGain();
    this.verb.gain.value = 0.32;
    this.verb.connect(conv).connect(this.bus);

    // 바람 앰비언스
    const wind = c.createBufferSource();
    wind.buffer = this.noise;
    wind.loop = true;
    wind.playbackRate.value = 0.35;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 330;
    const wg = c.createGain();
    wg.gain.value = 0.05;
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.11;
    const lg = c.createGain();
    lg.gain.value = 0.025;
    lfo.connect(lg).connect(wg.gain);
    wind.connect(f).connect(wg).connect(this.bus);
    wind.start();
    lfo.start();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.015);
  }

  private out(gain: number, pan: number, wet: number): GainNode {
    const c = this.ctx!;
    const g = c.createGain();
    g.gain.value = gain;
    const p = c.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    g.connect(p);
    p.connect(this.bus);
    if (wet > 0) {
      const w = c.createGain();
      w.gain.value = wet;
      p.connect(w).connect(this.verb);
    }
    return g;
  }
  private env(p: AudioParam, at: number, curve: Curve): void {
    p.setValueAtTime(curve[0]![1], at + curve[0]![0]);
    for (const [t, v] of curve.slice(1)) p.exponentialRampToValueAtTime(Math.max(1e-4, v), at + t);
  }

  private hiss(dst: AudioNode, at: number, dur: number, type: BiquadFilterType, freq: Curve, vol: number, qv = 0.8, attack = 0.001): void {
    const c = this.ctx!;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = qv;
    this.env(f.frequency, at, freq);
    const g = c.createGain();
    this.env(g.gain, at, [[0, 1e-4], [attack, vol], [dur, 1e-4]]);
    s.connect(f).connect(g).connect(dst);
    s.start(at, Math.random() * 1.2, dur + 0.05);
    this.track(s);
  }
  private tone(dst: AudioNode, at: number, dur: number, type: OscillatorType, freq: Curve, vol: number, attack = 0.002): void {
    const c = this.ctx!;
    const o = c.createOscillator();
    o.type = type;
    this.env(o.frequency, at, freq);
    const g = c.createGain();
    this.env(g.gain, at, [[0, 1e-4], [attack, vol], [dur, 1e-4]]);
    o.connect(g).connect(dst);
    o.start(at);
    o.stop(at + dur + 0.05);
    this.track(o);
  }
  private track(n: AudioScheduledSourceNode): void {
    this.voices++;
    n.onended = () => this.voices--;
  }
  /** 재생 가능하면 현재 시각, 아니면 -1. priority가 낮은 소리는 동시 발음이 많을 때 생략. */
  private now(priority = 1): number {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return -1;
    return this.voices > (priority ? 120 : 46) ? -1 : this.ctx.currentTime;
  }

  /** dist 0 = 내 총. 멀수록 작고 둔탁하고 울린다. */
  gun(id: WeaponId, dist = 0, pan = 0): void {
    const t = this.now(dist < 12 ? 1 : 0);
    if (t < 0) return;
    const own = dist === 0;
    const vol = own ? 0.85 : 0.6 / (1 + dist * 0.075);
    if (vol < 0.03) return;
    const o = this.out(vol, pan, own ? 0.35 : Math.min(0.9, 0.35 + dist * 0.012));
    const dull = own ? 1 : Math.max(0.16, 1 - dist / 75);
    const v = 0.94 + Math.random() * 0.12;
    if (id === 'rifle') {
      this.hiss(o, t, 0.13, 'lowpass', [[0, 7200 * dull * v], [0.12, 700]], 0.95);
      this.tone(o, t, 0.11, 'triangle', [[0, 190 * v], [0.1, 48]], 0.95);
      if (dull > 0.5) this.hiss(o, t, 0.022, 'highpass', [[0, 3800], [0.02, 3800]], 0.6);
      if (own) this.hiss(o, t + 0.035, 0.03, 'bandpass', [[0, 2500], [0.03, 1700]], 0.22, 5);
    } else if (id === 'dmr') {
      this.hiss(o, t, 0.3, 'lowpass', [[0, 9000 * dull * v], [0.28, 320]], 1.15);
      this.tone(o, t, 0.24, 'triangle', [[0, 165 * v], [0.22, 34]], 1.25);
      if (dull > 0.5) this.hiss(o, t, 0.03, 'highpass', [[0, 4600], [0.03, 4600]], 0.9);
      if (own) this.hiss(o, t + 0.09, 0.05, 'bandpass', [[0, 1900], [0.05, 1300]], 0.32, 5);
    } else {
      this.hiss(o, t, 0.34, 'lowpass', [[0, 4600 * dull * v], [0.3, 200]], 1.3);
      this.tone(o, t, 0.28, 'sine', [[0, 130 * v], [0.26, 30]], 1.4);
      this.hiss(o, t + 0.012, 0.14, 'bandpass', [[0, 1100], [0.14, 380]], 0.7, 0.7);
      if (own) {
        for (const [d, f] of [[0.3, 1500], [0.42, 2100]] as const) this.hiss(o, t + d, 0.05, 'bandpass', [[0, f], [0.05, f * 0.7]], 0.42, 3);
      }
    }
  }

  casing(): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.07, 0.35, 0.1);
    let at = t + 0.3 + Math.random() * 0.12;
    for (let i = 0; i < 3; i++) {
      this.tone(o, at, 0.05, 'sine', [[0, 4200 + Math.random() * 1700], [0.05, 3700]], 0.7 / (i + 1));
      at += 0.075 - i * 0.02;
    }
  }

  private click(at: number, f: number, vol: number): void {
    const o = this.out(vol, 0.1, 0.06);
    this.hiss(o, at, 0.035, 'bandpass', [[0, f], [0.035, f * 0.7]], 1, 4);
    this.tone(o, at, 0.028, 'square', [[0, f * 0.28], [0.028, f * 0.16]], 0.22);
  }
  reload(id: WeaponId, dur: number): void {
    const t = this.now();
    if (t < 0) return;
    if (id === 'shotgun') {
      for (let i = 0; i < 4; i++) this.click(t + dur * (0.2 + i * 0.14), 1500 + i * 60, 0.34);
      this.click(t + dur * 0.8, 1000, 0.5);
      this.click(t + dur * 0.87, 1500, 0.5);
      return;
    }
    this.click(t + dur * 0.17, 1700, 0.35);
    this.click(t + dur * 0.24, 900, 0.3);
    this.click(t + dur * 0.62, 1150, 0.5);
    this.click(t + dur * 0.65, 2300, 0.35);
    this.click(t + dur * 0.76, 1900, 0.4);
    this.click(t + dur * 0.84, 1300, 0.55);
  }
  dry(): void {
    const t = this.now();
    if (t >= 0) this.click(t, 2600, 0.3);
  }
  swap(): void {
    const t = this.now();
    if (t < 0) return;
    this.hiss(this.out(0.16, 0, 0), t, 0.16, 'bandpass', [[0, 700], [0.15, 1700]], 1, 0.8, 0.05);
    this.click(t + 0.24, 1500, 0.3);
  }

  hit(head: boolean): void {
    const t = this.now();
    if (t < 0) return;
    if (head) {
      // 헤드샷 "팅!": 비조화 배음의 금속 종소리
      const o = this.out(0.42, 0, 0.3);
      for (const [f, v, d] of [[2350, 0.7, 0.5], [3790, 0.45, 0.36], [6240, 0.3, 0.2], [8900, 0.14, 0.1]] as const) this.tone(o, t, d, 'sine', [[0, f * 1.01], [d, f]], v, 0.001);
      this.hiss(o, t, 0.02, 'highpass', [[0, 6000], [0.02, 6000]], 0.5);
    } else {
      const o = this.out(0.36, 0, 0);
      this.tone(o, t, 0.045, 'square', [[0, 1250], [0.045, 820]], 0.34, 0.001);
      this.hiss(o, t, 0.028, 'bandpass', [[0, 3000], [0.028, 2300]], 0.9, 2);
    }
  }
  kill(head: boolean): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.4, 0, 0.22);
    this.tone(o, t + 0.03, 0.12, 'sine', [[0, 210], [0.12, 70]], 1.1);
    this.tone(o, t + 0.05, 0.13, 'triangle', [[0, 784], [0.13, 784]], 0.55);
    this.tone(o, t + 0.13, head ? 0.32 : 0.22, 'triangle', [[0, head ? 1568 : 1175], [0.2, head ? 1568 : 1175]], 0.55);
  }
  hurt(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.5, 0, 0);
    this.tone(o, t, 0.16, 'sine', [[0, 150], [0.15, 52]], 1);
    this.hiss(o, t, 0.09, 'lowpass', [[0, 1300], [0.09, 280]], 0.75);
  }
  explosion(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.15 / (1 + dist * 0.045), pan, 0.7);
    const dull = Math.max(0.22, 1 - dist / 80);
    this.hiss(o, t, 1.3, 'lowpass', [[0, 5200 * dull], [0.25, 700], [1.2, 70]], 1.5);
    this.tone(o, t, 0.9, 'sine', [[0, 105], [0.35, 38], [0.9, 24]], 1.7);
    this.hiss(o, t, 0.05, 'highpass', [[0, 2600], [0.05, 2600]], 0.8 * dull);
    for (let i = 0; i < 7; i++) this.hiss(o, t + 0.25 + Math.random() * 0.8, 0.03, 'bandpass', [[0, 1200 + Math.random() * 2600], [0.03, 900]], 0.16, 3);
  }
  bounce(): void {
    const t = this.now(0);
    if (t < 0) return;
    this.tone(this.out(0.15, 0, 0.15), t, 0.08, 'triangle', [[0, 1650], [0.08, 1100]], 1);
  }
  throwIt(): void {
    const t = this.now();
    if (t < 0) return;
    this.click(t, 3100, 0.25);
    this.hiss(this.out(0.24, 0, 0), t + 0.08, 0.22, 'bandpass', [[0, 500], [0.12, 1500], [0.22, 700]], 1, 1.2, 0.06);
  }
  step(run: boolean, metal: boolean): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(run ? 0.2 : 0.12, (Math.random() - 0.5) * 0.3, 0.05);
    this.hiss(o, t, 0.085, 'lowpass', [[0, metal ? 1900 : 950 + Math.random() * 350], [0.08, 190]], 1);
    this.tone(o, t, 0.07, 'sine', [[0, metal ? 190 : 96], [0.07, 48]], 0.75);
  }
  jump(): void {
    const t = this.now();
    if (t >= 0) this.hiss(this.out(0.15, 0, 0), t, 0.13, 'bandpass', [[0, 420], [0.12, 950]], 1, 0.7, 0.02);
  }
  land(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.34, 0, 0);
    this.tone(o, t, 0.12, 'sine', [[0, 125], [0.12, 42]], 1);
    this.hiss(o, t, 0.1, 'lowpass', [[0, 850], [0.1, 200]], 0.8);
  }
  slide(): void {
    const t = this.now();
    if (t >= 0) this.hiss(this.out(0.3, 0, 0.08), t, 0.62, 'bandpass', [[0, 1500], [0.6, 420]], 1, 0.6, 0.04);
  }

  private chord(notes: readonly number[], gap: number, dur: number, type: OscillatorType, vol: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(vol, 0, 0.45);
    notes.forEach((f, i) => {
      this.tone(o, t + i * gap, dur, type, [[0, f], [dur, f]], 0.6, 0.012);
      this.tone(o, t + i * gap, dur * 0.8, 'sine', [[0, f * 2], [dur, f * 2]], 0.16, 0.012);
    });
  }
  captured(): void {
    this.chord([392, 523.25, 659.25, 783.99], 0.085, 0.42, 'triangle', 0.36);
  }
  lost(): void {
    this.chord([466.16, 392, 311.13], 0.13, 0.42, 'sawtooth', 0.15);
  }
  neutralized(): void {
    this.chord([523.25, 587.33], 0.09, 0.24, 'triangle', 0.24);
  }
  /** 점령 진행 중 틱 */
  tick(up: boolean): void {
    const t = this.now(0);
    if (t >= 0) this.tone(this.out(0.07, 0, 0), t, 0.05, 'triangle', [[0, up ? 980 : 590], [0.05, up ? 980 : 590]], 1);
  }
  win(): void {
    this.chord([261.63, 329.63, 392, 523.25, 659.25, 783.99, 1046.5], 0.12, 1.3, 'triangle', 0.36);
    this.chord([130.81, 196, 261.63], 0.02, 2.2, 'sawtooth', 0.1);
  }
  lose(): void {
    this.chord([392, 349.23, 311.13, 261.63, 196], 0.22, 1.1, 'triangle', 0.32);
    this.chord([98, 116.54, 146.83], 0.02, 2.4, 'sawtooth', 0.1);
  }
  ui(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.26, 0, 0.12);
    this.tone(o, t, 0.08, 'square', [[0, 330], [0.08, 660]], 0.35);
    this.tone(o, t, 0.2, 'sine', [[0, 110], [0.2, 55]], 1);
  }
}
