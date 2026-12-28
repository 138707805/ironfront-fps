import { describe, expect, it } from 'vitest';
import { BOATS, FirstWave, RUNNERS, type WaveEvent } from '../src/core/firstwave';
import { CRAFTS, LANDING_SEC } from '../src/core/landing';
import { WALL } from '../src/core/landmap';
import { mulberry32 } from '../src/core/math';
import { NESTS, RESIST, Resistance, RIFLES, type ResistEvent } from '../src/core/resistance';

const ME = { x: -30, y: 0, z: 0 };
const FOES = [{ x: -40, y: 0, z: 4 }, { x: -36, y: 0, z: -9 }];
const hold = (seed = 1): Resistance => new Resistance(mulberry32(seed));
const run = (r: Resistance, sec: number, foes = FOES, me = ME): ResistEvent[] => {
  const out: ResistEvent[] = [];
  for (let t = 0; t < sec; t += 1 / 30) out.push(...r.step(1 / 30, foes, me));
  return out;
};
const wave = (sec: number, dt = 1 / 30): { w: FirstWave; ev: WaveEvent[] } => {
  const w = new FirstWave();
  const ev: WaveEvent[] = [];
  for (let t = 0; t < sec; t += dt) ev.push(...w.step(dt));
  return { w, ev };
};

describe('해변의 잔존 저항', () => {
  it('기관총 셋과 소총수 다섯이 방벽 위에 있다', () => {
    expect(hold().state(3)).toEqual({ active: true, mgnests: 3, infantry: 5, shells: 0, pillboxesAlive: 3 });
    for (const p of [...NESTS, ...RIFLES]) expect(p.y).toBeGreaterThan(WALL.h);
  });
  it('토치카가 모두 꺼져도 기관총·소총·포격이 이어진다', () => {
    const r = hold();
    const ev = run(r, 30);
    expect(r.state(0)).toMatchObject({ active: true, mgnests: 3, infantry: 5, pillboxesAlive: 0 });
    expect(ev.filter((e) => e.t === 'fire' && e.post.kind === 'nest').length).toBeGreaterThan(60);
    expect(ev.some((e) => e.t === 'fire' && e.post.kind === 'rifle')).toBe(true);
    expect(r.shells).toBeGreaterThanOrEqual(5);
  });
  it('첫 단계를 점령하면 저항이 끝나고 다시 쏘지 않는다', () => {
    const r = hold();
    run(r, 5);
    const { shells } = r;
    r.stop();
    expect(run(r, 20)).toHaveLength(0);
    expect(r.state(0)).toMatchObject({ active: false, mgnests: 0, infantry: 0, shells });
  });
  it('같은 씨앗이면 같은 저항이다', () => {
    expect(run(hold(7), 12)).toEqual(run(hold(7), 12));
  });
  it('포탄은 플레이어 가까이에 떨어지지 않는다', () => {
    for (const seed of [1, 2, 3]) for (const e of run(hold(seed), 90)) if (e.t === 'shell') expect(Math.hypot(e.x - ME.x, e.z - ME.z)).toBeGreaterThanOrEqual(RESIST.clear - 1e-6);
  });
  it('총탄은 노린 사람을 비켜 간다', () => {
    for (const e of run(hold(), 30)) if (e.t === 'fire') expect(Math.min(...FOES.map((f) => Math.hypot(e.to.x - f.x, e.to.z - f.z)))).toBeGreaterThan(1);
  });
  it('아무도 보이지 않으면 물가를 훑는다', () => {
    const ev = run(hold(), 10, []);
    expect(ev.length).toBeGreaterThan(20);
    for (const e of ev) if (e.t === 'fire') expect(e.to.x).toBeLessThan(WALL.x0);
  });
  it('맞은 자리는 한동안 비었다가 다시 채워진다', () => {
    const r = hold();
    const at = NESTS[0]!;
    const from = { x: -30, y: 1.6, z: at.z };
    const to = { x: at.x, y: at.y + 0.85, z: at.z };
    expect(r.struck(from, to)?.kind).toBe('nest');
    expect(r.state(0).mgnests).toBe(2);
    expect(r.struck(from, to)).toBeNull();
    run(r, RESIST.down[1] + 0.1);
    expect(r.state(0).mgnests).toBe(3);
  });
  it('멀리 비켜 간 총알에는 쓰러지지 않는다', () => {
    const at = NESTS[1]!;
    expect(hold().struck({ x: -30, y: 1.6, z: at.z + 3 }, { x: at.x, y: at.y + 0.85, z: at.z + 3 })).toBeNull();
  });
  it('곁에서 터지면 쓰러지고 먼 폭발에는 버틴다', () => {
    const r = hold();
    expect(r.blast({ x: 40, y: 0, z: 0 })).toHaveLength(0);
    expect(r.blast(NESTS[2]!).length).toBeGreaterThanOrEqual(1);
    expect(r.state(0).mgnests).toBe(2);
  });
});

describe('첫 파도의 희생', () => {
  it('전우 여덟이 정해진 때에 차례로 쓰러진다', () => {
    const { w, ev } = wave(20);
    const falls = ev.filter((e) => e.t === 'fall');
    expect(falls).toHaveLength(RUNNERS.length);
    expect(w.fallen).toBe(RUNNERS.length);
    expect(RUNNERS.map((r) => r.falls)).toEqual([...RUNNERS.map((r) => r.falls)].sort((a, b) => a - b));
  });
  it('걸음의 길이가 달라도 같은 일이 같은 순서로 일어난다', () => {
    const list = (dt: number) => wave(45, dt).ev.map((e) => (e.t === 'fall' ? `fall${e.i}` : `${e.t}${e.id}`));
    expect(list(1 / 144)).toEqual(list(1 / 24));
  });
  it('쓰러진 자리에 그대로 남는다', () => {
    const { w } = wave(6);
    const at = w.runner(0);
    w.step(10);
    expect(w.runner(0)).toEqual(at);
    expect(w.down(0)).toBe(true);
  });
  it('뛰기 전에는 보이지 않고, 쓰러지기 전에는 방벽 쪽으로 나아간다', () => {
    const w = new FirstWave();
    expect(w.seen(7)).toBe(false);
    w.step(12.5);
    expect(w.seen(7)).toBe(true);
    const { x } = w.runner(7);
    w.step(1);
    expect(w.runner(7).x).toBeGreaterThan(x);
  });
  it('양옆의 배가 맞고 가라앉지만 내가 탄 배는 멀쩡하다', () => {
    const { w, ev } = wave(40);
    expect(w.boats()).toEqual([{ id: 1, hit: true, sunk: true }, { id: 2, hit: true, sunk: true }]);
    expect(ev.filter((e) => e.t === 'hit' || e.t === 'sunk')).toHaveLength(4);
    expect(w.wreck(0)).toBeNull();
    expect(BOATS.every((b) => CRAFTS[b.id])).toBe(true);
  });
  it('첫 배는 상륙 도중에, 다음 배는 돌격이 시작된 뒤에 맞는다', () => {
    expect(BOATS[0]!.hit).toBeLessThan(LANDING_SEC);
    expect(BOATS[1]!.hit).toBeGreaterThan(LANDING_SEC);
  });
  it('맞은 배는 바깥쪽으로 기울며 점점 가라앉는다', () => {
    const w = new FirstWave();
    w.step(1);
    const was = w.wreck(1)!;
    w.step(8);
    const now = w.wreck(1)!;
    expect(now.drop).toBeGreaterThan(was.drop);
    expect(Math.abs(now.roll)).toBeGreaterThan(Math.abs(was.roll));
    expect(now.ramp).toBeLessThan(1);
    expect(w.wreck(2)).toBeNull();
  });
  it('연출을 건너뛰면 그동안의 일은 이미 벌어져 있고 다시 알리지 않는다', () => {
    const w = new FirstWave();
    w.skip();
    expect(w.clock).toBe(LANDING_SEC);
    expect(w.fallen).toBe(RUNNERS.filter((r) => r.falls <= LANDING_SEC).length);
    expect(w.boats()[0]!.hit).toBe(true);
    expect(w.step(0.1)).toHaveLength(0);
  });
  it('카메라는 배가 맞을 때만 잠깐 돌아본다', () => {
    const w = new FirstWave();
    expect(w.glance).toBe(0);
    w.step(1);
    expect(w.glance).toBeGreaterThan(0.9);
    w.step(2);
    expect(w.glance).toBe(0);
  });
});
