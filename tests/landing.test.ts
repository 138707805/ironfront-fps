import { describe, expect, it } from 'vitest';
import { CRAFT, CRAFTS, Landing, LANDING_SEC, type LandingPhase } from '../src/core/landing';
import { SHORE } from '../src/core/landmap';

const SPOT = { x: -43, y: 0, z: 2 };
const started = (sec = 0): Landing => {
  const l = new Landing();
  l.start();
  if (sec) l.step(sec);
  return l;
};

describe('상륙정 오프닝', () => {
  it('시작하기 전에는 쉬고 있고 시간도 흐르지 않는다', () => {
    const l = new Landing();
    expect(l.step(1)).toBe(false);
    expect(l.state()).toMatchObject({ active: false, phase: 'idle', elapsed: 0, ramp: 0 });
  });
  it('4~6초 동안 램프, 돌격, 끝의 순서로 넘어간다', () => {
    expect(LANDING_SEC).toBeGreaterThanOrEqual(4);
    expect(LANDING_SEC).toBeLessThanOrEqual(6);
    const l = started();
    const seen: LandingPhase[] = [l.phase];
    let ends = 0;
    for (let t = 0; t < 8; t += 1 / 60) {
      if (l.step(1 / 60)) ends++;
      if (seen.at(-1) !== l.phase) seen.push(l.phase);
    }
    expect(seen).toEqual(['ramp', 'charge', 'done']);
    expect(ends).toBe(1);
    expect(l.elapsed).toBe(LANDING_SEC);
  });
  it('램프는 0에서 1로 내려오기만 하고, 다 내려온 뒤에 돌격한다', () => {
    const l = started();
    let last = 0;
    while (l.active) {
      expect(l.ramp).toBeGreaterThanOrEqual(last);
      if (l.phase === 'charge') expect(l.ramp).toBe(1);
      last = l.ramp;
      l.step(1 / 30);
    }
    expect(started().ramp).toBe(0);
    expect(l.ramp).toBe(1);
  });
  it('건너뛰면 바로 끝나고, 두 번 건너뛸 수 없다', () => {
    const l = started(0.5);
    expect(l.skip()).toBe(true);
    expect(l.state()).toMatchObject({ active: false, phase: 'skipped', ramp: 1 });
    expect(l.skip()).toBe(false);
    expect(l.step(1)).toBe(false);
    expect(l.phase).toBe('skipped');
  });
  it('끝난 뒤에는 건너뛸 것이 없고, 다음 라운드에 처음부터 다시 돈다', () => {
    const l = started(99);
    expect(l.phase).toBe('done');
    expect(l.skip()).toBe(false);
    l.start();
    expect(l.state()).toMatchObject({ active: true, phase: 'ramp', elapsed: 0, ramp: 0 });
    l.reset();
    expect(l.phase).toBe('idle');
  });
  it('배는 바다에서 다가와 해안에 닿고, 램프 끝은 물가를 넘는다', () => {
    const l = started();
    expect(l.craft.x).toBeLessThan(CRAFTS[0].x - 5);
    l.step(2);
    expect(l.craft).toEqual(CRAFTS[0]);
    expect(CRAFTS[0].x + CRAFT.len / 2 + CRAFT.ramp).toBeGreaterThanOrEqual(SHORE);
  });
  it('일곱 명이 배 안에서 겹치지 않게 서 있다', () => {
    const l = started();
    const at = Array.from({ length: 7 }, (_, i) => l.place(i, SPOT));
    for (const [i, a] of at.entries()) {
      expect(Math.abs(a.x - l.craft.x)).toBeLessThan(CRAFT.len / 2);
      expect(Math.abs(a.z - l.craft.z)).toBeLessThan(CRAFT.wid / 2 - 0.3);
      expect(a.y).toBe(CRAFT.deck);
      for (const b of at.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(1);
    }
  });
  it('램프를 벗어나기 전에는 뱃전을 뚫지 않는다', () => {
    const l = started();
    const wide = { x: -40, y: 0, z: 9 };
    while (l.active) {
      for (let i = 0; i < 7; i++) {
        const p = l.place(i, wide);
        if (p.x < CRAFTS[0].x + CRAFT.len / 2) expect(Math.abs(p.z)).toBeLessThan(CRAFT.wid / 2 - 0.3);
      }
      l.step(1 / 30);
    }
  });
  it('끝나든 건너뛰든 모두 정확히 제자리에 선다', () => {
    const skipped = started(1);
    skipped.skip();
    for (const l of [started(99), skipped]) for (let i = 0; i < 7; i++) expect(l.place(i, SPOT)).toEqual(SPOT);
  });
  it('카메라는 튀지 않고 움직여 플레이어의 눈에 내려앉는다', () => {
    const l = started();
    let last = l.camera(SPOT);
    while (l.active) {
      l.step(1 / 60);
      const c = l.camera(SPOT);
      expect(Math.hypot(c.x - last.x, c.y - last.y, c.z - last.z)).toBeLessThan(0.6);
      last = c;
    }
    expect(last.x).toBeCloseTo(SPOT.x);
    expect(last.y).toBeCloseTo(1.6);
    expect(last.z).toBeCloseTo(SPOT.z);
  });
});
