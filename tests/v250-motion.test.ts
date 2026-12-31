import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/math';
import { makeBody, PHYS } from '../src/core/physics';
import type { Solids } from '../src/core/solids';
import { push, sample, type Frame } from '../src/mp/interp';
import { GUN_IDS, GUNS, magOf } from '../src/mp/loadout';
import { adsStep, eyeAt, move, sprints, tall, trace, volley, zoomFov, type Want } from '../src/mp/motion';
import { runs, Soldier, type Hands } from '../src/mp/soldier';

const DT = 1 / 60;
const FLAT: Solids = [];
const BOX = (top: number, x0 = 1, base = 0): Solids => [{ x0, x1: x0 + 2, y0: base, y1: top, z0: -2, z1: 2, mat: 'wood' }];
const still: Want = { mx: 0, mz: 0, yaw: 0, sprint: false, ads: false, jump: false, crouch: false, pace: 1 };
const run = (b: ReturnType<typeof makeBody>, w: Partial<Want>, sec: number, solids: Solids = FLAT, dt = DT): number => {
  let top = b.y;
  for (let t = 0; t < sec - 1e-9; t += dt) {
    move(b, { ...still, ...w }, dt, solids);
    top = Math.max(top, b.y);
  }
  return top;
};
const speed = (w: Partial<Want>): number => {
  const b = makeBody(0, 0, 0);
  run(b, w, 1.5);
  return Math.hypot(b.vx, b.vz);
};
/** 오른쪽(+x)을 본다 */
const EAST = -Math.PI / 2;

describe('걷기와 질주', () => {
  it.each([['걷기', {}, PHYS.walk], ['질주', { sprint: true }, PHYS.sprint], ['조준', { ads: true }, PHYS.adsWalk], ['조준하면 질주가 풀린다', { ads: true, sprint: true }, PHYS.adsWalk]] as const)('%s', (_, w, v) => expect(speed({ mz: 1, ...w })).toBeCloseTo(v, 1));
  it.each(GUN_IDS)('%s의 이동 배율이 걸린다', (id) => expect(speed({ mz: 1, pace: GUNS[id].pace })).toBeCloseTo(PHYS.walk * GUNS[id].pace, 1));
  it('앉으면 느리다', () => expect(speed({ mz: 1, crouch: true })).toBeLessThan(PHYS.walk * 0.7));
  it('비스듬히 가도 더 빠르지 않다', () => expect(speed({ mz: 1, mx: 1 })).toBeCloseTo(PHYS.walk, 1));
  it('스틱을 반만 밀면 반만 간다', () => expect(speed({ mz: 0.5 })).toBeCloseTo(PHYS.walk / 2, 1));
  it.each([[{ mz: 1 }, true], [{ mz: 1, mx: 1 }, true], [{ mz: 0, mx: 1 }, false], [{ mz: -1 }, false], [{ mz: 1, ads: true }, false], [{ mz: 1, crouch: true }, false]])('질주 %j → %s', (w, ok) => expect(sprints({ ...still, sprint: true, ...w })).toBe(ok));
  it('보는 쪽이 앞이다', () => {
    const b = makeBody(0, 0, 0);
    run(b, { mz: 1, yaw: EAST }, 1);
    expect(b.x).toBeGreaterThan(3);
    expect(Math.abs(b.z)).toBeLessThan(1e-6);
  });
});

describe('점프', () => {
  it.each([15, 30, 60, 144])('%d프레임에서도 같은 높이까지 뛴다', (fps) => {
    const b = makeBody(0, 0, 0);
    move(b, { ...still, jump: true }, 1 / fps, FLAT);
    const top = Math.max(b.y, run(b, {}, 1.2, FLAT, 1 / fps));
    expect(top).toBeGreaterThan(0.9);
    expect(top).toBeLessThanOrEqual(PHYS.jumpSpeed ** 2 / (2 * PHYS.gravity) + 0.01);
    expect([b.y, b.grounded]).toEqual([0, true]);
  });
  it.each([1.1, 1.2, 1.3, 1.4])('%s m 엄폐물에 뛰어오른다', (top) => {
    const b = makeBody(0, 0, 0);
    let on = 0;
    for (let t = 0; t < 1; t += DT) {
      move(b, { ...still, mz: 1, yaw: EAST, sprint: true, jump: t === 0 }, DT, BOX(top));
      if (b.grounded) on = Math.max(on, b.y);
    }
    expect(on).toBeCloseTo(top, 6);
  });
  it('1.1m 상자는 걸어서 오르지 못하고 뚫지도 못한다', () => {
    const b = makeBody(0, 0, 0);
    run(b, { mz: 1, yaw: EAST }, 1.5, BOX(1.1));
    expect(b.y).toBe(0);
    expect(b.x).toBeLessThan(1 - PHYS.radius + 0.01);
  });
  it('상자 끝에서 걸어 나가면 땅에 내려선다', () => {
    const b = makeBody(2, 1.2, 0);
    run(b, { mz: 1, yaw: EAST }, 1.5, BOX(1.2));
    expect([b.y, b.grounded]).toEqual([0, true]);
    expect(b.x).toBeGreaterThan(3);
  });
  it('공중에서는 다시 뛰지 못한다', () => {
    const b = makeBody(0, 0, 0);
    expect(run(b, { jump: true }, 0.6)).toBeLessThan(1.06);
  });
  it('높은 데서 떨어지면 떨어진 빠르기를 알려 준다', () => {
    const b = { ...makeBody(0, 3, 0), grounded: false };
    let hard = 0;
    for (let t = 0; t < 1; t += DT) hard = Math.max(hard, move(b, still, DT, FLAT).landed);
    expect(hard).toBeGreaterThan(8);
  });
});

describe('앉기', () => {
  it('앉으면 1.05m, 서면 다시 1.8m', () => {
    const b = makeBody(0, 0, 0);
    run(b, { crouch: true }, 0.6);
    expect(b.height).toBeCloseTo(PHYS.crouchHeight, 2);
    run(b, {}, 0.6);
    expect(b.height).toBeCloseTo(PHYS.height, 2);
  });
  it('머리 위가 막혔으면 일어서지 못한다', () => {
    const b = makeBody(0, 0, 0);
    run(b, { crouch: true }, 0.6);
    run(b, { crouch: true, mz: 1, yaw: EAST }, 1, BOX(2.5, 1, 1.3));
    expect(b.x).toBeGreaterThan(1);
    run(b, {}, 0.6, BOX(2.5, 1, 1.3));
    expect(b.height).toBeLessThan(1.3);
  });
  it('눈높이가 키를 따라간다', () => {
    expect(eyeAt({ x: 0, y: 0, z: 0, height: tall(false) }).y).toBeCloseTo(1.62, 6);
    expect(eyeAt({ x: 0, y: 2, z: 0, height: tall(true) }).y).toBeCloseTo(2.87, 6);
  });
});

describe('조준과 배율', () => {
  it.each(GUN_IDS)('%s: 다 조준하면 배율만큼 크게 보인다', (id) => {
    const g = GUNS[id];
    const size = (fov: number): number => 1 / Math.tan((fov * Math.PI) / 360);
    expect(size(zoomFov(74, g.zoom, 1)) / size(74)).toBeCloseTo(g.zoom, 6);
  });
  it('조준하지 않으면 74도 그대로다', () => expect(zoomFov(74, 2.6, 0)).toBeCloseTo(74, 6));
  it('화각이 부드럽게 줄고 부드럽게 돌아온다', () => {
    const fov = [0, 0.25, 0.5, 0.75, 1].map((k) => zoomFov(74, 1.4, k));
    expect([...fov].sort((a, b) => b - a)).toEqual(fov);
    expect(adsStep(0, true, 0.2, 0.1)).toBeCloseTo(0.5, 6);
    expect(adsStep(1, false, 0.2, 0.1)).toBeCloseTo(0.5, 6);
    expect([adsStep(0.9, true, 0.2, 1), adsStep(0.1, false, 0.2, 1)]).toEqual([1, 0]);
  });
});

describe('사격의 광선', () => {
  const mark = { id: 'b', x: 0, y: 0, z: -10, height: 1.8 };
  const eye = { x: 0, y: 1.62, z: 0 };
  const at = (y: number, z = -10): { x: number; y: number; z: number } => {
    const l = Math.hypot(y - 1.62, z);
    return { x: 0, y: (y - 1.62) / l, z: z / l };
  };
  it.each([[1.62, 'head'], [1.0, 'body'], [0.4, 'body']] as const)('높이 %s는 %s', (y, part) => expect(trace(eye, at(y), [mark], 90, FLAT)).toMatchObject({ id: 'b', part }));
  it('앉은 사람은 선 사람의 머리 높이에 없다', () => {
    expect(trace(eye, at(1.62), [{ ...mark, height: tall(true) }], 90, FLAT).id).toBeNull();
    expect(trace(eye, at(0.9), [{ ...mark, height: tall(true) }], 90, FLAT)).toMatchObject({ id: 'b', part: 'head' });
  });
  it('높은 데 선 사람은 그 높이에서 맞는다', () => {
    expect(trace(eye, at(1), [{ ...mark, y: 2.4 }], 90, FLAT).id).toBeNull();
    expect(trace(eye, at(3.4), [{ ...mark, y: 2.4 }], 90, FLAT).id).toBe('b');
  });
  it('벽 뒤는 맞지 않고 벽에 자국이 남는다', () => {
    const wall: Solids = [{ x0: -2, x1: 2, y0: 0, y1: 3, z0: -6, z1: -5, mat: 'concrete' }];
    const s = trace(eye, at(1), [mark], 90, wall);
    expect([s.id, s.wall?.mat]).toEqual([null, 'concrete']);
  });
  it('사거리 밖은 맞지 않는다', () => expect(trace(eye, at(1), [mark], 8, FLAT)).toMatchObject({ id: null, t: 8 }));
  it('산탄은 아홉 알이 저마다 흩어지고, 한 사람에게 박힌 것을 모아 센다', () => {
    const { shots, hits } = volley(eye, at(1.1), GUNS.shotgun, 1, mulberry32(3), [mark], FLAT);
    expect(shots).toHaveLength(9);
    expect(new Set(shots.map((s) => s.at.x.toFixed(4))).size).toBeGreaterThan(5);
    expect(hits).toHaveLength(1);
    expect(hits[0]![1] + hits[0]![2]).toBe(shots.filter((s) => s.id).length);
  });
});

describe('내 병사', () => {
  const idle: Hands = { mx: 0, mz: 0, yaw: 0, fire: false, ads: false, sprint: false, jump: false };
  const steps = (s: Soldier, h: Partial<Hands>, sec: number, from = 0): number => {
    let t = from;
    for (; t < from + sec * 1000; t += DT * 1000) s.step({ ...idle, ...h }, DT, t, FLAT);
    return t;
  };
  it('스폰에 서면 탄약이 새것이고 총은 그대로다', () => {
    const s = new Soldier(mulberry32(1));
    s.kit.w = 'dmr';
    s.kit.mags[3] = 0;
    s.stand({ x: 3, z: 4 });
    expect([s.body.x, s.body.z, s.gun.key, magOf(s.kit), s.kit.nades]).toEqual([3, 4, 'dmr', 7, 2]);
  });
  it.each(GUN_IDS)('%s: 조준하면 덜 흩어지고 시점이 배율만큼 느리다', (id) => {
    const s = new Soldier(mulberry32(1));
    s.kit.w = id;
    const [hip, fast] = [s.spread, s.sense];
    steps(s, { ads: true }, 0.4);
    expect([s.ads, fast]).toEqual([1, 1]);
    expect(s.spread).toBeLessThan(hip);
    expect(s.sense).toBeCloseTo(1 / GUNS[id].zoom, 6);
  });
  it('조준하면 반동도 작다', () => {
    const up = (ads: number): number => {
      const s = new Soldier(mulberry32(4));
      s.ads = ads;
      const { up: u } = s.fire(0, 0, [], FLAT);
      return u.pitch + s.kick.pitch;
    };
    expect(up(1)).toBeLessThan(up(0));
    expect(up(1)).toBeGreaterThan(0);
  });
  it('반동의 일부는 저절로 돌아온다', () => {
    const s = new Soldier(mulberry32(4));
    s.fire(0, 0, [], FLAT);
    const k = s.kick.pitch;
    steps(s, {}, 1);
    expect(s.kick.pitch).toBeLessThan(k * 0.01);
  });
  it('자동은 누르는 동안 나가고, 반자동은 누를 때마다 한 발이다', () => {
    const shots = (id: 'rifle' | 'pistol'): number => {
      const s = new Soldier(mulberry32(1));
      s.kit.w = id;
      let n = 0;
      for (let t = 0; t < 1000; t += 10) n += +(s.trigger(true, t) === 'fire');
      return n;
    };
    expect([shots('rifle'), shots('pistol')]).toEqual([10, 1]);
  });
  it('빈 탄창은 누를 때 한 번만 딸깍한다', () => {
    const s = new Soldier(mulberry32(1));
    s.kit.mags[0] = 0;
    expect([0, 10, 20].map((t) => s.trigger(true, t))).toEqual(['dry', null, null]);
    s.trigger(false, 30);
    expect(s.trigger(true, 400)).toBe('dry');
  });
  it('반자동은 다음 발 직전에 누른 것을 버리지 않는다', () => {
    const s = new Soldier(mulberry32(1));
    s.kit.w = 'pistol';
    expect(s.trigger(true, 1000)).toBe('fire');
    s.trigger(false, 1050);
    expect([s.trigger(true, 1100), s.trigger(true, 1180)]).toEqual([null, 'fire']);
  });
  it('장전하는 동안에는 조준이 풀린다', () => {
    const s = new Soldier(mulberry32(1));
    steps(s, { ads: true }, 0.4);
    s.trigger(true, 500);
    expect(s.reload(520)).toBe(true);
    steps(s, { ads: true }, 0.4, 520);
    expect(s.ads).toBe(0);
  });
  it('앉은 채 뛰거나 달리면 일어선다', () => {
    const s = new Soldier(mulberry32(1));
    s.crouch = true;
    let t = steps(s, {}, 0.5);
    expect(s.body.crouch).toBe(true);
    t = steps(s, { sprint: true, mz: 1 }, 0.5, t);
    expect([s.crouch, runs(s)]).toEqual([false, true]);
    s.crouch = true;
    t = steps(s, {}, 0.5, t);
    steps(s, { jump: true }, 0.02, t);
    expect(s.crouch).toBe(false);
  });
  it('쏘는 동안에는 달리지 않는다', () => {
    const s = new Soldier(mulberry32(1));
    steps(s, { sprint: true, mz: 1, fire: true }, 1);
    expect(runs(s)).toBe(false);
  });
  it('겨눈 쪽에 앉은 자세와 발 자리가 함께 간다', () => {
    const s = new Soldier(mulberry32(1));
    s.stand({ x: 2, z: 3 });
    expect(s.aim(0, 0)).toMatchObject({ x: 2, y: 0, z: 3, dx: expect.closeTo(0, 6), dz: expect.closeTo(-1, 6) });
    expect('c' in s.aim(0, 0)).toBe(false);
    s.crouch = true;
    steps(s, {}, 0.5);
    expect(s.aim(0, 0).c).toBe(true);
  });
});

describe('상대의 자세 보간', () => {
  const f = (seq: number, at: number, more: Partial<Frame> = {}): Frame => ({ seq, at, x: 0, z: 0, yaw: 0, pitch: 0, ...more });
  const mid = (a: Partial<Frame>, b: Partial<Frame>, k = 0.5) => {
    const buf: Frame[] = [];
    push(buf, f(1, 1000, a));
    push(buf, f(2, 1100, b));
    push(buf, f(3, 1200, b));
    return sample(buf, 1000 + 100 * k + 150)!;
  };
  it('점프와 앉기와 조준이 이어진다', () => {
    const p = mid({ y: 0, c: 0, a: 0 }, { y: 1, c: 1, a: 1 });
    for (const v of [p.y!, p.c!, p.a!]) {
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(p.y).toBeCloseTo(p.c!, 6);
  });
  it('앞으로 밀 때도 땅 밑으로 꺼지지 않는다', () => {
    const buf: Frame[] = [];
    push(buf, f(1, 1000, { y: 0.6, c: 1, a: 1 }));
    push(buf, f(2, 1100, { y: 0.1, c: 0, a: 0 }));
    const p = sample(buf, 1400)!;
    expect(p.y).toBeGreaterThanOrEqual(0);
    expect([p.c, p.a]).toEqual([0, 0]);
  });
  it('높이가 없는 옛 방의 자세에는 새 칸이 생기지 않는다', () => expect(Object.keys(mid({}, {})).sort()).toEqual(['pitch', 'x', 'yaw', 'z']));
});
