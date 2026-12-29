import { describe, expect, it } from 'vitest';
import { DROP, Drop } from '../src/core/drop';
import { mulberry32 } from '../src/core/math';
import { NET, netAim, PLANE_HIT, PlaneHit, type HitEvent } from '../src/core/drophit';

const H = PLANE_HIT;
/** 실제 강하 규칙과 함께 흘린다. DropFront처럼 bail이면 떠민다. */
function fly(sec: number, dt = 1 / 60, act: (d: Drop, h: PlaneHit) => void = () => {}): { d: Drop; h: PlaneHit; ev: { e: HitEvent; t: number }[] } {
  const [d, h] = [new Drop(mulberry32(1)), new PlaneHit()];
  const ev: { e: HitEvent; t: number }[] = [];
  for (let i = 0; i < Math.round(sec / dt); i++) {
    d.step(dt);
    for (const e of h.step(dt, d)) {
      ev.push({ e, t: d.time });
      if (e === 'bail') d.jump(true);
    }
    act(d, h);
  }
  return { d, h, ev };
}
const when = (ev: { e: HitEvent; t: number }[], e: HitEvent): number => ev.find((x) => x.e === e)!.t;

describe('내 수송기가 맞는 때', () => {
  it('문이 열린 뒤, 초록 불 전이다', () => {
    expect(H.at).toBeGreaterThan(DROP.door[0]);
    expect(H.at).toBeLessThan(DROP.green);
  });
  it('저절로 맞고 한 번만 알린다', () => {
    const { ev, h } = fly(5);
    expect(ev.filter((e) => e.e === 'hit')).toHaveLength(1);
    expect(when(ev, 'hit')).toBeCloseTo(H.at, 1);
    expect(h.hit).toBe(true);
  });
  it('지금 맞히면 그 자리에서 시작하고, 두 번은 맞지 않는다', () => {
    const h = new PlaneHit();
    expect(h.strike()).toBe(true);
    expect([h.hit, h.t]).toEqual([true, 0]);
    expect(h.strike()).toBe(false);
  });
  it('뛰어내린 뒤에는 맞지 않는다', () => {
    const h = new PlaneHit();
    h.step(1 / 60, { phase: 'fall', green: true });
    expect(h.strike()).toBe(false);
  });
  it('걸음이 길어도 순서대로 한 번씩 일어난다', () => {
    for (const dt of [1 / 144, 1 / 30, 0.2]) expect(fly(10, dt).ev.map((e) => e.e).filter((e) => e !== 'beep')).toEqual(['hit', 'stall', 'shout', 'bail']);
  });
});

describe('엔진·기울기·경보', () => {
  it('맞기 전에는 모두 성하다', () => {
    const h = new PlaneHit();
    expect([h.engine, h.tilt, h.nose, h.alarm, h.rattle, h.light]).toEqual([1, 0, 0, false, 0, 'red']);
  });
  it('엔진 하나가 잠깐 사이에 멎는다', () => {
    const { ev, h } = fly(H.at + H.stall + 0.1);
    expect(h.engine).toBe(0);
    expect(when(ev, 'stall') - when(ev, 'hit')).toBeCloseTo(H.stall, 1);
    const mid = fly(H.at + H.stall / 2).h;
    expect(mid.engine).toBeGreaterThan(0);
    expect(mid.engine).toBeLessThan(1);
  });
  it('기체가 천천히 기울어 그대로 머문다', () => {
    const tilt = [0.5, 1.5, 3, 5].map((t) => fly(H.at + t).h.tilt);
    expect(tilt[0]!).toBeLessThan(tilt[1]!);
    expect(tilt[1]!).toBeLessThan(tilt[2]!);
    expect(tilt[3]).toBeCloseTo(H.bank);
    expect(H.bank).toBeGreaterThan(0.1);
  });
  it('경보는 맞은 직후 켜져 고른 간격으로 삐- 운다', () => {
    const { ev, h } = fly(5);
    expect(h.alarm).toBe(true);
    const beeps = ev.filter((e) => e.e === 'beep').map((e) => e.t);
    expect(beeps.length).toBeGreaterThan(3);
    expect(beeps[0]! - when(ev, 'hit')).toBeCloseTo(H.alarm, 1);
    beeps.slice(1).forEach((t, i) => expect(t - beeps[i]!).toBeCloseTo(H.beep, 1));
  });
  it('격진은 처음에 가장 세고 잦아들지만 멎지 않는다', () => {
    const [now, later] = [fly(H.at + 0.1).h.rattle, fly(H.at + 3).h.rattle];
    expect(now).toBeGreaterThan(0.9);
    expect(later).toBeLessThan(now);
    expect(later).toBeGreaterThan(0);
  });
  it('뛰어내리면 경보와 떨림이 그친다', () => {
    const { h, d } = fly(9.5);
    expect(d.phase).toBe('fall');
    expect([h.alarm, h.rattle]).toEqual([false, 0]);
  });
});

describe('빨간불 → 초록불 → 강제 강하', () => {
  it('빨간불이다가 기존 초록 불 때(5.6초)에 바뀐다', () => {
    expect(DROP.green).toBe(5.6);
    expect(fly(5.5).h.light).toBe('red');
    expect(fly(5.7).h.light).toBe('green');
  });
  it('초록 불과 함께 점프마스터가 외친다', () => {
    const { ev } = fly(7);
    expect(when(ev, 'shout')).toBeCloseTo(DROP.green, 1);
  });
  it('초록 불 뒤 2.5~3초에 떠밀고, 이는 기존 12초보다 빠르다', () => {
    expect(H.bail).toBeGreaterThanOrEqual(2.5);
    expect(H.bail).toBeLessThanOrEqual(3);
    const { ev, h, d } = fly(9);
    expect(when(ev, 'bail')).toBeCloseTo(DROP.green + H.bail, 1);
    expect(when(ev, 'bail')).toBeLessThan(DROP.shove);
    expect([h.forced, d.phase]).toEqual([true, 'fall']);
  });
  it('초록 불 전에는 맞았어도 스스로 뛸 수 없다', () => {
    let early = false;
    const { d } = fly(5.4, 1 / 60, (q) => (early ||= q.jump()));
    expect(early).toBe(false);
    expect(d.phase).toBe('plane');
  });
  it('초록 불에 스스로 뛰면 떠밀리지 않는다', () => {
    const { ev, h, d } = fly(10, 1 / 60, (q) => q.green && q.phase === 'plane' && q.jump());
    expect(d.phase).not.toBe('plane');
    expect(h.forced).toBe(false);
    expect(ev.some((e) => e.e === 'bail')).toBe(false);
  });
  it('강하 규칙의 이벤트와 시각은 그대로다', () => {
    const d = new Drop(mulberry32(1));
    const seen: string[] = [];
    for (let t = 0; t < 5.7; t += 1 / 60) {
      d.step(1 / 60);
      seen.push(...d.events.splice(0).map((e) => e.t));
    }
    expect(seen).toEqual(['door', 'green']);
  });
});

describe('예광탄 그물', () => {
  it('여섯 화점이 빨강·초록·노랑을 나눠 쏜다', () => {
    expect(NET.length).toBeGreaterThanOrEqual(5);
    expect(new Set(NET.map((n) => n.color)).size).toBe(3);
  });
  it('여러 방향에 흩어져 서로 엇갈린다', () => {
    const turn = NET.map((n) => Math.atan2(n.z, n.x)).sort((a, b) => a - b);
    const gaps = turn.map((a, i) => (i ? a - turn[i - 1]! : a - turn.at(-1)! + Math.PI * 2));
    expect(Math.max(...gaps)).toBeLessThan(Math.PI);
  });
  it('쏘다 쉬기를 되풀이하고, 늘 둘 이상이 불을 뿜는다', () => {
    for (let i = 0; i < NET.length; i++) {
      const on = Array.from({ length: 200 }, (_, k) => netAim(i, k * 0.1) !== null);
      expect(new Set(on).size, `화점 ${i}`).toBe(2);
    }
    for (let t = 0; t < 30; t += 0.1) expect(NET.filter((_, i) => netAim(i, t)).length).toBeGreaterThanOrEqual(2);
  });
  it('편대 둘레를 벗어나지 않는다', () => {
    for (let i = 0; i < NET.length; i++) for (let t = 0; t < 30; t += 0.3) {
      const p = netAim(i, t);
      if (p) expect(Math.hypot(p.x, p.z)).toBeLessThan(85);
    }
  });
});
