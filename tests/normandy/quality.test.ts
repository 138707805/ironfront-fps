import { describe, expect, it } from 'vitest';
import { Governor, TIERS } from '../../normandy/src/core/quality';

const run = (g: Governor, dt: number, frames: number): number => {
  let changes = 0;
  for (let i = 0; i < frames; i++) if (g.step(dt)) changes++;
  return changes;
};

describe('화질 자동 조절', () => {
  it('느리면 해상도부터 낮추고, 바닥에 닿은 뒤에 단계를 내린다', () => {
    const g = new Governor(2, 3);
    expect(g.dpr).toBe(1.5);
    run(g, 1 / 25, 32);
    expect([g.level, g.dpr]).toEqual([2, 1.35]);
    run(g, 1 / 25, 31 * 3);
    expect(g.level).toBe(2);
    run(g, 1 / 25, 31);
    expect([g.level, g.dpr]).toEqual([1, 1]);
  });

  it('계속 느려도 가장 낮은 단계에서 멈춘다', () => {
    const g = new Governor(3, 2);
    run(g, 1 / 15, 4000);
    expect(g.level).toBe(0);
    expect(g.dpr).toBeGreaterThanOrEqual(0.7);
    expect(run(g, 1 / 15, 400)).toBe(0);
  });

  it('빠르면 해상도를 되돌리되 끝없이 오르내리지 않는다', () => {
    const g = new Governor(2, 3);
    run(g, 1 / 25, 31 * 3);
    const low = g.dpr;
    run(g, 1 / 120, 421);
    expect(g.dpr).toBeGreaterThan(low);
    let raised = 0;
    for (let i = 0; i < 20; i++) {
      run(g, 1 / 25, 32);
      raised += run(g, 1 / 120, 421);
    }
    expect(raised).toBeLessThanOrEqual(2);
  });

  it('잠깐 끊긴 것으로는 바뀌지 않고, 저장된 값이 이상해도 안전하다', () => {
    const g = new Governor(3, 1);
    for (let i = 0; i < 50; i++) {
      run(g, 1 / 20, 8);
      run(g, 1 / 60, 40);
    }
    expect([g.level, g.dpr]).toEqual([3, 1]);
    expect(new Governor(Number.NaN, 2).level).toBe(0);
    expect(new Governor(99, 2).level).toBe(TIERS.length - 1);
  });

  it('30프레임으로 고르게 묶인 화면은 느린 것으로 보지 않는다', () => {
    const g = new Governor(2, 2);
    // 처음 1초쯤은 묶인 것인지 느린 것인지 모른다. 해상도를 한 번 낮추는 데서 멈춘다.
    expect(run(g, 1 / 30, 3000)).toBeLessThanOrEqual(1);
    expect(g.level).toBe(2);
  });
});
