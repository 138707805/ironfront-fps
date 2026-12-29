import { describe, expect, it } from 'vitest';
import { BARRAGE, Barrage, cookoffs, EMBERS, FLEET, salvoAt, salvoShell, type BarrageEvent } from '../src/core/barrage';
import { WALL } from '../src/core/landmap';
import { HALF_X, HALF_Z } from '../src/core/layout';
import { groundAt, Naval, shellAt } from '../src/core/naval';
import { coast } from './coast';

const ALL = BARRAGE.per * BARRAGE.salvos;
const roll = (b: Barrage, sec: number, dt = 1 / 60): BarrageEvent[] => {
  const out: BarrageEvent[] = [];
  for (let i = 0; i < Math.round(sec / dt); i++) out.push(...b.step(dt));
  return out;
};
const begin = (): Barrage => {
  const b = new Barrage();
  b.start();
  return b;
};
const of = <T extends BarrageEvent['t']>(ev: BarrageEvent[], t: T) => ev.filter((e): e is Extract<BarrageEvent, { t: T }> => e.t === t);

describe('함대의 일제 사격', () => {
  it('쉬고 있을 때의 상태', () => {
    expect(new Barrage().state()).toEqual({ active: false, t: 0, shells: 0, salvo: 0 });
  });
  it('시작하면 곧바로 여러 발이 한꺼번에 하늘에 뜬다', () => {
    const b = begin();
    roll(b, 0.6);
    expect(b.state()).toMatchObject({ active: true, salvo: 1 });
    expect(b.state().shells).toBe(BARRAGE.per);
  });
  it('차례마다 정한 수를 쏘고, 쏜 탄은 모두 해안에 떨어진다', () => {
    const ev = roll(begin(), 9);
    expect(of(ev, 'salvo').map((e) => e.n)).toEqual(Array.from({ length: BARRAGE.salvos }, (_, i) => i + 1));
    expect(of(ev, 'fire')).toHaveLength(ALL);
    expect(of(ev, 'impact')).toHaveLength(ALL);
  });
  it('마지막 탄이 떨어진 뒤에 끝난다', () => {
    const b = begin();
    let last = 0;
    while (b.active) if (of(b.step(1 / 60), 'impact').length) last = b.t;
    expect(last).toBeGreaterThan(4);
    expect(b.t).toBeGreaterThan(last);
    expect(b.t).toBeLessThan(8);
    expect(b.shells).toEqual([]);
  });
  it('걸음의 길이가 달라도 같은 수가 같은 곳에 떨어진다', () => {
    const marks = (dt: number): string[] => of(roll(begin(), 9, dt), 'impact').map((e) => `${e.at.x.toFixed(2)},${e.at.z.toFixed(2)}`).sort();
    expect(marks(0.2)).toEqual(marks(1 / 60));
  });
  it('다시 시작하면 처음부터 센다', () => {
    const b = begin();
    roll(b, 3);
    b.start();
    expect(b.state()).toEqual({ active: true, t: 0, shells: 0, salvo: 0 });
  });
  it('멈추면 하늘의 포탄도 사라진다', () => {
    const b = begin();
    roll(b, 1);
    b.stop();
    expect(b.state()).toMatchObject({ active: false, shells: 0 });
    expect(roll(b, 3)).toEqual([]);
  });
});

describe('해안을 훑는 탄착', () => {
  const shells = Array.from({ length: ALL }, (_, n) => salvoShell(n));
  it('모두 해안 안이고, 물가부터 절벽 앞까지 퍼진다', () => {
    for (const s of shells) {
      expect(Math.abs(s.x)).toBeLessThan(HALF_X);
      expect(Math.abs(s.z)).toBeLessThan(HALF_Z);
      expect(s.ground).toBe(groundAt(s.x));
    }
    expect(Math.max(...shells.map((s) => s.x)) - Math.min(...shells.map((s) => s.x))).toBeGreaterThan(25);
  });
  it('차례가 지날수록 한쪽 끝에서 다른 쪽 끝으로 옮겨 간다', () => {
    const mean = (k: number): number => shells.slice(k * BARRAGE.per, (k + 1) * BARRAGE.per).reduce((n, s) => n + s.z, 0) / BARRAGE.per;
    const z = Array.from({ length: BARRAGE.salvos }, (_, k) => mean(k));
    expect([...z].sort((a, b) => a - b)).toEqual(z);
    expect(z.at(-1)! - z[0]!).toBeGreaterThan(50);
  });
  it('같은 차례의 포탄은 늘 같은 자리다', () => {
    expect(salvoShell(7)).toEqual(salvoShell(7));
  });
  it('세 척이 번갈아 쏘고, 저마다 제 배에서 떠나 같은 표적으로 모인다', () => {
    expect(new Set(shells.map((s) => s.ship)).size).toBe(FLEET.length);
    const [own, far] = [shells[0]!, shells[1]!];
    expect(salvoAt(own)).toEqual(shellAt(own));
    const from = salvoAt(far);
    expect(from.z - shellAt(far).z).toBeCloseTo(FLEET[1]!.z);
    const end = salvoAt({ ...far, left: 0 });
    expect([end.x, end.z]).toEqual([far.x, far.z]);
  });
  it('날아가는 동안 포물선을 그린다', () => {
    const s = shells[2]!;
    const y = [1, 0.5, 0].map((k) => salvoAt({ ...s, left: s.total * k }).y);
    expect(y[1]).toBeGreaterThan(y[0]!);
    expect(y[1]).toBeGreaterThan(y[2]!);
  });
});

describe('사수를 돕는 연발', () => {
  it('다른 두 척이 따라 쏘고, 절벽 너머로 떨어져 탄착을 알리지 않는다', () => {
    const b = new Barrage();
    expect(b.support().map((s) => s.ship)).toEqual([1, 2]);
    expect(b.state()).toMatchObject({ active: false, shells: 2, salvo: 0 });
    expect(roll(b, 4)).toEqual([]);
    expect(b.shells).toEqual([]);
  });
});

describe('연쇄 폭발과 남는 불', () => {
  it('토치카 안의 탄약이 먼저, 옆 잔해가 잠깐 뒤에 차례로 터진다', () => {
    const at = { x: 5, y: 2, z: -8 };
    const c = cookoffs(at);
    expect(c.length).toBeGreaterThanOrEqual(3);
    expect(c.map((e) => e.wait)).toEqual([...c.map((e) => e.wait)].sort((a, b) => a - b));
    expect(c[0]).toMatchObject({ ...at, size: 1 });
    for (const e of c) {
      expect(e.wait).toBeGreaterThan(0);
      expect(e.wait).toBeLessThan(3);
      expect(Math.hypot(e.x - at.x, e.z - at.z)).toBeLessThan(8);
    }
  });
  it('상륙로 가운데는 불기둥 없이 비어 있다', () => {
    expect(EMBERS.length).toBeGreaterThanOrEqual(6);
    for (const e of EMBERS) expect(Math.abs(e.z)).toBeGreaterThan(8);
  });
  it('불은 저마다 딛고 선 땅 위에 있다', () => {
    for (const e of EMBERS) expect(e.y).toBe(e.x > WALL.x0 ? WALL.h : 0.2);
  });
  it('일제 사격은 토치카의 내구와 구덩이를 바꾸지 않는다', () => {
    const n = new Naval(coast.coast!.pillboxes, coast.solids);
    const before = JSON.stringify([n.targets, n.craters]);
    roll(begin(), 9);
    expect(JSON.stringify([n.targets, n.craters])).toBe(before);
  });
});
