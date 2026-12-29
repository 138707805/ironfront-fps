import { describe, expect, it } from 'vitest';
import { buildBunker } from '../src/core/cqb';
import { makeBody, PHYS, stepBody, type Body, type MoveInput } from '../src/core/physics';
import { SLIDE_JUMP } from '../src/core/slidejump';
import type { Solid } from '../src/core/solids';

const DT = 1 / 60;
const go = (over: Partial<MoveInput> = {}): MoveInput => ({ dirX: 0, dirZ: 0, sprint: false, ads: false, jump: false, slide: false, ...over });
const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, ramp?: Solid['ramp']): Solid => ({ x0, y0, z0, x1, y1, z1, mat: 'concrete', ramp });
const run = (b: Body, i: MoveInput, sec: number, solids: readonly Solid[] = [], dt = DT): void => {
  for (let k = 0; k < Math.round(sec / dt); k++) stepBody(b, i, dt, solids);
};
const fast = (vx: number, over: Partial<Body> = {}): Body => ({ ...makeBody(0, 0, 0), vx, ...over });
/** 뛰어올라 닿을 때까지: 정점 높이, 떠 있던 시간, 닿은 속도 */
const flight = (b: Body, i: MoveInput = go(), solids: readonly Solid[] = [], dt = DT) => {
  const y0 = b.y;
  let r = stepBody(b, { ...i, jump: true }, dt, solids);
  expect(r.jumped).toBe(true);
  let [top, n] = [b.y, 1];
  while (!b.grounded && n < 900) {
    r = stepBody(b, i, dt, solids);
    top = Math.max(top, b.y);
    n++;
  }
  return { top: top - y0, time: n * dt, landed: r.landed };
};
const APEX = PHYS.jumpSpeed ** 2 / (2 * PHYS.gravity);

describe('도약 높이와 체공', () => {
  it.each([1 / 30, 1 / 60, 1 / 120])('정점은 v²/2g를 넘지 않고, 떠 있는 시간은 2v/g 근처다 (dt %f)', (dt) => {
    const f = flight(makeBody(0, 0, 0), go(), [], dt);
    expect(f.top).toBeLessThan(APEX * 1.05);
    expect(f.top).toBeGreaterThan(APEX * 0.88);
    expect(f.time).toBeCloseTo((2 * PHYS.jumpSpeed) / PHYS.gravity, 0.9);
  });
  it.each([
    ['제자리', 0],
    ['걷기', PHYS.walk],
    ['달리기', PHYS.sprint],
  ])('%s에서 뛰어도 높이는 같다', (_, v) => {
    expect(flight(fast(v), go({ dirX: 1, sprint: true })).top).toBeCloseTo(flight(makeBody(0, 0, 0)).top, 6);
  });
  it('슬점도 더 높이 뛰지는 않는다. 멀리 갈 뿐이다.', () => {
    const slide = flight(fast(PHYS.slideStart, { slideT: 0.4, height: PHYS.slideHeight }), go({ dirX: 1, sprint: true }));
    expect(slide.top).toBeCloseTo(flight(makeBody(0, 0, 0)).top, 6);
    expect(slide.top).toBeLessThan(APEX * 1.05);
  });
  it('공중에서는 매 틱 중력만큼 느려진다', () => {
    const b = makeBody(0, 0, 0);
    stepBody(b, go({ jump: true }), DT, []);
    for (let i = 0; i < 10; i++) {
      const v = b.vy;
      stepBody(b, go(), DT, []);
      expect(v - b.vy).toBeCloseTo(PHYS.gravity * DT);
    }
  });
  it('제자리 점프는 뛰어오른 속도로 닿는다', () => {
    const { landed } = flight(makeBody(0, 0, 0));
    expect(landed).toBeGreaterThan(PHYS.jumpSpeed * 0.95);
    expect(landed).toBeLessThan(PHYS.jumpSpeed * 1.1);
  });
});

describe('공중 재점프', () => {
  it('떠 있는 내내 다시 뛸 수 없다', () => {
    const b = makeBody(0, 0, 0);
    stepBody(b, go({ jump: true }), DT, []);
    let n = 0;
    while (!b.grounded) {
      expect(stepBody(b, go({ jump: true }), DT, []).jumped).toBe(false);
      n++;
    }
    expect(n).toBeGreaterThan(30);
    expect(stepBody(b, go({ jump: true }), DT, []).jumped).toBe(true);
  });
  it('난간에서 걸어 떨어지는 중에도 뛸 수 없다', () => {
    const b = { ...makeBody(0, 3, 0), grounded: false };
    expect(stepBody(b, go({ jump: true }), DT, []).jumped).toBe(false);
  });
  it('슬점으로 떠 있어도 다시 뛸 수 없다', () => {
    const b = fast(PHYS.slideStart, { slideT: 0.4 });
    stepBody(b, go({ jump: true }), DT, []);
    expect(b.slideJumpAir).toBe(true);
    expect(stepBody(b, go({ jump: true }), DT, []).jumped).toBe(false);
  });
});

describe('지형 위 착지', () => {
  it.each([0.4, 0.8, 1.2, 1.4])('높이 %fm 상자 위로 뛰어올라 선다', (h) => {
    const b = fast(PHYS.sprint);
    flight(b, go({ dirX: 1, sprint: true }), [box(3, 0, -3, 12, h, 3)]);
    expect(b.y).toBeCloseTo(h);
    expect(b.grounded).toBe(true);
  });
  it('높이 2m 상자는 뛰어도 오르지 못한다', () => {
    const b = makeBody(0, 0, 0);
    flight(b, go({ dirX: 1, sprint: true }), [box(2.2, 0, -3, 12, 2, 3)]);
    expect(b.y).toBe(0);
    expect(b.x).toBeLessThanOrEqual(2.2 - PHYS.radius + 1e-6);
  });
  it('상자에서 뛰어내리면 더 오래 떨어지고 더 세게 닿는다', () => {
    const floor = [box(-2, 0, -2, 1, 3, 2)];
    const high = flight(makeBody(0, 3, 0), go({ dirX: 1, sprint: true }), floor);
    const low = flight(makeBody(0, 0, 0));
    expect(high.landed).toBeGreaterThan(low.landed * 1.5);
    expect(high.time).toBeGreaterThan(low.time);
  });
  it('경사로 위에서 뛰면 경사면에 내려선다', () => {
    const ramp = [box(0, 0, -3, 20, 5, 3, 'x+')];
    const b = { ...makeBody(4, 1, 0) };
    flight(b, go({ dirX: 1, sprint: true }), ramp);
    expect(b.grounded).toBe(true);
    expect(b.y).toBeCloseTo((b.x / 20) * 5, 5);
    expect(b.y).toBeGreaterThan(1);
  });
  it('내리막으로 슬점하면 평지보다 멀리 난다', () => {
    const slope = [box(-1, 0, -3, 30, 8, 3, 'x-')];
    const leap = (y: number, solids: readonly Solid[]): number => {
      const b = { ...makeBody(1, y, 0), vx: 11, slideT: 0.5 };
      flight(b, go({ dirX: 1, sprint: true }), solids);
      return b.x - 1;
    };
    expect(leap((29 / 31) * 8, slope)).toBeGreaterThan(leap(0, []) * 1.1);
  });
  it('슬점으로 상자 위에 내리면 그 높이에 서고 착지 감쇠가 걸린다', () => {
    const b = fast(11, { slideT: 0.5 });
    flight(b, go({ dirX: 1, sprint: true }), [box(3, 0, -3, 30, 1, 3)]);
    expect(b).toMatchObject({ y: 1, slideJumpAir: false, settleT: SLIDE_JUMP.settle });
  });
});

describe('벽과 천장', () => {
  it.each([0.08, 0.12, 0.3])('30Hz의 슬점으로도 두께 %fm 벽을 뚫지 못한다', (w) => {
    const wall = [box(6, 0, -9, 6 + w, 4, 9)];
    for (let x0 = 0; x0 < 0.5; x0 += 0.05) {
      const b = fast(PHYS.slideStart, { x: x0, slideT: 0.6 });
      stepBody(b, go({ dirX: 1, sprint: true, jump: true }), 1 / 30, wall);
      run(b, go({ dirX: 1, sprint: true }), 1, wall, 1 / 30);
      expect(b.x).toBeLessThanOrEqual(6 - PHYS.radius + 1e-6);
    }
  });
  it('낮은 천장 밑을 미끄러지다 뛰면 머리가 막혀 오르지 못한다', () => {
    const roof = [box(-5, 1.25, -5, 60, 3, 5)];
    const b = fast(PHYS.slideStart, { slideT: 0.4, height: PHYS.slideHeight });
    stepBody(b, go({ dirX: 1, jump: true }), DT, roof);
    for (let i = 0; i < 30; i++) {
      stepBody(b, go({ dirX: 1 }), DT, roof);
      expect(b.y + b.height).toBeLessThanOrEqual(1.25 + 1e-6);
    }
  });
  it('천장 낮은 상자에 올라서면 숙인 채 서고, 벽 너머로 밀려나지 않는다', () => {
    const room = [box(3, 0, -2, 6, 1.45, 2), box(-20, 3, -20, 20, 9, 20)];
    const b = fast(PHYS.sprint, { x: 0.2 });
    flight(b, go({ dirX: 1, sprint: true }), room);
    run(b, go({ dirX: 1 }), 0.1, room);
    expect(b.y).toBeCloseTo(1.45);
    expect(b.crouch).toBe(true);
    expect(b.y + b.height).toBeLessThanOrEqual(3);
    expect(Math.hypot(b.x, b.z)).toBeLessThan(8);
  });
  it('벙커에서 어디로 뛰어도 복도 밖으로 튕겨 나가지 않는다', () => {
    const { solids } = buildBunker();
    for (let x = 4.7; x < 6.6; x += 0.3) {
      for (let d = 1; d < 5; d += 0.25) {
        const b = { ...makeBody(x, 0, 1.5 - d), vz: PHYS.slideStart, slideT: 0.6 };
        stepBody(b, go({ dirZ: 1, sprint: true, jump: true }), 1 / 30, solids);
        run(b, go({ dirZ: 1, sprint: true }), 0.7, solids, 1 / 30);
        expect(Math.abs(b.z)).toBeLessThan(17);
      }
    }
  });
});

describe('숙이기와의 상호작용', () => {
  it('숙인 채 뛰면 먼저 일어서고, 한 번 더 눌러야 뛴다', () => {
    const b = makeBody(0, 0, 0);
    stepBody(b, go({ slide: true }), DT, []);
    expect(b.crouch).toBe(true);
    expect(stepBody(b, go({ jump: true }), DT, []).jumped).toBe(false);
    expect(b).toMatchObject({ crouch: false, height: PHYS.height });
    expect(stepBody(b, go({ jump: true }), DT, []).jumped).toBe(true);
  });
  it('걷다가 누르면 여전히 숙이고, 달리다가 누르면 미끄러진다', () => {
    const walk = makeBody(0, 0, 0);
    run(walk, go({ dirX: 1 }), 0.5);
    expect(stepBody(walk, go({ dirX: 1, slide: true }), DT, []).slid).toBe(false);
    expect(walk.crouch).toBe(true);
    const dash = makeBody(0, 0, 0);
    run(dash, go({ dirX: 1, sprint: true }), 0.5);
    expect(stepBody(dash, go({ dirX: 1, sprint: true, slide: true }), DT, []).slid).toBe(true);
    expect(dash).toMatchObject({ crouch: false, height: PHYS.slideHeight });
  });
  it('공중에서 숙이기를 눌러도 자세가 바뀌지 않는다', () => {
    const b = makeBody(0, 0, 0);
    stepBody(b, go({ jump: true }), DT, []);
    stepBody(b, go({ slide: true }), DT, []);
    expect(b).toMatchObject({ crouch: false, slideT: 0, height: PHYS.height });
  });
  it('슬점하면 공중에서 선 키로 돌아온다', () => {
    const b = fast(PHYS.slideStart, { slideT: 0.4, height: PHYS.slideHeight });
    stepBody(b, go({ jump: true }), DT, []);
    expect(b.height).toBe(PHYS.height);
  });
});
