import type { CoverKind } from './core/layout';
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
  gun(id: WeaponId, dist = 0, pan = 0, quiet = false): void {
    const t = this.now(dist < 12 ? 1 : 0);
    if (t < 0) return;
    if (quiet) {
      // 소음기: 파열음 없이 바람 새는 소리와 노리쇠만 남는다
      const o = this.out(0.42, pan, 0.06);
      this.hiss(o, t, 0.09, 'bandpass', [[0, 1500], [0.08, 420]], 1, 0.7);
      this.tone(o, t, 0.06, 'triangle', [[0, 150], [0.05, 60]], 0.6);
      return this.click(t + 0.03, 2300, 0.22);
    }
    const own = dist === 0;
    const vol = own ? 0.85 : 0.6 / (1 + dist * 0.075);
    if (vol < 0.03) return;
    const o = this.out(vol, pan, own ? 0.35 : Math.min(0.9, 0.35 + dist * 0.012));
    const dull = own ? 1 : Math.max(0.16, 1 - dist / 75);
    const v = 0.94 + Math.random() * 0.12;
    if (id === 'garand' || id === 'kar98k') {
      // 큰 소총탄: 날카로운 파열음 뒤에 묵직한 몸통과 긴 꼬리
      this.hiss(o, t, 0.24, 'lowpass', [[0, 8200 * dull * v], [0.05, 2600 * dull], [0.23, 260]], 1.15);
      this.tone(o, t, 0.2, 'triangle', [[0, 178 * v], [0.18, 38]], 1.2);
      if (dull > 0.4) this.hiss(o, t, 0.026, 'highpass', [[0, 4200], [0.026, 4200]], 0.85);
      if (own) this.hiss(o, t + 0.05, 0.04, 'bandpass', [[0, 2100], [0.04, 1500]], 0.28, 5);
    } else if (id === 'thompson' || id === 'mp40') {
      this.hiss(o, t, 0.1, 'lowpass', [[0, 5200 * dull * v], [0.09, 620]], 0.95);
      this.tone(o, t, 0.1, 'triangle', [[0, (id === 'mp40' ? 210 : 165) * v], [0.09, 46]], 1.05);
      if (own) this.hiss(o, t + 0.04, 0.03, 'bandpass', [[0, 1700], [0.03, 1200]], 0.3, 4);
    } else if (id === 'mg42') {
      // 천을 찢는 듯 이어지는 연사: 한 발은 짧고 거칠게
      this.hiss(o, t, 0.07, 'bandpass', [[0, 2300 * v], [0.06, 700]], 1.5, 0.6);
      this.tone(o, t, 0.055, 'sawtooth', [[0, 150 * v], [0.05, 60]], 0.7);
    } else if (id === 'rifle') {
      this.hiss(o, t, 0.13, 'lowpass', [[0, 7200 * dull * v], [0.12, 700]], 0.95);
      this.tone(o, t, 0.11, 'triangle', [[0, 190 * v], [0.1, 48]], 0.95);
      if (dull > 0.5) this.hiss(o, t, 0.022, 'highpass', [[0, 3800], [0.02, 3800]], 0.6);
      if (own) this.hiss(o, t + 0.035, 0.03, 'bandpass', [[0, 2500], [0.03, 1700]], 0.22, 5);
    } else if (id === 'dmr') {
      this.hiss(o, t, 0.3, 'lowpass', [[0, 9000 * dull * v], [0.28, 320]], 1.15);
      this.tone(o, t, 0.24, 'triangle', [[0, 165 * v], [0.22, 34]], 1.25);
      if (dull > 0.5) this.hiss(o, t, 0.03, 'highpass', [[0, 4600], [0.03, 4600]], 0.9);
      if (own) this.hiss(o, t + 0.09, 0.05, 'bandpass', [[0, 1900], [0.05, 1300]], 0.32, 5);
    } else if (id === 'smg') {
      // 짧고 높은 연사음: 겹쳐도 뭉개지지 않게 꼬리를 자른다
      this.hiss(o, t, 0.075, 'lowpass', [[0, 8200 * dull * v], [0.07, 1100]], 0.8);
      this.tone(o, t, 0.065, 'triangle', [[0, 250 * v], [0.06, 78]], 0.8);
      if (dull > 0.5) this.hiss(o, t, 0.016, 'highpass', [[0, 4300], [0.016, 4300]], 0.5);
      if (own) this.hiss(o, t + 0.028, 0.02, 'bandpass', [[0, 3300], [0.02, 2300]], 0.2, 5);
    } else {
      this.hiss(o, t, 0.34, 'lowpass', [[0, 4600 * dull * v], [0.3, 200]], 1.3);
      this.tone(o, t, 0.28, 'sine', [[0, 130 * v], [0.26, 30]], 1.4);
      this.hiss(o, t + 0.012, 0.14, 'bandpass', [[0, 1100], [0.14, 380]], 0.7, 0.7);
      if (own) {
        for (const [d, f] of [[0.3, 1500], [0.42, 2100]] as const) this.hiss(o, t + d, 0.05, 'bandpass', [[0, f], [0.05, f * 0.7]], 0.42, 3);
      }
    }
  }

  casing(id: WeaponId): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.07, 0.35, 0.1);
    // 탄피가 클수록 낮고, 산탄은 플라스틱이라 둔탁하다
    const f = { rifle: 4200, dmr: 3300, smg: 5400, shotgun: 1100, garand: 3300, kar98k: 3300, mg42: 3300, thompson: 4300, mp40: 5000 }[id];
    let at = t + 0.3 + Math.random() * 0.12;
    for (let i = 0; i < 3; i++) {
      this.tone(o, at, 0.05, 'sine', [[0, f * (1 + Math.random() * 0.4)], [0.05, f * 0.88]], 0.7 / (i + 1));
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
  /** 개런드의 빈 클립이 튀어나오는 소리 */
  clip(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.3, 0.12, 0.25);
    for (const [f, v, d] of [[3150, 0.8, 0.42], [4720, 0.5, 0.3], [7100, 0.3, 0.2]] as const) this.tone(o, t + 0.04, d, 'sine', [[0, f * 1.015], [d, f]], v, 0.001);
  }
  /** 총으로 후려치기. 맞으면 둔탁한 소리가 뒤따른다. */
  melee(hit: boolean): void {
    const t = this.now();
    if (t < 0) return;
    this.hiss(this.out(0.34, 0, 0), t, 0.18, 'bandpass', [[0, 420], [0.09, 1300], [0.18, 500]], 1, 1, 0.05);
    if (!hit) return;
    const o = this.out(0.8, 0, 0.1);
    this.tone(o, t + 0.09, 0.14, 'sine', [[0, 170], [0.14, 48]], 1.2);
    this.hiss(o, t + 0.09, 0.06, 'lowpass', [[0, 1500], [0.06, 300]], 1);
  }
  /** 날아오는 포탄: 점점 낮아지며 커지는 휘파람. eta초 뒤에 떨어진다. */
  whistle(eta: number, dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.34 / (1 + dist * 0.03), pan, 0.25);
    this.tone(o, t, eta, 'sine', [[0, 1900], [eta, 640]], 0.5, eta * 0.85);
    this.hiss(o, t, eta, 'bandpass', [[0, 2300], [eta, 800]], 0.6, 6, eta * 0.85);
  }
  /** 멀리서 울리는 포성 */
  boom(vol = 0.5): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(vol, Math.random() - 0.5, 0.9);
    this.tone(o, t, 0.8, 'sine', [[0, 74], [0.7, 26]], 1.3, 0.01);
    this.hiss(o, t, 1.1, 'lowpass', [[0, 420], [1, 70]], 1.1, 0.7, 0.02);
  }
  /** 상륙정 램프: 풀리는 사슬과 바닥을 때리는 쇳소리 */
  ramp(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.7, 0, 0.3);
    for (let i = 0; i < 9; i++) this.hiss(o, t + i * 0.075, 0.03, 'bandpass', [[0, 1800 + Math.random() * 900], [0.03, 1200]], 0.5, 5);
    for (const [f, v] of [[96, 1.2], [212, 0.6], [437, 0.3]] as const) this.tone(o, t + 0.75, 0.6, 'triangle', [[0, f * 1.1], [0.6, f]], v);
    this.hiss(o, t + 0.75, 0.4, 'lowpass', [[0, 1600], [0.4, 160]], 1);
  }
  /** 총알이 귓가를 스치는 소리 */
  crack(pan: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.26, pan, 0.05);
    this.hiss(o, t, 0.045, 'highpass', [[0, 3400], [0.045, 5200]], 1.1);
    this.hiss(o, t + 0.01, 0.16, 'bandpass', [[0, 2600], [0.15, 900]], 0.35, 3);
  }
  flare(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.7, 0, 0.6);
    this.tone(o, t, 0.16, 'triangle', [[0, 210], [0.15, 60]], 1.2);
    this.hiss(o, t, 2.4, 'bandpass', [[0, 900], [0.5, 2600], [2.3, 1500]], 0.5, 1.5, 0.05);
  }

  /** 바다: 파도와 상륙정 엔진. 0이면 멎는다. */
  private shore: { waves: GainNode; engine: GainNode } | null = null;
  sea(waves: number, engine: number): void {
    const c = this.ctx;
    if (!c || (!this.shore && !waves && !engine)) return;
    if (!this.shore) {
      const loop = (rate: number, cut: number): GainNode => {
        const s = c.createBufferSource();
        s.buffer = this.noise;
        s.loop = true;
        s.playbackRate.value = rate;
        const f = c.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = cut;
        const g = c.createGain();
        g.gain.value = 0;
        s.connect(f).connect(g).connect(this.bus);
        s.start();
        return g;
      };
      const w = loop(0.55, 900);
      const swell = c.createGain();
      const lfo = c.createOscillator();
      const depth = c.createGain();
      lfo.frequency.value = 0.13;
      depth.gain.value = 0.5;
      swell.gain.value = 0.6;
      lfo.connect(depth).connect(swell.gain);
      lfo.start();
      w.disconnect();
      w.connect(swell).connect(this.bus);
      const e = c.createGain();
      e.gain.value = 0;
      // 덜덜거리는 디젤: 낮은 톱니파 둘을 어긋나게 겹친다
      const cut = c.createBiquadFilter();
      cut.type = 'lowpass';
      cut.frequency.value = 260;
      for (const f of [41, 43.5, 82.6]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.connect(cut);
        o.start();
      }
      cut.connect(e).connect(this.bus);
      this.shore = { waves: w, engine: e };
    }
    this.shore.waves.gain.setTargetAtTime(waves * 0.3, c.currentTime, 0.4);
    this.shore.engine.gain.setTargetAtTime(engine * 0.16, c.currentTime, 0.25);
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
  /** 처치 확정 핑: 명중음과 겹치지 않는 아주 높은 유리 소리 */
  ping(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.3, 0, 0.35);
    for (const [f, v, d] of [[2794, 0.8, 0.42], [5588, 0.3, 0.24], [7459, 0.16, 0.14]] as const) this.tone(o, t + 0.02, d, 'sine', [[0, f], [d, f]], v, 0.001);
  }
  /** 분대 명령: 짧은 두 음 비프 */
  order(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.2, 0, 0.05);
    for (const [at, f] of [[0, 880], [0.075, 1320]] as const) this.tone(o, t + at, 0.055, 'square', [[0, f], [0.055, f]], 0.5);
  }
  /** 정찰 드론: 떠오르거나(on) 멀어지는 프로펠러와 신호음 */
  drone(on: boolean): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.3, 0, 0.3);
    const [a, b] = on ? [90, 210] : [200, 70];
    this.tone(o, t, 0.9, 'sawtooth', [[0, a], [0.8, b]], 0.32, 0.12);
    this.hiss(o, t, 0.9, 'bandpass', [[0, a * 9], [0.8, b * 9]], 0.5, 1.4, 0.15);
    this.tone(o, t + 0.1, 0.12, 'sine', [[0, on ? 1568 : 1047], [0.12, on ? 1568 : 1047]], 0.5);
    this.tone(o, t + 0.24, 0.2, 'sine', [[0, on ? 2093 : 784], [0.2, on ? 2093 : 784]], 0.5);
  }
  /** 연승: 연속 처치음보다 낮고 넓은 화음 */
  winstreak(): void {
    this.chord([196, 293.66, 392, 587.33], 0.03, 0.7, 'sawtooth', 0.12);
  }
  /** 연속 처치: 단계가 오를수록 높고 길어지는 상승음 */
  streak(n: number): void {
    const root = 392 * Math.pow(2, Math.min(n, 5) / 6);
    this.chord([1, 1.26, 1.5, 2, 2.52].slice(0, Math.min(n, 5) + 1).map((k) => root * k), 0.055, 0.34, 'triangle', 0.34);
    const t = this.now();
    if (t >= 0) this.tone(this.out(0.5, 0, 0.3), t, 0.34, 'sine', [[0, 120], [0.3, 42]], 1);
  }
  hurt(heavy: boolean): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(heavy ? 0.72 : 0.5, 0, 0);
    this.tone(o, t, heavy ? 0.26 : 0.16, 'sine', [[0, heavy ? 190 : 150], [0.15, heavy ? 40 : 52]], 1);
    this.hiss(o, t, 0.09, 'lowpass', [[0, 1300], [0.09, 280]], 0.75);
    // 급소: 귀가 먹먹해지는 이명
    if (heavy) this.tone(o, t + 0.02, 0.5, 'sine', [[0, 3100], [0.5, 2900]], 0.1);
  }
  explosion(dist: number, pan: number, big = false): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out((big ? 1.35 : 1.15) / (1 + dist * 0.045), pan, 0.7);
    const dull = Math.max(0.22, 1 - dist / 80);
    this.hiss(o, t, 1.3, 'lowpass', [[0, 5200 * dull], [0.25, 700], [1.2, 70]], 1.5);
    this.tone(o, t, 0.9, 'sine', [[0, 105], [0.35, 38], [0.9, 24]], 1.7);
    this.hiss(o, t, 0.05, 'highpass', [[0, 2600], [0.05, 2600]], 0.8 * dull);
    for (let i = 0; i < 7; i++) this.hiss(o, t + 0.25 + Math.random() * 0.8, 0.03, 'bandpass', [[0, 1200 + Math.random() * 2600], [0.03, 900]], 0.16, 3);
    if (!big) return;
    // 드럼통: 찢어지는 철판과 솟구치는 불길
    for (const [f, d] of [[420, 0.5], [673, 0.36], [1130, 0.24]] as const) this.tone(o, t + 0.01, d, 'square', [[0, f * 1.2], [d, f * 0.7]], 0.16 * dull);
    this.hiss(o, t + 0.08, 1.7, 'bandpass', [[0, 240], [0.4, 720], [1.6, 170]], 1.1, 0.6, 0.16);
  }
  /** 엄폐물 피탄·파괴 */
  cover(kind: CoverKind, broke: boolean, dist: number, pan: number): void {
    const t = this.now(broke ? 1 : 0);
    if (t < 0 || dist > 60) return;
    const o = this.out((broke ? 0.8 : 0.3) / (1 + dist * 0.07), pan, broke ? 0.35 : 0.1);
    if (kind === 'crate') {
      this.hiss(o, t, broke ? 0.2 : 0.05, 'bandpass', [[0, 1500], [broke ? 0.18 : 0.05, 420]], 1, 1.4);
      this.tone(o, t, 0.09, 'triangle', [[0, 260], [0.09, 110]], 0.8);
      if (broke) for (let i = 0; i < 6; i++) this.hiss(o, t + 0.05 + i * 0.05 + Math.random() * 0.03, 0.04, 'bandpass', [[0, 700 + Math.random() * 1300], [0.04, 500]], 0.6, 4);
    } else if (kind === 'sandbag') {
      this.hiss(o, t, broke ? 0.75 : 0.09, 'lowpass', [[0, broke ? 2400 : 1200], [broke ? 0.7 : 0.09, 260]], 1, 0.5, broke ? 0.03 : 0.002);
      this.tone(o, t, 0.12, 'sine', [[0, 120], [0.12, 50]], 0.9);
    } else {
      for (const [f, v] of [[540, 0.6], [1310, 0.35], [2240, 0.2]] as const) this.tone(o, t, 0.26, 'triangle', [[0, f * 1.04], [0.26, f]], v);
      this.hiss(o, t, 0.03, 'highpass', [[0, 3000], [0.03, 3000]], 0.5);
    }
  }
  /** "수류탄!" 외침: 톱니파 성대음을 모음 공명 두 개로 걸러 세 음절을 흉내낸다 */
  shout(dist: number, pan: number, foe: boolean): void {
    const t = this.now();
    if (t < 0 || dist > 45 || !this.ctx) return;
    const c = this.ctx;
    const o = this.out(1.5 / (1 + dist * 0.06), pan, 0.3);
    const pitch = (foe ? 150 : 185) * (0.92 + Math.random() * 0.16);
    // [시작, 길이, 음높이 배율, 제1·제2 공명, 첫소리 잡음]
    for (const [at, dur, k, f1, f2, noise] of [[0, 0.13, 1, 330, 900, 5200], [0.15, 0.13, 1.12, 330, 1650, 0], [0.31, 0.26, 1.32, 780, 1250, 3600]] as const) {
      const s = c.createOscillator();
      s.type = 'sawtooth';
      this.env(s.frequency, t + at, [[0, pitch * k], [dur, pitch * k * 0.86]]);
      const g = c.createGain();
      this.env(g.gain, t + at, [[0, 1e-4], [0.025, 1], [dur * 0.7, 0.8], [dur, 1e-4]]);
      s.connect(g);
      for (const f of [f1, f2]) {
        const b = c.createBiquadFilter();
        b.type = 'bandpass';
        b.frequency.value = f;
        b.Q.value = 5;
        g.connect(b).connect(o);
      }
      s.start(t + at);
      s.stop(t + at + dur + 0.05);
      this.track(s);
      if (noise) this.hiss(o, t + at - (at ? 0.03 : 0), 0.05, 'bandpass', [[0, noise], [0.05, noise * 0.8]], 0.35, 1.2);
    }
  }
  /** 수류탄 접근 경고음. 신관이 짧을수록 높다. */
  warn(ttl: number): void {
    const t = this.now();
    if (t < 0) return;
    const f = 1500 + Math.max(0, 2 - ttl) * 420;
    this.tone(this.out(0.17, 0, 0), t, 0.055, 'square', [[0, f], [0.055, f]], 0.5);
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
  /** 무전이 열리는 소리: 잡음 문이 열리는 딸깍 + 두 음 비프. 적 감청은 낮다. */
  radio(foe = false): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.2, -0.25, 0.05);
    const f = foe ? 560 : 1040;
    this.hiss(o, t, 0.06, 'bandpass', [[0, 2600], [0.06, 1600]], 1, 2.4);
    this.tone(o, t + 0.05, 0.05, 'square', [[0, f], [0.05, f]], 0.32);
    this.tone(o, t + 0.11, 0.07, 'square', [[0, f * 1.33], [0.07, f * 1.33]], 0.32);
    this.hiss(o, t + 0.17, 0.12, 'bandpass', [[0, 1900], [0.12, 1500]], 0.4, 1.6);
  }
  /** 자막 타자음 */
  key(): void {
    const t = this.now(0);
    if (t >= 0) this.tone(this.out(0.05, 0, 0), t, 0.02, 'square', [[0, 1900], [0.02, 1500]], 0.6);
  }
  ui(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.26, 0, 0.12);
    this.tone(o, t, 0.08, 'square', [[0, 330], [0.08, 660]], 0.35);
    this.tone(o, t, 0.2, 'sine', [[0, 110], [0.2, 55]], 1);
  }
}
