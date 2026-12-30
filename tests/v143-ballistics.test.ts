import { describe, expect, it } from 'vitest';
import { BARRAGE, Barrage, cookoffs, EMBERS, FLEET, salvoAt, salvoShell } from '../src/core/barrage';
import { apexOf, arcRise, flatDist, flightTime, MAX_CRATERS, NAVAL, Naval, navalDamage, SHELL_ARC, shellAt, type Shell } from '../src/core/naval';

/** v0.14.2까지의 솟는 높이와 비행 시간 */
const OLD = { rise: (d: number): number => 10 + d * 0.09, flight: [1.2, 2], barrage: [1.5, 2.1], over: 2.6 } as const;
const at = (d: number, y = 0): Shell => ({ x: NAVAL.muzzle.x + d, y, z: 0, ground: 'dirt', left: 1, total: 1 });
const path = (s: Shell, n = 100) => Array.from({ length: n + 1 }, (_, i) => shellAt({ ...s, left: s.total * (1 - i / n) }));
const NEAR = 115;
const FAR = 234;
const RANGE = [NEAR, 140, 158, 180, 202, FAR] as const;

describe('낮은 탄도', () => {
  it.each(RANGE)('%im에서 솟는 높이가 예전의 4분의 1에서 3분의 1이다', (d) => {
    const k = arcRise(at(d)) / OLD.rise(d);
    expect(k).toBeGreaterThan(0.25);
    expect(k).toBeLessThan(1 / 3);
  });
  it.each(RANGE)('%im로 쏜 포탄도 포구보다 조금 솟았다 내려온다', (d) => {
    const y = path(at(d)).map((p) => p.y);
    const top = Math.max(...y);
    expect(top).toBeGreaterThan(NAVAL.muzzle.y);
    expect(top).toBeLessThan(NAVAL.muzzle.y + 6);
    expect(y[50]).toBeGreaterThan(NAVAL.muzzle.y);
    expect(y[50]).toBeGreaterThan(y.at(-1)!);
  });
  it('솟는 높이는 거리에 비례해 는다', () => {
    const rise = RANGE.map((d) => arcRise(at(d)));
    expect(rise).toEqual([...rise].sort((a, b) => a - b));
    expect(arcRise(at(200)) - arcRise(at(100))).toBeCloseTo(100 * SHELL_ARC.perM);
    expect(arcRise(at(0))).toBeCloseTo(SHELL_ARC.base);
  });
  it('apexOf는 실제 궤적의 꼭대기다', () => {
    for (const d of RANGE) for (const y of [0, 6]) expect(apexOf(at(d, y))).toBeCloseTo(Math.max(...path(at(d, y), 2000).map((p) => p.y)), 3);
  });
  it('한 번 솟고 한 번 내려온다', () => {
    const y = path(at(190)).map((p) => p.y);
    const top = y.indexOf(Math.max(...y));
    for (let i = 1; i <= top; i++) expect(y[i]).toBeGreaterThan(y[i - 1]!);
    for (let i = top + 1; i < y.length; i++) expect(y[i]).toBeLessThan(y[i - 1]!);
  });
  it('포구에서 떠나 탄착점에 정확히 내려앉는다', () => {
    const s = { ...at(180), z: 25 };
    expect(shellAt(s)).toEqual(NAVAL.muzzle);
    expect(shellAt({ ...s, left: 0 })).toEqual({ x: s.x, y: 0, z: 25 });
  });
});

describe('빠른 비행', () => {
  it('가까우면 0.55초, 멀면 0.9초이고 예전의 절반 아래다', () => {
    expect(NAVAL.flight).toEqual([0.55, 0.9]);
    expect(NAVAL.flight[0] / OLD.flight[0]).toBeLessThan(0.5);
    expect(NAVAL.flight[1] / OLD.flight[1]).toBeLessThan(0.5);
  });
  it('거리에 비례해 오래 난다', () => {
    const [a, b] = NAVAL.range;
    const sec = [0, 0.25, 0.5, 0.75, 1].map((k) => flightTime(a + (b - a) * k));
    for (let i = 1; i < 5; i++) expect(sec[i]! - sec[i - 1]!).toBeCloseTo((0.9 - 0.55) / 4);
  });
  it('어느 거리에서나 초속 200m를 넘는다', () => {
    for (const d of [140, 170, 200, 230, 262]) expect((d - 28) / flightTime(d)).toBeGreaterThan(200);
  });
});

describe('함대의 일제 사격도 같은 탄도다', () => {
  const all = Array.from({ length: BARRAGE.per * BARRAGE.salvos }, (_, i) => salvoShell(i));
  it('비행 시간이 0.65초에서 1초 사이다', () => {
    expect(BARRAGE.flight).toEqual([0.65, 1]);
    for (const s of all) {
      expect(s.total).toBeGreaterThanOrEqual(0.65);
      expect(s.total).toBeLessThanOrEqual(1);
    }
    expect(BARRAGE.over).toBeLessThan(OLD.over / 2);
  });
  it('쏜 배의 포구에서 떠나 정한 자리에 떨어진다', () => {
    for (const s of all) {
      const f = FLEET[s.ship]!;
      expect(salvoAt(s)).toEqual({ x: NAVAL.muzzle.x + f.x, y: NAVAL.muzzle.y + f.y, z: NAVAL.muzzle.z + f.z });
      const end = salvoAt({ ...s, left: 0 });
      expect(Math.hypot(end.x - s.x, end.y - s.y, end.z - s.z)).toBeLessThan(1e-9);
    }
  });
  it('가운데 높이가 포구보다 높고 15m를 넘지 않는다', () => {
    for (const s of all) {
      const { y } = salvoAt({ ...s, left: s.total / 2 });
      expect(y).toBeGreaterThan(NAVAL.muzzle.y);
      expect(y).toBeLessThan(15);
    }
  });
  it('발수와 차례는 그대로고 마지막 탄이 떨어진 뒤에 끝난다', () => {
    const b = new Barrage();
    b.start();
    let [fired, landed] = [0, 0];
    for (let i = 0; i < 2000 && b.active; i++) for (const e of b.step(1 / 60)) e.t === 'fire' ? fired++ : e.t === 'impact' && landed++;
    expect([fired, landed, b.shells.length]).toEqual([24, 24, 0]);
  });
});

describe('바뀌지 않은 것', () => {
  it('피해, 장전, 내구, 구덩이', () => {
    expect([NAVAL.direct, NAVAL.near, NAVAL.reload, NAVAL.hp, MAX_CRATERS]).toEqual([{ r: 4.5, dmg: 60 }, { r: 9, dmg: 30 }, 3.2, 100, 24]);
    expect([0, 4.5, 4.6, 9, 9.1].map(navalDamage)).toEqual([60, 60, 30, 30, 0]);
  });
  it('연쇄 폭발은 0.35 · 0.85 · 1.3 · 2.1초다', () => {
    expect(cookoffs({ x: 0, y: 0, z: 0 }).map((c) => c.wait)).toEqual([0.35, 0.85, 1.3, 2.1]);
    expect(EMBERS).toHaveLength(8);
  });
  it('같은 자리를 겨눈 탄은 비행 시간이 지난 뒤 그 자리에 구덩이를 남긴다', () => {
    const n = new Naval([], []);
    n.fire({ x: -20, z: 12 });
    const total = flightTime(flatDist(NAVAL.eye, { x: -20, z: 12 }));
    n.step(total - 0.01);
    expect(n.craters).toHaveLength(0);
    n.step(0.02);
    expect(n.craters).toMatchObject([{ x: -20, z: 12, kind: 'sand' }]);
    expect(n.ready).toBe(false);
  });
});
