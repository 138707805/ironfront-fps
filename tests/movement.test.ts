import { describe, expect, it } from 'vitest';
import { makeBody, PHYS, stepBody, type Body, type MoveInput } from '../src/core/physics';
import { blocked, raySolid, rayWorld, topAt, type Solid } from '../src/core/solids';

const DT = 1 / 60;
const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, ramp?: Solid['ramp']): Solid => ({
  x0, y0, z0, x1, y1, z1, mat: 'concrete', ramp,
});
const go = (over: Partial<MoveInput> = {}): MoveInput => ({
  dirX: 0, dirZ: 0, sprint: false, ads: false, jump: false, slide: false, ...over,
});
const run = (b: Body, i: MoveInput, sec: number, solids: Solid[] = []): void => {
  for (let t = 0; t < sec; t += DT) stepBody(b, i, DT, solids);
};
const speed = (b: Body): number => Math.hypot(b.vx, b.vz);

describe('중력과 점프', () => {
  it('공중에서는 중력으로 떨어져 지면에 멈춘다', () => {
    const b = { ...makeBody(0, 5, 0), grounded: false };
    stepBody(b, go(), DT, []);
    expect(b.vy).toBeCloseTo(-PHYS.gravity * DT);
    run(b, go(), 2);
    expect(b.y).toBe(0);
    expect(b.grounded).toBe(true);
  });
  it('점프 정점은 v²/2g 근처이고 제자리로 돌아온다', () => {
    const b = makeBody(0, 0, 0);
    expect(stepBody(b, go({ jump: true }), DT, []).jumped).toBe(true);
    let top = 0;
    let landed = 0;
    for (let i = 0; i < 90; i++) {
      landed = Math.max(landed, stepBody(b, go(), DT, []).landed);
      top = Math.max(top, b.y);
    }
    expect(top).toBeGreaterThan(0.9);
    expect(top).toBeLessThan((PHYS.jumpSpeed ** 2 / (2 * PHYS.gravity)) * 1.05);
    expect(landed).toBeGreaterThan(4);
    expect(b.y).toBe(0);
  });
  it('공중에서는 다시 점프할 수 없다', () => {
    const b = makeBody(0, 0, 0);
    stepBody(b, go({ jump: true }), DT, []);
    run(b, go(), 0.15);
    expect(stepBody(b, go({ jump: true }), DT, []).jumped).toBe(false);
  });
  it('천장에 머리를 부딪히면 상승이 멈춘다', () => {
    const roof = [box(-2, 2.2, -2, 2, 2.4, 2)];
    const b = makeBody(0, 0, 0);
    stepBody(b, go({ jump: true }), DT, roof);
    for (let i = 0; i < 40; i++) {
      stepBody(b, go(), DT, roof);
      expect(b.y + PHYS.height).toBeLessThanOrEqual(2.2 + 1e-6);
    }
  });
});

describe('이동 속도', () => {
  it('조준 < 걷기 < 달리기 순으로 빨라진다', () => {
    const at = (over: Partial<MoveInput>): number => {
      const b = makeBody(0, 0, 0);
      run(b, go({ dirX: 1, ...over }), 1);
      return speed(b);
    };
    expect(at({})).toBeCloseTo(PHYS.walk, 1);
    expect(at({ sprint: true })).toBeCloseTo(PHYS.sprint, 1);
    expect(at({ ads: true })).toBeCloseTo(PHYS.adsWalk, 1);
  });
  it('입력을 놓으면 금방 멈춘다', () => {
    const b = makeBody(0, 0, 0);
    run(b, go({ dirX: 1 }), 0.5);
    run(b, go(), 0.3);
    expect(speed(b)).toBeCloseTo(0, 3);
  });
});

describe('슬라이딩', () => {
  const sprinting = (): Body => {
    const b = makeBody(0, 0, 0);
    run(b, go({ dirX: 1, sprint: true }), 0.6);
    return b;
  };
  it('달리기보다 빠르게 시작해 자세가 낮아지고 점점 느려진다', () => {
    const b = sprinting();
    expect(stepBody(b, go({ dirX: 1, sprint: true, slide: true }), DT, []).slid).toBe(true);
    const start = speed(b);
    expect(start).toBeGreaterThan(PHYS.sprint * 1.3);
    expect(b.height).toBe(PHYS.slideHeight);
    run(b, go({ dirX: 1 }), PHYS.slideTime * 0.8);
    expect(speed(b)).toBeLessThan(start * 0.7);
    run(b, go(), 0.3);
    expect(b.height).toBe(PHYS.height);
  });
  it('쿨다운이 끝나야 다시 미끄러질 수 있다', () => {
    const b = sprinting();
    const again = go({ dirX: 1, sprint: true, slide: true });
    stepBody(b, again, DT, []);
    run(b, go({ dirX: 1, sprint: true }), PHYS.slideTime + 0.1);
    expect(stepBody(b, again, DT, []).slid).toBe(false);
    run(b, go({ dirX: 1, sprint: true }), PHYS.slideCooldown);
    expect(stepBody(b, again, DT, []).slid).toBe(true);
  });
  it('제자리에서는 발동하지 않는다', () => {
    expect(stepBody(makeBody(0, 0, 0), go({ slide: true }), DT, []).slid).toBe(false);
  });
  it('점프로 끊을 수 있다', () => {
    const b = sprinting();
    stepBody(b, go({ dirX: 1, slide: true }), DT, []);
    expect(stepBody(b, go({ dirX: 1, jump: true }), DT, []).jumped).toBe(true);
    expect(b.slideT).toBe(0);
  });
});

describe('충돌', () => {
  it('벽은 통과하지 못하고 벽을 따라 미끄러진다', () => {
    const wall = [box(2, 0, -20, 2.3, 3, 20)];
    const b = makeBody(0, 0, 0);
    run(b, go({ dirX: 0.7, dirZ: 0.7, sprint: true }), 1.5, wall);
    expect(b.x).toBeLessThanOrEqual(2 - PHYS.radius + 1e-3);
    expect(b.z).toBeGreaterThan(5);
  });
  it('슬라이딩 속도로도 얇은 벽을 뚫지 못한다 (30Hz)', () => {
    const wall = [box(6, 0, -5, 6.12, 3, 5)];
    const b = makeBody(0, 0, 0);
    for (let i = 0; i < 20; i++) stepBody(b, go({ dirX: 1, sprint: true }), 1 / 30, wall);
    for (let i = 0; i < 30; i++) stepBody(b, go({ dirX: 1, sprint: true, slide: true }), 1 / 30, wall);
    expect(b.x).toBeLessThan(6);
  });
  it('낮은 턱은 올라서고 높은 상자는 막힌다', () => {
    const low = makeBody(0, 0, 0);
    run(low, go({ dirX: 1 }), 0.8, [box(2, 0, -2, 9, 0.4, 2)]);
    expect(low.y).toBeCloseTo(0.4);
    const high = makeBody(0, 0, 0);
    run(high, go({ dirX: 1 }), 0.8, [box(2, 0, -2, 9, 1, 2)]);
    expect(high.y).toBe(0);
    expect(high.x).toBeLessThan(2);
  });
  it('경사로를 붙어서 오르내린다', () => {
    const ramp = [box(2, 0, -2, 16, 4, 2, 'x+'), box(16, 0, -2, 24, 4, 2)];
    const b = makeBody(0, 0, 0);
    run(b, go({ dirX: 1, sprint: true }), 2.6, ramp);
    expect(b.y).toBeCloseTo(4);
    for (let i = 0; i < 100; i++) {
      stepBody(b, go({ dirX: -1, sprint: true }), DT, ramp);
      expect(b.grounded).toBe(true);
    }
    expect(b.y).toBeLessThan(2);
  });
});

describe('광선', () => {
  const s = box(4, 0, -1, 6, 2, 1);
  const o = { x: 0, y: 1, z: 0 };
  it('박스 앞면의 거리와 법선을 준다', () => {
    expect(raySolid(o, { x: 1, y: 0, z: 0 }, s, 50)).toMatchObject({ t: 4, nx: -1, ny: 0, nz: 0 });
    expect(raySolid(o, { x: -1, y: 0, z: 0 }, s, 50)).toBeNull();
    expect(raySolid(o, { x: 1, y: 0, z: 0 }, s, 3)).toBeNull();
  });
  it('경사면은 보이는 면에서 맞는다', () => {
    const r = box(0, 0, -1, 4, 4, 1, 'x+');
    expect(topAt(r, 1, 0)).toBe(1);
    const h = raySolid({ x: 1, y: 5, z: 0 }, { x: 0, y: -1, z: 0 }, r, 50)!;
    expect(h.t).toBeCloseTo(4);
    expect(h.ny).toBeCloseTo(Math.SQRT1_2);
  });
  it('가장 가까운 면이 이기고 시야 차폐를 판정한다', () => {
    const d = { x: Math.SQRT1_2, y: -Math.SQRT1_2, z: 0 };
    expect(rayWorld(o, d, 50, [s])).toMatchObject({ ny: 1, mat: 'dirt' });
    expect(blocked(o, { x: 9, y: 1, z: 0 }, [s])).toBe(true);
    expect(blocked(o, { x: 9, y: 1, z: 5 }, [s])).toBe(false);
  });
});
