// @ts-expect-error node의 형식 정의는 이 저장소에 없다. 파일을 읽는 데만 쓴다.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio';
import { FADE, LoopBank } from '../src/core/loops';

/** 만들어진 노드와 불린 메서드를 적어 두는 가짜 오디오 */
class FakeParam {
  value = 0;
  target = NaN;
  setTargetAtTime(v: number): this { this.target = v; return this; }
  setValueAtTime(v: number): this { this.value = v; return this; }
  exponentialRampToValueAtTime(): this { return this; }
  linearRampToValueAtTime(): this { return this; }
  cancelScheduledValues(): this { return this; }
}
class FakeNode {
  readonly gain = new FakeParam();
  readonly frequency = new FakeParam();
  readonly Q = new FakeParam();
  readonly pan = new FakeParam();
  readonly playbackRate = new FakeParam();
  readonly delayTime = new FakeParam();
  readonly threshold = new FakeParam();
  readonly ratio = new FakeParam();
  readonly attack = new FakeParam();
  readonly release = new FakeParam();
  type = '';
  buffer: unknown = null;
  loop = false;
  onended: (() => void) | null = null;
  started = 0;
  stopped = 0;
  cut = 0;
  stopAt = NaN;
  constructor(readonly kind: string) {}
  connect<T>(to: T): T { return to; }
  disconnect(): void { this.cut++; }
}
class FakeSource extends FakeNode {
  /** 길이를 정해 켠 한 번짜리 소리(타닥거림)는 저절로 끝나므로 세지 않는다 */
  start(_at?: number, _from?: number, dur?: number): void { if (dur === undefined) this.started++; }
  stop(at: number): void { this.stopped++; this.stopAt = at; }
}
class FakeContext {
  static last: FakeContext;
  state = 'running';
  currentTime = 1;
  sampleRate = 100;
  readonly destination = new FakeNode('out');
  readonly made: FakeNode[] = [];
  constructor() { FakeContext.last = this; }
  private add<T extends FakeNode>(n: T): T { this.made.push(n); return n; }
  createGain() { return this.add(new FakeNode('gain')); }
  createBiquadFilter() { return this.add(new FakeNode('filter')); }
  createStereoPanner() { return this.add(new FakeNode('pan')); }
  createDynamicsCompressor() { return this.add(new FakeNode('comp')); }
  createConvolver() { return this.add(new FakeNode('conv')); }
  createDelay() { return this.add(new FakeNode('delay')); }
  createOscillator() { return this.add(new FakeSource('osc')); }
  createBufferSource() { return this.add(new FakeSource('buffer')); }
  createBuffer(_: number, n: number) { return { getChannelData: () => new Float32Array(n) }; }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  resume() { this.state = 'running'; return Promise.resolve(); }
  /** 시간이 흘러 멈추기로 한 소리가 끝난다 */
  pass(sec: number): void {
    this.currentTime += sec;
    for (const n of this.made) if (n.stopped && n.stopAt <= this.currentTime) { n.onended?.(); n.onended = null; }
  }
  /** 켜지고 아직 멈추지 않은 소리 */
  get running(): FakeNode[] { return this.made.filter((n) => n.started && !n.stopped); }
}
const ctxOf = (c: FakeContext): AudioContext => c as unknown as AudioContext;
const tone = (c: AudioContext, out: GainNode): OscillatorNode => {
  const o = c.createOscillator();
  o.connect(c.createGain()).connect(out);
  o.start();
  return o;
};

describe('이어지는 소리의 수명', () => {
  let c: FakeContext;
  let bank: LoopBank;
  beforeEach(() => {
    c = new FakeContext();
    bank = new LoopBank(ctxOf(c), c.destination as unknown as AudioNode);
  });
  it('처음 열 때 만들고 소리 0에서 시작한다', () => {
    const v = bank.open('raid', tone)!;
    expect(v.out.gain.value).toBe(0);
    expect(c.running).toHaveLength(1);
    expect(bank.names).toEqual(['raid']);
  });
  it('이미 도는 소리를 다시 열면 만들지 않고 그대로 돌려준다', () => {
    const [a, b] = [bank.open('raid', tone), bank.open('raid', tone)];
    expect(a).toBe(b);
    expect(c.running).toHaveLength(1);
  });
  it('끄면 줄이고, 멈추고, 이름을 잊는다', () => {
    const v = bank.open('raid', tone)!;
    expect(bank.stop('raid')).toBe(true);
    expect((v.out.gain as unknown as FakeParam).target).toBe(0);
    expect(c.running).toHaveLength(0);
    expect(bank.names).toEqual([]);
  });
  it('줄이는 동안에는 이어 두고, 멈춘 뒤에 모든 노드를 떼어 낸다', () => {
    bank.open('raid', tone);
    bank.stop('raid');
    expect(c.made.every((n) => !n.cut)).toBe(true);
    c.pass(FADE + 0.01);
    expect(c.made.every((n) => n.cut === 1)).toBe(true);
  });
  it('바로 끊으면 줄이는 시간 없이 떼어 낸다', () => {
    bank.open('raid', tone);
    bank.stop('raid', 0);
    expect(c.made.every((n) => n.cut === 1)).toBe(true);
    expect(c.made.find((n) => n.kind === 'osc')!.stopAt).toBe(c.currentTime);
  });
  it('없는 소리나 이미 끈 소리를 꺼도 아무 일이 없다', () => {
    expect(bank.stop('raid')).toBe(false);
    bank.open('raid', tone);
    bank.stop('raid');
    expect(bank.stop('raid')).toBe(false);
    expect(c.made.find((n) => n.kind === 'osc')!.stopped).toBe(1);
  });
  it('껐다 켜면 새로 하나만 만든다', () => {
    for (let i = 0; i < 5; i++) {
      bank.open('raid', tone);
      bank.open('raid', tone);
      expect(c.running).toHaveLength(1);
      bank.stop('raid');
    }
    expect(c.running).toHaveLength(0);
  });
  it('막혀 있으면 새로 만들지 않고, 풀면 다음 요청에 다시 만든다', () => {
    bank.open('raid', tone);
    bank.hold(true);
    expect(c.running).toHaveLength(0);
    expect(bank.open('raid', tone)).toBeNull();
    bank.hold(false);
    expect(c.running).toHaveLength(0);
    expect(bank.open('raid', tone)).not.toBeNull();
    expect(c.running).toHaveLength(1);
  });
  it('시간과 메서드는 진짜 오디오의 것을 그대로 쓴다', () => {
    let seen = 0;
    bank.open('x', (a) => { seen = a.currentTime; });
    expect(seen).toBe(c.currentTime);
  });
});

describe('게임의 이어지는 소리', () => {
  let s: Sound;
  let c: FakeContext;
  /** 타이틀에서도 도는 바람과 파도. 맵의 것이라 남는다. */
  let base = 0;
  const loops = (): number => c.running.length - base;
  beforeEach(() => {
    vi.stubGlobal('AudioContext', FakeContext);
    s = new Sound();
    s.start();
    c = FakeContext.last;
    base = c.running.length;
  });
  afterEach(() => vi.unstubAllGlobals());

  const ALL: [string, (s: Sound) => void, (s: Sound) => void][] = [
    ['공습경보', (q) => q.raid(true), (q) => q.raid(false)],
    ['드론 편대', (q) => q.buzz(0.6, 0.2), (q) => q.buzz(0)],
    ['전파총', (q) => q.jamming(1), (q) => q.jamming(0)],
    ['제트와 불기둥', (q) => q.jet(0.8, 1), (q) => q.jet(null)],
    ['기관포', (q) => q.vulcan(true), (q) => q.vulcan(false)],
    ['전차', (q) => q.engine(0.5), (q) => q.engine(null)],
    ['프로펠러', (q) => q.props('bomber', 0.5), (q) => q.props(null)],
    ['바람', (q) => q.rush(0.4), (q) => q.rush(null)],
    ['비상등', (q) => q.hum(0.5), (q) => q.hum(0)],
    ['불길', (q) => q.burning(0.5), (q) => q.burning(0)],
    ['공격 드론', (q) => q.rotor(0.5), (q) => q.rotor(null)],
  ];
  it.each(ALL)('%s: 켜면 돌고, 끄면 도는 오실레이터가 남지 않는다', (_, on, off) => {
    on(s);
    expect(loops()).toBeGreaterThan(0);
    off(s);
    expect(loops()).toBe(0);
    expect(s.playing).toEqual([]);
  });
  it.each(ALL)('%s: 되풀이해 불러도 한 벌만 돈다', (_, on) => {
    on(s);
    const n = loops();
    for (let i = 0; i < 50; i++) on(s);
    expect(loops()).toBe(n);
  });
  const everything = (): void => ALL.forEach(([, on]) => on(s));
  it('모두 끄기는 하나도 남기지 않고 떼어 낸다', () => {
    everything();
    s.quiet();
    expect(loops()).toBe(0);
    c.pass(1);
    expect(c.made.filter((n) => n.stopped && !n.cut)).toHaveLength(0);
  });
  it('음소거하면 바로 없애고, 음소거인 동안에는 만들지 않는다', () => {
    s.raid(true);
    s.setMuted(true);
    expect(loops()).toBe(0);
    for (let i = 0; i < 10; i++) s.raid(true);
    expect(loops()).toBe(0);
  });
  it('음소거를 풀면 이어지던 경보가 한 번만 다시 켜진다', () => {
    s.raid(true);
    const n = loops();
    s.setMuted(true);
    s.setMuted(false);
    expect(loops()).toBe(0);
    s.raid(true);
    s.raid(true);
    expect(loops()).toBe(n);
  });
  it('탭이 가려지면 그 자리에서 끊고 오디오를 재운다', () => {
    s.raid(true);
    s.sleep(true);
    expect(loops()).toBe(0);
    expect(c.made.filter((n) => n.stopped).every((n) => n.cut === 1)).toBe(true);
    expect(c.state).toBe('suspended');
    s.raid(true);
    expect(loops()).toBe(0);
  });
  it('탭이 돌아와도 부르기 전에는 조용하고, 부르면 한 벌만 돈다', () => {
    s.raid(true);
    const n = loops();
    s.sleep(true);
    s.sleep(false);
    expect(c.state).toBe('running');
    expect(loops()).toBe(0);
    s.raid(true);
    s.raid(true);
    expect(loops()).toBe(n);
  });
  it('음소거한 채 탭을 오가도 소리가 살아나지 않는다', () => {
    s.setMuted(true);
    s.sleep(true);
    s.sleep(false);
    s.raid(true);
    expect(loops()).toBe(0);
  });
  it('일시정지·결과·타이틀에서는 막히고, 이어서 하면 한 벌만 돈다', () => {
    s.raid(true);
    const n = loops();
    s.hush(true);
    expect(loops()).toBe(0);
    s.raid(true);
    expect(loops()).toBe(0);
    s.hush(false);
    s.raid(true);
    expect(loops()).toBe(n);
  });
  it('임무를 열 번 드나들어도 쌓이지 않는다', () => {
    s.raid(true);
    const n = loops();
    s.quiet();
    for (let i = 0; i < 10; i++) {
      s.raid(true);
      s.buzz(0.4);
      s.quiet();
    }
    expect(loops()).toBe(0);
    s.raid(true);
    expect(loops()).toBe(n);
  });
  it('소리를 켜기 전에 불러도 터지지 않는다', () => {
    const cold = new Sound();
    expect(() => ALL.forEach(([, on, off]) => { on(cold); off(cold); })).not.toThrow();
    expect(() => { cold.setMuted(true); cold.sleep(true); cold.sleep(false); cold.quiet(); }).not.toThrow();
  });
});

describe('게임과의 이음', () => {
  const read = (f: string): string => readFileSync(f, 'utf8');
  it('싸우는 화면을 벗어날 때마다 막고, 탭이 가려지면 재운다', () => {
    const game = read('src/game.ts');
    expect(game).toMatch(/this\.sound\.hush\(p !== 'playing'\)/);
    expect(game).toMatch(/visibilitychange', \(\) => this\.sound\.sleep\(document\.hidden\)/);
  });
  it('공습경보는 이기든 지든 끝나면 멎는다', () => {
    for (const f of ['strike', 'defense', 'infil', 'mountain']) for (const m of read(`src/missions/${f}.ts`).matchAll(/sound\.raid\(([^;]+)\);/g)) expect(m[1], f).toMatch(/!\w+\.over/);
  });
  it('이어지는 소리는 모두 한곳에서 만든다', () => {
    const audio = read('src/audio.ts');
    expect(audio).not.toMatch(/new Map<string, GainNode>/);
    expect(audio.match(/\.loop = true/g)!.length).toBeLessThanOrEqual(4);
  });
});
