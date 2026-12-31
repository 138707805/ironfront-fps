import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio';
import { AT, HATCH, IMPACT, LANDFALL } from '../src/core/landfall';
import { CABIN_CUT, DRY, screenAt, SHOCK, valueAt, type Screen } from '../src/core/shellshock';

const KEYS = ['flash', 'dark', 'shock', 'fov', 'shake', 'roll', 'drops', 'dust'] as const;
const times = Array.from({ length: Math.ceil((AT.end + DRY + 1) * 60) }, (_, i) => i / 60);
const max = (k: keyof Screen, from: number, to: number, still = false): number => Math.max(...times.filter((t) => t >= from && t <= to).map((t) => Math.abs(screenAt(t, still)[k])));

describe('귀: 로우패스와 물러나는 전장', () => {
  it('쉘쇼크는 1.2~2.2초고 장면의 길이와 같다', () => {
    expect(SHOCK.sec).toBe(LANDFALL.shock);
    expect(SHOCK.sec).toBeGreaterThanOrEqual(1.2);
    expect(SHOCK.sec).toBeLessThanOrEqual(2.2);
  });
  it.each([['로우패스', SHOCK.cut], ['물러나는 정도', SHOCK.duck], ['이명', SHOCK.ring.level]] as const)('%s의 시각은 앞으로만 가고 장면 안에서 끝난다', (_, line) => {
    line.forEach(([t], i) => i && expect(t).toBeGreaterThan(line[i - 1]![0]));
    expect(line[0]![0]).toBe(0);
    expect(line.at(-1)![0]).toBeCloseTo(SHOCK.sec, 9);
  });
  it('0.1초 안에 600Hz 아래로 먹먹해졌다가 끝에서 온전히 열린다', () => {
    expect(valueAt(SHOCK.cut, 0.08)).toBeLessThan(600);
    expect(valueAt(SHOCK.cut, 0.8)).toBeLessThan(700);
    expect(valueAt(SHOCK.cut, SHOCK.sec)).toBe(20000);
    expect(valueAt(SHOCK.cut, 99)).toBe(20000);
  });
  it('전장과 무전은 절반 아래로 물러났다가 제 크기로 돌아온다', () => {
    expect(valueAt(SHOCK.duck, 0.3)).toBeLessThan(0.5);
    expect(valueAt(SHOCK.duck, SHOCK.sec)).toBe(1);
    for (const [, v] of SHOCK.duck) expect(v).toBeGreaterThan(0.1);
  });
  it('이명은 여리고 끝에서 사라진다', () => {
    for (const [, v] of SHOCK.ring.level) expect(v).toBeLessThan(0.06);
    expect(SHOCK.ring.level.at(-1)![1]).toBe(0);
    expect(SHOCK.ring.hz).toBeGreaterThan(2000);
    expect(SHOCK.ring.hz).toBeLessThan(6000);
  });
  it('심장은 두 번씩 뛰고 숨은 들이쉬고 내쉰다', () => {
    expect(SHOCK.heart.length % 2).toBe(0);
    for (let i = 0; i < SHOCK.heart.length; i += 2) expect(SHOCK.heart[i + 1]! - SHOCK.heart[i]!).toBeLessThan(0.25);
    expect(SHOCK.heart.at(-1)).toBeLessThan(SHOCK.sec);
    expect(SHOCK.breath.map((b) => b.out)).toEqual([false, true]);
    for (const b of SHOCK.breath) expect(b.at + b.sec).toBeLessThan(SHOCK.sec);
  });
  it('꺾은선은 사이의 값을 곧게 잇는다', () => {
    expect(valueAt([[0, 0], [2, 10]], 1)).toBe(5);
    expect(valueAt([[1, 3], [2, 10]], 0)).toBe(3);
  });
  it('닫힌 차 안의 소리는 쉘쇼크보다 덜 먹먹하다', () => {
    expect(CABIN_CUT).toBeGreaterThan(valueAt(SHOCK.cut, 0.5));
    expect(CABIN_CUT).toBeLessThan(3000);
  });
});

describe('눈: 섬광·흔들림·화각·렌즈', () => {
  it.each(KEYS)('%s은(는) 처음부터 렌즈가 마를 때까지 늘 수다', (k) => {
    for (const t of times) expect(Number.isFinite(screenAt(t)[k])).toBe(true);
    expect(Number.isFinite(screenAt(Infinity)[k])).toBe(true);
  });
  it('섬광·어둠·물방울·먼지는 0과 1 사이다', () => {
    for (const t of times) for (const k of ['flash', 'dark', 'drops', 'dust', 'shake', 'shock'] as const) {
      expect(screenAt(t)[k], `${k} ${t}`).toBeGreaterThanOrEqual(0);
      expect(screenAt(t)[k], `${k} ${t}`).toBeLessThanOrEqual(1);
    }
  });
  it('램프가 열리는 순간 역광이 화면을 채운다', () => {
    expect(max('flash', AT.slow, AT.slow + 0.15)).toBeGreaterThan(0.95);
    expect(screenAt(AT.shock + 0.5).flash).toBeLessThan(0.1);
  });
  it('화각이 8도 넘게 튀었다가 조작 전에 돌아온다', () => {
    expect(max('fov', AT.slow, AT.slow + 0.3)).toBeGreaterThan(8);
    expect(Math.abs(screenAt(AT.end).fov)).toBeLessThan(0.05);
  });
  it('폭발에 화면이 돌고, 모래에 닿을 때도 돈다', () => {
    expect(max('roll', AT.slow + 0.18, AT.end)).toBeGreaterThan(0.04);
    expect(max('roll', IMPACT, IMPACT + 0.5)).toBeGreaterThan(0.02);
  });
  it('흔들림은 접안과 폭발에서 크고 정적에서는 없다', () => {
    expect(max('shake', 0, AT.shells)).toBe(0);
    expect(max('shake', IMPACT, IMPACT + 0.3)).toBeGreaterThan(0.7);
    expect(max('shake', AT.slow + 0.18, AT.slow + 0.5)).toBeGreaterThan(0.6);
  });
  it('렌즈에는 물방울과 흙먼지가 맺히고 조작이 돌아온 뒤에 마른다', () => {
    expect(screenAt(AT.shock + 0.5).drops).toBeGreaterThan(0.9);
    expect(screenAt(AT.shock + 0.5).dust).toBeGreaterThan(0.7);
    expect(screenAt(AT.end + 0.3).drops).toBeGreaterThan(0.3);
    expect([screenAt(AT.end + DRY).drops, screenAt(AT.end + DRY).dust]).toEqual([0, 0]);
  });
  it('해치 밖에서 가까이 떨어진 포탄에도 물이 튄다', () => {
    expect(screenAt(HATCH.near + 0.2).drops).toBeGreaterThan(0.9);
    expect(screenAt(HATCH.shut + 0.01).drops).toBe(0);
  });
  it('조작이 시작되는 순간 손과 조준에 걸리는 것은 모두 0이다', () => {
    for (const t of [AT.end, AT.end + 0.5, AT.end + DRY, Infinity]) for (const k of ['flash', 'dark', 'shock', 'fov', 'shake', 'roll'] as const) expect(Math.abs(screenAt(t)[k]), `${k} ${t}`).toBeLessThan(0.02);
  });
  it('움직임을 줄이면 흔들림·회전·화각·번짐이 없고 섬광도 약하다', () => {
    for (const k of ['shake', 'roll', 'fov', 'shock'] as const) expect(max(k, 0, AT.end, true), k).toBe(0);
    expect(max('flash', 0, AT.end, true)).toBeLessThan(0.6);
  });
});

/* ---------- 합성 소리: 만들어진 노드와 불린 메서드를 적어 두는 가짜 오디오 ---------- */
class Param {
  value = 0;
  readonly log: [string, number, number][] = [];
  setTargetAtTime(v: number, t: number): this { this.log.push(['target', v, t]); return this; }
  setValueAtTime(v: number, t: number): this { this.log.push(['set', v, t]); return this; }
  exponentialRampToValueAtTime(v: number, t: number): this { this.log.push(['ramp', v, t]); return this; }
  linearRampToValueAtTime(v: number, t: number): this { this.log.push(['ramp', v, t]); return this; }
  cancelScheduledValues(t: number): this { this.log.push(['cancel', 0, t]); return this; }
}
class Fake {
  readonly gain = new Param();
  readonly frequency = new Param();
  readonly Q = new Param();
  readonly pan = new Param();
  readonly playbackRate = new Param();
  readonly delayTime = new Param();
  readonly threshold = new Param();
  readonly ratio = new Param();
  readonly attack = new Param();
  readonly release = new Param();
  type = '';
  buffer: unknown = null;
  loop = false;
  onended: (() => void) | null = null;
  started = 0;
  stopped = 0;
  to: unknown[] = [];
  constructor(readonly kind: string) {}
  connect<T>(to: T): T { this.to.push(to); return to; }
  disconnect(): void {}
  start(_at?: number, _from?: number, dur?: number): void { if (dur === undefined) this.started++; }
  stop(): void { this.stopped++; }
}
class FakeAudio {
  static last: FakeAudio;
  state = 'running';
  currentTime = 1;
  sampleRate = 100;
  readonly destination = new Fake('out');
  readonly made: Fake[] = [];
  constructor() { FakeAudio.last = this; }
  private add(kind: string): Fake { const n = new Fake(kind); this.made.push(n); return n; }
  createGain() { return this.add('gain'); }
  createBiquadFilter() { return this.add('filter'); }
  createStereoPanner() { return this.add('pan'); }
  createDynamicsCompressor() { return this.add('comp'); }
  createConvolver() { return this.add('conv'); }
  createDelay() { return this.add('delay'); }
  createOscillator() { return this.add('osc'); }
  createBufferSource() { return this.add('buffer'); }
  createBuffer(_: number, n: number) { return { getChannelData: () => new Float32Array(n) }; }
  suspend() { return Promise.resolve(); }
  resume() { return Promise.resolve(); }
}

describe('합성 소리', () => {
  let s: Sound;
  let c: FakeAudio;
  let base = 0;
  /** 켜 둔 채 도는 소리의 수 */
  const loops = (): number => c.made.filter((n) => n.started && !n.stopped).length - base;
  /** 전장의 소리가 모두 지나는 로우패스 */
  const ears = (): Fake => c.made.find((n) => n.kind === 'filter' && n.type === 'lowpass' && n.frequency.value === 20000)!;
  beforeEach(() => {
    vi.stubGlobal('AudioContext', FakeAudio);
    s = new Sound();
    s.start();
    c = FakeAudio.last;
    base = 0;
    base = loops();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('기관 소리는 켜면 돌고 끄면 남지 않는다', () => {
    s.carrier(1, 0.7);
    expect(loops()).toBeGreaterThan(0);
    const n = c.made.length;
    s.carrier(0.5, 0.7);
    expect(c.made.length).toBe(n);
    s.carrier(null);
    expect(loops()).toBe(0);
  });
  it('물 위에서는 높게, 모래 위에서는 낮게 운다', () => {
    const pitch = (water: number): number => {
      s.carrier(water, 0.7);
      return Math.max(...c.made.filter((n) => n.kind === 'osc').flatMap((n) => n.frequency.log.slice(-1)).map(([, v]) => v));
    };
    expect(pitch(1)).toBeGreaterThan(pitch(0) * 1.5);
  });
  it('쉘쇼크: 전장의 로우패스가 예고한 값대로 닫혔다 열린다', () => {
    s.shellshock();
    const { log } = ears().frequency;
    expect(log.filter(([k]) => k === 'ramp').map(([, v]) => v)).toEqual(SHOCK.cut.slice(1).map(([, v]) => v));
    expect(log.at(-1)![2]).toBeCloseTo(1 + SHOCK.sec, 1);
    expect(log.at(-1)![1]).toBe(20000);
  });
  it('쉘쇼크: 전장과 무전이 지나는 줄기의 크기가 줄었다가 1로 돌아온다', () => {
    s.shellshock();
    const lines = c.made.filter((n) => n.kind === 'gain').map((n) => n.gain.log.filter(([k]) => k === 'ramp').map(([, v]) => v));
    expect(lines).toContainEqual(SHOCK.duck.slice(1).map(([, v]) => v));
  });
  it('쉘쇼크의 소리는 스스로 끝난다', () => {
    s.shellshock();
    expect(loops()).toBe(0);
  });
  it('이명은 사인 한 줄기뿐이고 되풀이되는 잡음을 틀지 않는다', () => {
    const before = c.made.length;
    s.shellshock();
    const made = c.made.slice(before);
    expect(made.filter((n) => n.frequency.value === SHOCK.ring.hz)).toHaveLength(1);
    expect(made.some((n) => n.loop)).toBe(false);
  });
  it('차 안에 들면 뭉개지고 나오면 열린다', () => {
    s.cabin(true);
    expect(ears().frequency.log.at(-1)![1]).toBe(CABIN_CUT);
    s.cabin(false);
    expect(ears().frequency.log.at(-1)![1]).toBe(20000);
  });
  it('건너뛰면 예약해 둔 먹먹함을 지우고 귀를 바로 연다', () => {
    s.shellshock();
    s.clearEars();
    const { log } = ears().frequency;
    expect(log.at(-2)![0]).toBe('cancel');
    expect(log.at(-1)!.slice(0, 2)).toEqual(['target', 20000]);
  });
  it.each([['접안', (q: Sound) => q.beached()], ['유압', (q: Sound) => q.hydraulics(2)], ['숨', (q: Sound) => q.breath(0.8, false)], ['내쉬는 숨', (q: Sound) => q.breath()]] as [string, (q: Sound) => void][])('%s 소리는 한 번 나고 스스로 끝난다', (_, play) => {
    const before = c.made.length;
    play(s);
    expect(c.made.length).toBeGreaterThan(before);
    expect(loops()).toBe(0);
  });
  it('소리가 아직 켜지지 않았어도 부르는 데 탈이 없다', () => {
    const q = new Sound();
    expect(() => {
      q.carrier(1);
      q.carrier(null);
      q.cabin(true);
      q.beached();
      q.hydraulics(2);
      q.breath();
      q.shellshock();
      q.clearEars();
    }).not.toThrow();
  });
});
