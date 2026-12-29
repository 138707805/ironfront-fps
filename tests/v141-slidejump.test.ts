import { describe, expect, it } from 'vitest';
import { makeBody, PHYS, stepBody, type Body, type MoveInput } from '../src/core/physics';
import { idleInput } from '../src/core/sim';
import { bonusReady, cool, glide, launch, leapSpeed, noSlideJump, settle, SLIDE_JUMP, touchdown } from '../src/core/slidejump';
import { of, place, quiet, run as runSim } from './helpers';

const DT = 1 / 60;
const go = (over: Partial<MoveInput> = {}): MoveInput => ({ dirX: 0, dirZ: 0, sprint: false, ads: false, jump: false, slide: false, ...over });
const forward = go({ dirX: 1, sprint: true });
const speed = (b: { vx: number; vz: number }): number => Math.hypot(b.vx, b.vz);
const run = (b: Body, i: MoveInput, sec: number, dt = DT): void => {
  for (let k = 0; k < Math.round(sec / dt); k++) stepBody(b, i, dt, []);
};
/** 달리다 미끄러지기 시작해 wait초 지난 몸 */
const sliding = (wait = 0, dt = DT): Body => {
  const b = makeBody(0, 0, 0);
  run(b, forward, 0.6, dt);
  stepBody(b, { ...forward, slide: true }, dt, []);
  run(b, forward, wait, dt);
  return b;
};
const leap = (b: Body, i: MoveInput = forward, dt = DT) => stepBody(b, { ...i, jump: true }, dt, []);
const land = (b: Body, i: MoveInput = forward, dt = DT): number => {
  let n = 0;
  while (!b.grounded && n < 600) {
    stepBody(b, i, dt, []);
    n++;
  }
  return n * dt;
};
const mover = (v: number, over = {}) => ({ vx: v, vz: 0, ...noSlideJump(), ...over });

describe('슬점 상수', () => {
  it('보너스는 +15~25%, 상한은 13.0~13.5m/s, 착지 감쇠는 0.2~0.35초다', () => {
    expect(SLIDE_JUMP.boost).toBeGreaterThanOrEqual(1.15);
    expect(SLIDE_JUMP.boost).toBeLessThanOrEqual(1.25);
    expect(SLIDE_JUMP.cap).toBeGreaterThanOrEqual(13);
    expect(SLIDE_JUMP.cap).toBeLessThanOrEqual(13.5);
    expect(SLIDE_JUMP.settle).toBeGreaterThanOrEqual(0.2);
    expect(SLIDE_JUMP.settle).toBeLessThanOrEqual(0.35);
  });
  it('슬라이딩은 0.55~0.7초, 쿨다운은 0.9~1.1초다', () => {
    expect(PHYS.slideTime).toBeGreaterThanOrEqual(0.55);
    expect(PHYS.slideTime).toBeLessThanOrEqual(0.7);
    expect(PHYS.slideCooldown).toBeGreaterThanOrEqual(0.9);
    expect(PHYS.slideCooldown).toBeLessThanOrEqual(1.1);
  });
});

describe('보너스와 상한', () => {
  it.each([5, 7, 9, 11])('%im/s에서는 정확히 1.2배가 된다', (v) => {
    expect(leapSpeed(v, true)).toBeCloseTo(v * SLIDE_JUMP.boost);
  });
  it.each([11.5, 13, 20])('%fm/s에서는 상한에 잘린다', (v) => {
    expect(leapSpeed(v, true)).toBe(SLIDE_JUMP.cap);
  });
  it('보너스가 없으면 속도 그대로다', () => {
    expect(leapSpeed(9, false)).toBe(9);
  });
  it('가장 빠른 순간에 뛰어도 보너스는 15%를 넘는다', () => {
    expect(leapSpeed(PHYS.slideStart, true) / PHYS.slideStart).toBeGreaterThan(1.15);
  });
  it('방향은 그대로 두고 크기만 키운다', () => {
    const b = { ...mover(6), vz: -8 };
    launch(b);
    expect(b.vx / b.vz).toBeCloseTo(-0.75);
    expect(speed(b)).toBeCloseTo(12);
  });
  it('멈춰 있으면 속도를 지어내지 않는다', () => {
    const b = mover(0);
    launch(b);
    expect([b.vx, b.vz, b.slideJumpBonus]).toEqual([0, 0, 0]);
  });
  it('쿨다운이 남았거나 이미 슬점으로 떠 있으면 보너스가 없다', () => {
    expect(bonusReady({ slideJumpCd: 0, slideJumpAir: false })).toBe(true);
    expect(bonusReady({ slideJumpCd: 0.01, slideJumpAir: false })).toBe(false);
    expect(bonusReady({ slideJumpCd: 0, slideJumpAir: true })).toBe(false);
  });
});

describe('미끄러지다 뛰면', () => {
  it.each([0, 0.1, 0.25, 0.4, 0.5])('미끄러진 지 %f초에 뛰어도 +15~25%가 붙고 상한을 넘지 않는다', (wait) => {
    const b = sliding(wait);
    const before = speed(b);
    const r = leap(b);
    expect(r).toMatchObject({ jumped: true, leapt: true });
    // 같은 틱에 슬라이드 감속이 한 번 먼저 걸린다
    expect(speed(b) / before).toBeGreaterThan(1.13);
    expect(speed(b) / before).toBeLessThan(1.25);
    expect(b.slideJumpBonus).toBeGreaterThanOrEqual(0.15);
    expect(b.slideJumpBonus).toBeLessThanOrEqual(0.25);
    expect(speed(b)).toBeLessThanOrEqual(SLIDE_JUMP.cap);
  });
  it('슬라이드가 바로 끊기고 슬점 상태가 된다', () => {
    const b = sliding(0.2);
    leap(b);
    expect(b).toMatchObject({ slideT: 0, grounded: false, slideJumpAir: true, slideJumpCd: SLIDE_JUMP.cd });
    expect(b.slideCd).toBe(PHYS.slideCooldown);
  });
  it('그냥 달리다 뛰면 슬점이 아니다', () => {
    const b = makeBody(0, 0, 0);
    run(b, forward, 0.6);
    const r = leap(b);
    expect(r).toMatchObject({ jumped: true, leapt: false });
    expect(b).toMatchObject({ slideJumpAir: false, slideJumpBonus: 0, slideJumpCd: 0 });
    expect(speed(b)).toBeCloseTo(PHYS.sprint, 1);
  });
  it('슬라이드가 끝난 뒤에 뛰면 슬점이 아니다', () => {
    const b = sliding(PHYS.slideTime + 0.05);
    expect(leap(b).leapt).toBe(false);
  });
  it('같은 도약에서 달리기 점프보다 멀리 난다', () => {
    const far = (b: Body): number => {
      const x = b.x;
      leap(b);
      land(b);
      return b.x - x;
    };
    const plain = makeBody(0, 0, 0);
    run(plain, forward, 0.6);
    expect(far(sliding(0.1))).toBeGreaterThan(far(plain) * 1.4);
  });
});

describe('공중 모멘텀', () => {
  it('달리기 속도로 끌려 내려가지 않는다', () => {
    const b = sliding(0.05);
    leap(b);
    const v0 = speed(b);
    const air = land(b);
    // 마지막 틱에 닿으므로 공중에서 잃은 것은 공기저항뿐이다
    expect(speed(b)).toBeGreaterThan(v0 - SLIDE_JUMP.drag * (air + DT) - 1e-6);
    expect(speed(b)).toBeGreaterThan(PHYS.sprint * 1.4);
  });
  it.each([
    ['앞', { dirX: 1 }],
    ['옆', { dirZ: 1 }],
    ['비스듬히', { dirX: 0.7, dirZ: 0.7 }],
    ['뒤', { dirX: -1 }],
    ['손을 떼고', {}],
  ])('%s 방향을 눌러도 도약보다 빨라지지 않는다', (_, dir) => {
    const b = sliding(0.05);
    leap(b);
    let v = speed(b);
    while (!b.grounded) {
      stepBody(b, go({ ...dir, sprint: true }), DT, []);
      if (speed(b) > PHYS.sprint) expect(speed(b)).toBeLessThanOrEqual(v + 1e-9);
      v = Math.max(speed(b), PHYS.sprint);
    }
  });
  it('방향키로 조금 틀 수 있지만 되돌아서지는 못한다', () => {
    const b = sliding(0.05);
    leap(b);
    land(b, go({ dirZ: 1, sprint: true }));
    expect(b.vz).toBeGreaterThan(2);
    const back = sliding(0.05);
    leap(back);
    land(back, go({ dirX: -1, sprint: true }));
    expect(back.vx).toBeGreaterThan(0);
  });
  it('벽에 막혀 느려지면 보통 점프처럼 움직인다', () => {
    const b = { ...makeBody(0, 0, 0), grounded: false, vy: 5, slideJumpAir: true, vx: 1 };
    run(b, go({ dirX: 1, sprint: true }), 0.4);
    expect(b.vx).toBeGreaterThan(5);
    expect(b.vx).toBeLessThanOrEqual(PHYS.sprint + 1e-6);
  });
  it('조준해도 공중에서 급히 멈추지 않는다', () => {
    const b = sliding(0.05);
    leap(b);
    run(b, go({ dirX: 1, ads: true }), 0.3);
    expect(speed(b)).toBeGreaterThan(12);
  });
  it('저항은 틱 길이와 상관없이 같다', () => {
    const [a, c] = [mover(12), mover(12)];
    for (let i = 0; i < 60; i++) glide(a, 1, 0, 1 / 60);
    for (let i = 0; i < 30; i++) glide(c, 1, 0, 1 / 30);
    expect(speed(a)).toBeCloseTo(12 - SLIDE_JUMP.drag);
    expect(speed(c)).toBeCloseTo(speed(a));
  });
});

describe('착지 감쇠', () => {
  it.each([1 / 60, 1 / 30, 1 / 120])('착지하고 0.2~0.35초 안에 달리기 속도가 된다 (dt %f)', (dt) => {
    const b = sliding(0, dt);
    leap(b, forward, dt);
    land(b, forward, dt);
    expect(speed(b)).toBeGreaterThan(12);
    let t = 0;
    while (speed(b) > PHYS.sprint + 0.05 && t < 2) {
      stepBody(b, forward, dt, []);
      t += dt;
    }
    expect(t).toBeGreaterThanOrEqual(0.2);
    expect(t).toBeLessThanOrEqual(0.35);
    run(b, forward, 0.3, dt);
    expect(speed(b)).toBeCloseTo(PHYS.sprint, 1);
  });
  it('착지하면 한 번에 꺾이지 않고 계속 줄어든다', () => {
    const b = sliding();
    leap(b);
    land(b);
    let v = speed(b);
    stepBody(b, forward, DT, []);
    expect(speed(b)).toBeGreaterThan(v - 0.6);
    for (let i = 0; i < 20; i++) {
      v = speed(b);
      stepBody(b, forward, DT, []);
      expect(speed(b)).toBeLessThanOrEqual(v + 1e-9);
    }
  });
  it('손을 떼면 감쇠가 끝난 뒤 멈춘다', () => {
    const b = sliding();
    leap(b);
    land(b, go());
    run(b, go(), SLIDE_JUMP.settle + 0.25);
    expect(speed(b)).toBeCloseTo(0, 3);
  });
  it('보통 점프의 착지에는 걸리지 않는다', () => {
    const b = makeBody(0, 0, 0);
    run(b, forward, 0.6);
    leap(b);
    land(b);
    expect(b.settleT).toBe(0);
  });
  it('감쇠 함수는 정해진 시간에 정확히 목표 속도에 닿는다', () => {
    const b = mover(13, { settleT: SLIDE_JUMP.settle });
    for (let i = 0; i < 28; i++) {
      settle(b, 1, 0, PHYS.sprint, 0.01);
      b.settleT -= 0.01;
    }
    expect(speed(b)).toBeCloseTo(PHYS.sprint, 5);
  });
});

describe('연속 슬점 제한', () => {
  it('쿨다운은 공중에서 흐르지 않고 착지한 뒤 흐른다', () => {
    const b = sliding();
    leap(b);
    run(b, forward, 0.4);
    expect(b.slideJumpCd).toBe(SLIDE_JUMP.cd);
    land(b);
    run(b, forward, 0.5);
    expect(b.slideJumpCd).toBeCloseTo(SLIDE_JUMP.cd - 0.5, 1);
    run(b, forward, 0.5);
    expect(b.slideJumpCd).toBe(0);
  });
  it('쿨다운 안에 다시 하면 기세만 남고 보너스는 붙지 않는다', () => {
    const b = sliding();
    leap(b);
    land(b);
    run(b, forward, 0.5);
    expect(b.slideJumpCd).toBeGreaterThan(0);
    expect(stepBody(b, { ...forward, slide: true }, DT, []).slid).toBe(true);
    const cd = b.slideJumpCd;
    expect(leap(b).leapt).toBe(true);
    expect(b.slideJumpBonus).toBe(0);
    expect(speed(b)).toBeLessThanOrEqual(PHYS.slideStart);
    // 쿨다운이 처음부터 다시 돌지는 않는다
    expect(b.slideJumpCd).toBeLessThanOrEqual(cd);
    expect(b.slideJumpCd).toBeGreaterThan(0);
  });
  it('쿨다운이 지나면 다시 보너스가 붙는다', () => {
    const b = sliding();
    leap(b);
    land(b);
    run(b, forward, SLIDE_JUMP.cd + 0.05);
    stepBody(b, { ...forward, slide: true }, DT, []);
    leap(b);
    expect(b.slideJumpBonus).toBeGreaterThan(0.15);
  });
  it('공중에서는 다시 뛸 수도, 보너스를 더 받을 수도 없다', () => {
    const b = sliding();
    leap(b);
    const v = speed(b);
    for (let i = 0; i < 20; i++) {
      expect(stepBody(b, { ...forward, jump: true, slide: true }, DT, [])).toMatchObject({ jumped: false, slid: false });
      expect(speed(b)).toBeLessThan(v);
    }
  });
  it.each([1 / 60, 1 / 30])('30초 동안 매 틱 슬라이딩과 점프를 눌러도 상한을 넘지 않는다 (dt %f)', (dt) => {
    const b = makeBody(0, 0, 0);
    let top = 0;
    for (let t = 0, k = 0; t < 30; t += dt, k++) {
      stepBody(b, { ...forward, slide: k % 2 === 0, jump: k % 2 === 1 }, dt, []);
      top = Math.max(top, speed(b));
    }
    expect(top).toBeLessThanOrEqual(SLIDE_JUMP.cap + 1e-9);
    expect(b.x / 30).toBeLessThan(PHYS.slideStart);
  });
  it('착지하면 보너스 표시가 지워지고, 슬점이 아니면 아무 일도 없다', () => {
    const b = mover(5, { slideJumpAir: true, slideJumpBonus: 0.2 });
    touchdown(b);
    expect(b).toMatchObject({ slideJumpAir: false, slideJumpBonus: 0, settleT: SLIDE_JUMP.settle });
    const walk = mover(5);
    touchdown(walk);
    expect(walk.settleT).toBe(0);
    cool(walk, 1);
    expect(walk.slideJumpCd).toBe(0);
  });
});

describe('판 위의 슬점', () => {
  const start = () => {
    const s = quiet();
    place(s.player, -10, -43);
    const yaw = -Math.PI / 2;
    runSim(s, 0.6, { yaw, mz: 1, sprint: true });
    return { s, yaw };
  };
  it('slidejump와 land 이벤트가 나오고, 보통 점프는 jump로 나온다', () => {
    const { s, yaw } = start();
    s.step(1 / 60, { ...idleInput(), yaw, mz: 1, sprint: true, slide: true });
    s.events.length = 0;
    const ev = runSim(s, 1, { yaw, mz: 1, sprint: true, jump: true });
    expect(of(ev, 'slidejump')).toHaveLength(1);
    expect(of(ev, 'land')[0]).toMatchObject({ leapt: true });
    expect(of(ev, 'land')[0]!.speed).toBeGreaterThan(5);
    expect(of(ev, 'jump').length).toBeGreaterThan(0);
  });
  it('slideJump()는 미끄러지는 중에만 듣는다', () => {
    const { s, yaw } = start();
    expect(s.slideJump()).toBe(false);
    s.step(1 / 60, { ...idleInput(), yaw, mz: 1, sprint: true, slide: true });
    expect(s.player.slideT).toBeGreaterThan(0);
    s.events.length = 0;
    expect(s.slideJump()).toBe(true);
    expect(s.player).toMatchObject({ slideJumpAir: true, grounded: false, slideT: 0 });
    expect(of(s.events, 'slidejump')).toHaveLength(1);
    expect(s.slideJump()).toBe(false);
  });
  it('쓰러졌으면 듣지 않고, 되살아나면 상태가 비워진다', () => {
    const { s, yaw } = start();
    s.step(1 / 60, { ...idleInput(), yaw, mz: 1, sprint: true, slide: true });
    s.slideJump();
    s.damage(s.player, 999, s.soldiers.find((b) => b.team === 'enemy')!, false, 'rifle');
    expect(s.slideJump()).toBe(false);
    runSim(s, 8);
    expect(s.player.alive).toBe(true);
    expect(s.player).toMatchObject({ slideJumpAir: false, slideJumpCd: 0, slideJumpBonus: 0, settleT: 0 });
  });
});
