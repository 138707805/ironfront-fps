import type { AaKind } from './core/aaplayer';
import type { CoverKind } from './core/layout';
import { FADE, LoopBank } from './core/loops';
import { CABIN_CUT, SHOCK } from './core/shellshock';
import type { WeaponId } from './core/weapons';

type Curve = [time: number, value: number][];
/** 끊기지 않고 이어지는 소리들. 모두 LoopBank가 만들고 없앤다. */
type LoopName = 'raid' | 'buzz' | 'jam' | 'jet' | 'burner' | 'vulcan' | 'motor' | 'gale' | 'lamp' | 'blaze' | 'blades' | 'chopper' | 'fpv' | 'mine' | 'jamgun' | 'truck' | 'ciws' | 'citygun' | 'gategun' | 'depths' | 'propeller' | 'ascent' | 'carrier' | `props-${PropKind}`;
/** 프로펠러가 달린 것들. 넷이 어긋나 도는 폭격기, 둘인 수송기, 하나인 전투기. */
export type PropKind = 'bomber' | 'transport' | 'fighter';
const PROPS: Record<PropKind, { notes: readonly number[]; beat: number; cut: number; vol: number }> = {
  bomber: { notes: [54, 55.3, 56.9, 53.2, 108.6], beat: 13, cut: 300, vol: 0.2 },
  transport: { notes: [62, 63.7, 124.9], beat: 15, cut: 260, vol: 0.2 },
  fighter: { notes: [84, 85.1, 168.7, 253], beat: 21, cut: 620, vol: 0.17 },
};
/** 소리를 켰을 때의 전체 볼륨 */
const VOLUME = 0.8;
/** 재밍음의 세기. 화면의 빔과 표시는 남기고 소리만 없앤다. */
const MUTE = 0;

/** 모든 소리를 오실레이터와 노이즈로 실시간 합성한다. 파일을 쓰지 않는다. */
export class Sound {
  muted = false;
  readonly volume = VOLUME;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  /** 귀가 먹먹할 때 닫히는 필터 */
  private ears!: BiquadFilterNode;
  private bus!: GainNode;
  private verb!: GainNode;
  private noise!: AudioBuffer;
  private voices = 0;
  /** 파도: 계속 도는 잡음 두 겹. 세기는 waves가 정한다. */
  private surf: { gain: GainNode; tone: BiquadFilterNode }[] = [];
  /** 벽이 가까운 실내: 짧게 되돌아오는 메아리 */
  private slap!: GainNode;
  /** 이어지는 소리들. 소리를 켠 뒤에 생긴다. */
  private loops: LoopBank | null = null;
  /** 이어지는 소리를 막는 까닭: 보이지 않는 탭, 싸우지 않는 화면(타이틀·일시정지·결과) */
  private asleep = false;
  private offstage = false;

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
    this.master.gain.value = this.muted ? 0 : VOLUME;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    comp.attack.value = 0.002;
    comp.release.value = 0.16;
    this.bus = c.createGain();
    this.ears = c.createBiquadFilter();
    this.ears.type = 'lowpass';
    this.ears.frequency.value = 20000;
    this.bus.connect(comp).connect(this.ears).connect(this.master).connect(c.destination);
    this.loops = new LoopBank(c, this.bus);
    this.gate();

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
    const slap = c.createDelay(0.2);
    slap.delayTime.value = 0.052;
    const back = c.createGain();
    back.gain.value = 0.42;
    this.slap = c.createGain();
    this.slap.gain.value = 0;
    this.verb.connect(this.slap).connect(slap).connect(this.bus);
    slap.connect(back).connect(slap);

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

    // 파도: 낮게 구르는 물소리와 높게 부서지는 거품 소리
    for (const [type, rate] of [['lowpass', 0.6], ['bandpass', 1]] as const) {
      const s = c.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      s.playbackRate.value = rate;
      const tone = c.createBiquadFilter();
      tone.type = type;
      tone.Q.value = 0.5;
      const gain = c.createGain();
      gain.gain.value = 0;
      s.connect(tone).connect(gain).connect(this.bus);
      s.start();
      this.surf.push({ gain, tone });
    }
  }

  /** 파도의 세기 0..1. null이면 바다가 없는 맵이라 끈다. near: 물가에 가까운 정도 0..1 */
  waves(swell: number | null, near = 1): void {
    if (!this.ctx) return;
    const at = this.ctx.currentTime;
    const s = swell ?? 0;
    const k = swell === null ? 0 : 0.25 + 0.75 * near;
    const [low, high] = this.surf as [(typeof this.surf)[number], (typeof this.surf)[number]];
    low.gain.gain.setTargetAtTime(k * (0.05 + 0.12 * s), at, 0.25);
    low.tone.frequency.setTargetAtTime(260 + 340 * s, at, 0.25);
    high.gain.gain.setTargetAtTime(k * 0.085 * s * s, at, 0.25);
    high.tone.frequency.setTargetAtTime(1500 + 1900 * s, at, 0.25);
  }

  /** 전차 기관과 궤도 소리. speed: 최고 속도에 대한 비율 0..1, null이면 끈다. */
  engine(speed: number | null, vol = 1): void {
    if (speed === null) return this.drop('motor', 0.3);
    const m = this.loops?.open('motor', (c, out) => this.makeMotor(c, out));
    if (!m) return;
    const at = this.ctx!.currentTime;
    const { tones, clack, rattle } = m.knobs;
    m.out.gain.setTargetAtTime((0.13 + 0.12 * speed) * vol, at, 0.12);
    tones.forEach((o, i) => o.frequency.setTargetAtTime([33, 49.6, 66.8][i]! * (1 + 0.8 * speed), at, 0.2));
    clack.frequency.setTargetAtTime(2 + 15 * speed, at, 0.15);
    rattle.gain.setTargetAtTime(0.75 * speed, at, 0.12);
  }
  /** 톱니파 셋을 뭉갠 기관음에, 마디마다 끊기는 쇳소리(궤도)를 얹는다 */
  private makeMotor(c: AudioContext, gain: GainNode) {
    const low = c.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 230;
    low.connect(gain);
    const tones = [0.9, 0.55, 0.35].map((v) => {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      const g = c.createGain();
      g.gain.value = v;
      o.connect(g).connect(low);
      o.start();
      return o;
    });
    const band = c.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1150;
    band.Q.value = 1.6;
    const gate = c.createGain();
    gate.gain.value = 0.35;
    const clack = c.createOscillator();
    clack.type = 'square';
    const depth = c.createGain();
    depth.gain.value = 0.35;
    clack.connect(depth).connect(gate.gain);
    const rattle = c.createGain();
    rattle.gain.value = 0;
    this.bed(c).connect(band).connect(gate).connect(rattle).connect(gain);
    clack.start();
    return { tones, rattle, clack };
  }

  /** 프로펠러 소리. k 0..1은 전투기에게는 속도, 나머지에게는 가까운 정도다. null이면 모두 끈다. */
  props(kind: PropKind | null, k = 0): void {
    for (const id of Object.keys(PROPS) as PropKind[]) if (id !== kind) this.drop(`props-${id}`, 0.5);
    const p = kind && this.loops?.open(`props-${kind}`, (c, out) => this.makeProps(c, out, kind));
    if (!p) return;
    const at = this.ctx!.currentTime;
    const def = PROPS[kind];
    const fast = kind === 'fighter';
    const { tone, oscs, beat } = p.knobs;
    p.out.gain.setTargetAtTime(def.vol * (fast ? 0.6 + 0.5 * k : k), at, 0.2);
    tone.frequency.setTargetAtTime(def.cut * (fast ? 0.7 + 1.5 * k : 0.6 + 0.6 * k), at, 0.2);
    const pitch = fast ? 0.78 + 0.6 * k : 1;
    oscs.forEach((o, i) => o.frequency.setTargetAtTime(def.notes[i]! * pitch, at, 0.25));
    beat.frequency.setTargetAtTime(def.beat * pitch, at, 0.25);
  }
  /** 조금씩 어긋난 톱니파를 뭉개고, 날개가 지나는 박자로 떨게 한다 */
  private makeProps(c: AudioContext, gain: GainNode, kind: PropKind) {
    const { notes, beat: rate } = PROPS[kind];
    const throb = c.createGain();
    throb.gain.value = 0.7;
    throb.connect(gain);
    const tone = c.createBiquadFilter();
    tone.type = 'lowpass';
    tone.Q.value = 1.4;
    tone.connect(throb);
    const oscs = notes.map((f, i) => {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      const g = c.createGain();
      g.gain.value = 0.62 / (1 + i * 0.35);
      o.connect(g).connect(tone);
      o.start();
      return o;
    });
    const beat = c.createOscillator();
    beat.frequency.value = rate;
    const depth = c.createGain();
    depth.gain.value = 0.3;
    beat.connect(depth).connect(throb.gain);
    beat.start();
    return { tone, oscs, beat };
  }
  /** 바람. level 0..1은 세기, tone 0..1은 날카로움이다. null이면 끈다. */
  rush(level: number | null, tone = 0.5): void {
    if (level === null) return this.drop('gale', 0.4);
    const g = this.loops?.open('gale', (c, out) => {
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.Q.value = 0.6;
      this.bed(c).connect(f).connect(out);
      return f;
    });
    if (!g) return;
    const at = this.ctx!.currentTime;
    g.out.gain.setTargetAtTime(0.34 * level, at, 0.18);
    g.knobs.frequency.setTargetAtTime(320 + 1500 * tone, at, 0.18);
  }
  /** 이어지는 소리를 모두 끄고 없앤다. 파도는 맵의 것이라 그대로 둔다. */
  quiet(): void {
    this.room(false);
    this.loops?.stopAll();
  }
  /** 막을 까닭이 하나라도 있으면 도는 것을 모두 없애고 새로 만들지도 않는다 */
  private gate(fade = FADE): void {
    this.loops?.hold(this.muted || this.asleep || this.offstage, fade);
  }
  /** 싸우는 화면을 벗어나면 이어지는 소리를 막는다 */
  hush(on: boolean): void {
    this.offstage = on;
    this.gate();
  }
  /** 탭이 가려지면 그 자리에서 끊고 오디오를 재운다. 돌아오면 진행 중이던 쪽이 다음 프레임에 한 번만 다시 켠다. */
  sleep(on: boolean): void {
    this.asleep = on;
    this.gate(on ? 0 : FADE);
    if (!this.ctx) return;
    if (on) void this.ctx.suspend();
    else if (this.ctx.state !== 'running') void this.ctx.resume();
  }
  /** 지금 도는 이어지는 소리 (자동 검증용) */
  get playing(): string[] {
    return this.loops?.names ?? [];
  }
  private drop(name: LoopName, fade: number): void {
    this.loops?.stop(name, fade);
  }
  /** 이어지는 소리 하나의 세기. 0이면 없애고, 다시 켜면 새로 만든다. */
  private setVoice<T>(name: LoopName, level: number, slew: number, build: (c: AudioContext, out: GainNode) => T, mix = 1): T | undefined {
    if (!level) return void this.drop(name, Math.min(0.4, slew * 3));
    const v = this.loops?.open(name, build);
    v?.out.gain.setTargetAtTime(level * mix, this.ctx!.currentTime, slew);
    return v?.knobs;
  }
  /** 제트 엔진. k 0..1은 회전수, burner 0..1은 애프터버너의 굉음이다. null이면 끈다. */
  jet(k: number | null, burner = 0): void {
    // 흡입구의 바람 소리와 높은 회전음
    const turbine = this.setVoice('jet', k === null ? 0 : 0.13 + 0.15 * k, 0.12, (ctx, out) => {
      const s = this.bed(ctx);
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.Q.value = 0.7;
      s.connect(band).connect(out);
      const whine = [1, 1.51].map((m) => {
        const o = ctx.createOscillator();
        o.type = 'triangle';
        const g = ctx.createGain();
        g.gain.value = 0.07 / m;
        o.connect(g).connect(out);
        o.start();
        return { o, m };
      });
      return (n: number): void => {
        band.frequency.setTargetAtTime(380 + 900 * n, ctx.currentTime, 0.2);
        for (const { o, m } of whine) o.frequency.setTargetAtTime((900 + 1500 * n) * m, ctx.currentTime, 0.25);
      };
    });
    // 불기둥: 낮게 찢어지는 잡음이 빠르게 떨린다
    this.setVoice('burner', k === null ? 0 : 0.95 * burner, burner ? 0.09 : 0.25, (ctx, out) => {
      const s = this.bed(ctx, 0.5);
      const low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 420;
      low.Q.value = 1.2;
      const tear = ctx.createGain();
      tear.gain.value = 0.7;
      const crack = ctx.createOscillator();
      crack.type = 'sawtooth';
      crack.frequency.value = 31;
      const deep = ctx.createGain();
      deep.gain.value = 0.42;
      crack.connect(deep).connect(tear.gain);
      s.connect(low).connect(tear).connect(out);
      const sub = ctx.createOscillator();
      sub.type = 'triangle';
      sub.frequency.value = 46;
      const g = ctx.createGain();
      g.gain.value = 0.34;
      sub.connect(g).connect(out);
      crack.start();
      sub.start();
    });
    if (k !== null) turbine?.(k);
  }
  /** 되풀이되는 잡음 */
  private bed(c: AudioContext, rate = 1): AudioBufferSourceNode {
    const s = c.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    s.playbackRate.value = rate;
    s.start();
    return s;
  }
  /** 여섯 총열이 도는 기관포: 한 발 한 발이 아니라 찢는 한 소리로 들린다 */
  vulcan(on: boolean): void {
    this.setVoice('vulcan', on ? 0.5 : 0, on ? 0.012 : 0.05, (c, out) => {
      const chop = c.createGain();
      chop.gain.value = 0.5;
      const rate = c.createOscillator();
      rate.type = 'sawtooth';
      rate.frequency.value = 58;
      const deep = c.createGain();
      deep.gain.value = 0.5;
      rate.connect(deep).connect(chop.gain);
      const low = c.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 2100;
      this.bed(c).connect(low).connect(chop).connect(out);
      const growl = c.createOscillator();
      growl.type = 'square';
      growl.frequency.value = 58;
      const g = c.createGain();
      g.gain.value = 0.2;
      growl.connect(g).connect(out);
      growl.start();
      rate.start();
    });
  }
  /** 공습경보: 느리게 오르내리는 두 대의 사이렌. 멀리 있는 듯 높은 소리를 깎고 메아리에 보낸다. */
  raid(on: boolean, near = 1): void {
    this.setVoice('raid', on ? 0.05 + 0.06 * near : 0, 0.7, (c, out) => {
      const soft = c.createBiquadFilter();
      soft.type = 'lowpass';
      soft.frequency.value = 1500;
      const wet = c.createGain();
      wet.gain.value = 0.7;
      soft.connect(out);
      soft.connect(wet).connect(this.verb);
      for (const [hz, rate, vol] of [[395, 0.115, 0.6], [452, 0.102, 0.42]] as const) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = hz;
        const sweep = c.createOscillator();
        sweep.frequency.value = rate;
        const deep = c.createGain();
        deep.gain.value = hz * 0.42;
        const v = c.createGain();
        v.gain.value = vol;
        sweep.connect(deep).connect(o.frequency);
        o.connect(v).connect(soft);
        o.start();
        sweep.start();
      }
    });
  }
  /** 자폭 드론 편대: 조금씩 어긋난 프로펠러 여덟 개가 맥놀이를 이룬다. level 0..1은 수와 가까움. */
  buzz(level: number, pan = 0): void {
    const side = this.setVoice('buzz', level ? 0.02 + 0.2 * level : 0, 0.12, (c, out) => {
      const band = c.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 620;
      band.Q.value = 0.5;
      const at = c.createStereoPanner();
      band.connect(at).connect(out);
      for (let i = 0; i < 8; i++) {
        const o = c.createOscillator();
        o.type = i % 2 ? 'square' : 'sawtooth';
        o.frequency.value = 118 + i * 3.7 + (i % 3) * 61;
        // 저마다 조금씩 높낮이가 흔들려야 여러 대로 들린다
        const wave = c.createOscillator();
        wave.frequency.value = 0.7 + i * 0.43;
        const deep = c.createGain();
        deep.gain.value = 5 + i;
        const v = c.createGain();
        v.gain.value = 0.22;
        wave.connect(deep).connect(o.frequency);
        o.connect(v).connect(band);
        o.start();
        wave.start();
      }
      return at;
    });
    if (side && this.ctx) side.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), this.ctx.currentTime, 0.1);
  }
  /** 전파총. 시끄럽다는 평이 있어 소리를 내지 않는다: 켜고 끄는 구실만 남고 세기는 늘 0이다. */
  jamming(level: number): void {
    this.setVoice('jam', level, 0.04, (c, out) => {
      const o = c.createOscillator();
      o.connect(out);
      o.start();
    }, MUTE);
  }
  /** 화염 구역에서 이어지는 타닥거림. level 0..1은 가까움. */
  burning(level: number): void {
    this.setVoice('blaze', 0.3 * level, 0.15, (c, out) => {
      for (const [type, hz, rate, vol] of [['lowpass', 420, 0.5, 1], ['bandpass', 2300, 0.8, 0.22]] as const) {
        const f = c.createBiquadFilter();
        f.type = type;
        f.frequency.value = hz;
        const g = c.createGain();
        g.gain.value = vol;
        // 불길은 고르지 않게 너울댄다
        const wave = c.createOscillator();
        wave.frequency.value = 5.3 + hz / 400;
        const deep = c.createGain();
        deep.gain.value = vol * 0.45;
        wave.connect(deep).connect(g.gain);
        this.bed(c, rate).connect(f).connect(g).connect(out);
        wave.start();
      }
    });
    if (level && Math.random() < 0.25) {
      const t = this.now(0);
      if (t >= 0) this.hiss(this.out(0.3 * level, Math.random() - 0.5, 0.1), t, 0.03, 'bandpass', [[0, 1600 + Math.random() * 2600], [0.03, 900]], 0.9, 3);
    }
  }
  /** 공격 드론의 네 모터. rev 0..1은 회전수, null이면 끈다. */
  rotor(rev: number | null, near = 1): void {
    if (rev === null) return this.drop('blades', 0.3);
    const b = this.loops?.open('blades', (c, out) => {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 1500;
      f.connect(out);
      return [1, 1.013, 2.02].map((k) => {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = 150 * k;
        o.connect(f);
        o.start();
        return [o, k] as const;
      });
    });
    if (!b) return;
    const at = this.ctx!.currentTime;
    b.out.gain.setTargetAtTime(0.02 + 0.07 * near, at, 0.12);
    for (const [o, k] of b.knobs) o.frequency.setTargetAtTime((150 + 170 * rev) * k, at, 0.18);
  }
  /** 전술 차량: 디젤 기관의 으르렁거림과 흙길을 구르는 바퀴. k 0..1은 빠르기, null이면 끈다. */
  truck(k: number | null): void {
    const v = this.setVoice('truck', k === null ? 0 : 0.16 + 0.16 * k, 0.12, (c, out) => {
      const low = c.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 420;
      low.connect(out);
      const tones = [0.6, 0.45, 0.3].map((g) => {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        const a = c.createGain();
        a.gain.value = g;
        o.connect(a).connect(low);
        o.start();
        return o;
      });
      const road = c.createGain();
      road.gain.value = 0;
      const band = c.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 620;
      band.Q.value = 0.6;
      this.bed(c).connect(band).connect(road).connect(out);
      return { tones, road };
    });
    if (!v || k === null) return;
    const at = this.ctx!.currentTime;
    v.tones.forEach((o, i) => o.frequency.setTargetAtTime([41, 62.3, 83][i]! * (1 + 1.1 * k), at, 0.16));
    v.road.gain.setTargetAtTime(0.7 * k, at, 0.15);
  }
  /** 헬기: 넓은 날이 공기를 때리는 박자와 엔진의 낮은 울림. near 0..1, 0이면 끈다. */
  chopper(near: number): void {
    this.setVoice('chopper', 0.5 * near, 0.25, (c, out) => {
      const slap = c.createGain();
      slap.gain.value = 0.5;
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 340;
      this.bed(c, 0.6).connect(f).connect(slap).connect(out);
      const beat = c.createOscillator();
      beat.type = 'sawtooth';
      beat.frequency.value = 11.5;
      const deep = c.createGain();
      deep.gain.value = -0.5;
      beat.connect(deep).connect(slap.gain);
      beat.start();
      const engine = c.createOscillator();
      engine.type = 'triangle';
      engine.frequency.value = 58;
      const low = c.createGain();
      low.gain.value = 0.22;
      engine.connect(low).connect(slap);
      engine.start();
    });
  }
  /* ---------- 해전 ---------- */
  /** 함포: 배 전체가 울리는 포성. 멀면 둔한 쿵 소리만 남는다. */
  deckGun(dist = 0, pan = 0): void {
    const t = this.now();
    if (t < 0) return;
    const far = Math.min(1, dist / 1600);
    const o = this.out(1.25 / (1 + dist / 260), pan, 0.45);
    this.tone(o, t, 0.75, 'sine', [[0, 118], [0.12, 52], [0.7, 27]], 1.7, 0.003);
    this.hiss(o, t, 0.5, 'lowpass', [[0, 5200 - 4300 * far], [0.08, 1500 - 900 * far], [0.5, 180]], 1.5, 0.6);
    if (dist > 60) return;
    // 약실이 열리며 튀는 쇳소리
    this.hiss(o, t + 0.42, 0.07, 'bandpass', [[0, 2100], [0.07, 900]], 0.4, 3);
    this.tone(o, t + 0.42, 0.16, 'square', [[0, 250], [0.15, 180]], 0.09);
  }
  /** 떨어지는 함포탄의 휘파람. 물기둥 소리가 뒤따른다. */
  shellFall(dist: number, pan: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.8 / (1 + dist / 220), pan, 0.3);
    this.tone(o, t, 0.42, 'sine', [[0, 1500], [0.42, 420]], 0.16, 0.05);
    this.hiss(o, t + 0.36, 1, 'bandpass', [[0, 420], [0.2, 900], [1, 260]], 1.2, 0.5, 0.05);
  }
  /** 수직 발사: 덮개가 튀고, 관 안에서 터진 불이 치솟아 멀어진다 */
  vls(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.05, 0.1, 0.5);
    this.tone(o, t, 0.12, 'square', [[0, 190], [0.1, 90]], 0.4);
    this.hiss(o, t + 0.05, 2.3, 'lowpass', [[0, 700], [0.25, 3600], [1.1, 1900], [2.3, 320]], 1.35, 0.6, 0.07);
    this.tone(o, t + 0.05, 1.5, 'sawtooth', [[0, 62], [0.4, 96], [1.5, 40]], 0.35, 0.08);
  }
  /** 근접포: 초당 수십 발이 하나로 이어진 굵은 톱소리 */
  ciws(on: boolean): void {
    this.setVoice('ciws', on ? 0.42 : 0, on ? 0.01 : 0.07, (c, out) => {
      const chop = c.createGain();
      chop.gain.value = 0.5;
      const rate = c.createOscillator();
      rate.type = 'square';
      rate.frequency.value = 74;
      const deep = c.createGain();
      deep.gain.value = 0.5;
      rate.connect(deep).connect(chop.gain);
      const band = c.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 1350;
      band.Q.value = 0.5;
      this.bed(c, 1.2).connect(band).connect(chop).connect(out);
      const growl = c.createOscillator();
      growl.type = 'sawtooth';
      growl.frequency.value = 74;
      const g = c.createGain();
      g.gain.value = 0.26;
      growl.connect(g).connect(out);
      growl.start();
      rate.start();
    });
  }
  /** 채프: 연달아 터지는 발사통과 흩날리는 금속 조각 */
  chaff(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.75, -0.2, 0.3);
    for (let i = 0; i < 4; i++) {
      this.tone(o, t + i * 0.09, 0.14, 'sine', [[0, 230], [0.13, 74]], 1);
      this.hiss(o, t + i * 0.09, 0.09, 'bandpass', [[0, 1900], [0.09, 700]], 0.8, 0.9);
      this.hiss(o, t + 0.5 + i * 0.13, 0.7, 'highpass', [[0, 5200], [0.7, 8200]], 0.17, 1.4, 0.12);
    }
  }
  /** 능동 소나의 핑. own: 내가 쐈는지, k 0..1: 가까움. 메아리가 길게 남는다. */
  sonarPing(own: boolean, k = 1): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(own ? 0.5 : 0.18 + 0.5 * k, 0, 0.8);
    const f = own ? 1180 : 860;
    for (const [at, vol] of [[0, 0.8], [0.62, 0.22], [1.15, 0.09]] as const) this.tone(o, t + at, 0.62, 'sine', [[0, f], [0.6, f * 0.985]], vol, 0.012);
    if (!own) this.hiss(o, t, 0.12, 'bandpass', [[0, 2400], [0.12, 1200]], 0.5 * k, 4);
  }
  /** 접촉음: 되돌아온 짧은 반향 */
  contact(k = 1): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.34 * (0.5 + 0.5 * k), 0, 0.6);
    this.tone(o, t, 0.2, 'triangle', [[0, 690], [0.2, 560]], 0.9, 0.01);
    this.tone(o, t + 0.16, 0.24, 'sine', [[0, 1010], [0.24, 930]], 0.4, 0.01);
  }
  /** 물속의 배경: 수동 청음의 웅웅거림. level 0..1, hush 0..1이면 조용해 먼 소리가 들린다. null이면 끈다. */
  depths(level: number | null, hush = 1): void {
    const v = this.setVoice('depths', level === null ? 0 : 0.05 + 0.1 * level, 0.3, (c, out) => {
      const low = c.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 260;
      this.bed(c, 0.5).connect(low).connect(out);
      const hum = c.createOscillator();
      hum.frequency.value = 43;
      const g = c.createGain();
      g.gain.value = 0.3;
      hum.connect(g).connect(out);
      hum.start();
      return { low };
    });
    v?.low.frequency.setTargetAtTime(240 + 620 * hush, this.ctx!.currentTime, 0.4);
  }
  /** 물속 스크루: 박자를 타는 쉭쉭 소리. k 0..1은 가까움, rate는 빠르기. null이면 끈다. */
  propeller(k: number | null, rate = 1): void {
    const v = this.setVoice('propeller', k === null ? 0 : 0.02 + 0.24 * k, 0.15, (c, out) => {
      const beat = c.createOscillator();
      beat.type = 'triangle';
      const chop = c.createGain();
      chop.gain.value = 0.45;
      const deep = c.createGain();
      deep.gain.value = 0.45;
      beat.connect(deep).connect(chop.gain);
      const band = c.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 720;
      band.Q.value = 0.7;
      this.bed(c).connect(band).connect(chop).connect(out);
      beat.start();
      return { beat };
    });
    v?.beat.frequency.setTargetAtTime(5 + rate * 9, this.ctx!.currentTime, 0.2);
  }
  /** 어뢰 발사: 압축 공기가 밀어내고 스크루가 돌기 시작한다 */
  torpedo(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.8, 0, 0.35);
    this.tone(o, t, 0.4, 'sine', [[0, 130], [0.35, 44]], 1.4);
    this.hiss(o, t, 0.8, 'bandpass', [[0, 2200], [0.3, 900], [0.8, 420]], 1, 0.6, 0.02);
    this.hiss(o, t + 0.5, 1.5, 'bandpass', [[0, 500], [0.6, 1150], [1.5, 700]], 0.4, 2.4, 0.3);
  }
  /** 폭뢰 투하: 투사기의 퍽 소리와 물에 떨어지는 소리들 */
  chargeDrop(n = 3): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.8, 0, 0.25);
    for (let i = 0; i < n; i++) {
      this.tone(o, t + i * 0.16, 0.16, 'sine', [[0, 170], [0.14, 58]], 1);
      this.hiss(o, t + 0.55 + i * 0.16, 0.5, 'bandpass', [[0, 620], [0.12, 1300], [0.5, 380]], 0.7, 0.6, 0.02);
    }
  }
  /** 수중 폭발: 먼저 몸을 때리는 저음, 이어 물이 되밀려 오는 소리 */
  deepBlast(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const near = 1 / (1 + dist / 130);
    const o = this.out(0.35 + 1.15 * near, pan, 0.7);
    this.tone(o, t, 1.1, 'sine', [[0, 74], [0.16, 34], [1.1, 22]], 1.8, 0.006);
    this.hiss(o, t, 1.2, 'lowpass', [[0, 300 + 900 * near], [0.3, 210], [1.2, 90]], 1.5, 0.8, 0.01);
    this.hiss(o, t + 0.35, 1.6, 'bandpass', [[0, 210], [0.5, 460], [1.6, 160]], 0.7, 0.7, 0.3);
  }
  /** 배수·주수: 탱크를 드나드는 공기와 물. up이면 부상. */
  ballast(up: boolean): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.4, 0, 0.35);
    this.hiss(o, t, 1.3, 'bandpass', up ? [[0, 700], [1.3, 2300]] : [[0, 2100], [1.3, 460]], 0.8, 0.8, 0.15);
    this.tone(o, t, 0.9, 'sine', up ? [[0, 56], [0.9, 88]] : [[0, 88], [0.9, 48]], 0.4, 0.1);
  }
  /** 수압에 선체가 우는 소리. k 0..1이 클수록 길고 날카롭다. */
  creak(k: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.3 + 0.45 * k, Math.random() - 0.5, 0.7);
    const f = 190 + Math.random() * 90;
    this.tone(o, t, 0.8 + k * 0.6, 'sawtooth', [[0, f], [0.3, f * 1.32], [0.8, f * 0.8]], 0.16 + 0.14 * k, 0.12);
    this.hiss(o, t, 0.9, 'bandpass', [[0, 780], [0.4, 1500], [0.9, 600]], 0.5, 14, 0.1);
    if (k > 0.6) this.tone(o, t + 0.5, 0.3, 'square', [[0, 96], [0.3, 40]], 0.5, 0.003);
  }
  /** 전투배치: 빠르게 치는 배의 종과 치솟는 경적 세 번 */
  quarters(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.34, 0, 0.45);
    for (let i = 0; i < 10; i++) for (const [f, vol] of [[1318, 0.55], [2093, 0.24], [3520, 0.1]] as const) this.tone(o, t + i * 0.16, 0.5, 'sine', [[0, f], [0.5, f * 0.995]], vol, 0.003);
    for (const at of [0.3, 1.15, 2]) for (const [kind, vol] of [['sawtooth', 0.3], ['square', 0.1]] as const) this.tone(o, t + at, 0.72, kind, [[0, 330], [0.6, 780], [0.72, 700]], vol, 0.05);
  }
  /** 긴급 잠항 경보: 두 번 우는 낮은 나팔 */
  diveAlarm(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.42, 0, 0.3);
    for (const at of [0, 0.62]) for (const f of [196, 294]) this.tone(o, t + at, 0.5, 'sawtooth', [[0, f * 0.8], [0.12, f], [0.5, f * 0.96]], 0.5, 0.04);
  }
  /** 물 밖으로 솟은 탄도탄의 굉음. k 0..1은 가까움, null이면 끈다. */
  ascent(k: number | null): void {
    this.setVoice('ascent', k === null ? 0 : 0.12 + 0.6 * k, 0.25, (c, out) => {
      const low = c.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 520;
      this.bed(c, 0.55).connect(low).connect(out);
      const crack = c.createBiquadFilter();
      crack.type = 'bandpass';
      crack.frequency.value = 1700;
      crack.Q.value = 0.6;
      const flutter = c.createGain();
      flutter.gain.value = 0.22;
      const beat = c.createOscillator();
      beat.type = 'sawtooth';
      beat.frequency.value = 17;
      const deep = c.createGain();
      deep.gain.value = 0.2;
      beat.connect(deep).connect(flutter.gain);
      this.bed(c, 1.3).connect(crack).connect(flutter).connect(out);
      beat.start();
    });
  }
  /** 요격 미사일 「번개창」: 짧고 세게 갈라지며 치솟는다 */
  spear(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.15, 0, 0.5);
    this.tone(o, t, 0.3, 'sine', [[0, 150], [0.28, 42]], 1.6, 0.003);
    this.hiss(o, t, 1.7, 'bandpass', [[0, 900], [0.12, 4200], [0.7, 2400], [1.7, 500]], 1.5, 0.5, 0.02);
    this.tone(o, t + 0.06, 1, 'sawtooth', [[0, 120], [0.3, 210], [1, 70]], 0.3, 0.05);
  }
  /** 발사까지의 초읽기. 막판에는 높아진다. */
  countTick(hot: boolean): void {
    const t = this.now();
    if (t < 0) return;
    this.tone(this.out(hot ? 0.3 : 0.14, 0, 0.2), t, 0.09, 'square', [[0, hot ? 980 : 640], [0.09, hot ? 960 : 630]], 0.6);
  }
  /** 실내에서는 총성과 폭발이 벽을 맞고 짧게 되돌아온다 */
  room(on: boolean): void {
    if (!this.ctx) return;
    this.verb.gain.setTargetAtTime(on ? 0.62 : 0.32, this.ctx.currentTime, 0.1);
    this.slap.gain.setTargetAtTime(on ? 1.1 : 0, this.ctx.currentTime, 0.1);
  }
  /** 비상등에서 새는 낮은 전기음. level 0..1은 등과의 가까움. */
  hum(level: number): void {
    this.setVoice('lamp', 0.05 * level, 0.2, (c, out) => {
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 240;
      f.Q.value = 1.4;
      f.connect(out);
      for (const hz of [100, 119.4, 201]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = hz;
        o.connect(f);
        o.start();
      }
    });
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.gate();
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : VOLUME, this.ctx.currentTime, 0.015);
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
    const f = { rifle: 4200, dmr: 3300, smg: 5400, shotgun: 1100 }[id];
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
  /** 멀리서 떨어지는 포탄: 낮은 쿵, 길게 구르는 잔향, 솟았다 쏟아지는 물 */
  shell(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.5 / (1 + dist * 0.022), pan, 1);
    this.tone(o, t, 1.5, 'sine', [[0, 74], [0.3, 31], [1.5, 21]], 1.5, 0.008);
    this.hiss(o, t, 1.9, 'lowpass', [[0, 620], [0.4, 190], [1.8, 60]], 1.1, 0.5, 0.012);
    this.hiss(o, t + 0.55, 1.6, 'lowpass', [[0, 130], [1.5, 55]], 0.7, 0.5, 0.3);
    this.hiss(o, t + 0.25, 1.4, 'bandpass', [[0, 900], [0.5, 2100], [1.4, 1100]], 0.24, 0.6, 0.4);
  }
  /** 구축함 주포: 가슴을 치는 저역 펀치, 찢어지는 포구, 바다 위로 길게 구르는 꼬리 */
  naval(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.5, 0, 1);
    this.tone(o, t, 0.5, 'sine', [[0, 150], [0.12, 46], [0.5, 27]], 2, 0.002);
    this.tone(o, t + 0.02, 2.6, 'sine', [[0, 44], [2.6, 19]], 0.9, 0.03);
    this.hiss(o, t, 0.16, 'highpass', [[0, 1900], [0.15, 700]], 0.9);
    this.hiss(o, t, 0.75, 'lowpass', [[0, 5200], [0.18, 900], [0.75, 120]], 1.7);
    this.hiss(o, t + 0.12, 3.4, 'lowpass', [[0, 420], [1, 170], [3.4, 50]], 0.85, 0.5, 0.2);
    // 뒤로 밀렸다 돌아오는 포신과 떨어지는 탄피
    for (const [d, f] of [[0.3, 210], [0.92, 165], [1.5, 640]] as const) this.tone(o, t + d, 0.3, 'triangle', [[0, f], [0.3, f * 0.7]], 0.26);
  }
  /** 전차포. dist 0 = 내 포: 가슴을 치는 저역과 찢어지는 포구, 들판을 구르는 긴 꼬리. 멀면 늦고 둔하게 들린다. */
  cannon(dist = 0, pan = 0): void {
    const now = this.now(dist < 60 ? 1 : 0);
    if (now < 0) return;
    const own = dist === 0;
    const t = now + Math.min(0.6, dist / 340);
    const dull = Math.max(0.12, 1 - dist / 150);
    const o = this.out(own ? 1.45 : 1.3 / (1 + dist * 0.026), pan, own ? 0.7 : 1);
    this.tone(o, t, 0.42, 'sine', [[0, 172], [0.09, 52], [0.42, 29]], 2, 0.002);
    this.tone(o, t + 0.02, 1.7, 'sine', [[0, 50], [1.7, 21]], 0.8, 0.02);
    this.hiss(o, t, 0.6, 'lowpass', [[0, 6200 * dull], [0.14, 1100 * dull + 90], [0.6, 110]], 1.7);
    if (dull > 0.4) this.hiss(o, t, 0.09, 'highpass', [[0, 2600], [0.09, 1100]], 0.9 * dull);
    this.hiss(o, t + 0.1, 2.4, 'lowpass', [[0, 480], [0.8, 180], [2.4, 55]], 0.7, 0.5, 0.15);
    if (!own) return;
    // 뒤로 밀린 포신이 제자리로 돌아오고 탄피가 포탑 바닥을 구른다
    for (const [d, f, v] of [[0.24, 240, 0.3], [0.66, 185, 0.24], [0.95, 1480, 0.14], [1.06, 1720, 0.1]] as const) this.tone(o, t + d, 0.2, 'triangle', [[0, f], [0.2, f * 0.72]], v);
  }
  /** 동축 기관총 한 발 */
  coax(): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.44, 0.08, 0.3);
    this.hiss(o, t, 0.09, 'lowpass', [[0, 6000], [0.08, 600]], 0.9);
    this.tone(o, t, 0.08, 'triangle', [[0, 205], [0.07, 60]], 1);
    this.hiss(o, t + 0.03, 0.025, 'bandpass', [[0, 2700], [0.025, 1900]], 0.24, 5);
  }
  /** 터렛과 전투기의 쌍열 기관총 한 발. 좌우 총열이 번갈아 울린다. */
  twin(side: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.46, side * 0.3, 0.16);
    const v = 0.95 + Math.random() * 0.1;
    this.hiss(o, t, 0.07, 'lowpass', [[0, 5200 * v], [0.06, 520]], 1);
    this.tone(o, t, 0.075, 'triangle', [[0, 176 * v], [0.07, 50]], 1.15);
    this.hiss(o, t + 0.026, 0.02, 'bandpass', [[0, 2900], [0.02, 1800]], 0.26, 5);
  }
  /** 하늘에서 터지는 소리. big이면 기체 하나가 통째로 터진다. */
  airburst(dist: number, pan: number, big: boolean): void {
    const t = this.now(big ? 1 : 0);
    if (t < 0) return;
    const o = this.out((big ? 1.1 : 0.5) / (1 + dist * 0.006), pan, 0.7);
    this.tone(o, t, big ? 0.9 : 0.4, 'sine', [[0, big ? 92 : 120], [big ? 0.8 : 0.35, 26]], 1.3);
    this.hiss(o, t, big ? 1.3 : 0.45, 'lowpass', [[0, big ? 1900 : 900], [big ? 1.2 : 0.4, 90]], 1);
    if (big) this.hiss(o, t + 0.1, 0.9, 'bandpass', [[0, 1400], [0.8, 380]], 0.35, 1.2, 0.05);
  }
  /* ---------- 현대전 ---------- */
  /** 갑판에 뿜는 증기 */
  steam(): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.5, 0.2, 0.3);
    this.hiss(o, t, 1.8, 'highpass', [[0, 900], [0.3, 3200], [1.8, 5200]], 0.6, 0.5, 0.12);
    this.hiss(o, t, 1.2, 'bandpass', [[0, 420], [1.2, 260]], 0.5, 0.8, 0.2);
  }
  /** 셔틀이 물리는 쇳소리 */
  latch(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.6, 0, 0.35);
    for (const [at, f] of [[0, 320], [0.13, 210]] as const) {
      this.hiss(o, t + at, 0.05, 'bandpass', [[0, 2400], [0.05, 900]], 0.9, 2);
      this.tone(o, t + at, 0.22, 'square', [[0, f], [0.2, f * 0.86]], 0.22);
      this.tone(o, t + at, 0.16, 'sine', [[0, 96], [0.16, 48]], 0.9);
    }
  }
  /** 캐터펄트: 쾅 하고 물린 뒤 증기가 터지며 끝까지 밀어 올린다 */
  catapult(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.3, 0, 0.5);
    this.tone(o, t, 0.5, 'sine', [[0, 118], [0.12, 52], [0.5, 28]], 1.7);
    this.hiss(o, t, 0.08, 'lowpass', [[0, 5200], [0.08, 700]], 1.2);
    this.hiss(o, t + 0.03, 1.95, 'bandpass', [[0, 260], [1.2, 900], [1.9, 2400]], 0.9, 0.6, 0.25);
    this.tone(o, t + 0.05, 1.85, 'sawtooth', [[0, 38], [1.8, 132]], 0.34, 0.3);
    // 레일 끝에서 셔틀이 멈추는 충격
    this.tone(o, t + 1.9, 0.4, 'sine', [[0, 140], [0.35, 30]], 1.4);
    this.hiss(o, t + 1.9, 0.9, 'highpass', [[0, 1400], [0.9, 4200]], 0.5);
  }
  /** 락온: 게이지가 찰수록 높아지는 삑 소리. 다 차면 끊기지 않고 이어진다. */
  lockBeep(freq: number, solid: boolean): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.16, 0, 0);
    const d = solid ? 0.1 : 0.06;
    this.tone(o, t, d, 'square', [[0, freq], [d, freq]], solid ? 0.5 : 0.42);
    this.tone(o, t, d, 'sine', [[0, freq * 2], [d, freq * 2]], 0.2);
  }
  /** 미사일이 떠난다: 점화의 폭음, 멀어지며 낮아지는 로켓 소리 */
  missile(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.05 / (1 + dist * 0.004), pan, 0.5);
    this.hiss(o, t, 0.09, 'lowpass', [[0, 4600], [0.09, 900]], 1.2);
    this.hiss(o, t + 0.05, 1.7, 'bandpass', [[0, 1900], [0.4, 1200], [1.7, 260]], 1.1, 0.7, 0.05);
    this.tone(o, t + 0.03, 0.9, 'sawtooth', [[0, 190], [0.9, 46]], 0.4, 0.03);
  }
  /** 미사일 접근 경보 한 번. near 0..1이 클수록 높고 급하다. */
  rwr(near: number, sam: boolean): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.26, 0, 0.05);
    const f = (sam ? 740 : 920) * (1 + near * 0.35);
    const d = 0.34 - near * 0.18;
    this.tone(o, t, d / 2, 'sawtooth', [[0, f], [d / 2, f * 1.5]], 0.5, 0.005);
    this.tone(o, t + d / 2, d / 2, 'sawtooth', [[0, f * 1.5], [d / 2, f]], 0.5, 0.005);
  }
  /** 플레어 한 묶음: 통이 튀어나가는 퍽 소리가 줄지어 나고, 저마다 타오른다 */
  flares(n: number, every: number): void {
    const t = this.now();
    if (t < 0) return;
    for (let i = 0; i < n; i++) {
      const o = this.out(0.62, i % 2 ? 0.45 : -0.45, 0.3);
      const at = t + i * every;
      this.tone(o, at, 0.09, 'sine', [[0, 240], [0.09, 70]], 1.1);
      this.hiss(o, at, 0.05, 'bandpass', [[0, 2600], [0.05, 900]], 0.8, 1.4);
      this.hiss(o, at + 0.03, 0.7, 'highpass', [[0, 3800], [0.7, 6200]], 0.16, 0.6, 0.05);
    }
  }
  /** 하늘에서 미사일이 터진다. 멀수록 늦게 닿고 둔하다. */
  skyburst(dist: number, pan: number, big: boolean): void {
    const t = this.now(big ? 1 : 0);
    if (t < 0) return;
    const at = t + Math.min(0.9, dist / 1400);
    const o = this.out((big ? 1.5 : 0.9) / (1 + dist * 0.0028), pan, 0.8);
    const dull = Math.max(0.2, 1 - dist / 1600);
    this.hiss(o, at, 0.05, 'highpass', [[0, 3000], [0.05, 2200]], 0.7 * dull);
    this.tone(o, at, big ? 1.4 : 0.8, 'sine', [[0, 110], [0.3, 40], [big ? 1.4 : 0.8, 22]], 1.6);
    this.hiss(o, at, big ? 2.2 : 1.2, 'lowpass', [[0, 3600 * dull + 300], [0.3, 520], [big ? 2.1 : 1.1, 70]], 1.3);
    for (let i = 0; i < (big ? 9 : 4); i++) this.hiss(o, at + 0.2 + Math.random() * 1.1, 0.04, 'bandpass', [[0, 900 + Math.random() * 1800], [0.04, 600]], 0.2 * dull, 2.4);
  }
  /** 무전이 열리는 톡 소리와 짧은 치르릿. 화자마다 높이가 다르다. */
  talkback(pitch: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.2, 0.12, 0.05);
    this.tone(o, t, 0.02, 'square', [[0, 420], [0.02, 180]], 0.8);
    this.hiss(o, t + 0.015, 0.05, 'highpass', [[0, 2400], [0.05, 3600]], 0.7, 1.4);
    for (let i = 0; i < 4; i++) this.tone(o, t + 0.07 + i * 0.026, 0.02, 'square', [[0, 1100 * pitch * (1 + (i % 2) * 0.3)], [0.02, 1500 * pitch]], 0.26);
    this.hiss(o, t + 0.18, 0.14, 'bandpass', [[0, 1900 * pitch], [0.14, 1400]], 0.3, 1.8);
  }
  /** 바퀴가 갑판에 닿고 줄이 풀려 나간다 */
  arrest(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.1, 0, 0.5);
    this.tone(o, t, 0.35, 'sine', [[0, 130], [0.3, 36]], 1.6);
    this.hiss(o, t, 0.3, 'bandpass', [[0, 3400], [0.3, 1700]], 0.7, 2.2);
    this.tone(o, t + 0.1, 1.7, 'sawtooth', [[0, 210], [0.5, 320], [1.7, 62]], 0.2, 0.08);
    this.hiss(o, t + 0.1, 1.8, 'bandpass', [[0, 620], [1.8, 200]], 0.6, 0.8, 0.1);
  }
  /** 적기의 기총 한 줄기 */
  strafe(dist: number, pan: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.5 / (1 + dist * 0.007), pan, 0.45);
    for (let i = 0; i < 4; i++) {
      this.hiss(o, t + i * 0.062, 0.055, 'lowpass', [[0, 2600], [0.05, 420]], 0.8);
      this.tone(o, t + i * 0.062, 0.05, 'triangle', [[0, 150], [0.05, 58]], 0.8);
    }
  }
  /** 귀 옆을 지나는 예광탄 */
  whiz(dist: number, pan: number): void {
    const t = this.now(0);
    if (t < 0 || dist > 40) return;
    const o = this.out(0.4 / (1 + dist * 0.1), pan, 0.12);
    this.hiss(o, t, 0.24, 'bandpass', [[0, 4200], [0.09, 2600], [0.22, 900]], 1, 4, 0.03);
    this.tone(o, t, 0.2, 'sine', [[0, 2100], [0.18, 760]], 0.16, 0.02);
  }
  /* ---------- v0.17.0 ---------- */
  /** 요격 미사일이 발사관을 떠난다: 뚜껑이 터지고 날카롭게 치솟는다 */
  interceptor(dist = 0, pan = 0): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1 / (1 + dist * 0.005), pan, 0.5);
    this.tone(o, t, 0.16, 'sine', [[0, 170], [0.15, 44]], 1.5);
    this.hiss(o, t, 0.06, 'highpass', [[0, 2600], [0.06, 1400]], 0.9);
    this.hiss(o, t + 0.04, 1.5, 'bandpass', [[0, 900], [0.35, 3400], [1.5, 1100]], 1, 0.9, 0.04);
    this.tone(o, t + 0.05, 1.1, 'sawtooth', [[0, 120], [0.4, 330], [1.1, 90]], 0.2, 0.05);
  }
  /** 근접 신관이 터진다: 짧고 메마른 파열 뒤에 쇳조각이 흩어진다 */
  proximity(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.25 / (1 + dist * 0.004), pan, 0.7);
    this.hiss(o, t, 0.05, 'highpass', [[0, 6200], [0.05, 2400]], 1.3);
    this.tone(o, t, 0.42, 'sine', [[0, 210], [0.1, 74], [0.42, 30]], 1.5);
    this.hiss(o, t + 0.02, 0.7, 'lowpass', [[0, 3000], [0.7, 140]], 0.9);
    this.shards(dist, pan);
  }
  /** 공중에서 흩어지는 파편: 높은 쇳소리가 잘게 이어진다 */
  shards(dist: number, pan: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.34 / (1 + dist * 0.005), pan, 0.5);
    for (let i = 0; i < 6; i++) {
      const f = 1500 + Math.random() * 2600;
      this.tone(o, t + 0.08 + i * 0.07 + Math.random() * 0.05, 0.22, 'triangle', [[0, f], [0.22, f * 0.62]], 0.45);
    }
  }
  /** 아군 오사 경고: 서로 다른 두 음이 세 번 다그친다 */
  friendly(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.3, 0, 0.05);
    for (let i = 0; i < 3; i++) {
      this.tone(o, t + i * 0.2, 0.09, 'square', [[0, 1180], [0.09, 1180]], 0.5, 0.004);
      this.tone(o, t + i * 0.2 + 0.1, 0.09, 'square', [[0, 760], [0.09, 760]], 0.5, 0.004);
    }
  }
  /** 야간투시경을 내리고 올리는 찰칵. 켤 때는 증폭관이 가늘게 운다. */
  nvg(on: boolean): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.55, 0, 0.05);
    for (const [at, f] of [[0, 2900], [0.07, 1800]] as const) {
      this.hiss(o, t + at, 0.022, 'bandpass', [[0, f], [0.022, f * 0.6]], 1, 3);
      this.tone(o, t + at, 0.03, 'square', [[0, f * 0.35], [0.03, f * 0.2]], 0.35);
    }
    this.tone(o, t + 0.1, on ? 0.7 : 0.22, 'sine', on ? [[0, 2200], [0.5, 7600], [0.7, 7800]] : [[0, 6400], [0.22, 900]], 0.07, 0.03);
  }
  /** 차단기가 터진다: 전기 불꽃이 튀고 변압기가 울다 꺼진다 */
  breaker(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.1, 0.2, 0.6);
    this.hiss(o, t, 0.12, 'highpass', [[0, 5200], [0.12, 1600]], 1.4);
    this.tone(o, t, 0.5, 'sine', [[0, 130], [0.08, 58], [0.5, 28]], 1.7);
    for (let i = 0; i < 7; i++) this.hiss(o, t + 0.1 + i * 0.09 + Math.random() * 0.06, 0.045, 'bandpass', [[0, 2600 + Math.random() * 3200], [0.045, 1800]], 0.8, 2.4);
    // 온 건물의 전기가 가라앉는 소리
    for (const [f, v] of [[120, 0.34], [241, 0.2], [362, 0.1]] as const) this.tone(o, t + 0.12, 1.9, 'sawtooth', [[0, f], [0.5, f * 0.8], [1.9, f * 0.14]], v, 0.02);
  }
  /** 낙하산 줄이 팽팽해진다: 삐걱이는 끈과 짧게 터는 천 */
  risers(pull: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.16 + 0.26 * pull, (Math.random() - 0.5) * 0.8, 0.12);
    const f = 210 + Math.random() * 90;
    this.tone(o, t, 0.24, 'sawtooth', [[0, f], [0.1, f * 1.24], [0.24, f * 1.08]], 0.18, 0.05);
    this.hiss(o, t + 0.04, 0.2, 'bandpass', [[0, 760], [0.2, 1500]], 0.7, 1.6, 0.05);
  }
  /** 자갈을 밟는 발소리 */
  gravel(run: boolean): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(run ? 0.34 : 0.2, (Math.random() - 0.5) * 0.3, 0.1);
    for (let i = 0; i < 4; i++) this.hiss(o, t + i * 0.022 + Math.random() * 0.012, 0.04, 'bandpass', [[0, 1700 + Math.random() * 2300], [0.04, 1100]], 0.75, 1.7);
  }
  /** 능선의 깃발이 바람에 퍼덕인다 */
  pennant(dist: number, pan: number): void {
    this.flap(dist * 0.6, pan);
  }
  /** 낙하산 천이 펄럭인다 */
  flap(dist: number, pan: number): void {
    const t = this.now(0);
    if (t < 0 || dist > 90) return;
    const o = this.out(0.3 / (1 + dist * 0.05), pan, 0.15);
    for (let i = 0; i < 3; i++) this.hiss(o, t + i * (0.09 + Math.random() * 0.05), 0.09, 'bandpass', [[0, 420 + Math.random() * 260], [0.08, 240]], 0.9, 1.1, 0.015);
  }
  /** 낙하산이 펴진다: 줄이 풀리고 천이 터지듯 부푼다 */
  canopy(dist: number, pan: number): void {
    const t = this.now(dist < 20 ? 1 : 0);
    if (t < 0 || dist > 140) return;
    const o = this.out(0.95 / (1 + dist * 0.05), pan, 0.4);
    this.hiss(o, t, 0.34, 'bandpass', [[0, 1300], [0.3, 2600]], 0.5, 1.4, 0.2);
    this.hiss(o, t + 0.32, 0.3, 'lowpass', [[0, 2400], [0.28, 160]], 1.1, 0.8, 0.012);
    this.tone(o, t + 0.32, 0.26, 'sine', [[0, 105], [0.24, 38]], 1.1);
  }
  /** 주 낙하산이 찢긴다: 터지는 천과 끊어져 튀는 줄 */
  tear(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.95, 0, 0.3);
    for (let i = 0; i < 6; i++) this.hiss(o, t + i * 0.05, 0.07, 'bandpass', [[0, 1500 + i * 420], [0.06, 900]], 0.9, 1.3);
    this.hiss(o, t + 0.3, 0.5, 'lowpass', [[0, 3000], [0.45, 260]], 0.9, 0.8, 0.01);
    for (const [d, f] of [[0.34, 1500], [0.52, 1180], [0.8, 1720]] as const) this.tone(o, t + d, 0.16, 'triangle', [[0, f], [0.14, f * 0.3]], 0.35, 0.002);
  }
  /** 사람이 땅에 닿는 쿵 */
  thud(dist: number, pan: number): void {
    const t = this.now(dist < 20 ? 1 : 0);
    if (t < 0 || dist > 90) return;
    const o = this.out(0.9 / (1 + dist * 0.06), pan, 0.2);
    this.tone(o, t, 0.2, 'sine', [[0, 96], [0.18, 32]], 1.4);
    this.hiss(o, t, 0.16, 'lowpass', [[0, 900], [0.15, 120]], 0.8);
    this.hiss(o, t + 0.09, 0.22, 'bandpass', [[0, 1700], [0.2, 700]], 0.25, 0.9, 0.03);
  }
  /** 수송기의 옆문이 밀리고 바람이 들이친다 */
  door(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.7, 0.2, 0.3);
    this.hiss(o, t, 0.8, 'bandpass', [[0, 620], [0.7, 1500]], 0.6, 5, 0.08);
    this.tone(o, t + 0.72, 0.18, 'triangle', [[0, 130], [0.16, 48]], 1.3);
    this.hiss(o, t + 0.6, 1.4, 'lowpass', [[0, 500], [0.5, 1700], [1.3, 500]], 0.8, 0.7, 0.4);
  }
  /** 탄 기체가 맞았다: 굉음과 함께 외피가 길게 찢어진다 */
  rip(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.5, 0.25, 0.6);
    this.tone(o, t, 1.1, 'sine', [[0, 128], [0.12, 46], [1.1, 24]], 2, 0.002);
    this.hiss(o, t, 1.4, 'lowpass', [[0, 5200], [0.2, 900], [1.4, 90]], 1.6);
    // 찢어지는 쇳소리: 어긋난 톱니파가 비틀리며 내려간다
    for (const [f, v] of [[930, 0.22], [1270, 0.17], [1730, 0.1]] as const) this.tone(o, t + 0.09, 0.95, 'sawtooth', [[0, f], [0.25, f * 1.28], [0.5, f * 0.8], [0.95, f * 0.46]], v, 0.03);
    this.hiss(o, t + 0.12, 0.8, 'bandpass', [[0, 3600], [0.8, 1100]], 0.8, 4, 0.04);
  }
  /** 엔진 하나가 헛돌다 멎는다 */
  stall(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.8, 0.35, 0.3);
    [0, 0.13, 0.3, 0.53, 0.84].forEach((d, i) => {
      this.tone(o, t + d, 0.16, 'square', [[0, 96 - i * 11], [0.15, 34]], 0.8);
      this.hiss(o, t + d, 0.1, 'lowpass', [[0, 1700 - i * 240], [0.1, 180]], 0.8);
    });
  }
  /** 기내 비상 경보: 삐- 한 번 */
  alarm(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.2, 0.1, 0.25);
    this.tone(o, t, 0.26, 'square', [[0, 1040], [0.26, 1040]], 0.5, 0.01);
    this.tone(o, t, 0.26, 'sawtooth', [[0, 1046], [0.26, 1040]], 0.3, 0.01);
  }
  /** 전기가 나간다: 불꽃이 튀는 합선 소리와 꺼져 가는 웅웅거림 */
  short(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.5, 0.1, 0.25);
    [0, 0.07, 0.19, 0.42].forEach((d, i) => this.hiss(o, t + d, 0.06, 'highpass', [[0, 3800 - i * 500], [0.06, 1500]], 0.9 - i * 0.12));
    this.tone(o, t + 0.05, 0.9, 'sawtooth', [[0, 118], [0.9, 22]], 0.5, 0.01);
  }
  /** 초록 불과 함께 울리는 종 */
  bell(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.4, 0.15, 0.3);
    for (let i = 0; i < 3; i++) for (const [f, v] of [[1180, 0.5], [1772, 0.24]] as const) this.tone(o, t + i * 0.17, 0.34, 'sine', [[0, f], [0.3, f * 0.995]], v);
  }
  /** 문밖으로 뛰어나간다 */
  leap(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.8, 0, 0.2);
    this.tone(o, t, 0.12, 'sine', [[0, 110], [0.1, 48]], 1);
    this.hiss(o, t + 0.04, 1.1, 'bandpass', [[0, 380], [0.35, 2300], [1, 800]], 1, 0.8, 0.22);
  }
  /** 서치라이트가 윙윙거린다. expose 0..1만큼 가깝고 높게 들린다. */
  beam(expose: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.1 + 0.22 * expose, 0, 0.25);
    const f = 92 + 60 * expose;
    this.tone(o, t, 1.15, 'sawtooth', [[0, f], [0.55, f * 1.08], [1.1, f]], 0.35, 0.35);
    this.tone(o, t, 1.15, 'sine', [[0, f * 4], [0.55, f * 4.3], [1.1, f * 4]], 0.3 * expose + 0.05, 0.35);
  }
  /** 장갑이 울리는 소리 */
  clang(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.8 / (1 + dist * 0.03), pan, 0.5);
    for (const [f, v, d] of [[176, 0.9, 0.8], [413, 0.6, 0.62], [927, 0.34, 0.4], [1770, 0.18, 0.24]] as const) this.tone(o, t, d, 'triangle', [[0, f * 1.05], [d, f]], v, 0.001);
    this.hiss(o, t, 0.12, 'bandpass', [[0, 3400], [0.12, 1200]], 0.8, 1.2);
  }
  /** 다음 포탄이 물렸다: 묵직한 폐쇄기 */
  breech(): void {
    const t = this.now();
    if (t < 0) return;
    this.click(t, 900, 0.5);
    this.click(t + 0.09, 1500, 0.45);
    this.tone(this.out(0.4, 0, 0.1), t + 0.09, 0.18, 'triangle', [[0, 190], [0.18, 90]], 1);
  }
  /** 공습 경보: 느리게 두 번 오르내리는 사이렌 (3.8초) */
  siren(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.3, 0.2, 0.8);
    for (const at of [0, 1.9]) {
      this.tone(o, t + at, 1.95, 'sawtooth', [[0, 210], [0.85, 640], [1.95, 230]], 0.42, 0.16);
      this.tone(o, t + at, 1.95, 'square', [[0, 213], [0.85, 648], [1.95, 232]], 0.16, 0.16);
    }
  }
  /** 급강하: 짧고 높게 치솟는 경고와 내리꽂는 바람 소리 */
  dive(pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.34, pan, 0.5);
    this.tone(o, t, 1.5, 'sawtooth', [[0, 380], [1.4, 1180]], 0.4, 0.08);
    this.hiss(o, t, 1.6, 'bandpass', [[0, 700], [1.5, 2300]], 0.6, 2.2, 0.2);
  }
  /** 대공포 한 발. 좌우 총열이 번갈아 울린다. */
  flak(side: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.62, side * 0.22, 0.4);
    this.tone(o, t, 0.13, 'triangle', [[0, 170], [0.12, 38]], 1.4);
    this.hiss(o, t, 0.12, 'lowpass', [[0, 5600], [0.11, 420]], 1);
    this.hiss(o, t + 0.045, 0.035, 'bandpass', [[0, 2100], [0.035, 1500]], 0.24, 5);
  }
  /** 플레이어가 앉은 대공포 한 발. 20mm는 짧고 마르게, 88mm는 깊게 울리고, 화망포는 낮고 잘게 이어진다. */
  aagun(kind: AaKind, side: number): void {
    const big = kind === 'flak88';
    const t = this.now(big ? 1 : 0);
    if (t < 0) return;
    const v = 0.95 + Math.random() * 0.1;
    if (big) {
      const o = this.out(1.5, 0, 0.8);
      this.tone(o, t, 0.5, 'sine', [[0, 214], [0.08, 64], [0.5, 27]], 2, 0.002);
      this.hiss(o, t, 0.1, 'highpass', [[0, 3200], [0.09, 1300]], 1);
      this.hiss(o, t, 0.8, 'lowpass', [[0, 5200], [0.16, 820], [0.8, 90]], 1.6);
      this.hiss(o, t + 0.12, 2, 'lowpass', [[0, 420], [2, 60]], 0.55, 0.5, 0.15);
      // 튀어나온 탄피가 바닥에 떨어진다
      for (const [d, f] of [[0.5, 1320], [0.62, 1640], [0.7, 1180]] as const) this.tone(o, t + d, 0.24, 'triangle', [[0, f], [0.24, f * 0.9]], 0.12);
      return this.farShot();
    }
    const quad = kind === 'quad';
    const o = this.out(quad ? 0.5 : 0.66, side * 0.24, quad ? 0.24 : 0.36);
    this.tone(o, t, quad ? 0.08 : 0.12, 'triangle', [[0, (quad ? 132 : 226) * v], [quad ? 0.075 : 0.11, quad ? 44 : 52]], 1.35);
    this.hiss(o, t, quad ? 0.06 : 0.1, 'lowpass', [[0, (quad ? 3400 : 6800) * v], [quad ? 0.055 : 0.09, 480]], 1);
    if (!quad) this.hiss(o, t + 0.04, 0.03, 'bandpass', [[0, 2600], [0.03, 1700]], 0.26, 5);
  }
  /** 과열: 김이 빠지며 노리쇠가 물러난다 */
  overheat(): void {
    const t = this.now();
    if (t < 0) return;
    this.hiss(this.out(0.5, 0, 0.1), t, 1.7, 'highpass', [[0, 5200], [1.6, 2400]], 0.7, 0.8, 0.05);
    this.click(t, 700, 0.5);
  }
  /** 뱃머리가 물결을 때린다. k: 세기 */
  slam(k: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.55 * (0.5 + 0.5 * k), 0, 0.18);
    this.tone(o, t, 0.34, 'sine', [[0, 96], [0.3, 38]], 1.4, 0.004);
    this.hiss(o, t, 0.1, 'lowpass', [[0, 900], [0.1, 240]], 1, 0.8);
    this.hiss(o, t + 0.04, 0.9, 'bandpass', [[0, 1500], [0.2, 2700], [0.9, 900]], 0.75, 0.7, 0.06);
  }
  /** 기관실 배수 펌프 한 번. 박자가 맞으면 물이 빠지고, 어긋나면 헛돈다. */
  pump(ok: boolean): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.6, 0, 0.12);
    this.tone(o, t, 0.13, 'triangle', [[0, ok ? 210 : 120], [0.12, ok ? 92 : 58]], 1.1);
    this.hiss(o, t, 0.05, 'bandpass', [[0, 1700], [0.05, 900]], 0.7, 2);
    if (ok) {
      this.hiss(o, t + 0.05, 0.5, 'bandpass', [[0, 700], [0.18, 1900], [0.5, 600]], 0.75, 1.1, 0.05);
      this.tone(o, t + 0.09, 0.2, 'sine', [[0, 330], [0.2, 520]], 0.3, 0.02);
    } else this.hiss(o, t + 0.04, 0.34, 'lowpass', [[0, 900], [0.3, 130]], 0.9, 3);
  }
  /** 상륙정 램프: 풀리는 사슬, 유압 소리, 바닥을 치는 철판 */
  ramp(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.5, 0, 0.35);
    for (let i = 0; i < 17; i++) {
      const f = 1500 + Math.random() * 1300;
      this.tone(o, t + i * 0.068 + Math.random() * 0.02, 0.07, 'triangle', [[0, f], [0.07, f * 0.8]], 0.3, 0.001);
      this.hiss(o, t + i * 0.068, 0.03, 'bandpass', [[0, 3200], [0.03, 2100]], 0.35, 4);
    }
    this.hiss(o, t, 1.25, 'bandpass', [[0, 1900], [1.2, 520]], 0.42, 1.2, 0.08);
    this.tone(o, t, 1.2, 'sawtooth', [[0, 118], [1.15, 58]], 0.16, 0.1);
    for (const [f, d] of [[92, 0.6], [231, 0.45], [617, 0.3]] as const) this.tone(o, t + 1.2, d, 'triangle', [[0, f], [d, f * 0.8]], 0.95, 0.002);
    this.hiss(o, t + 1.2, 0.5, 'lowpass', [[0, 2600], [0.45, 180]], 1.1);
  }
  /** 드론을 쏘는 소총과 기관총의 짧은 연사. 멀수록 둔하다. */
  smallArms(dist: number, pan: number, heavy: boolean): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out((heavy ? 0.8 : 0.6) / (1 + dist * 0.03), pan, 0.4);
    const dull = Math.max(0.3, 1 - dist / 130);
    const v = 0.94 + Math.random() * 0.12;
    for (let i = 0; i < 3; i++) {
      const at = t + i * (heavy ? 0.095 : 0.13);
      this.hiss(o, at, 0.07, 'lowpass', [[0, (heavy ? 4600 : 6400) * dull * v], [0.065, 480]], 1);
      this.tone(o, at, 0.06, 'triangle', [[0, (heavy ? 128 : 190) * v], [0.055, 46]], 0.9);
    }
  }
  /** 드론 몸통에 박히는 총알: 얇은 플라스틱과 알루미늄이 깨지는 소리 */
  droneTick(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.8, (Math.random() - 0.5) * 0.8, 0.1);
    this.hiss(o, t, 0.035, 'bandpass', [[0, 3600], [0.03, 2100]], 1.3, 3);
    for (const [f, d] of [[1240, 0.09], [2310, 0.06]] as const) this.tone(o, t, d, 'triangle', [[0, f], [d, f * 0.7]], 0.55, 0.001);
  }
  /** 모터 하나가 죽은 드론이 울부짖으며 떨어진다 */
  droneFall(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.55, 0, 0.2);
    this.tone(o, t, 0.9, 'sawtooth', [[0, 620], [0.2, 760], [0.9, 130]], 0.5, 0.01);
    this.tone(o, t, 0.9, 'square', [[0, 311], [0.9, 71]], 0.18, 0.01);
    this.hiss(o, t, 0.7, 'bandpass', [[0, 1800], [0.7, 420]], 0.5, 1.2, 0.02);
  }
  /** 토치카 기관총 한 발. 소총보다 무겁고 짧다. */
  pillbox(dist: number, pan: number): void {
    const t = this.now(dist < 40 ? 1 : 0);
    if (t < 0) return;
    const o = this.out(0.95 / (1 + dist * 0.045), pan, 0.5);
    const dull = Math.max(0.25, 1 - dist / 90);
    this.hiss(o, t, 0.12, 'lowpass', [[0, 5200 * dull], [0.11, 420]], 1.1);
    this.tone(o, t, 0.12, 'triangle', [[0, 142], [0.11, 40]], 1.25);
    this.tone(o, t, 0.05, 'square', [[0, 410], [0.05, 230]], 0.16 * dull);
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
  /** 맞은 사람의 짧은 외마디: 솟았다 꺾여 내려가는 목소리 */
  cry(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0 || dist > 60 || !this.ctx) return;
    const c = this.ctx;
    const o = this.out(1.3 / (1 + dist * 0.05), pan, 0.35);
    const pitch = 205 * (0.88 + Math.random() * 0.24);
    const s = c.createOscillator();
    s.type = 'sawtooth';
    this.env(s.frequency, t, [[0, pitch], [0.07, pitch * 1.35], [0.42, pitch * 0.62]]);
    const g = c.createGain();
    this.env(g.gain, t, [[0, 1e-4], [0.03, 1], [0.2, 0.7], [0.44, 1e-4]]);
    s.connect(g);
    for (const f of [760, 1180]) {
      const b = c.createBiquadFilter();
      b.type = 'bandpass';
      b.frequency.value = f;
      b.Q.value = 4;
      g.connect(b).connect(o);
    }
    s.start(t);
    s.stop(t + 0.5);
    this.track(s);
    this.hiss(o, t, 0.3, 'bandpass', [[0, 1700], [0.3, 700]], 0.22, 1, 0.02);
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
  /** 연막탄: 핀 뽑는 소리와 휘파람처럼 가늘게 멀어지는 바람 소리 */
  smokeThrow(): void {
    const t = this.now();
    if (t < 0) return;
    this.click(t, 4200, 0.2);
    this.click(t + 0.05, 5600, 0.14);
    const o = this.out(0.2, 0.1, 0.15);
    this.hiss(o, t + 0.1, 0.24, 'bandpass', [[0, 600], [0.12, 1700], [0.24, 800]], 1, 1.2, 0.06);
    this.tone(o, t + 0.14, 0.62, 'sine', [[0, 1250], [0.2, 1620], [0.62, 820]], 0.22, 0.08);
  }
  /** 연막탄이 터진다: 둔한 "풉", 길게 새는 가스, 뒤에 남는 옅은 바람 */
  smokePop(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.95 / (1 + dist * 0.06), pan, 0.25);
    this.tone(o, t, 0.16, 'sine', [[0, 210], [0.05, 120], [0.16, 62]], 1.2, 0.004);
    this.hiss(o, t, 0.12, 'lowpass', [[0, 900], [0.12, 260]], 0.9);
    this.hiss(o, t + 0.06, 4.6, 'highpass', [[0, 5200], [0.6, 3600], [4.4, 2300]], 0.3, 0.7, 0.05);
    this.hiss(o, t + 0.06, 5.4, 'bandpass', [[0, 1900], [1.4, 1100], [5.2, 520]], 0.22, 0.6, 0.3);
    this.hiss(o, t + 1.5, 9, 'lowpass', [[0, 240], [4, 420], [9, 200]], 0.16, 0.5, 2.5);
  }
  /** 섬광탄: 찢어지는 파열음 뒤에 귀가 먹먹하게 운다. ring 0..1은 눈이 먼 정도. */
  flashBang(dist = 0, pan = 0, ring = 1): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.1 / (1 + dist * 0.05), pan, 0.7);
    this.hiss(o, t, 0.09, 'highpass', [[0, 3400], [0.09, 1500]], 1.4);
    this.hiss(o, t, 0.5, 'lowpass', [[0, 6500], [0.12, 900], [0.5, 160]], 1.3);
    this.tone(o, t, 0.3, 'sine', [[0, 190], [0.1, 60], [0.3, 38]], 1.3);
    if (ring < 0.05) return;
    const ear = this.out(0.13 * ring, 0, 0);
    this.tone(ear, t + 0.04, 2.6 * ring + 0.4, 'sine', [[0, 4150], [2.4, 3980]], 1, 0.03);
    this.tone(ear, t + 0.04, 2 * ring + 0.3, 'sine', [[0, 6230], [2, 6050]], 0.4, 0.05);
  }
  /** 코앞의 폭발: 온 세상이 먹먹해졌다가 천천히 돌아오고, 귀가 운다 (k: 0~1) */
  stun(k: number): void {
    const t = this.now();
    if (t < 0) return;
    const f = this.ears.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(3000 - 2620 * k, t + 0.12);
    f.exponentialRampToValueAtTime(20000, t + 0.6 + 2.4 * k);
    this.tone(this.out(0.07 * k, 0, 0), t + 0.1, 0.8 + 2 * k, 'sine', [[0, 3650], [2.6, 3500]], 1, 0.05);
  }
  /* ---------- 상륙돌격차와 쉘쇼크 ---------- */
  /** 상륙돌격차의 기관. water 1이면 물 위에서 높게 울고, 0이면 궤도가 낮게 덜컹거린다. null이면 끈다. */
  carrier(water: number | null, load = 1): void {
    if (water === null) return this.drop('carrier', 0.5);
    const v = this.loops?.open('carrier', (c, out) => {
      const m = this.makeMotor(c, out);
      // 물을 뿜는 추진기: 얇은 회전음과 물살
      const jet = c.createGain();
      jet.gain.value = 0;
      const band = c.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 900;
      band.Q.value = 0.8;
      this.bed(c).connect(band).connect(jet);
      const whine = c.createOscillator();
      whine.type = 'triangle';
      whine.connect(jet);
      whine.start();
      jet.connect(out);
      return { ...m, jet, whine };
    });
    if (!v) return;
    const at = this.ctx!.currentTime;
    const { tones, clack, rattle, jet, whine } = v.knobs;
    v.out.gain.setTargetAtTime(0.16 + 0.14 * load, at, 0.12);
    tones.forEach((o, i) => o.frequency.setTargetAtTime([31, 46.8, 62.4][i]! * (1 + 1.35 * water + 0.25 * load), at, 0.16));
    clack.frequency.setTargetAtTime(3 + 10 * load, at, 0.15);
    rattle.gain.setTargetAtTime(0.9 * (1 - water) * load, at, 0.1);
    jet.gain.setTargetAtTime(0.34 * water, at, 0.15);
    whine.frequency.setTargetAtTime(150 + 130 * water, at, 0.2);
  }
  /** 닫힌 차체 안: 바깥 소리가 철판에 뭉개진다 */
  cabin(on: boolean): void {
    if (!this.ctx) return;
    const f = this.ears.frequency;
    const at = this.ctx.currentTime;
    f.cancelScheduledValues(at);
    f.setTargetAtTime(on ? CABIN_CUT : 20000, at, on ? 0.05 : 0.12);
  }
  /** 궤도가 모래를 밟는 둔탁한 충격: 배 밑에서 올라오는 낮은 쿵과 쓸리는 모래, 덜컹거리는 쇠붙이 */
  beached(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.9, 0, 0.12);
    this.tone(o, t, 0.6, 'sine', [[0, 88], [0.12, 46], [0.6, 26]], 1.7, 0.004);
    this.tone(o, t + 0.34, 0.4, 'sine', [[0, 66], [0.4, 30]], 1.1, 0.006);
    this.hiss(o, t, 0.16, 'lowpass', [[0, 1300], [0.16, 190]], 1.2, 0.8);
    this.hiss(o, t + 0.05, 1.7, 'bandpass', [[0, 420], [0.4, 780], [1.7, 260]], 0.8, 0.6, 0.1);
    for (const [f, d] of [[212, 0.06], [389, 0.13], [640, 0.22]] as const) this.tone(o, t + d, 0.16, 'triangle', [[0, f], [0.16, f * 0.8]], 0.32, 0.002);
  }
  /** 후방 램프의 유압: 빗장이 풀리고, 펌프가 울며, 경첩이 비명을 지르다 모래에 떨어진다. sec: 다 내려올 때까지. */
  hydraulics(sec: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.6, 0, 0.3);
    for (const [f, d] of [[176, 0.3], [412, 0.22], [905, 0.12]] as const) this.tone(o, t, d, 'triangle', [[0, f], [d, f * 0.82]], 0.8, 0.002);
    this.hiss(o, t, 0.4, 'highpass', [[0, 5200], [0.4, 1800]], 0.7, 0.7, 0.01);
    this.tone(o, t + 0.2, sec - 0.2, 'sawtooth', [[0, 88], [0.3, 236], [sec - 0.2, 168]], 0.13, 0.15);
    this.hiss(o, t + 0.2, sec - 0.2, 'bandpass', [[0, 620], [0.4, 1500], [sec - 0.2, 780]], 0.3, 1.6, 0.15);
    for (const at of [0.5, 0.95, 1.35]) this.tone(o, t + at, 0.32, 'sawtooth', [[0, 640 + at * 260], [0.14, 910 + at * 180], [0.32, 560]], 0.07, 0.05);
    for (const [f, d] of [[52, 0.6], [97, 0.5], [243, 0.35]] as const) this.tone(o, t + sec, d, 'triangle', [[0, f], [d, f * 0.75]], 1.1, 0.002);
    this.hiss(o, t + sec, 0.55, 'lowpass', [[0, 2400], [0.5, 170]], 1.1);
  }
  /** 몸 안에서 들리는 소리는 먹먹한 귀를 거치지 않고 곧장 나간다 */
  private body(gain: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.value = gain;
    g.connect(this.master);
    return g;
  }
  /** 숨 한 번. out이면 내쉰다. */
  breath(sec = 0.7, out = true, vol = 0.24, delay = 0): void {
    const t = this.now();
    if (t < 0) return;
    this.hiss(this.body(vol), t + delay, sec, 'bandpass', out ? [[0, 760], [sec, 380]] : [[0, 520], [sec, 1150]], 1, 0.9, sec * (out ? 0.18 : 0.6));
  }
  /** 쉘쇼크(core/shellshock): 로우패스로 귀가 먹먹해지고 전장과 무전이 물러난 사이, 심장과 숨과 여린 이명만 남는다 */
  shellshock(): void {
    const t = this.now();
    if (t < 0) return;
    const { cut, duck, ring, heart, breath } = SHOCK;
    for (const [p, line] of [[this.ears.frequency, cut], [this.bus.gain, duck]] as const) {
      p.cancelScheduledValues(t);
      for (const [at, value] of line) if (at) p.exponentialRampToValueAtTime(value, t + at); else p.setValueAtTime(value, t);
    }
    const c = this.ctx!;
    const g = c.createGain();
    for (const [at, value] of ring.level) if (at) g.gain.linearRampToValueAtTime(value, t + at); else g.gain.setValueAtTime(value, t);
    const o = c.createOscillator();
    o.frequency.value = ring.hz;
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + SHOCK.sec + 0.05);
    this.track(o);
    const chest = this.body(0.5);
    for (const at of heart) this.tone(chest, t + at, 0.16, 'sine', [[0, 74], [0.14, 42]], 1.2, 0.008);
    for (const b of breath) this.breath(b.sec, b.out, 0.3, b.at);
  }
  /** 연출을 건너뛰거나 나갔다: 귀를 바로 연다 */
  clearEars(): void {
    if (!this.ctx) return;
    const at = this.ctx.currentTime;
    for (const [p, v] of [[this.ears.frequency, 20000], [this.bus.gain, 1]] as const) {
      p.cancelScheduledValues(at);
      p.setTargetAtTime(v, at, 0.05);
    }
  }
  /** 드론의 영상이 끊긴다: 짧고 거친 잡음 */
  signalLost(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.22, 0, 0);
    this.hiss(o, t, 0.5, 'highpass', [[0, 900], [0.5, 2600]], 0.9);
    this.tone(o, t, 0.12, 'square', [[0, 1200], [0.12, 220]], 0.3);
  }
  /** 재밍의 지지직. 이제 아무 소리도 내지 않는다. */
  jam(_k = 1): void {}
  /** 중장갑 경보: 두꺼운 쇠판이 울리는 낮은 두 박자 */
  plate(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.42, 0.1, 0.5);
    for (const at of [0, 0.55]) {
      for (const f of [92, 231, 377]) this.tone(o, t + at, 0.5, 'triangle', [[0, f], [0.5, f * 0.9]], f < 100 ? 0.8 : 0.22);
      this.hiss(o, t + at, 0.08, 'bandpass', [[0, 900]], 0.5);
    }
  }
  /** 소이탄이 깨진다: 유리 조각 소리와 확 번지는 불길 */
  ignite(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1 / (1 + dist * 0.05), pan, 0.35);
    for (const f of [3100, 4400, 5700]) this.tone(o, t + Math.random() * 0.03, 0.12, 'triangle', [[0, f], [0.12, f * 0.92]], 0.16);
    this.hiss(o, t, 0.07, 'highpass', [[0, 4200], [0.07, 2600]], 0.6);
    this.hiss(o, t + 0.03, 1.2, 'lowpass', [[0, 240], [0.18, 1500], [1.1, 260]], 1.4, 0.6, 0.12);
  }
  /** 지뢰를 묻는다: 흙을 긁고 딸깍 */
  bury(): void {
    const t = this.now();
    if (t < 0) return;
    this.hiss(this.out(0.3, 0, 0.1), t, 0.42, 'bandpass', [[0, 700], [0.2, 1300], [0.42, 600]], 0.7, 1.1, 0.06);
    this.click(t + 0.46, 2100, 0.5);
    this.click(t + 0.53, 1500, 0.4);
  }
  /** 뇌관이 장전됐다 */
  armed(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.22, 0, 0.1);
    for (const at of [0, 0.12]) this.tone(o, t + at, 0.08, 'square', [[0, 1760], [0.08, 1760]], 0.35);
  }
  /** 철문: 녹슨 경첩이 삐걱이고, 열릴 때는 빗장이 풀리는 소리, 닫힐 때는 쿵 하고 물리는 소리. 당기는 문은 낮고 천천히 운다. */
  hinge(open: boolean, dist: number, pan: number, dir: 'push' | 'pull' = 'push'): void {
    const t = this.now();
    if (t < 0) return;
    if (dir === 'pull') {
      const o = this.out(0.5 / (1 + dist * 0.09), pan, 0.4);
      const [clack, creak] = open ? [0, 0.14] : [0.5, 0];
      for (const f of [540, 1010]) this.tone(o, t + clack, 0.09, 'square', [[0, f], [0.09, f * 0.75]], 0.18);
      this.tone(o, t + creak, 0.74, 'sawtooth', [[0, 330], [0.22, 240], [0.45, 290], [0.74, 190]], 0.09, 0.1);
      this.tone(o, t + creak + 0.04, 0.6, 'sawtooth', [[0, 560], [0.3, 430], [0.6, 370]], 0.05, 0.12);
      if (!open) this.tone(o, t + clack, 0.24, 'sine', [[0, 100], [0.24, 42]], 1);
      return;
    }
    const o = this.out(0.75 / (1 + dist * 0.07), pan, 0.5);
    const [clack, creak] = open ? [0, 0.08] : [0.5, 0];
    for (const f of [760, 1430]) this.tone(o, t + clack, 0.07, 'square', [[0, f], [0.07, f * 0.7]], 0.22);
    this.hiss(o, t + clack, 0.06, 'bandpass', [[0, 2600], [0.06, 1300]], 0.7, 2);
    this.tone(o, t + creak, 0.52, 'sawtooth', [[0, 310], [0.14, 470], [0.27, 350], [0.42, 560], [0.52, 420]], 0.09, 0.06);
    this.tone(o, t + creak + 0.03, 0.46, 'sawtooth', [[0, 622], [0.2, 890], [0.46, 700]], 0.05, 0.08);
    if (!open) this.tone(o, t + clack, 0.24, 'sine', [[0, 120], [0.24, 46]], 1.1);
  }
  /** 잠긴 문을 흔들어 본다 */
  rattle(): void {
    const t = this.now();
    if (t < 0) return;
    for (const at of [0, 0.07, 0.16]) this.click(t + at, 620 + Math.random() * 260, 0.4);
  }
  /** 로켓 발사: 뒤로 뿜는 둔탁한 분출과 앞으로 멀어지는 "슈우웅" */
  rocket(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.2, 0, 0.6);
    this.tone(o, t, 0.4, 'sine', [[0, 120], [0.1, 56], [0.4, 30]], 1.7);
    this.hiss(o, t, 0.34, 'lowpass', [[0, 3800], [0.1, 1300], [0.34, 180]], 1.7);
    this.hiss(o, t + 0.05, 1.5, 'bandpass', [[0, 2900], [0.3, 1900], [1.5, 420]], 0.8, 1.1, 0.05);
    this.hiss(o, t + 0.05, 0.9, 'highpass', [[0, 4200], [0.9, 2400]], 0.22, 0.7, 0.04);
  }
  /** 정면 장갑에 튕긴 로켓: 높고 길게 우는 "탱". thin: 뱃전 철판에 튕긴 총알. 짧게 "팅" 하고 휘어져 날아간다. */
  ricochet(dist: number, pan: number, thin = false): void {
    const t = this.now();
    if (t < 0) return;
    if (thin) {
      const o = this.out(0.62 / (1 + dist * 0.05), pan, 0.45);
      const f = 1750 + Math.random() * 1500;
      for (const [k, v, d] of [[1, 0.8, 0.26], [1.52, 0.5, 0.18], [2.77, 0.3, 0.1]] as const) this.tone(o, t, d, 'triangle', [[0, f * k * 1.06], [d, f * k]], v, 0.001);
      this.hiss(o, t, 0.03, 'highpass', [[0, 5200], [0.03, 4200]], 0.8);
      return this.tone(o, t + 0.03, 0.42, 'sine', [[0, f * 1.6], [0.42, f * 0.42]], 0.28, 0.02);
    }
    const o = this.out(1.1 / (1 + dist * 0.016), pan, 0.6);
    for (const [f, v, d] of [[640, 0.8, 0.7], [1510, 0.55, 0.55], [2870, 0.3, 0.34]] as const) this.tone(o, t, d, 'triangle', [[0, f * 1.12], [0.05, f], [d, f * 0.94]], v, 0.001);
    this.tone(o, t + 0.04, 0.5, 'sine', [[0, 2600], [0.5, 760]], 0.2, 0.02);
    this.hiss(o, t, 0.07, 'highpass', [[0, 4600], [0.07, 3000]], 0.7);
  }
  /** 장갑을 뚫었다: 짧고 단단한 타격 뒤에 안에서 터지는 울림 */
  pierce(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.3 / (1 + dist * 0.014), pan, 0.55);
    this.hiss(o, t, 0.05, 'bandpass', [[0, 2100], [0.05, 900]], 1.4, 1.5);
    for (const [f, d] of [[230, 0.5], [347, 0.36]] as const) this.tone(o, t, d, 'square', [[0, f], [d, f * 0.6]], 0.3);
    this.tone(o, t + 0.05, 0.7, 'sine', [[0, 92], [0.7, 27]], 1.5, 0.01);
    this.hiss(o, t + 0.05, 0.8, 'lowpass', [[0, 1500], [0.8, 120]], 1);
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
  /** 슬점: 바람을 가르는 소리와 발 구르는 소리 */
  slidejump(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.42, 0, 0.12);
    this.hiss(o, t, 0.46, 'bandpass', [[0, 380], [0.12, 1900], [0.46, 520]], 1, 0.9, 0.05);
    this.hiss(o, t + 0.04, 0.3, 'highpass', [[0, 2600], [0.3, 4200]], 0.22, 0.6, 0.06);
    this.tone(o, t, 0.13, 'sine', [[0, 150], [0.13, 58]], 0.7);
  }
  /** speed: 떨어진 속도(m/s). 빠를수록 크고 낮게 울린다. */
  land(speed = 5.8): void {
    const t = this.now();
    if (t < 0) return;
    const k = Math.min(1.8, speed / 5.8);
    const d = 0.12 * k;
    const o = this.out(0.34 * k, 0, 0);
    this.tone(o, t, d, 'sine', [[0, 125], [d, 42 / k]], 1);
    this.hiss(o, t, d, 'lowpass', [[0, 850], [d, 200]], 0.8);
  }
  /** 바닥을 긁는 마찰음: 쓸리는 소리에 거친 알갱이가 섞인다 */
  slide(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.36, 0, 0.08);
    this.hiss(o, t, 0.62, 'bandpass', [[0, 1500], [0.6, 420]], 1, 0.6, 0.04);
    this.hiss(o, t, 0.6, 'lowpass', [[0, 520], [0.6, 150]], 0.8, 0.8, 0.03);
    for (let i = 0; i < 5; i++) this.hiss(o, t + 0.04 + i * 0.1 + Math.random() * 0.05, 0.05, 'bandpass', [[0, 2600 + Math.random() * 1400], [0.05, 1300]], 0.45 - i * 0.07, 2.5);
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
  /** 무전 대화 한 줄: 스퀠치가 열리고 짧은 비프 하나, 끝에 문이 닫힌다 */
  squelch(foe = false): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.17, 0.1, 0.04);
    const f = foe ? 470 : 1240;
    this.hiss(o, t, 0.05, 'highpass', [[0, 2100], [0.05, 3400]], 0.9, 1.6);
    this.tone(o, t + 0.045, 0.06, 'square', [[0, f], [0.06, f]], 0.26);
    this.hiss(o, t + 0.11, 0.09, 'bandpass', [[0, 1700], [0.09, 1300]], 0.35, 1.8);
  }
  /** 멀리서 이어지는 기관총 한 줄기 */
  farGun(pan: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.34, pan, 0.8);
    const n = 5 + Math.floor(Math.random() * 6);
    for (let i = 0; i < n; i++) {
      this.hiss(o, t + i * 0.095, 0.08, 'lowpass', [[0, 1150], [0.08, 240]], 0.6);
      this.tone(o, t + i * 0.095, 0.07, 'triangle', [[0, 118], [0.07, 44]], 0.7);
    }
  }
  /** 옆 해변의 소총 여러 자루가 엇갈려 쏘는 소리 */
  volley(dist: number, pan: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.5 / (1 + dist * 0.03), pan, 0.7);
    const dull = Math.max(0.3, 1 - dist / 160);
    for (let i = 0, at = t; i < 4 + Math.random() * 4; i++, at += 0.06 + Math.random() * 0.13) {
      this.hiss(o, at, 0.07, 'bandpass', [[0, 3000 * dull], [0.07, 500]], 0.7, 0.8);
      this.tone(o, at, 0.05, 'triangle', [[0, 190], [0.05, 60]], 0.45);
    }
  }
  /** 빗나간 탄이 물이나 모래를 때리는 소리 */
  splat(water: boolean, dist: number, pan: number): void {
    const t = this.now(0);
    if (t < 0 || dist > 34) return;
    const o = this.out(0.4 / (1 + dist * 0.09), pan, 0.08);
    if (water) {
      this.hiss(o, t, 0.2, 'bandpass', [[0, 1300], [0.05, 2900], [0.2, 1500]], 0.9, 1.1, 0.01);
      this.tone(o, t, 0.09, 'sine', [[0, 420], [0.09, 170]], 0.4);
    } else {
      this.hiss(o, t, 0.11, 'lowpass', [[0, 2300], [0.1, 300]], 1);
      this.tone(o, t, 0.06, 'sine', [[0, 150], [0.06, 60]], 0.7);
    }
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
  /* ---------- 원거리 방공 ---------- */
  /** 멀리서 편대가 잡혔다: 낮고 높은 두 음이 두 번 */
  farAlert(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.3, 0, 0.5);
    for (const [at, f] of [[0, 392], [0.22, 587], [0.6, 392], [0.82, 587]] as const) this.tone(o, t + at, 0.2, 'triangle', [[0, f], [0.18, f * 1.01]], 0.8, 0.012);
  }
  /** 88mm가 떠난 뒤 들판을 구르는 메아리 */
  farShot(): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.7, 0, 1);
    for (const [at, v] of [[0.34, 0.8], [0.71, 0.5], [1.2, 0.3]] as const) {
      this.hiss(o, t + at, 1.1, 'lowpass', [[0, 360], [1.1, 70]], v, 0.6, 0.08);
      this.tone(o, t + at, 0.6, 'sine', [[0, 66], [0.6, 30]], v, 0.03);
    }
  }
  /** 먼 하늘의 파열: 소리가 늦게 닿고, 멀수록 갈라지는 소리 없이 낮게 울린다 */
  farBurst(dist: number, pan: number): void {
    const now = this.now();
    if (now < 0) return;
    const t = now + Math.min(1.6, dist / 700);
    const near = Math.max(0, 1 - dist / 700);
    const o = this.out(0.4 + 0.8 * near, pan, 0.9);
    if (near) this.hiss(o, t, 0.12, 'highpass', [[0, 3600], [0.12, 1200]], near);
    this.tone(o, t, 0.9, 'sine', [[0, 104], [0.12, 52], [0.9, 24]], 1.5, 0.004);
    this.hiss(o, t, 1.7, 'lowpass', [[0, 700 + 1900 * near], [0.3, 420], [1.7, 60]], 1, 0.7, 0.006);
  }
  /* ---------- 참호의 드론과 대드론 장비 ---------- */
  /** 침투 드론의 프로펠러. near 0..1이 커질수록 크고 높고 날카롭다. null이면 끈다. */
  fpvProp(near: number | null, pan = 0): void {
    this.motor('fpv', near === null ? 0 : 0.03 + 0.34 * near * near, 180 + 190 * (near ?? 0), 700 + 2600 * (near ?? 0), pan);
  }
  /** 내가 모는 드론. k 0..1은 빠르기, null이면 끈다. */
  fpvMotor(k: number | null): void {
    this.motor('mine', k === null ? 0 : 0.12 + 0.07 * k, 210 + 150 * (k ?? 0), 1500 + 1700 * (k ?? 0), 0);
  }
  /** 로터 넷이 어긋나 도는 쿼드콥터 */
  private motor(name: 'fpv' | 'mine', level: number, hz: number, cut: number, pan: number): void {
    const v = this.setVoice(name, level, 0.08, (c, out) => {
      const low = c.createBiquadFilter();
      low.type = 'lowpass';
      low.Q.value = 1.4;
      const at = c.createStereoPanner();
      low.connect(at).connect(out);
      const rotors = [1, 1.021, 0.985, 1.043].map((m, i) => {
        const o = c.createOscillator();
        o.type = i % 2 ? 'square' : 'sawtooth';
        const g = c.createGain();
        g.gain.value = 0.26;
        o.connect(g).connect(low);
        o.start();
        return { o, m };
      });
      // 날개가 공기를 가르는 바람
      const wind = c.createBiquadFilter();
      wind.type = 'bandpass';
      wind.frequency.value = 2400;
      const g = c.createGain();
      g.gain.value = 0.16;
      this.bed(c).connect(wind).connect(g).connect(at);
      return { rotors, low, at };
    });
    if (!v || !this.ctx) return;
    const t = this.ctx.currentTime;
    for (const { o, m } of v.rotors) o.frequency.setTargetAtTime(hz * m, t, 0.06);
    v.low.frequency.setTargetAtTime(cut, t, 0.08);
    v.at.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), t, 0.08);
  }
  /** 충돌 경보 한 번. k 0..1이 커질수록 높아지고 짧아진다. */
  droneAlarm(k: number): void {
    const t = this.now();
    if (t < 0) return;
    const f = 720 + 980 * k;
    this.tone(this.out(0.32, 0, 0.06), t, 0.13 - 0.06 * k, 'square', [[0, f], [0.1, f * 1.12]], 0.5, 0.004);
  }
  /** 맞은 드론: 회전수가 무너지며 비틀거린다 */
  droneDown(dist: number, pan: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.5 / (1 + dist * 0.04), pan, 0.25);
    this.tone(o, t, 0.9, 'sawtooth', [[0, 420], [0.2, 260], [0.35, 330], [0.6, 150], [0.9, 60]], 0.5, 0.01);
    this.hiss(o, t, 0.12, 'bandpass', [[0, 3200], [0.12, 900]], 0.8, 1.4);
    this.hiss(o, t + 0.5, 0.18, 'lowpass', [[0, 1400], [0.18, 200]], 0.9);
  }
  /** 드론 한 대만큼의 작은 폭발 */
  droneBlast(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.25 / (1 + dist * 0.05), pan, 0.55);
    this.hiss(o, t, 0.05, 'highpass', [[0, 5200], [0.05, 1800]], 0.9);
    this.tone(o, t, 0.6, 'sine', [[0, 168], [0.1, 58], [0.6, 28]], 1.6, 0.002);
    this.hiss(o, t, 0.9, 'lowpass', [[0, 4200], [0.12, 760], [0.9, 90]], 1.3);
  }
  /** 재머 건. 빔과 계기만 보이고 소리는 내지 않는다. */
  jammerGun(_level: number): void {}
  /** 넷건: 둔한 압축 공기와 풀려 나가는 그물 */
  netShot(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.9, 0, 0.2);
    this.tone(o, t, 0.16, 'sine', [[0, 190], [0.14, 48]], 1.5);
    this.hiss(o, t, 0.22, 'lowpass', [[0, 2600], [0.2, 260]], 1);
    this.hiss(o, t + 0.05, 0.4, 'highpass', [[0, 2200], [0.4, 5200]], 0.3, 0.7, 0.04);
  }
  /** 그물이 드론을 감아 로터를 멎게 한다 */
  netCatch(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.7 / (1 + dist * 0.03), pan, 0.2);
    for (let i = 0; i < 6; i++) this.hiss(o, t + i * 0.045, 0.04, 'bandpass', [[0, 2600 - i * 260], [0.04, 700]], 0.8, 2);
    this.tone(o, t, 0.34, 'sawtooth', [[0, 380], [0.34, 70]], 0.4);
  }
  /** 대드론 산탄총: 넓게 퍼지는 한 발과 펌프 */
  scatter(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.2, 0, 0.35);
    this.tone(o, t, 0.2, 'sine', [[0, 210], [0.05, 82], [0.2, 38]], 1.8);
    this.hiss(o, t, 0.34, 'lowpass', [[0, 7200], [0.06, 1900], [0.34, 160]], 1.5);
    this.hiss(o, t, 0.05, 'highpass', [[0, 4600], [0.05, 2400]], 0.7);
    for (const at of [0.34, 0.48]) this.hiss(o, t + at, 0.05, 'bandpass', [[0, 2400], [0.05, 1100]], 0.55, 2.5);
  }
  /** 요격 드론이 솟는다 */
  interceptorUp(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.5, 0, 0.25);
    this.tone(o, t, 1.3, 'sawtooth', [[0, 120], [0.25, 460], [1.3, 720]], 0.4, 0.05);
    this.hiss(o, t, 1.1, 'bandpass', [[0, 900], [1.1, 3400]], 0.5, 1, 0.06);
  }
  /** 근접 방어포의 점사: 여섯 발이 한 덩이로 끊긴다 */
  cdefBurst(dist: number, pan: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.9 / (1 + dist * 0.03), pan, 0.35);
    for (let i = 0; i < 6; i++) {
      this.tone(o, t + i * 0.034, 0.05, 'triangle', [[0, 260], [0.05, 74]], 1.1);
      this.hiss(o, t + i * 0.034, 0.045, 'lowpass', [[0, 5600], [0.045, 700]], 0.9);
    }
  }
  /** 레이더가 접촉을 훑었다. fiber면 두 번 울려 유선임을 알린다. */
  radarPing(fiber: boolean): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.13, 0, 0.5);
    for (const at of fiber ? [0, 0.13] : [0]) this.tone(o, t + at, 0.24, 'sine', [[0, fiber ? 1180 : 1560], [0.24, fiber ? 1120 : 1540]], 0.9, 0.004);
  }
  /** 음향 탐지기가 프로펠러 소리를 잡았다 */
  acousticAlert(pan: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.2, pan, 0.3);
    for (let i = 0; i < 3; i++) this.tone(o, t + i * 0.11, 0.08, 'triangle', [[0, 520 + i * 130], [0.08, 560 + i * 130]], 0.8, 0.008);
  }
  /* ---------- 포병과 참호 ---------- */
  /** 떨어지는 포탄의 휘슬: sec초 동안 낮아지며 다가온다. 가까이 떨어질 것일수록 크다. */
  whistle(sec: number, dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.34 / (1 + dist * 0.06), pan, 0.35);
    this.tone(o, t, sec, 'sine', [[0, 2100], [sec * 0.7, 1150], [sec, 520]], 0.5, sec * 0.75);
    this.hiss(o, t, sec, 'bandpass', [[0, 2600], [sec, 700]], 0.35, 5, sec * 0.8);
  }
  /** 포탄이 흙을 뒤집는다: 가슴을 치는 저음과 쏟아지는 흙덩이. deep이면 참호 벽이 되받는다. */
  impact(dist: number, pan: number, deep = false): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.2 / (1 + dist * 0.045), pan, deep ? 0.8 : 0.5);
    const dull = Math.max(0.2, 1 - dist / 90);
    this.hiss(o, t, 0.05, 'highpass', [[0, 4200], [0.05, 1600]], 0.9 * dull);
    this.tone(o, t, 0.8, 'sine', [[0, 128], [0.12, 46], [0.8, 23]], 1.8, 0.002);
    this.hiss(o, t, 1.1, 'lowpass', [[0, 3400 * dull], [0.2, 520], [1.1, 80]], 1.4);
    this.hiss(o, t + 0.35, 1.2, 'bandpass', [[0, 760], [1.2, 340]], 0.4, 0.8, 0.25);
  }
  /** 먼 뒤의 아군 포대가 줄지어 쏜다 */
  battery(shots: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.55, 0.15, 0.9);
    for (let i = 0; i < shots; i++) this.tone(o, t + i * 0.13 + Math.random() * 0.05, 0.6, 'sine', [[0, 84], [0.6, 30]], 0.8, 0.01);
    this.hiss(o, t, 1.6, 'lowpass', [[0, 420], [1.6, 70]], 0.5);
  }
  /* ---------- 슬랫아머와 엔진룸 ---------- */
  /** 살창에 걸려 터진다: 쇠창살이 울리는 여러 겹의 떨림 */
  slatHit(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.7 / (1 + dist * 0.035), pan, 0.4);
    for (const [f, v] of [[540, 0.5], [823, 0.4], [1270, 0.26], [1910, 0.16]] as const) this.tone(o, t, 0.5, 'triangle', [[0, f], [0.5, f * 0.94]], v);
    this.hiss(o, t, 0.09, 'bandpass', [[0, 3400], [0.09, 1200]], 0.9, 1.4);
  }
  /** 살창이 뜯겨 나간다: 길게 찢기고 땅에 구른다 */
  slatTear(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.9 / (1 + dist * 0.035), pan, 0.5);
    this.tone(o, t, 0.55, 'sawtooth', [[0, 310], [0.2, 720], [0.55, 190]], 0.4, 0.02);
    this.hiss(o, t, 0.5, 'bandpass', [[0, 1500], [0.25, 3600], [0.5, 900]], 0.9, 1.8);
    for (let i = 0; i < 4; i++) this.tone(o, t + 0.55 + i * 0.12, 0.18, 'triangle', [[0, 900 - i * 130], [0.18, 700 - i * 110]], 0.3);
  }
  /** 소이탄을 엔진 덱에 붙인다: 자석이 물리고 심지가 탄다 */
  attach(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.6, 0, 0.1);
    this.tone(o, t, 0.06, 'square', [[0, 420], [0.06, 210]], 0.5);
    this.hiss(o, t + 0.06, 0.8, 'highpass', [[0, 3800], [0.8, 6200]], 0.4, 0.7, 0.05);
  }
  /** 엔진이 불길에 멎는다: 털털거리다 꺼지는 저음 */
  engineDie(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.9 / (1 + dist * 0.03), pan, 0.4);
    for (let i = 0, at = 0; i < 7; i++, at += 0.11 + i * 0.04) this.tone(o, t + at, 0.12, 'sawtooth', [[0, 74 - i * 6], [0.12, 40]], 0.7);
    this.hiss(o, t, 1.5, 'lowpass', [[0, 700], [1.5, 120]], 0.6);
  }
  /** 들켰다: 짧게 치솟는 두 음 */
  spotted(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.34, 0, 0.3);
    this.tone(o, t, 0.16, 'square', [[0, 330], [0.16, 660]], 0.5);
    this.tone(o, t + 0.17, 0.3, 'square', [[0, 880], [0.3, 820]], 0.4);
  }
  /* ---------- 도시 방공 ---------- */
  /** 기관포 「수문장」: 굵게 끊어 치는 연사. heat 0..1이 오를수록 높아진다. */
  cityGun(on: boolean, heat = 0): void {
    const rate = this.setVoice('citygun', on ? 0.42 : 0, on ? 0.012 : 0.06, (c, out) => {
      const chop = c.createGain();
      chop.gain.value = 0.5;
      const beat = c.createOscillator();
      beat.type = 'square';
      const deep = c.createGain();
      deep.gain.value = 0.5;
      beat.connect(deep).connect(chop.gain);
      const low = c.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 1500;
      this.bed(c, 0.9).connect(low).connect(chop).connect(out);
      const body = c.createOscillator();
      body.type = 'triangle';
      body.frequency.value = 68;
      const g = c.createGain();
      g.gain.value = 0.7;
      body.connect(g).connect(chop);
      body.start();
      beat.start();
      return beat.frequency;
    });
    rate?.setTargetAtTime(17 + 3 * heat, this.ctx!.currentTime, 0.1);
  }
  /** 근접요격 「문지기」: 한 겹으로 이어지는 높은 톱소리. near 0..1은 듣는 거리. */
  gateGun(on: boolean, near = 1): void {
    this.setVoice('gategun', on ? 0.3 * near : 0, on ? 0.01 : 0.08, (c, out) => {
      const band = c.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 1900;
      band.Q.value = 0.7;
      this.bed(c, 1.5).connect(band).connect(out);
      const saw = c.createOscillator();
      saw.type = 'sawtooth';
      saw.frequency.value = 96;
      const g = c.createGain();
      g.gain.value = 0.3;
      saw.connect(g).connect(out);
      saw.start();
    });
  }
  /** 요격 미사일 「창공의창」: 관을 박차고 길게 치솟는다 */
  lance(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.95, 0.1, 0.6);
    this.tone(o, t, 0.24, 'sine', [[0, 190], [0.22, 48]], 1.5, 0.003);
    this.hiss(o, t + 0.03, 2.1, 'bandpass', [[0, 700], [0.18, 3600], [0.9, 2100], [2.1, 420]], 1.3, 0.55, 0.03);
    this.tone(o, t + 0.05, 1.3, 'sawtooth', [[0, 96], [0.35, 240], [1.3, 88]], 0.24, 0.05);
  }
  /** 하늘에서 요격탄이 터진다 */
  skyKill(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.95 / (1 + dist * 0.0035), pan, 0.8);
    this.hiss(o, t, 0.06, 'highpass', [[0, 5200], [0.06, 2100]], 1);
    this.tone(o, t, 0.6, 'sine', [[0, 170], [0.12, 60], [0.6, 28]], 1.4);
    this.hiss(o, t + 0.02, 1.1, 'lowpass', [[0, 2600], [0.3, 640], [1.1, 90]], 1);
  }
  /** 건물이 무너진다: 갈라지는 콘크리트와 길게 쏟아지는 잔해 */
  collapse(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.3 / (1 + dist * 0.004), pan, 0.8);
    for (const at of [0, 0.18, 0.31]) this.hiss(o, t + at, 0.12, 'bandpass', [[0, 1900], [0.12, 420]], 0.9, 1.4);
    this.tone(o, t + 0.3, 2.4, 'sine', [[0, 66], [1, 34], [2.4, 20]], 1.5, 0.15);
    this.hiss(o, t + 0.35, 2.8, 'lowpass', [[0, 1200], [1, 480], [2.8, 70]], 1.5, 0.6, 0.2);
    for (let i = 0; i < 6; i++) this.hiss(o, t + 1 + i * 0.24 + Math.random() * 0.1, 0.1, 'bandpass', [[0, 700 + Math.random() * 900], [0.1, 300]], 0.4, 2);
  }
  /** 체계를 바꾼다: 묵직한 걸쇠와 짧은 확인음 */
  station(no: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.4, 0, 0.15);
    this.tone(o, t, 0.08, 'square', [[0, 210], [0.08, 120]], 0.5);
    this.tone(o, t + 0.09, 0.09, 'sine', [[0, 620 + no * 170], [0.09, 620 + no * 170]], 0.7);
  }
  /* ---------- 문 ---------- */
  /** 문짝에 박히는 탄. k 0..1은 문이 상한 정도, 상할수록 헐겁게 울린다. */
  doorHit(dist: number, pan: number, k: number): void {
    const t = this.now(0);
    if (t < 0) return;
    const o = this.out(0.7 / (1 + dist * 0.06), pan, 0.3);
    const f = 420 - 200 * k;
    this.tone(o, t, 0.16 + 0.14 * k, 'square', [[0, f], [0.2, f * 0.7]], 0.22);
    this.tone(o, t, 0.1, 'sine', [[0, 150], [0.1, 62]], 0.9);
    this.hiss(o, t, 0.07, 'bandpass', [[0, 3300], [0.07, 1000]], 0.9, 1.6);
  }
  /** 문짝이 갈라지고 손잡이가 떨어진다 */
  doorCrack(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.8 / (1 + dist * 0.05), pan, 0.3);
    for (const [at, f] of [[0, 1500], [0.05, 900], [0.13, 1900]] as const) this.hiss(o, t + at, 0.07, 'bandpass', [[0, f], [0.07, f * 0.4]], 1, 2);
    this.tone(o, t + 0.24, 0.12, 'triangle', [[0, 1240], [0.12, 1120]], 0.3);
  }
  /** 문이 박살 나 조각이 바닥에 쏟아진다 */
  doorSmash(dist: number, pan: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.2 / (1 + dist * 0.04), pan, 0.45);
    this.tone(o, t, 0.4, 'sine', [[0, 130], [0.4, 34]], 1.6);
    this.hiss(o, t, 0.5, 'lowpass', [[0, 5200], [0.5, 240]], 1.3);
    for (let i = 0; i < 6; i++) this.tone(o, t + 0.12 + i * 0.07 + Math.random() * 0.03, 0.12, 'square', [[0, 300 + Math.random() * 700], [0.12, 180]], 0.16);
  }
  /** 문틀에 폭약을 붙인다: 달라붙는 소리와 세 번의 신호음 */
  chargeSet(sec: number): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.5, 0, 0.15);
    this.hiss(o, t, 0.07, 'bandpass', [[0, 1800], [0.07, 700]], 1, 2);
    for (const k of [0.35, 0.6, 0.78, 0.9]) this.tone(o, t + sec * k, 0.05, 'square', [[0, 1400 + 500 * k], [0.05, 1400 + 500 * k]], 0.3);
  }
  /** 브리칭 폭음: 좁은 방을 때리는 충격파와 이명 */
  breachBlast(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(1.7, 0, 0.9);
    this.hiss(o, t, 0.06, 'highpass', [[0, 6200], [0.06, 2200]], 1.2);
    this.tone(o, t, 0.9, 'sine', [[0, 230], [0.08, 62], [0.9, 24]], 2.2, 0.002);
    this.hiss(o, t, 1.4, 'lowpass', [[0, 6200], [0.14, 980], [1.4, 70]], 1.8);
    // 충격파가 지나간 뒤 귀에 남는 소리
    this.tone(o, t + 0.12, 2, 'sine', [[0, 3300], [2, 3180]], 0.07, 0.1);
  }
  /** 발차기: 군화가 문짝을 밀어낸다 */
  doorKick(): void {
    const t = this.now();
    if (t < 0) return;
    const o = this.out(0.9, 0, 0.3);
    this.tone(o, t, 0.2, 'sine', [[0, 140], [0.2, 46]], 1.5);
    this.hiss(o, t, 0.09, 'lowpass', [[0, 1700], [0.09, 260]], 1);
    this.hiss(o, t + 0.09, 0.22, 'bandpass', [[0, 900], [0.22, 420]], 0.5, 4);
  }
}
