import { describe, expect, it } from 'vitest';
import { Ambient, SHELL_GAP, SMOKE, SWELL_SEC, swellAt } from '../src/core/ambient';
import { mulberry32 } from '../src/core/math';

const ashore = (): Ambient => {
  const a = new Ambient();
  a.use('landing');
  return a;
};

describe('해안 앰비언스', () => {
  it('시가전에서는 파도도 포격도 연막도 없다', () => {
    const a = new Ambient();
    a.use('city');
    for (let i = 0; i < 600; i++) expect(a.step(0.1, Math.random)).toBeNull();
    expect(a.swell).toBe(0);
    expect(a.smoking).toBe(false);
    a.cue('ramp');
    expect(a.state(false, 0.8)).toEqual({ muted: false, volume: 0.8, waves: false, artillery: false, lastCue: null });
  });
  it('파도는 0과 1 사이를 일정한 박자로 오간다', () => {
    const all = Array.from({ length: 100 }, (_, i) => swellAt((i / 100) * SWELL_SEC));
    expect(Math.min(...all)).toBeCloseTo(0, 2);
    expect(Math.max(...all)).toBeCloseTo(1, 2);
    expect(swellAt(3 + SWELL_SEC)).toBeCloseTo(swellAt(3));
  });
  it('포격은 정한 간격으로 바다에만 떨어진다', () => {
    const a = ashore();
    const rng = mulberry32(4);
    const hits: number[] = [];
    for (let i = 0; i < 1200; i++) {
      const hit = a.step(0.1, rng);
      if (!hit) continue;
      hits.push(a.time);
      expect(hit.x).toBeLessThan(-55);
      expect(Math.abs(hit.z)).toBeLessThan(56);
    }
    expect(hits.length).toBeGreaterThan(8);
    for (let i = 1; i < hits.length; i++) {
      expect(hits[i]! - hits[i - 1]!).toBeGreaterThanOrEqual(SHELL_GAP[0] - 0.01);
      expect(hits[i]! - hits[i - 1]!).toBeLessThanOrEqual(SHELL_GAP[1] + 0.11);
    }
  });
  it('자리를 정해 부른 포탄은 그 자리에 떨어지고 신호가 남는다', () => {
    const a = ashore();
    expect(a.shell(Math.random, -66, 5)).toEqual({ x: -66, z: 5 });
    expect(a.shell(Math.random, 0, 0)).toEqual({ x: 0, z: 0 });
    expect(a.state(false, 0.8)).toMatchObject({ waves: true, artillery: true, lastCue: 'shell' });
    a.cue('pillbox');
    expect(a.lastCue).toBe('pillbox');
  });
  it('음소거하면 볼륨이 0으로 보인다', () => {
    expect(ashore().state(true, 0.8)).toMatchObject({ muted: true, volume: 0 });
  });
  it('연막은 주기의 앞부분에만 피어오르고, 모드를 바꾸면 처음부터 센다', () => {
    const a = ashore();
    expect(a.smoking).toBe(true);
    a.step(SMOKE.lasts + 0.1, Math.random);
    expect(a.smoking).toBe(false);
    a.step(SMOKE.every - SMOKE.lasts, Math.random);
    expect(a.smoking).toBe(true);
    a.use('landing');
    expect(a.time).toBe(0);
    expect(a.lastCue).toBeNull();
  });
});
